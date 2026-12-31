"""refresh.py and fetch.py without the network: CMS's pages and files are faked."""
import contextlib
import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

import fetch
import history
import refresh

INDEX = refresh.QUARTERLY_PAGE


def table_zip(member, header="HCPCS Code,Short Descriptor,SI", count=60, si="C"):
    rows = [header] + ["%05d,x,%s" % (n, si) for n in range(100, 100 + count)]
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr(member, "\n".join(rows))
    return data.getvalue()


def asc_zip(count=1200):
    rows = ["Addendum AA", "HCPCS Code,Short Descriptor,Final CY 2027 Comment Indicator,Final CY 2027 Payment Indicator,Final CY 2027 Payment Rate"]
    rows += ["%05d,x,,G2,$100.00" % n for n in range(10000, 10000 + count)]
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("2027 FR ASC Addendum AA.csv", "\n".join(rows))
    return data.getvalue()


def page(*links):
    return "".join('<a href="%s">%s</a>' % link for link in links)


class Urls(unittest.TestCase):
    def test_license_wrapper_is_unwrapped_and_other_hosts_refused(self):
        self.assertEqual(refresh.file_url("https://www.cms.gov/license/ama?file=/files/zip/x.zip"), "https://www.cms.gov/files/zip/x.zip")
        self.assertEqual(refresh.file_url("https://edit.cms.gov/files/zip/x.zip"), "https://www.cms.gov/files/zip/x.zip")
        self.assertIsNone(refresh.file_url("https://www.cms.gov/license/ama?file=//evil.example/x.zip"))
        self.assertIsNone(refresh.file_url("https://evil.example/files/zip/x.zip"))
        self.assertIsNone(refresh.file_url("http://www.cms.gov/files/zip/x.zip"))
        self.assertIsNone(refresh.file_url("https://www.cms.gov/files/document/x.pdf"))

    def test_quarter_of(self):
        self.assertEqual(refresh.quarter_of("January 2027 - updated 01/20/2027"), "2027-01")
        self.assertEqual(refresh.quarter_of("2025 October"), "2025-10")
        self.assertIsNone(refresh.quarter_of("October"))
        self.assertIsNone(refresh.quarter_of("Addendum B"))

    def test_download_refuses_hosts_off_the_allowlist(self):
        for url in ("https://evil.example/x.zip", "http://www.cms.gov/x.zip", "file:///etc/passwd"):
            with self.assertRaises(ValueError):
                fetch.download(url)

    def test_raw_path_cannot_leave_its_folder(self):
        for url in ("https://www.cms.gov/files/zip/..%2F..%2F..%2Fpipeline%2Fx.zip",
                    "https://www.cms.gov/files/zip/x.zip?v=../../y", "https://www.cms.gov/files/zip/%2Fetc%2Fpasswd"):
            path = fetch.raw_path({"id": "../b-2099-01", "url": url}).resolve()
            self.assertEqual(path.parent.parent, fetch.RAW.resolve(), url)
        self.assertEqual(fetch.raw_path({"id": "b-1", "url": "https://www.cms.gov/files/zip/Good-Name_1.zip"}).name, "Good-Name_1.zip")


