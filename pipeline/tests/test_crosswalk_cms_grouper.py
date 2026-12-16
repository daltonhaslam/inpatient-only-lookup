"""The CMS-grouper fixture check (crosswalk/cms_grouper/compare.py). Needs no raw files or Java."""
import unittest

import fetch
from crosswalk.cms_grouper import compare

FIXTURE = {"grouper": "test", **compare.pin(), "run": "2026-12-15", "results": {
    "0BTC0ZZ|C3411": {"F": ["163", "164", "165"], "M": ["163", "164", "165"]},
    "0TSC0ZZ|N393": {"F": ["748"], "M": ["662", "663", "664"]},
}}


def combo(codes, dx, drgs, sex=None):
    entry = {"code": dx, **({"sex": sex} if sex else {})}
    return ("00000", entry, {"codes": codes}, {"drgs": drgs})


class Problems(unittest.TestCase):
    def test_key(self):
        self.assertEqual(compare.key(["0SPF0JZ", "0SRF0J9"], "T84038A"), "0SPF0JZ+0SRF0J9|T84038A")

    def test_equal_families_pass(self):
        self.assertEqual(compare.problems([combo(["0BTC0ZZ"], "C3411", ["163", "164", "165"])], FIXTURE), [])

    def test_a_different_family_fails(self):
        found = compare.problems([combo(["0BTC0ZZ"], "C3411", ["981", "982", "983"])], FIXTURE)
        self.assertEqual(len(found), 1)
        self.assertIn("CMS's grouper 163/164/165", found[0])

    def test_a_subset_or_superset_fails(self):
        self.assertTrue(compare.problems([combo(["0BTC0ZZ"], "C3411", ["163", "164"])], FIXTURE))
        self.assertTrue(compare.problems([combo(["0BTC0ZZ"], "C3411", ["163", "164", "165", "166"])], FIXTURE))

    def test_missing_combination_and_missing_fixture_fail(self):
        self.assertIn("run pipeline/crosswalk/cms_grouper/run.py",
                      compare.problems([combo(["0BTD0ZZ"], "C3411", ["163"])], FIXTURE)[0])
        self.assertTrue(compare.problems([], None))

    def test_a_fixture_for_other_definitions_fails(self):
        stale = dict(FIXTURE, source="msdrg-v43")
        found = compare.problems([combo(["0BTC0ZZ"], "C3411", ["163", "164", "165"])], stale)
        self.assertEqual(len(found), 1)
        self.assertIn("for msdrg-v43 (sha256", found[0])

    def test_a_re_post_of_the_same_definitions_fails(self):
        stale = dict(FIXTURE, source_sha256="0" * 64)
        found = compare.problems([combo(["0BTC0ZZ"], "C3411", ["163", "164", "165"])], stale)
        self.assertEqual(len(found), 1)
        self.assertIn("for msdrg-v44 (sha256 000000000000)", found[0])

    def test_sex(self):
        self.assertEqual(compare.problems([combo(["0TSC0ZZ"], "N393", ["748"], "F")], FIXTURE), [])
        self.assertEqual(compare.problems([combo(["0TSC0ZZ"], "N393", ["662", "663", "664"], "M")], FIXTURE), [])
        self.assertIn("differs by sex", compare.problems([combo(["0TSC0ZZ"], "N393", ["748"])], FIXTURE)[0])

    def test_grouper_errors_are_left_to_the_regroup_check(self):
        self.assertEqual(compare.problems([("00000", {"code": "C3411"}, {"codes": ["0BTC0ZZ"]}, "error")], FIXTURE), [])


class CommittedOutput(unittest.TestCase):
    """crosswalk.json, as committed, against the committed fixture: each code's DRGs are exactly the
    DRGs CMS's grouper reaches over its combinations (build.py checks each combination)."""

    def test_every_code_matches_the_fixture(self):
        fixture = compare.load()
        self.assertIsNotNone(fixture, "data/crosswalk/cms-grouper.json is missing")
        doc = fetch.read_json(fetch.ROOT / "pipeline" / "derived" / "crosswalk.json")
        problems = []
        for code, entry in sorted(doc["codes"].items()):
            if not entry.get("inpatient"):
                continue
            site = {d["drg"] for f in entry["inpatient"]["families"] for d in f["drgs"]}
            cms = set()
            for pcs_set in entry["mapping"]["pcs_sets"]:
                for dx in entry["mapping"]["principal_dx"]:
                    drgs, problem = compare.expected(fixture["results"], [c["code"] for c in pcs_set["codes"]],
                                                     dx["code"], dx.get("sex"))
                    if problem:
                        problems.append("%s: %s" % (code, problem))
                    cms |= set(drgs or ())
            if site != cms:
                problems.append("%s: site %s, CMS %s" % (code, sorted(site), sorted(cms)))
        self.assertEqual(problems, [])


if __name__ == "__main__":
    unittest.main()
