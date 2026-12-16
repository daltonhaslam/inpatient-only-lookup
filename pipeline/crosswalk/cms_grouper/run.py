#!/usr/bin/env python3
"""Run CMS's official MS-DRG grouper over every crosswalk combination and rewrite the fixture.

python3 pipeline/crosswalk/cms_grouper/run.py      (needs CMS_GROUPER_HOME; see README.md)

Writes data/crosswalk/cms-grouper.json: {"grouper", "source", "source_sha256", "run", "results": {key: {"F": [drg...],
"M": [drg...]}}}, key as compare.key(). Needs the pipeline's own Python packages (openpyxl), as build.py does.
"""
import datetime
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))

import fetch                                 # noqa: E402
from crosswalk import build, checks          # noqa: E402
from crosswalk.cms_grouper import compare     # noqa: E402

GROUPER = "CMS MS-DRG v44 Java grouper (msdrg-core-44.0.0.3)"
SEXES = {"FEMALE": "F", "MALE": "M"}


def combinations():
    """{key: (pcs codes, dx)} for every PCS set x principal diagnosis of the final mappings."""
    inputs = build.load_inputs()
    finals = checks.final_mappings(checks.Report(), inputs, allow_missing=True)
    return {compare.key(entry["codes"], dx["code"]): (entry["codes"], dx["code"])
            for _, dx, entry, _ in checks.combinations(finals, inputs.ref)}


def run_grouper(home, combos):
    """{key: {"F": [...], "M": [...]}} from RunGrouper.java over combos."""
    java, javac = home / "jdk" / "bin" / "java", home / "jdk" / "bin" / "javac"
    jars = sorted(str(p) for p in (home / "lib").glob("*.jar") if not p.name.endswith("-sources.jar"))
    if not (java.exists() and javac.exists() and jars):
        sys.exit("CMS_GROUPER_HOME %s needs jdk/bin/java, jdk/bin/javac and lib/*.jar (see README.md)" % home)
    classpath = os.pathsep.join(jars)
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([str(javac), "-d", tmp, "-cp", classpath, str(HERE / "RunGrouper.java")], check=True)
        rows = "".join("%s\t%s\t%s\n" % (k, ",".join(codes), dx) for k, (codes, dx) in sorted(combos.items()))
        out = subprocess.run([str(java), "-cp", os.pathsep.join([tmp, classpath]), "RunGrouper"],
                             input=rows, stdout=subprocess.PIPE, text=True, check=True).stdout
    results = {k: {"F": set(), "M": set()} for k in combos}
    for line in out.splitlines():
        k, sex, probe, drg, _mdc, grc = line.split("\t")
        if grc != "OK":
            sys.exit("CMS's grouper returned %s for %s (%s, %s)" % (grc, k, sex, probe))
        if drg not in ("998", "999"):
            results[k][SEXES[sex]].add(drg)
    return {k: {sex: sorted(drgs) for sex, drgs in found.items()} for k, found in results.items()}


def main():
    home = os.environ.get("CMS_GROUPER_HOME")
    if not home:
        sys.exit("set CMS_GROUPER_HOME (see pipeline/crosswalk/cms_grouper/README.md)")
    combos = combinations()
    doc = {"grouper": GROUPER, **compare.pin(), "run": datetime.date.today().isoformat(),
           "results": run_grouper(Path(home).expanduser(), combos)}
    fetch.write_json(compare.FIXTURE, doc, indent=0, sort_keys=True)
    print("Grouped %d combinations; wrote %s" % (len(combos), compare.FIXTURE))


if __name__ == "__main__":
    main()