class Discovery(unittest.TestCase):
    def setUp(self):
        self.manifest = {"sources": [
            {"id": "b-2026-07", "kind": "addendum_b", "effective": "2026-07-01", "url": "https://www.cms.gov/files/zip/july-b.zip", "landing": INDEX, "sha256": "x"},
            {"id": "addenda-2027", "kind": "rule_addenda", "cy": 2027, "rule": "CMS-1850-FC", "url": "https://www.cms.gov/files/zip/2027-addenda.zip",
             "landing": "https://www.cms.gov/regs/cms-1850-fc", "sha256": "x"},
        ]}
        self.files = {
            "https://www.cms.gov/files/zip/odd-name-2026-10.zip": table_zip("2026 October Web Addendum B.csv"),
            "https://www.cms.gov/files/zip/october-a.zip": table_zip("2026 October Web Addendum A.csv"),
            "https://www.cms.gov/files/zip/july-b-updated.zip": table_zip("2026 July Web Addendum B v2.csv"),
            "https://www.cms.gov/files/zip/not-a-zip.zip": b"<html>Access denied</html>",
        }
        self.pages = {
            INDEX: page(("/q/october-2026", "October 2026"), ("/q/october-2026-0", "October 2026"), ("/q/july-2026-0", "July 2026 - updated")),
            "https://www.cms.gov/q/october-2026": page(("/license/ama?file=/files/zip/october-a.zip", "A")),
            "https://www.cms.gov/q/october-2026-0": page(("/apps/ama/license.asp?file=/files/zip/odd-name-2026-10.zip", "B"),
                                                        ("/license/ama?file=/files/zip/not-a-zip.zip", "B again")),
            "https://www.cms.gov/q/july-2026-0": page(("/license/ama?file=/files/zip/july-b.zip", "B"), ("/license/ama?file=/files/zip/july-b-updated.zip", "B updated")),
        }

    def test_new_quarter_and_correction_are_found_by_content_not_name(self):
        found = refresh.discover_quarters(self.manifest, self.pages.__getitem__, self.files.get)
        self.assertEqual([(source["id"], source["url"].rsplit("/", 1)[-1]) for source, _ in found],
                         [("b-2026-07", "july-b-updated.zip"), ("b-2026-10", "odd-name-2026-10.zip")])
        self.assertEqual(sorted(url.rsplit("/", 1)[-1] for url in self.manifest["ignored"]), ["not-a-zip.zip", "october-a.zip"])
        downloads = []
        refresh.discover_quarters(self.manifest, self.pages.__getitem__, lambda url: downloads.append(url) or self.files.get(url))
        self.assertFalse([url for url in downloads if url in self.manifest["ignored"]], "an ignored address was downloaded again")

    def test_two_candidate_rule_files_are_reported_not_guessed(self):
        self.pages[refresh.RULES_PAGE] = page(("/regs/cms-1900-fc", "CY 2028 final rule"))
        self.pages["https://www.cms.gov/regs/cms-1900-fc"] = page(
            ("/license/ama?file=/files/zip/2028-addenda.zip", "2028 NFRM OPPS Addenda"),
            ("/license/ama?file=/files/zip/2028-addenda-updated.zip", "2028 NFRM OPPS Addenda - Updated"),
            ("/license/ama?file=/files/zip/2028-removed.zip", "2028 FR Procedures for Removal from IPO List"))
        self.files["https://www.cms.gov/files/zip/2028-removed.zip"] = table_zip("2028 Procedures for Removal.csv", si="J1")
        found, notes = refresh.discover_rules(self.manifest, self.pages.__getitem__, self.files.get)
        self.assertEqual([(source["id"], source["rule"]) for source, _ in found], [("removed-2028", "CMS-1900-FC")])
        self.assertEqual(len(notes), 1)
        self.assertIn("addenda-2028", notes[0])


