#!/usr/bin/env python3
"""Fails when a workflow uses a GitHub Action by tag or branch instead of by exact commit.

WHY THIS EXISTS (security finding FYN-10)
-----------------------------------------
A tag such as `v7` can be moved to different code by whoever controls the action's repository, and
the next run here would execute it. A 40-character commit hash cannot be moved. Every `uses:` line
was pinned to a commit on 2026-12-12; without this check, the next workflow step copied from an
action's README would bring a tag back and nothing would notice.

WHAT IT CHECKS
--------------
Every `uses:` in .github (any .yml or .yaml file) must look like

    uses: owner/repo@<40 hex characters> # v1.2.3

The version comment is required because it is what people read, and Dependabot's github-actions
updates rewrite it together with the hash. An action inside this repository (`./...`) needs no pin:
it is already fixed by the commit being tested. A `docker://` image needs an `@sha256:` digest.

It does NOT check that the hash really is the version the comment names: that needs the network,
and this job's checks run offline. When reviewing a pin, compare the two with
`gh api repos/<owner>/<repo>/commits/<version> --jq .sha`.

Text parsing on purpose, not a YAML library: repo-hygiene installs nothing. Any `uses:` key written
in a form this cannot read (quoted, or inside braces) is a failure, not a pass.
"""

import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
GITHUB = REPO_ROOT / ".github"

USES_KEY = re.compile(r"""(?:^|[\s{,'"-])uses['"]?\s*:(?:\s|$)""")
USES_LINE = re.compile(r"^\s*(?:-\s+)?uses:\s+(\S.*?)\s*$")
PINNED = re.compile(r"^[\w.-]+/[\w.-]+(?:/[\w./-]+)?@[0-9a-f]{40} +# v\d+\.\d+\.\d+$")
LOCAL = re.compile(r"^\./[^\s@]+(?:\s+#.*)?$")
IMAGE = re.compile(r"^docker://\S+@sha256:[0-9a-f]{64}(?:\s+#.*)?$")


def problems(files):
    """files: {name: text}. Returns (number of `uses:` found, list of problems)."""
    seen, issues = 0, []
    for name, text in sorted(files.items()):
        for number, line in enumerate(text.splitlines(), 1):
            if line.lstrip().startswith("#") or not USES_KEY.search(line):
                continue
            seen += 1
            m = USES_LINE.match(line)
            value = m.group(1) if m else ""
            if not (PINNED.match(value) or LOCAL.match(value) or IMAGE.match(value)):
                issues.append(f"{name}:{number} {line.strip()}")
    if seen == 0:
        issues.append("no `uses:` found in .github; the check would be checking nothing")
    return seen, issues


def main():
    files = {str(p.relative_to(REPO_ROOT)): p.read_text(encoding="utf-8")
             for p in GITHUB.rglob("*") if p.suffix in (".yml", ".yaml")}
    seen, issues = problems(files)
    if issues:
        print("GitHub Actions not pinned to an exact commit:", file=sys.stderr)
        for issue in issues:
            print(f"  {issue}", file=sys.stderr)
        print("\n  Write it as `uses: owner/repo@<40-character commit> # v1.2.3`. Find the commit with\n"
              "  `gh api repos/<owner>/<repo>/commits/<version> --jq .sha`.", file=sys.stderr)
        return 1
    print(f"All {seen} `uses:` lines are pinned to an exact commit.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
