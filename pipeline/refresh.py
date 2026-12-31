#!/usr/bin/env python3
"""Pick up what CMS has posted since the last refresh, then rebuild and re-check everything.

    python3 pipeline/refresh.py              discover, download, rebuild, test
    python3 pipeline/refresh.py --dry-run    show what would change; change nothing

One run does four things:
  1. Looks on cms.gov for files this repo does not have: a newer quarterly Addendum B, a correction
     to a recent one, the next calendar year's final rule (its addenda and, if there is one, its
     "removed from the IPO list" file), or a re-posted copy of the newest rule's files.
  2. Re-downloads the recent files it already has, because CMS also replaces files in place under
     the same address. A changed file is adopted and re-pinned, and the report says so. The CMS fact
     sheet the deductibles quote is re-downloaded too: its page changes around the same sentences, so
     a new copy is adopted while the deductible quotes still verify, and is a problem when they do not.
  3. Runs build.py, which reconciles the whole history and leaves the published tables alone if
     any check fails.
  4. Runs the tests, then lists what still needs a person: a new rule's Federal Register facts in
     rules.json, plain-language labels for new codes, a crosswalk rebuild when the history changed,
     a check of the quarterly ASC update when a new quarter came in, and the Revenue at stake sources
     it does not discover, each on its own calendar: the next FY's IPPS impact file each October, the
     next MUP inpatient file each spring, the deductibles each November (facts.json) and the next
     year's ASC additions list with each November rule.
Every new download is checked to be the table it claims to be before sources.json is touched.

To add a file CMS posted somewhere discovery does not look:
    python3 pipeline/refresh.py --add-quarter 2027-04 https://www.cms.gov/files/zip/....zip
    python3 pipeline/refresh.py --add-rule 2028 https://www.cms.gov/files/zip/....zip [--removal-file URL]
"""
import argparse
import datetime
import re
import subprocess
import sys
import tempfile
import urllib.parse
import zipfile
from pathlib import Path

import citations
import fetch
import history
import parse
from crosswalk.sources import ASC_AA

QUARTERLY_PAGE = "https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient/addendum-a-b-updates"
RULES_PAGE = "https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient/regulations-notices"
MONTHS = {"january": "01", "april": "04", "july": "07", "october": "10"}
RECENT_QUARTERS = 8     # how far back to look for corrected or replaced Addendum B files
_LINK = re.compile(r"""<a\b[^>]*?href\s*=\s*["']\s*([^"']+?)\s*["'][^>]*>(.*?)</a>""", re.S | re.I)
# The table each kind of source must contain, to be accepted as that kind.
_PROOF = {"addendum_b": "b", "rule_addenda": "e", "removal_file": "removal"}


def links(page_html):
    """[(absolute https://www.cms.gov url, visible text)] for every link on a CMS page."""
    found = []
    for href, inner in _LINK.findall(page_html):
        url = urllib.parse.urljoin("https://www.cms.gov/", fetch.text_of(href))
        found.append((url, fetch.squash(fetch.text_of(inner))))
    return found


def on_cms(url):
    parts = urllib.parse.urlsplit(url)
    return parts.scheme == "https" and parts.hostname == "www.cms.gov"


def file_url(url):
    """CMS wraps downloads in a license click-through (?file=/files/zip/x.zip); return the zip itself, or None."""
    parts = urllib.parse.urlsplit(url)
    target = urllib.parse.parse_qs(parts.query).get("file", [None])[0]
    if target:
        url = urllib.parse.urljoin("https://www.cms.gov/", target)
        parts = urllib.parse.urlsplit(url)
    if parts.hostname == "edit.cms.gov":
        # CMS sometimes links its own authoring host (the CY 2027 removal file); the public copy is on www.
        url = urllib.parse.urlunsplit(parts._replace(netloc="www.cms.gov"))
    return url if on_cms(url) and urllib.parse.urlsplit(url).path.lower().endswith(".zip") else None


def quarter_of(text):
    """'January 2027 - updated' or '2025 October' -> '2027-01'; None for anything else."""
    match = re.match(r"\s*(?:(\d{4})\s+)?(january|april|july|october)\s*(\d{4})?", text, re.I)
    if not match or not (match.group(1) or match.group(3)):
        return None
    return "%s-%s" % (match.group(1) or match.group(3), MONTHS[match.group(2).lower()])


