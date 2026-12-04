#!/usr/bin/env python3
"""Fails when more than one CI job can save the shared Maven cache, or none can save a full one.

WHY THIS EXISTS
---------------
Every `actions/setup-java` step with `cache: maven` computes the same cache key (a hash of pom.xml
and the Maven wrapper files). GitHub caches are never overwritten: the first job to save a key wins,
and every later run that hits it saves nothing. So after a pom.xml change the quickest job decided
what the cache held until the next pom.xml change.

That was the Reconciliation benchmark (`mvn test` on a few classes, about 70s). Its cache had no
maven-jar-plugin, no failsafe and none of what `package` or `verify` need, so every other job
downloaded those from Maven Central on every run. On 2026-12-01 and 2026-12-03 Central answered
HTTP 429 and the integration shards on main failed.

WHAT IT CHECKS
--------------
No `cache: maven` step may set `cache-dependency-path`: that changes the key, to one the writer
never saves.

Exactly one job may save: `backend` in ci.yml, and it must keep the step that runs
`./mvnw ... -DskipTests verify` so that what it saves covers the whole lifecycle. Every other
`cache: maven` step, in any workflow, must set `cache-read-only: true`.

THE FALLBACK RESTORE
--------------------
setup-java restores an exact key match only, with no restore keys (a deliberate upstream choice).
So after any pom.xml change, every Dependabot bump included, every job started with an empty
repository and fetched every dependency from Maven Central at once. On 2026-12-04 Central answered
429 to the end-to-end smoke job of a Dependabot bump that way.

So every read-only step must carry an `id`, and its job must follow it with an
`actions/cache/restore` step that runs only on a miss (`if: steps.<id>.outputs.cache-hit != 'true'`)
and falls back to the newest older Maven cache by prefix. Two details are load-bearing:

- `path: /home/runner/.m2/repository`, spelled exactly so. A cache is only found when the restoring
  step names the same paths as the step that saved it (the paths are hashed into the cache's
  version), and setup-java saves the absolute path. `~/.m2/repository` hashes differently and
  would never find anything. Measured against the version GitHub reports for a saved cache.
- `restore-keys: setup-java-${{ runner.os }}-x64-maven-`, the prefix of setup-java's own key.

The writer must NOT have this fallback. What it saves would then carry every jar a past pom.xml
used, and the cache would only grow. It keeps fetching its own complete, current set. And no step
may save the Maven repository through actions/cache: that would be a second writer by another door.

THE IMAGE BUILD
---------------
backend/Dockerfile's build stage fetched every dependency from Central (about 2,900 files) on every
image build, with no cache at all; on 2026-12-04 that answered 429 too. ci.yml's backend-image job
now caches the build stage's layers. Any `docker build` that imports or exports a layer cache must
build `--target build` only: the runtime stage runs `apk add --upgrade`, and from a cache it would
freeze at the packages the cache saw, which the image job and the nightly scan exist to catch.

Text parsing on purpose, not a YAML library: repo-hygiene installs nothing. Finding no writer is a
failure, not a pass.
"""

import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = REPO_ROOT / ".github" / "workflows"
WRITER_FILE = ".github/workflows/ci.yml"
WRITER_JOB = "backend"

JOB = re.compile(r"^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$")
STEP = re.compile(r"^(\s*)- ")
SETUP_JAVA = re.compile(r"uses:\s*actions/setup-java@")
MAVEN_CACHE = re.compile(r"""^\s*cache:\s*['"]?maven['"]?\s*(?:#.*)?$""", re.M)
READ_ONLY = re.compile(r"""^\s*cache-read-only:\s*['"]?true['"]?\s*(?:#.*)?$""", re.M)
OWN_KEY = re.compile(r"^\s*cache-dependency-path:", re.M)
FULL_LIFECYCLE = re.compile(r"\./mvnw\b[^\n]*-DskipTests\s+verify\b")
STEP_ID = re.compile(r"""^        id:\s*['"]?([A-Za-z0-9_-]+)['"]?\s*(?:#.*)?$""", re.M)
M2 = re.compile(r"\.m2/repository")
CACHE_RESTORE = re.compile(r"uses:\s*actions/cache/restore@")
CACHE_SAVING = re.compile(r"uses:\s*actions/cache(?:/save)?@")
FALLBACK_PATH = re.compile(r"""^\s*path:\s*['"]?/home/runner/\.m2/repository['"]?\s*$""", re.M)
FALLBACK_PREFIX = re.compile(
    r"""^\s*restore-keys:\s*['"]?setup-java-\$\{\{\s*runner\.os\s*\}\}-x64-maven-['"]?\s*$""", re.M)


def jobs(text):
    """{job name: [(line number, line), ...]} for the `jobs:` block, comment lines dropped."""
    found, current, inside = {}, None, False
    for number, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("#"):
            continue
        if re.match(r"^\S", line):
            inside, current = line.startswith("jobs:"), None
            continue
        if not inside:
            continue
        m = JOB.match(line)
        if m:
            current = m.group(1)
            found[current] = []
        elif current:
            found[current].append((number, line))
    return found


def steps(job_lines):
    """[(first line number, step text), ...] for the list under `steps:`. Lists before it (a
    service's ports, a matrix) sit at other indents and would otherwise set the step indent."""
    out, indent, inside = [], None, False
    for number, line in job_lines:
        if re.match(r"^    steps:\s*$", line):
            inside = True
            continue
        if not inside:
            continue
        m = STEP.match(line)
        if m and (indent is None or len(m.group(1)) == indent):
            indent = len(m.group(1))
            out.append((number, [line]))
        elif out:
            out[-1][1].append(line)
    return [(number, "\n".join(lines)) for number, lines in out]


