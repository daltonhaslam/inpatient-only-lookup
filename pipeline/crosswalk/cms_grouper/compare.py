"""Compare the crosswalk's grouper with CMS's official MS-DRG grouper, from the committed fixture.

The fixture (data/crosswalk/cms-grouper.json) is written by run.py, which needs Java; this reads it
with the standard library alone. See README.md.
"""
import fetch
from crosswalk import sources

FIXTURE = fetch.ROOT / "data" / "crosswalk" / "cms-grouper.json"


def key(pcs_codes, dx):
    """A combination's fixture key: its PCS codes in claim order, "+"-joined, then "|" and the diagnosis."""
    return "%s|%s" % ("+".join(pcs_codes), dx)


def load(path=None):
    """The fixture (default FIXTURE), or None when it has not been written."""
    return fetch.read_json_or(path or FIXTURE, None)


def expected(results, pcs_codes, dx, sex):
    """(DRGs CMS's grouper reaches for this combination, problem text or None).

    With sex ("F"/"M"), that sex's DRGs. Without, both sexes must reach the same DRGs: a case that
    groups differently by sex needs the mapping to say which (mappings._check_sex)."""
    found = results.get(key(pcs_codes, dx))
    if found is None:
        return None, "not in the CMS grouper fixture: run pipeline/crosswalk/cms_grouper/run.py"
    if sex:
        return found[sex], None
    if found["F"] != found["M"]:
        return None, "CMS's grouper differs by sex (F %s, M %s) and the mapping names none" % (
            "/".join(found["F"]), "/".join(found["M"]))
    return found["F"], None


def problems(combos, fixture):
    """Problem strings for combos [(code, dx entry, pcs_set entry, group result or error text)]
    whose family is not exactly the DRGs CMS's grouper reaches."""
    if fixture is None:
        return ["no CMS grouper fixture (%s): run pipeline/crosswalk/cms_grouper/run.py" % FIXTURE.name]
    pinned = sources.SOURCE_OF["load_proc_index"]
    if fixture.get("source") != pinned:
        return ["the CMS grouper fixture is for %s, the build for %s: run CMS's grouper for %s "
                "(pipeline/crosswalk/cms_grouper/run.py)" % (fixture.get("source"), pinned, pinned)]
    found = []
    for code, dx, entry, result in combos:
        if isinstance(result, str):
            continue            # the "inpatient families regroup" check reports grouper errors
        label = "%s: %s x %s" % (code, "+".join(entry["codes"]), dx["code"])
        cms, problem = expected(fixture["results"], entry["codes"], dx["code"], dx.get("sex"))
        if problem:
            found.append("%s: %s" % (label, problem))
        elif set(cms) != set(result["drgs"]):
            found.append("%s: crosswalk %s, CMS's grouper %s" % (
                label, "/".join(result["drgs"]), "/".join(cms) or "none"))
    return found