def read_table(data, kind):
    """The table a source of this kind must hold, parsed from raw bytes: {code: SI}, or None if
    the bytes are not that table (an error page, the wrong zip, a damaged file)."""
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "candidate.zip"
        path.write_bytes(data)
        if not zipfile.is_zipfile(path):
            return None
        try:
            # __wrapped__: the uncached parser, so a temporary path never enters the cache.
            return parse.code_table.__wrapped__(path, parse.pick_member(path, history.MEMBERS[kind][_PROOF[kind]]))
        except Exception:    # whatever a malformed file raises, it is simply not the table
            return None


ASC_MIN_RATES = 1000    # as crosswalk/sources.load_asc: fewer priced codes means it is not the full Addendum AA


def is_asc_table(data):
    """True when the bytes are a zip holding ASC Addendum AA: a sheet with code, payment indicator
    and payment rate columns, and the rates the crosswalk reads."""
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "candidate.zip"
        path.write_bytes(data)
        if not zipfile.is_zipfile(path):
            return False
        try:
            for _, rows in parse.read_member(path, parse.pick_member(path, ASC_AA)):
                for i, row in enumerate(rows):
                    cells = [fetch.squash(cell or "") for cell in row]
                    if "HCPCS Code" not in cells:
                        continue
                    rate = [n for n, cell in enumerate(cells) if cell.endswith("Payment Rate")]
                    if len(rate) != 1 or not any(cell.endswith("Payment Indicator") for cell in cells):
                        continue
                    code = cells.index("HCPCS Code")
                    priced = {parse.normalize_code(line[code]) for line in rows[i + 1:]
                              if len(line) > max(code, rate[0]) and re.search(r"\d", line[rate[0]] or "")}
                    return sum(1 for value in priced if parse.CODE_RE.match(value)) >= ASC_MIN_RATES
        except Exception:    # whatever a malformed file raises, it is simply not the table
            return False
    return False


def is_table(data, kind):
    return is_asc_table(data) if kind == "asc_addendum_aa" else read_table(data, kind) is not None


def list_change(source, old_bytes, new_bytes):
    """One line on how an Addendum B's inpatient-only codes differ between two copies of it."""
    if source["kind"] != "addendum_b":
        return ""
    old, new = read_table(old_bytes, "addendum_b"), read_table(new_bytes, "addendum_b")
    if old is None or new is None:
        return ""
    before, after = history.ipo_codes(old), history.ipo_codes(new)
    if before == after:
        return "      inpatient-only codes unchanged (%d)" % len(after)
    return "      inpatient-only codes: +%d %s  -%d %s" % (
        len(after - before), sorted(after - before)[:12], len(before - after), sorted(before - after)[:12])


def discover_quarters(manifest, get, grab):
    """Addendum B files CMS has posted that sources.json does not have: [(source, bytes)].

    Covers quarters after the newest on file and the last RECENT_QUARTERS on file, where an
    address we have not seen is a correction. CMS names these files inconsistently, so a zip is
    judged by what is in it; addresses that turn out to be something else (Addendum A, Addendum Q)
    are remembered in manifest["ignored"] and not downloaded again.
    """
    sources = manifest["sources"]
    on_file = sorted({source["effective"][:7] for source in sources if source["kind"] == "addendum_b"})
    oldest = on_file[-RECENT_QUARTERS:][0]
    seen = {source["url"].lower() for source in sources} | {url.lower() for url in manifest.get("ignored", [])}
    pages = {}
    for url, text in links(get(QUARTERLY_PAGE)):
        quarter = quarter_of(text)
        if quarter and quarter >= oldest and on_cms(url):
            pages.setdefault(quarter, []).append(url)
    found = []
    for quarter in sorted(pages):
        for page in dict.fromkeys(pages[quarter]):
            for url, _ in links(get(page)):
                target = file_url(url)
                if not target or target.lower() in seen:
                    continue
                seen.add(target.lower())
                data = grab(target)
                if data is None:
                    continue
                if is_table(data, "addendum_b"):
                    found.append(({"id": "b-" + quarter, "kind": "addendum_b", "effective": quarter + "-01",
                                   "url": target, "landing": QUARTERLY_PAGE, "sha256": None}, data))
                else:
                    manifest.setdefault("ignored", []).append(target)
    return found