def _maven_cache_step_texts(text):
    return [(name, number, step)
            for name, lines in jobs(text).items()
            for number, step in steps(lines)
            if SETUP_JAVA.search(step) and MAVEN_CACHE.search(step)]


def maven_cache_steps(text):
    """[(job, line number, read_only), ...] for every setup-java step that caches Maven."""
    return [(name, number, bool(READ_ONLY.search(step)))
            for name, number, step in _maven_cache_step_texts(text)]


def own_key_steps(text):
    """[(job, line number), ...] for Maven-caching steps that change what the key is made from."""
    return [(name, number) for name, number, step in _maven_cache_step_texts(text)
            if OWN_KEY.search(step)]


def fallback_problems(path, text):
    """Problems with the fallback restore: missing after a reader, present in the writer, wrongly
    spelled, or the Maven repository saved through actions/cache."""
    issues = []
    for name, lines in jobs(text).items():
        job_steps = steps(lines)
        is_writer = path == WRITER_FILE and name == WRITER_JOB
        restores = [(n, s) for n, s in job_steps if CACHE_RESTORE.search(s) and M2.search(s)]
        for number, step in job_steps:
            if CACHE_SAVING.search(step) and not CACHE_RESTORE.search(step) and M2.search(step):
                issues.append(f"{path}:{number} job `{name}` saves the Maven repository through "
                              "actions/cache, a second writer; only ci.yml `backend` saves it")
        for number, step in restores:
            if is_writer:
                issues.append(f"{path}:{number} job `{name}` is the writer and must not restore an older "
                              "Maven cache: what it saves would keep every past pom.xml's jars")
            elif not (FALLBACK_PATH.search(step) and FALLBACK_PREFIX.search(step)):
                issues.append(f"{path}:{number} job `{name}` restores the Maven cache with another path "
                              "or prefix; use `path: /home/runner/.m2/repository` and "
                              "`restore-keys: setup-java-${{ runner.os }}-x64-maven-`")
        if is_writer:
            continue
        for number, step in job_steps:
            if not (SETUP_JAVA.search(step) and MAVEN_CACHE.search(step) and READ_ONLY.search(step)):
                continue
            m = STEP_ID.search(step)
            if not m:
                issues.append(f"{path}:{number} job `{name}` reads the Maven cache with no step `id`, so "
                              "nothing can fall back when pom.xml changed; add `id:` and the fallback")
                continue
            guard = re.compile(r"""^\s*if:\s*['"]?\$?\{?\{?\s*steps\.%s\.outputs\.cache-hit\s*!=\s*'true'"""
                               % re.escape(m.group(1)), re.M)
            if not any(guard.search(s) and n > number for n, s in restores):
                issues.append(f"{path}:{number} job `{name}` has no fallback restore after its setup-java "
                              f"step (`if: steps.{m.group(1)}.outputs.cache-hit != 'true'`), so a pom.xml "
                              "change sends it to Maven Central for everything")
    return issues


IMAGE_BUILD = re.compile(r"\bdocker\s+(?:buildx\s+)?build\b")
IMAGE_CACHE = re.compile(r"--cache-(?:from|to)\b")
BUILD_STAGE_ONLY = re.compile(r"--target[\s=]+build\b")


def image_cache_problems(path, text):
    """A Docker build that imports or exports a layer cache must build the `build` stage only. The
    runtime stage runs `apk add --upgrade`; from a cache it would freeze at old packages, which is
    exactly what the image job and the nightly scan exist to catch."""
    issues = []
    for number, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("#"):
            continue
        if IMAGE_BUILD.search(line) and IMAGE_CACHE.search(line) and not BUILD_STAGE_ONLY.search(line):
            issues.append(f"{path}:{number} a Docker build uses a layer cache without `--target build`; "
                          "the runtime stage must always build fresh")
    return issues


def problems(workflows):
    """workflows: {repo-relative path: text}. Returns problems; empty means exactly one full writer."""
    issues = []
    writer_found = False
    for path, text in sorted(workflows.items()):
        issues.extend(fallback_problems(path, text))
        issues.extend(image_cache_problems(path, text))
        for name, number, read_only in maven_cache_steps(text):
            if path == WRITER_FILE and name == WRITER_JOB:
                writer_found = writer_found or not read_only
            elif not read_only:
                issues.append(f"{path}:{number} job `{name}` can save the shared Maven cache; "
                              "add `cache-read-only: true`")
        for name, number in own_key_steps(text):
            issues.append(f"{path}:{number} job `{name}` sets `cache-dependency-path`, which gives it "
                          "a cache key the writer never saves; remove it")
    if not writer_found:
        issues.append(f"{WRITER_FILE} job `{WRITER_JOB}` has no `cache: maven` step that can save, "
                      "so nothing would ever save the Maven cache")
    elif not any(FULL_LIFECYCLE.search(line) for _, line in jobs(workflows[WRITER_FILE])[WRITER_JOB]):
        issues.append(f"{WRITER_FILE} job `{WRITER_JOB}` saves the Maven cache but no longer runs "
                      "`./mvnw ... -DskipTests verify`, so the cache would lack the plugins other jobs need")
    return issues


def main():
    workflows = {f".github/workflows/{p.name}": p.read_text() for p in sorted(WORKFLOWS.glob("*.yml"))}
    issues = problems(workflows)
    if issues:
        print("Maven cache rules broken (.github/workflows):", file=sys.stderr)
        for issue in issues:
            print(f"  {issue}", file=sys.stderr)
        print("\n  Why: see the docstring of scripts/check-maven-cache-writer.py.", file=sys.stderr)
        return 1
    count = sum(len(maven_cache_steps(t)) for t in workflows.values())
    print(f"Maven cache: one writer (ci.yml `{WRITER_JOB}`), {count - 1} read-only step(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
