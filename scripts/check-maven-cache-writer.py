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


def problems(workflows):
    """workflows: {repo-relative path: text}. Returns problems; empty means exactly one full writer."""
    issues = []
    writer_found = False
    for path, text in sorted(workflows.items()):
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
        print("Shared Maven cache must have exactly one writer (.github/workflows):", file=sys.stderr)
        for issue in issues:
            print(f"  {issue}", file=sys.stderr)
        print("\n  Why: see the docstring of scripts/check-maven-cache-writer.py.", file=sys.stderr)
        return 1
    count = sum(len(maven_cache_steps(t)) for t in workflows.values())
    print(f"Maven cache: one writer (ci.yml `{WRITER_JOB}`), {count - 1} read-only step(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