def discover_rules(manifest, get, grab):
    """Final-rule files for the newest calendar year on file (re-posted) and the next.

    Returns ([(source, bytes)], [notes for the person running it]).
    """
    sources = manifest["sources"]
    newest = max(source["cy"] for source in sources if source["kind"] == "rule_addenda")
    seen = {source["url"].lower() for source in sources}
    older_pages = {source["landing"] for source in sources if source.get("cy", newest) < newest}
    candidates = {}
    for page, _ in links(get(RULES_PAGE)):
        if not on_cms(page) or not re.search(r"/cms-\d+-fc?$", page.rstrip("/"), re.I) or page in older_pages:
            continue
        rule = page.rstrip("/").rsplit("/", 1)[-1].upper()
        for url, label in links(get(page)):
            target = file_url(url)
            year = label[:4]
            if not target or target.lower() in seen or year not in (str(newest), str(newest + 1)):
                continue
            if re.search(r"\bOPPS Addenda\b", label, re.I):
                kind = "rule_addenda"
            elif re.search(r"remov\w* from (the )?(IPO|inpatient)", label, re.I):
                kind = "removal_file"
            else:
                continue
            identifier = ("addenda-" if kind == "rule_addenda" else "removed-") + year
            candidates.setdefault(identifier, []).append({"id": identifier, "kind": kind, "cy": int(year), "rule": rule,
                                                          "url": target, "landing": page, "sha256": None})
    found, notes = [], []
    for identifier, group in sorted(candidates.items()):
        if len(group) > 1:
            notes.append("%s: CMS lists %d candidate files; add the right one by hand with --add-rule:\n      %s" % (
                identifier, len(group), "\n      ".join(source["url"] for source in group)))
            continue
        data = grab(group[0]["url"])
        if data is None:
            continue
        if is_table(data, group[0]["kind"]):
            found.append((group[0], data))
        else:
            notes.append("%s: %s is not the table expected; skipped" % (identifier, group[0]["url"]))
    return found, notes


def adopt(manifest, source, data):
    """Add a validated download to the manifest and save its bytes; return a line describing it.

    A further Addendum B for a quarter on file corrects the file currently in force. A rule file
    whose id is already on file replaces it: CMS re-posted it at a new address.
    """
    sources = manifest["sources"]
    source["sha256"] = fetch.sha256(data)
    existing = next((s for s in sources if s["id"] == source["id"]), None)
    if existing is None:
        sources.append(source)
        what = "new"
    elif source["kind"] == "addendum_b":
        quarter = [s for s in sources if s["kind"] == "addendum_b" and s["effective"] == source["effective"]]
        corrected = {s.get("corrects") for s in quarter}
        current = next(s for s in quarter if s["id"] not in corrected)
        source["corrects"] = current["id"]
        taken = {s["id"] for s in sources}
        base, n = source["id"] + "-corr", 1
        while source["id"] in taken:
            source["id"] = base if n == 1 else "%s%d" % (base, n)
            n += 1
        sources.append(source)
        what = "CORRECTION: replaces %s" % current["id"]
    else:
        keep_previous(fetch.raw_path(existing))
        existing.update(source)
        what = "RE-POSTED by CMS at a new address; replaces the copy on file (kept as .prev)"
    path = fetch.raw_path(source)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return "%-18s %s\n      %s" % (source["id"], what, source["url"])


def recent_sources(sources):
    """The files worth re-downloading: the last RECENT_QUARTERS quarters, the newest rule's files and
    the newest ASC Addendum AA (CMS re-posts it on its own schedule: 2026-11-18 for CY 2027)."""
    quarters = sorted({s["effective"] for s in sources if s["kind"] == "addendum_b"})[-RECENT_QUARTERS:]
    newest = max(s["cy"] for s in sources if s["kind"] == "rule_addenda")
    newest_asc = max((s["cy"] for s in sources if s["kind"] == "asc_addendum_aa"), default=None)
    return [s for s in sources
            if s.get("effective") in quarters or (s["kind"] in ("rule_addenda", "removal_file") and s["cy"] == newest)
            or (s["kind"] == "asc_addendum_aa" and s["cy"] == newest_asc)]


def replaced_in_place(sources, grab, skip=()):
    """Recent files whose bytes at the same address no longer match the pin.

    Returns ([(source, new bytes)], [problems]). New bytes count only if they are still the table
    the source is supposed to be: an address that now serves an error page is a problem to look
    at, never a replacement. `skip` holds ids being replaced by a newly found file this run.
    """
    changed, problems = [], []
    for source in recent_sources(sources):
        if source["id"] in skip:
            continue
        data = grab(source["url"])
        if data is None or fetch.sha256(data) == source["sha256"]:
            continue
        if is_table(data, source["kind"]):
            changed.append((source, data))
        else:
            problems.append("%s: %s no longer serves this file (the pinned copy on disk was kept)" % (source["id"], source["url"]))
    return changed, problems


