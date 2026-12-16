# CMS's official MS-DRG grouper, as a standing check

`build.py` fails unless every PCS set x principal diagnosis the crosswalk groups gives the same DRGs as CMS's own
MS-DRG v44 grouper. CMS's grouper is Java, so it is not run by the build. It is run here, by hand, and its answers
are committed to `data/crosswalk/cms-grouper.json` (PCS and ICD-10-CM codes and DRG numbers only; no CPT text).
The build then compares against that file with the standard library alone.

Run it:
- each October, when the grouper version changes. The fixture records the MS-DRG definitions it was run for
  (`source`, the `sources.json` id, e.g. `msdrg-v44`, and `source_sha256`, its pinned hash); the build fails once
  the pinned definitions move on, a re-post under the same id included;
- after any change to a mapping, an adjudication or `group.py` that adds a combination. The build names any
  combination missing from the fixture and stops.

```bash
export CMS_GROUPER_HOME=~/.local/share/cms-grouper-v44   # see Setup
python3 pipeline/crosswalk/cms_grouper/run.py            # regroup every combination, rewrite the fixture
python3 pipeline/crosswalk/build.py                      # compare
```

`run.py` groups each combination 8 ways: female and male, each with no secondary diagnosis, a CC (E871), and two
MCCs (J9601 and R6521); age 75, discharged home, every diagnosis present on admission. A combination's answer
is the set of DRGs those runs reach (998 and 999 dropped). The build compares that set with the family the
crosswalk's grouper returns: equal, or the check fails. A diagnosis CMS assigns by sex is compared for the sex the
mapping names; any other combination must group the same for both sexes.

## Setup (once per machine, outside the repository)

`CMS_GROUPER_HOME` holds `jdk/` (a Java 17 JDK: `jdk/bin/java` and `jdk/bin/javac`) and `lib/` (the jars):

- CMS "MS-DRG and MCE Version 44 Java Source Code and Reference" (cms.gov, MS-DRG Classifications and Software):
  `msdrg-core-44.0.0.3.jar`, `msdrg-model-v2-2.12.2.jar`, `msdrg-binary-access-1.6.4.jar`.
- `gfc-base-api` 3.4.9, built from source (Solventum's GFC-Grouper-Foundation-Classes on GitHub): it is not on
  Maven Central. Compile its `src/main/java` against protobuf-java into `gfc-base-api.jar`.
- From Maven Central: `protobuf-java-3.25.5.jar`, `slf4j-api-1.7.36.jar`.

A Temurin 17 JDK unpacked into `jdk/` works; no system install is needed.
