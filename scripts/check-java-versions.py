#!/usr/bin/env python3
"""Fails when the places that name the backend's Java release disagree.

WHY THIS EXISTS (audit I-01, 2026-11-22)
----------------------------------------
The backend's Java release is written down in several places that nothing tied together:

  * backend/pom.xml `java.version`, which Spring Boot's parent turns into maven.compiler.release;
  * backend/Dockerfile's build stage (`maven:...-eclipse-temurin-N`), the JDK that compiles the jar
    production runs;
  * backend/Dockerfile's runtime stage (`eclipse-temurin:N-jre...`), the JRE production runs on;
  * every `actions/setup-java` step in .github/workflows, the JDK CI compiles and tests with.

On 2026-10-23 Dependabot's PR #2069 moved the build stage from temurin-25 to temurin-26 (it reads the
suffix of that tag as a version) and left the rest on 25. The jar kept working, because the compiler
was still told to target 25, but production became the only build made by a JDK that CI never runs,
and the next bump would have merged the same way. This check makes that a failing PR instead.

WHAT IT CHECKS
--------------
pom.xml, the build stage and the runtime stage must name the same release. Every setup-java step
must include it. A step may install other releases as well: maestro-nightly also installs 21,
because the Android Gradle build needs it.

Text parsing on purpose, not a YAML library: repo-hygiene installs nothing, and every value read
here sits on a predictable line. Anything it cannot find is a failure, not a pass. A check that
silently matched nothing would look exactly like a clean one.
"""

import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
POM = REPO_ROOT / "backend" / "pom.xml"
DOCKERFILE = REPO_ROOT / "backend" / "Dockerfile"
WORKFLOWS = REPO_ROOT / ".github" / "workflows"

POM_VERSION = re.compile(r"<java\.version>\s*(\d+)\s*</java\.version>")
BUILD_STAGE = re.compile(r"^FROM\s+maven:\S*?eclipse-temurin-(\d+)\S*\s+AS\s+build\b", re.I | re.M)
RUNTIME_STAGE = re.compile(r"^FROM\s+eclipse-temurin:(\d+)-jre\S*\s*$", re.I | re.M)
FROM_LINE = re.compile(r"^FROM\s", re.I | re.M)
JAVA_VERSION_KEY = re.compile(r"^(\s*)java-version:\s*(.*?)\s*(?:#.*)?$")


def pom_release(text):
    found = POM_VERSION.findall(text)
    if len(found) != 1:
        raise ValueError(f"expected exactly one <java.version> in pom.xml, found {len(found)}")
    return int(found[0])


def dockerfile_releases(text):
    """(build JDK, runtime JRE). Exactly two FROM lines, each of the expected shape."""
    froms = FROM_LINE.findall(text)
    build = BUILD_STAGE.findall(text)
    runtime = RUNTIME_STAGE.findall(text)
    if len(froms) != 2 or len(build) != 1 or len(runtime) != 1:
        raise ValueError(
            "expected two FROM lines in backend/Dockerfile, a `maven:...-eclipse-temurin-N ... AS build` "
            f"and an `eclipse-temurin:N-jre...`; found {len(froms)} FROM line(s), {len(build)} build "
            f"stage(s) and {len(runtime)} runtime stage(s) of that shape")
    return int(build[0]), int(runtime[0])


def workflow_java_versions(text):
    """Every setup-java `java-version`, as a list of the releases it installs. Handles the scalar
    form (`java-version: '25'`) and the block form (`java-version: |` then one release per line)."""
    lines = text.splitlines()
    steps = []
    for i, line in enumerate(lines):
        m = JAVA_VERSION_KEY.match(line)
        if not m:
            continue
        indent, value = len(m.group(1)), m.group(2)
        if value in ("|", "|-", ">", ">-"):
            releases = []
            for nxt in lines[i + 1:]:
                if not nxt.strip():
                    continue
                if len(nxt) - len(nxt.lstrip()) <= indent:
                    break
                releases.append(nxt.strip())
        else:
            releases = [value.strip("'\"")]
        steps.append((i + 1, releases))
    return steps


def problems(pom_text, dockerfile_text, workflows):
    """workflows: {name: text}. Returns a list of human-readable problems; empty means agreement."""
    issues = []
    release = pom_release(pom_text)
    build, runtime = dockerfile_releases(dockerfile_text)
    if build != release:
        issues.append(f"backend/Dockerfile build stage uses JDK {build}; pom.xml java.version is {release}")
    if runtime != release:
        issues.append(f"backend/Dockerfile runtime stage uses JRE {runtime}; pom.xml java.version is {release}")
    steps_seen = 0
    for name, text in sorted(workflows.items()):
        for line_no, releases in workflow_java_versions(text):
            steps_seen += 1
            if str(release) not in releases:
                issues.append(f"{name}:{line_no} java-version {releases} does not include {release}, "
                              "pom.xml's java.version")
    if steps_seen == 0:
        issues.append("no `java-version:` found in any workflow; the check would be checking nothing")
    return issues


def main():
    workflows = {f".github/workflows/{p.name}": p.read_text() for p in sorted(WORKFLOWS.glob("*.yml"))}
    try:
        issues = problems(POM.read_text(), DOCKERFILE.read_text(), workflows)
    except ValueError as e:
        issues = [str(e)]
    if issues:
        print("Java release mismatch (backend/pom.xml, backend/Dockerfile, .github/workflows):", file=sys.stderr)
        for issue in issues:
            print(f"  {issue}", file=sys.stderr)
        print("\n  Move them together, on purpose. If this is a Dependabot PR that bumps only the\n"
              "  Dockerfile, close it: see the comment above the FROM lines in backend/Dockerfile.",
              file=sys.stderr)
        return 1
    release = pom_release(POM.read_text())
    count = sum(len(workflow_java_versions(t)) for t in workflows.values())
    print(f"Java {release} everywhere: pom.xml, Dockerfile build and runtime stages, "
          f"{count} setup-java step(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