def quoted_pages_changed(sources, grab):
    """The fact sheet facts.json quotes (citations.QUOTED_PAGES), re-downloaded: its HTML drifts, so a
    new hash is adopted while the quoted sentences still verify. Returns ([(source, new bytes, message)]
    to adopt, [problems]): quotes that no longer match, or a dead address, need a person."""
    adopt, problems = [], []
    for source in sources:
        if source["kind"] not in citations.QUOTED_PAGES or source is not citations.deductible_source(sources):
            continue
        data = grab(source["url"])
        if data is None or fetch.sha256(data) == source["sha256"]:
            continue
        ok, message = citations.quoted_page_change(source, data)
        if ok:
            adopt.append((source, data, message))
        else:
            problems.append("%s: %s" % (source["id"], message))
    return adopt, problems


def new_addendum_b(found, replaced):
    """True when this run adopted an Addendum B, new or replaced in place by CMS (a corrected
    quarter changes rates as much as a new one)."""
    return any(source["kind"] == "addendum_b" for source, _ in list(found) + list(replaced))


def keep_previous(path):
    """Set the current download aside as <name>.prev so a refresh can be undone by hand."""
    if path.exists():
        path.replace(path.with_name(path.name + ".prev"))


def run(script):
    return subprocess.run([sys.executable, str(fetch.PIPELINE / script)], cwd=str(fetch.ROOT)).returncode


CROSSWALK_NOTE = ("The list history changed: rebuild the Revenue at stake crosswalk (python3 pipeline/crosswalk/build.py) "
                  "so its removal dates and packaged codes follow it. The site build stops while a crosswalk removal "
                  "date disagrees with the history.")


QUARTER_ASC_NOTE = ("A new quarterly Addendum B came in. Revenue at stake's outpatient and surgery-center rates and the "
                    "patient shares are the CY final rule's (Addenda B and AA), which refresh.py does not re-read each "
                    "quarter: check CMS's quarterly OPPS and ASC updates for changes to the removed codes, and repin the "
                    "rule's addenda if CMS corrected them.")
BUILD = "python3 pipeline/crosswalk/build.py"
ASC_NOTE = ("CMS re-posted the ASC Addendum AA: Revenue at stake's surgery-center rates and patient shares come from it. "
            "Rebuild them: %s, and compare the rates before publishing." % BUILD)


def calendar_follow_ups(sources, facts, today):
    """The Revenue at stake sources refresh.py does not discover, each listed from the day its next
    version is due until it is repinned: the IPPS impact file when the next FY starts (October 1), the
    OPPS impact file with the November final rule, the MUP inpatient file each spring (data year + 3, April), the deductibles each November (facts.json)
    and the next year's ASC additions with the November final rule."""
    def newest(kind, key):
        years = [source[key] for source in sources if source["kind"] == kind and key in source]
        return max(years) if years else None

    notes = []
    fy = newest("ipps_impact", "fy")
    if fy and today >= datetime.date(fy, 10, 1):
        notes.append("FY %d started %s: pin CMS's FY %d IPPS impact file (the correction-notice version) as ipps-%d-impact "
                     "in sources.json, with that year's Tables 1A-1E and 5 (pipeline/crosswalk/exposure_sources.py names the "
                     "source ids), update facts.json expected (hospital counts, the OHSU anchors), run CMS's new MS-DRG grouper "
                     "(pipeline/crosswalk/cms_grouper/README.md) and rebuild: %s"
                     % (fy + 1, datetime.date(fy, 10, 1).isoformat(), fy + 1, fy + 1, BUILD))
    opps = newest("opps_impact", "cy")
    if opps and today >= datetime.date(opps, 11, 1):
        notes.append("The CY %d OPPS final rule (each November) comes with a facility-specific impact file: pin it as "
                     "opps-%d-impact in sources.json, check the 7.1%% rural add-on, the labor share and the Alaska and Hawaii "
                     "cost-of-living adjustment in the rule (pipeline/facts.json, citations.json), update facts.json "
                     "expected.opps_rural, and rebuild: %s" % (opps + 1, opps + 1, BUILD))
    dy = newest("mup_inpatient", "dy")
    if dy and today >= datetime.date(dy + 3, 4, 1):
        notes.append("CMS posts Medicare Inpatient Hospitals - by Provider and Service each spring: pin data year %d as "
                     "mup-inp-%d in sources.json and rebuild: %s" % (dy + 1, dy + 1, BUILD))
    deductibles = (facts or {}).get("deductibles")
    if deductibles and today >= datetime.date(deductibles["year"], 11, 1):
        notes.append("CMS announces the %d Part A and Part B deductibles each November: update deductibles in "
                     "pipeline/facts.json (year, amounts, fact-sheet source, URL and quotes), pin the new fact sheet in "
                     "sources.json as deductibles-%d (kind fact_sheet, the same URL; fetch.py pins it, and test_raw.py "
                     "checks the quotes are on it), and rebuild the patient shares: %s"
                     % (deductibles["year"] + 1, deductibles["year"] + 1, BUILD))
    cy = newest("asc_additions", "cy")
    if cy and today >= datetime.date(cy, 11, 1):
        notes.append("The CY %d OPPS/ASC final rule (each November) adds codes to the ASC covered procedures list: pin its "
                     "additions file as asc-%d-additions, update the ASC additions count, extra codes and citation in "
                     "pipeline/facts.json and citations.json, and rebuild: %s" % (cy + 1, cy + 1, BUILD))
    return notes


