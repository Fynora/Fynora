#!/usr/bin/env python3
"""Tests for check-maven-cache-writer.py. Run: python3 scripts/test-check-maven-cache-writer.py

Stdlib unittest, offline, on synthetic workflow text. The case that matters most is the one that
happened: a job that runs only part of the Maven lifecycle was allowed to save the cache every
other job restores.
"""

import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check-maven-cache-writer.py"
_spec = importlib.util.spec_from_file_location("check_maven_cache_writer", SCRIPT)
cmc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cmc)

CI = ".github/workflows/ci.yml"


def java_step(cache="'maven'", read_only=None):
    lines = ["      - uses: actions/setup-java@v6",
             "        id: java",
             "        with:",
             "          java-version: '25'"]
    if cache is not None:
        lines.append(f"          cache: {cache}")
    if read_only is not None:
        lines.append(f"          cache-read-only: {read_only}")
    return "\n".join(lines) + "\n"


WARM = ("      - name: Complete the Maven cache\n"
        "        if: steps.java.outputs.cache-hit != 'true'\n"
        "        run: ./mvnw -B --no-transfer-progress -DskipTests verify\n")


def job(name, *steps):
    return f"  {name}:\n    runs-on: ubuntu-latest\n    steps:\n" + "".join(steps)


def workflow(*jobs):
    return "name: X\non:\n  push:\n    branches: [main]\njobs:\n" + "\n".join(jobs)


WRITER = job("backend", java_step(), WARM)
READER = job("reconciliation-benchmark", java_step(read_only="true"))


class OneWriter(unittest.TestCase):

    def test_one_writer_and_read_only_readers_passes(self):
        self.assertEqual(cmc.problems({CI: workflow(WRITER, READER)}), [])

    def test_the_real_case_a_partial_job_allowed_to_save(self):
        issues = cmc.problems({CI: workflow(WRITER, job("reconciliation-benchmark", java_step()))})
        self.assertEqual(len(issues), 1)
        self.assertIn("reconciliation-benchmark", issues[0])

    def test_a_job_in_another_workflow_must_be_read_only_even_if_named_backend(self):
        issues = cmc.problems({CI: workflow(WRITER),
                               ".github/workflows/nightly.yml": workflow(job("backend", java_step("maven")))})
        self.assertEqual(len(issues), 1)
        self.assertIn("nightly.yml", issues[0])

    def test_read_only_false_counts_as_a_writer(self):
        issues = cmc.problems({CI: workflow(WRITER, job("smoke", java_step(read_only="false")))})
        self.assertEqual(len(issues), 1)

    def test_a_step_without_a_maven_cache_is_ignored(self):
        self.assertEqual(cmc.problems({CI: workflow(WRITER, job("other", java_step(cache=None)))}), [])

    def test_read_only_on_a_neighbouring_step_does_not_count(self):
        two = job("smoke", java_step(), java_step(read_only="true"))
        self.assertEqual(len(cmc.problems({CI: workflow(WRITER, two)})), 1)


    def test_a_list_before_steps_does_not_merge_the_steps(self):
        with_services = ("  smoke:\n    services:\n      db:\n        ports:\n          - 5432:5432\n"
                         "    steps:\n" + java_step() + java_step(read_only="true"))
        found = cmc.maven_cache_steps(workflow(with_services))
        self.assertEqual([read_only for _, _, read_only in found], [False, True])


    def test_its_own_cache_dependency_path_means_a_key_nobody_saves(self):
        own_key = java_step(read_only="true") + "          cache-dependency-path: backend/pom.xml\n"
        issues = cmc.problems({CI: workflow(WRITER, job("maestro", own_key))})
        self.assertEqual(len(issues), 1)
        self.assertIn("cache-dependency-path", issues[0])


class Writer(unittest.TestCase):

    def test_missing_writer_fails(self):
        issues = cmc.problems({CI: workflow(READER)})
        self.assertEqual(len(issues), 1)
        self.assertIn("nothing would ever save", issues[0])

    def test_writer_made_read_only_fails(self):
        issues = cmc.problems({CI: workflow(job("backend", java_step(read_only="true"), WARM), READER)})
        self.assertTrue(any("nothing would ever save" in i for i in issues))

    def test_writer_without_the_full_lifecycle_step_fails(self):
        issues = cmc.problems({CI: workflow(job("backend", java_step()), READER)})
        self.assertEqual(len(issues), 1)
        self.assertIn("-DskipTests verify", issues[0])

    def test_a_commented_out_full_lifecycle_step_does_not_count(self):
        commented = "      # run: ./mvnw -B -DskipTests verify\n"
        self.assertEqual(len(cmc.problems({CI: workflow(job("backend", java_step(), commented))})), 1)


class RepositoryFiles(unittest.TestCase):

    def test_the_real_workflows_parse(self):
        # Shape only: whether they comply is the check's job, not this test's.
        steps = [s for p in cmc.WORKFLOWS.glob("*.yml") for s in cmc.maven_cache_steps(p.read_text())]
        self.assertGreater(len(steps), 1)


if __name__ == "__main__":
    unittest.main()
