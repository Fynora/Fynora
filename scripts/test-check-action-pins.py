#!/usr/bin/env python3
"""Tests for check-action-pins.py. Run: python3 scripts/test-check-action-pins.py

Stdlib unittest, offline, on synthetic workflow text.
"""

import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check-action-pins.py"
_spec = importlib.util.spec_from_file_location("check_action_pins", SCRIPT)
cap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cap)

SHA = "a" * 40
GOOD = f"      - uses: actions/checkout@{SHA} # v7.0.1\n"


def flagged(text):
    """Problems for `text` beside one good line, so the nothing-found rule stays out of the way."""
    return cap.problems({"w.yml": GOOD + text})[1]


class Pins(unittest.TestCase):

    def test_accepted_forms(self):
        for line in (
                GOOD,
                f"        uses: github/codeql-action/init@{SHA} # v4.39.5\n",
                f"    uses: owner/repo/.github/workflows/build.yml@{SHA} # v1.0.0\n",
                "      - uses: ./.github/actions/setup\n",
                f"      - uses: docker://alpine@sha256:{'0' * 64}\n"):
            self.assertEqual(flagged(line), [], line)

    def test_rejected_forms(self):
        for line in (
                "      - uses: actions/checkout@v7\n",
                "      - uses: actions/checkout@v7.0.1\n",
                "      - uses: actions/checkout@main\n",
                "      - uses: actions/checkout\n",
                "      - uses: actions/checkout@aaaaaaa # v7.0.1\n",
                f"      - uses: actions/checkout@{SHA}\n",
                f"      - uses: actions/checkout@{SHA} # v7\n",
                f"      - uses: actions/checkout@{SHA}a # v7.0.1\n",
                "      - uses: docker://alpine:3\n",
                "      - uses:\n"):
            self.assertEqual(len(flagged(line)), 1, line)

    def test_forms_it_cannot_read_fail_instead_of_passing(self):
        for line in (
                "      - { uses: actions/checkout@v7 }\n",
                "      - {name: x, uses: actions/checkout@v7}\n",
                "      - 'uses': actions/checkout@v7\n",
                '      - "uses": actions/checkout@v7\n',
                "      - uses : actions/checkout@v7\n"):
            self.assertEqual(len(flagged(line)), 1, line)

    def test_comments_and_other_keys_are_ignored(self):
        self.assertEqual(flagged("      # - uses: actions/checkout@v7\n      statuses: read\n"), [])

    def test_names_the_file_and_line(self):
        self.assertIn("w.yml:2 ", flagged("      - uses: actions/checkout@v7\n")[0])

    def test_finding_nothing_is_a_failure(self):
        self.assertEqual(len(cap.problems({"w.yml": "on: push\n"})[1]), 1)
        self.assertEqual(len(cap.problems({})[1]), 1)


if __name__ == "__main__":
    unittest.main()