def change_notes(history_changed=False, new_quarter=False, asc_changed=False):
    """The follow-ups that depend on what this run adopted. A later run cannot work them out again
    (the new files are pinned by then), so main prints them even when the run fails."""
    return ([CROSSWALK_NOTE] if history_changed else []) + ([QUARTER_ASC_NOTE] if new_quarter else []) + (
        [ASC_NOTE] if asc_changed else [])


def follow_ups(sources, history_changed=False, new_quarter=False, asc_changed=False, today=None):
    """What a person still has to do by hand after an automatic refresh. history_changed: the run
    adopted a new or replaced file, so ipo-history.json may have changed. new_quarter: it adopted a
    new quarterly Addendum B. asc_changed: CMS re-posted the ASC Addendum AA. today: the date the calendar notes are judged on (default: today)."""
    notes = []
    have_rules = {rule["cy"] for rule in fetch.load_rules()["rules"]}
    first_quarterly = min(int(source["effective"][:4]) for source in sources if source["kind"] == "addendum_b")
    for source in sources:
        if source["kind"] == "rule_addenda" and source["cy"] >= first_quarterly and source["cy"] not in have_rules:
            notes.append("rules.json has no entry for CY %d%s: add its Federal Register citation, the counts CMS "
                         "states, and the printed code table if there is one. Then update the page copy in "
                         "web/src/pages.mjs." % (source["cy"], " (%s)" % source["rule"] if source["rule"] else ""))
    derived = fetch.PIPELINE / "derived" / "ipo-history.json"
    if derived.exists():
        listed = set(fetch.read_json(derived))
        labels = set(fetch.read_json(fetch.ROOT / "data" / "labels.json"))
        if listed - labels:
            notes.append("%d code(s) need a plain-language label in data/labels.json: %s" % (
                len(listed - labels), ", ".join(sorted(listed - labels))))
        if labels - listed:
            notes.append("data/labels.json has labels for codes with no list history: %s" % ", ".join(sorted(labels - listed)))
    notes += change_notes(history_changed, new_quarter, asc_changed)
    facts = fetch.read_json_or(fetch.PIPELINE / "facts.json", {})
    return notes + calendar_follow_ups(sources, facts, today or datetime.date.today())