class Adopt(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.real_raw, fetch.RAW = fetch.RAW, Path(self.directory.name)
        self.addCleanup(setattr, fetch, "RAW", self.real_raw)

    def source(self, name):
        return {"id": "b-2026-10", "kind": "addendum_b", "effective": "2026-10-01", "url": "https://www.cms.gov/files/zip/%s.zip" % name,
                "landing": INDEX, "sha256": None}

    def test_corrections_chain_and_the_last_is_in_force(self):
        manifest = {"sources": []}
        for name in ("first", "second", "third"):
            refresh.adopt(manifest, self.source(name), name.encode())
        self.assertEqual([(s["id"], s.get("corrects")) for s in manifest["sources"]],
                         [("b-2026-10", None), ("b-2026-10-corr", "b-2026-10"), ("b-2026-10-corr2", "b-2026-10-corr")])
        self.assertEqual(fetch.raw_path(manifest["sources"][2]).read_bytes(), b"third")
        for order in (manifest["sources"], manifest["sources"][::-1]):
            self.assertEqual(history.build_periods(order)[0]["source"], "b-2026-10-corr2")

    def test_two_uncorrected_files_for_a_quarter_are_an_error(self):
        sources = [dict(self.source("a"), id="b-2026-10"), dict(self.source("b"), id="b-2026-10-x")]
        with self.assertRaises(ValueError):
            history.build_periods(sources)

    def test_reposted_rule_file_replaces_the_copy_on_file(self):
        old = {"id": "addenda-2027", "kind": "rule_addenda", "cy": 2027, "rule": "CMS-1850-FC", "url": "https://www.cms.gov/files/zip/old.zip", "landing": "x", "sha256": "old"}
        fetch.raw_path(old).parent.mkdir(parents=True)
        fetch.raw_path(old).write_bytes(b"old bytes")
        manifest = {"sources": [old]}
        refresh.adopt(manifest, dict(old, url="https://www.cms.gov/files/zip/new.zip", sha256=None), b"new bytes")
        self.assertEqual(len(manifest["sources"]), 1)
        self.assertEqual(manifest["sources"][0]["url"], "https://www.cms.gov/files/zip/new.zip")
        self.assertEqual(manifest["sources"][0]["sha256"], fetch.sha256(b"new bytes"))
        self.assertEqual((fetch.RAW / "addenda-2027" / "old.zip.prev").read_bytes(), b"old bytes")


class Replaced(unittest.TestCase):
    def test_changed_bytes_at_the_same_address_are_reported(self):
        sources = [
            {"id": "b-2026-10", "kind": "addendum_b", "effective": "2026-10-01", "url": "u1", "sha256": fetch.sha256(b"same")},
            {"id": "addenda-2027", "kind": "rule_addenda", "cy": 2027, "url": "u2", "sha256": fetch.sha256(b"old")},
            {"id": "addenda-2026", "kind": "rule_addenda", "cy": 2026, "url": "u3", "sha256": fetch.sha256(b"old")},
            {"id": "fr-1", "kind": "fr_text", "url": "u4", "sha256": "x"},
        ]
        new_rule = table_zip("2027 FR Addendum E.csv")
        served = {"u1": b"same", "u2": new_rule, "u3": new_rule, "u4": new_rule}
        changed, problems = refresh.replaced_in_place(sources, served.get)
        self.assertEqual([(source["id"], data) for source, data in changed], [("addenda-2027", new_rule)])
        self.assertEqual(problems, [])

    def test_the_newest_asc_addendum_is_rechecked(self):
        sources = [
            {"id": "b-2026-10", "kind": "addendum_b", "effective": "2026-10-01", "url": "u1", "sha256": fetch.sha256(b"same")},
            {"id": "addenda-2027", "kind": "rule_addenda", "cy": 2027, "url": "u2", "sha256": fetch.sha256(b"same")},
            {"id": "asc-2027-aa", "kind": "asc_addendum_aa", "cy": 2027, "url": "u3", "sha256": "pinned"},
            {"id": "asc-2026-aa", "kind": "asc_addendum_aa", "cy": 2026, "url": "u4", "sha256": "pinned"},
        ]
        served = {"u1": b"same", "u2": b"same", "u3": asc_zip(), "u4": asc_zip()}
        changed, problems = refresh.replaced_in_place(sources, served.get)
        self.assertEqual([source["id"] for source, _ in changed], ["asc-2027-aa"])
        self.assertEqual(problems, [])
        # An error page, an OPPS table or a short table is a problem to look at, never a replacement.
        for wrong in (b"<html>Page not found</html>", table_zip("2027 FR Addendum B.csv", count=1200), asc_zip(count=20)):
            changed, problems = refresh.replaced_in_place(sources, dict(served, u3=wrong).get)
            self.assertEqual(changed, [])
            self.assertEqual(len(problems), 1)
            self.assertIn("asc-2027-aa", problems[0])

    def test_the_pinned_asc_addendum_passes_its_own_check(self):
        source = next(s for s in fetch.load_sources() if s["id"] == "asc-2027-aa")
        path = fetch.raw_path(source)
        if not path.exists():
            self.skipTest("asc-2027-aa is not downloaded")
        self.assertTrue(refresh.is_table(path.read_bytes(), "asc_addendum_aa"))

    def test_the_fact_sheet_is_adopted_while_its_deductible_quotes_still_verify(self):
        facts = fetch.read_json(fetch.PIPELINE / "facts.json")["deductibles"]
        sheet = {"id": "deductibles-2027", "kind": "fact_sheet", "url": facts["url"], "sha256": fetch.sha256(b"old")}
        drifted = ("<header>new menu</header><p>" + "</p><p>".join(facts["quotes"]) + "</p>").encode()
        adopt, problems = refresh.quoted_pages_changed([sheet], {facts["url"]: drifted}.get)
        self.assertEqual([(source["id"], data) for source, data, _ in adopt], [("deductibles-2027", drifted)])
        self.assertIn("deductible quotes still match -> adopted new hash", adopt[0][2])
        self.assertEqual(problems, [])
        adopt, problems = refresh.quoted_pages_changed([sheet], {facts["url"]: b"<p>Coming soon</p>"}.get)
        self.assertEqual(adopt, [])
        self.assertIn("no longer match -> FAIL, needs a person", problems[0])
        same = dict(sheet, sha256=fetch.sha256(drifted))
        self.assertEqual(refresh.quoted_pages_changed([same], {facts["url"]: drifted}.get), ([], []))

    def test_an_error_page_at_the_old_address_is_a_problem_not_a_replacement(self):
        sources = [
            {"id": "b-2026-10", "kind": "addendum_b", "effective": "2026-10-01", "url": "u1", "sha256": "pinned"},
            {"id": "addenda-2027", "kind": "rule_addenda", "cy": 2027, "url": "u2", "sha256": "pinned"},
        ]
        served = {"u1": b"<html>Page not found</html>", "u2": table_zip("2027 FR Addendum E.csv")}
        changed, problems = refresh.replaced_in_place(sources, served.get, skip={"addenda-2027"})
        self.assertEqual(changed, [])
        self.assertEqual(len(problems), 1)
        self.assertIn("b-2026-10", problems[0])

    def test_malformed_candidates_are_rejected_not_fatal(self):
        utf16 = io.BytesIO()
        with zipfile.ZipFile(utf16, "w") as archive:
            archive.writestr("2026 Addendum B.txt", "HCPCS Code\tSI\n00100\tC\n".encode("utf-16"))
        for data in (b"", b"PK\x03\x04 truncated", utf16.getvalue(), table_zip("2026 Addendum B.csv", count=3)):
            self.assertFalse(refresh.is_table(data, "addendum_b"))

    def test_list_change_names_the_codes(self):
        old = table_zip("2026 October Addendum B.csv", count=60)
        new = table_zip("2026 October Addendum B.csv", count=62)
        line = refresh.list_change({"kind": "addendum_b"}, old, new)
        self.assertIn("+2", line)
        self.assertIn("00160", line)


class FollowUps(unittest.TestCase):
    def test_a_history_change_asks_for_a_crosswalk_rebuild(self):
        sources = fetch.load_sources()
        self.assertNotIn(refresh.CROSSWALK_NOTE, refresh.follow_ups(sources))
        self.assertIn(refresh.CROSSWALK_NOTE, refresh.follow_ups(sources, history_changed=True))
        self.assertIn("python3 pipeline/crosswalk/build.py", refresh.CROSSWALK_NOTE)


class CalendarFollowUps(unittest.TestCase):
    """The hospital view's and patient share's sources, which refresh.py does not discover: each comes
    due on its own calendar and goes on the "needs a person" list from that day until it is repinned."""

    SOURCES = [
        {"id": "ipps-2027-impact", "kind": "ipps_impact", "fy": 2027},
        {"id": "opps-2027-impact", "kind": "opps_impact", "cy": 2027},
        {"id": "mup-inp-2024", "kind": "mup_inpatient", "dy": 2024},
        {"id": "asc-2027-additions", "kind": "asc_additions", "cy": 2027},
    ]
    FACTS = {"deductibles": {"year": 2027, "part_a_inpatient": 1776, "part_b": 292}}

    def notes(self, today, sources=None, facts=None):
        import datetime
        return refresh.calendar_follow_ups(sources or self.SOURCES, facts or self.FACTS, datetime.date.fromisoformat(today))

    def test_nothing_is_due_right_after_the_current_files(self):
        self.assertEqual(self.notes("2026-11-18"), [])
        self.assertEqual(self.notes("2027-03-31"), [])

    def test_the_mup_file_each_spring(self):
        notes = self.notes("2027-04-01")
        self.assertEqual(len(notes), 1)
        self.assertIn("data year 2025", notes[0])
        self.assertIn("mup-inp-2025", notes[0])

    def test_the_impact_file_each_october(self):
        notes = self.notes("2027-10-01")
        impact = [n for n in notes if "IPPS impact file" in n]
        self.assertEqual(len(impact), 1)
        self.assertIn("FY 2028", impact[0])
        self.assertIn("ipps-2028-impact", impact[0])
        self.assertIn("python3 pipeline/crosswalk/build.py", impact[0])

    def test_the_deductibles_and_the_asc_additions_each_november(self):
        notes = self.notes("2027-11-01")
        deductibles = [n for n in notes if "deductible" in n]
        additions = [n for n in notes if "ASC covered procedures" in n]
        self.assertEqual(len(deductibles), 1)
        self.assertIn("2028", deductibles[0])
        self.assertIn("pipeline/facts.json", deductibles[0])
        self.assertIn("deductibles-2028", deductibles[0])
        self.assertEqual(len(additions), 1)
        self.assertIn("CY 2028", additions[0])
        self.assertIn("asc-2028-additions", additions[0])
        opps = [n for n in notes if "opps-2028-impact" in n]
        self.assertEqual(len(opps), 1)
        self.assertIn("rural add-on", opps[0])
        self.assertEqual(len(notes), 5, notes)   # the IPPS impact file and the MUP file are still due too

    def test_a_repinned_source_drops_off_the_list(self):
        sources = [dict(s, fy=2028) if s["kind"] == "ipps_impact" else s for s in self.SOURCES]
        self.assertFalse([n for n in self.notes("2027-10-15", sources=sources) if "impact file" in n])
        sources = [dict(s, cy=2028) if s["kind"] == "opps_impact" else s for s in self.SOURCES]
        self.assertFalse([n for n in self.notes("2027-11-15", sources=sources) if "opps-2028-impact" in n])
        facts = {"deductibles": dict(self.FACTS["deductibles"], year=2028)}
        self.assertFalse([n for n in self.notes("2027-11-15", facts=facts) if "deductible" in n])

    def test_the_real_sources_and_facts_have_what_it_reads(self):
        import datetime
        notes = refresh.calendar_follow_ups(fetch.load_sources(), fetch.read_json(fetch.PIPELINE / "facts.json"), datetime.date(2099, 1, 1))
        self.assertEqual(len(notes), 5, notes)

    def test_a_new_quarter_asks_for_the_asc_check(self):
        sources = fetch.load_sources()
        self.assertNotIn(refresh.QUARTER_ASC_NOTE, refresh.follow_ups(sources))
        self.assertIn(refresh.QUARTER_ASC_NOTE, refresh.follow_ups(sources, new_quarter=True))

    def test_a_reposted_asc_addendum_asks_for_a_rebuild(self):
        sources = fetch.load_sources()
        self.assertNotIn(refresh.ASC_NOTE, refresh.follow_ups(sources))
        self.assertIn(refresh.ASC_NOTE, refresh.follow_ups(sources, asc_changed=True))

    def test_a_failed_run_still_prints_the_notes_a_rerun_cannot(self):
        asc = {"id": "asc-2027-aa", "kind": "asc_addendum_aa", "cy": 2027, "url": "https://www.cms.gov/files/zip/aa.zip", "sha256": "old"}
        with tempfile.TemporaryDirectory() as raw, \
                mock.patch.object(fetch, "RAW", Path(raw)), \
                mock.patch.object(fetch, "load_manifest", return_value={"sources": [asc]}), \
                mock.patch.object(fetch, "save_manifest"), \
                mock.patch.object(refresh, "discover_quarters", return_value=[]), \
                mock.patch.object(refresh, "discover_rules", return_value=([], [])), \
                mock.patch.object(refresh, "quoted_pages_changed", return_value=([], [])), \
                mock.patch.object(refresh, "replaced_in_place", return_value=([(asc, b"new")], ["one dead link"])), \
                mock.patch.object(refresh, "run", return_value=0), \
                contextlib.redirect_stdout(io.StringIO()) as out:
            fetch.raw_path(asc).parent.mkdir(parents=True)
            self.assertEqual(refresh.main([]), 1)
        self.assertIn("REFRESH FAILED", out.getvalue())
        self.assertIn(refresh.ASC_NOTE, out.getvalue())
        self.assertNotIn(refresh.CROSSWALK_NOTE, out.getvalue())

    def test_an_addendum_b_replaced_in_place_counts_as_a_new_quarter(self):
        addendum, rule = {"kind": "addendum_b"}, {"kind": "rule_addenda"}
        self.assertTrue(refresh.new_addendum_b([], [(addendum, b"x")]))       # CMS corrected a quarter in place
        self.assertTrue(refresh.new_addendum_b([(addendum, b"x")], []))
        self.assertFalse(refresh.new_addendum_b([(rule, b"x")], [(rule, b"x")]))
        self.assertFalse(refresh.new_addendum_b([], []))


if __name__ == "__main__":
    unittest.main()
