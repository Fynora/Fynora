#!/usr/bin/env python3
"""Fails when a file the web and phone apps share is not the same in both.

There is no shared package between frontend and mobile, so these rule files exist twice. They decide
what a customer is told about their money and statements: which balances are not known, which days no
statement covers, how a list of payments is filtered and named, and what a delete will do. A fix made in one copy only would have the two apps say
different things about the same account, and each app's own tests would still pass.

To change a shared file, change it in one app and copy it to the other. Add a file here only when it
has no screen code and compiles unchanged in both.

Run with --self-test to check the comparison without touching the repo.
"""
import sys
from itertools import zip_longest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "frontend/src/lib"
MOBILE = ROOT / "mobile/src/lib"
SHARED = [
    "accountForm.ts", "accountMonths.ts", "accountWords.ts", "amountOwed.ts", "calendar.ts",
    "cardInstalment.ts", "ledgerRow.ts", "ledgerView.ts", "ledgerWords.ts", "readPayment.ts",
    "rupees.ts", "statementName.ts", "statementReach.ts", "statementRows.ts", "statementTimeline.ts",
    "suggestCategoryLook.ts", "summaryBars.ts",
]


def first_difference(web, mobile):
    """The first line that differs, as (number, web line, mobile line), or None. A missing line is None."""
    pairs = zip_longest(web.splitlines(keepends=True), mobile.splitlines(keepends=True))
    for number, (a, b) in enumerate(pairs, start=1):
        if a != b:
            return number, a, b
    return None


def self_test():
    assert first_difference("a\nb\n", "a\nb\n") is None
    assert first_difference("a\nb\n", "a\nc\n") == (2, "b\n", "c\n")
    assert first_difference("a\n", "a\nb\n") == (2, None, "b\n")
    assert first_difference("a\n", "a") == (1, "a\n", "a")
    print("self-test OK")
    return 0


def read(path):
    # Bytes, not read_text(), which would hide a CRLF difference.
    return path.read_bytes().decode("utf-8")


def main():
    if "--self-test" in sys.argv:
        return self_test()

    failures = []
    for name in SHARED:
        missing = [str(d.relative_to(ROOT) / name) for d in (WEB, MOBILE) if not (d / name).is_file()]
        if missing:
            failures.append(f"{name}: not found at {' or '.join(missing)}. If it moved, update {Path(__file__).name}")
            continue
        found = first_difference(read(WEB / name), read(MOBILE / name))
        if found:
            number, web, mobile = found
            failures.append(
                f"{name} differs between the web and phone apps, first at line {number}.\n"
                f"  frontend: {web!r}\n  mobile:   {mobile!r}\n"
                "  make the change in one app, then copy the file to the other"
            )

    for f in failures:
        print(f"FAIL: {f}", file=sys.stderr)
    if failures:
        return 1
    print(f"shared client files are the same in both apps ({len(SHARED)} files)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