def manual_sources(args, parser):
    out = []
    if args.add_quarter:
        quarter, url = args.add_quarter
        if not re.fullmatch(r"\d{4}-(01|04|07|10)", quarter):
            parser.error("--add-quarter takes YYYY-MM for January, April, July or October")
        out.append({"id": "b-" + quarter, "kind": "addendum_b", "effective": quarter + "-01",
                    "url": url, "landing": QUARTERLY_PAGE, "sha256": None})
    if args.add_rule:
        year, url = args.add_rule
        if not re.fullmatch(r"20\d\d", year):
            parser.error("--add-rule takes a four-digit calendar year")
        out.append({"id": "addenda-" + year, "kind": "rule_addenda", "cy": int(year), "rule": "",
                    "url": url, "landing": RULES_PAGE, "sha256": None})
        if args.removal_file:
            out.append({"id": "removed-" + year, "kind": "removal_file", "cy": int(year), "rule": "",
                        "url": args.removal_file, "landing": RULES_PAGE, "sha256": None})
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description="Pick up new CMS files, then rebuild and re-check the history.")
    parser.add_argument("--dry-run", action="store_true", help="show what would change and stop")
    parser.add_argument("--add-quarter", nargs=2, metavar=("YYYY-MM", "URL"))
    parser.add_argument("--add-rule", nargs=2, metavar=("YEAR", "URL"))
    parser.add_argument("--removal-file", metavar="URL", help="with --add-rule: that rule's IPO removal file")
    args = parser.parse_args(argv)

    manifest = fetch.load_manifest()
    problems = []

    def get(url):
        return fetch.download(url).decode("utf-8", errors="replace")

    def grab(url):
        try:
            return fetch.download(url)
        except Exception as error:    # one dead link must not stop the refresh
            problems.append("could not download %s: %s" % (url, error))
            return None

    found = []
    manual = manual_sources(args, parser)
    if manual:
        for source in manual:
            data = grab(source["url"])
            if data is not None and is_table(data, source["kind"]):
                found.append((source, data))
            elif data is not None:
                problems.append("%s is not the table expected for %s" % (source["url"], source["id"]))
    else:
        found += discover_quarters(manifest, get, grab)
        rule_files, notes = discover_rules(manifest, get, grab)
        found += rule_files
        problems += notes
    replaced, stale = replaced_in_place(manifest["sources"], grab, skip={source["id"] for source, _ in found})
    problems += stale
    quoted, drifted = quoted_pages_changed(manifest["sources"], grab)
    problems += drifted

    print("New files: %d" % len(found))
    for source, _ in found:
        print("  %-18s %s" % (source["id"], source["url"]))
    print("Files CMS replaced in place: %d" % len(replaced))
    for source, _ in replaced:
        print("  %-18s %s" % (source["id"], source["url"]))
    for source, _, message in quoted:
        print("  %-18s %s" % (source["id"], message))
    for problem in problems:
        print("  PROBLEM: " + problem)
    if args.dry_run:
        return 1 if problems else 0

    for source, data in found:
        in_force = [s for s in manifest["sources"] if s["kind"] == "addendum_b" and s.get("effective") == source.get("effective")]
        before = fetch.raw_path(in_force[-1]).read_bytes() if in_force and fetch.raw_path(in_force[-1]).exists() else None
        print("  " + adopt(manifest, source, data))
        if before:
            print(list_change(source, before, data))
    for source, data in replaced:
        path = fetch.raw_path(source)
        before = path.read_bytes() if path.exists() else None
        keep_previous(path)
        path.write_bytes(data)
        print("  %-18s REPLACED IN PLACE by CMS; re-pinned %s -> %s (old copy kept as .prev)" % (
            source["id"], source["sha256"][:12], fetch.sha256(data)[:12]))
        if before:
            print(list_change(source, before, data))
        source["sha256"] = fetch.sha256(data)
    for source, data, _ in quoted:
        path = fetch.raw_path(source)
        keep_previous(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        source["sha256"] = fetch.sha256(data)
    fetch.save_manifest(manifest)

    changes = {
        "history_changed": bool(found) or any(source["kind"] != "asc_addendum_aa" for source, _ in replaced),
        "new_quarter": new_addendum_b(found, replaced),
        "asc_changed": any(source["kind"] == "asc_addendum_aa" for source, _ in replaced),
    }
    status = run("fetch.py") or run("build.py") or run("run_tests.py")
    if status or problems:
        print("\nREFRESH FAILED. The site's tables were not updated. Fix what is reported above and run it again.")
        print("To undo: git checkout pipeline/sources.json, and in data/raw/ rename any <file>.prev back to <file>.")
        lost = change_notes(**changes)
        if lost:
            print("\nThe new files are pinned, so the next run will not repeat this. Once it passes, still to do by hand:")
            for note in lost:
                print("  - " + note)
        return 1
    notes = follow_ups(fetch.load_sources(), **changes)
    print("\nStill to do by hand:" if notes else "\nNothing left to do by hand.")
    for note in notes:
        print("  - " + note)
    print("\nThen rebuild the site: cd web && npm run build && npm test")
    return 0


if __name__ == "__main__":
    sys.exit(main())
