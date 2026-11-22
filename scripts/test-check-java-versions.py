#!/usr/bin/env python3
"""Tests for check-java-versions.py. Run: python3 scripts/test-check-java-versions.py

Stdlib unittest, offline, on synthetic file text. The case that matters most is the one that
happened (audit I-01): the Dockerfile's build stage moved to a newer JDK while everything else
stayed put. The rest check that the parser finds every form it has to, and that a file it cannot
read fails instead of passing.
"""

import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check-java-versions.py"
_spec = importlib.util.spec_from_file_location("check_java_versions", SCRIPT)
cjv = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cjv)

POM = "<properties>\n  <java.version>25</java.version>\n</properties>\n"
DIGEST = "@sha256:" + "0" * 64


def dockerfile(build=25, runtime=25):
    return (f"# comment mentioning FROM in prose\n"
            f"FROM maven:3.9-eclipse-temurin-{build}{DIGEST} AS build\n"
            "RUN mvn package\n\n"
            f"FROM eclipse-temurin:{runtime}-jre-alpine{DIGEST}\n"
            "COPY --from=build /app/target/app.jar app.jar\n")


SCALAR = "      - uses: actions/setup-java@v6\n        with:\n          java-version: '25'\n"
UNQUOTED = "      - uses: actions/setup-java@v6\n        with:\n          java-version: 25\n"
BLOCK = ("      - uses: actions/setup-java@v6\n        with:\n          distribution: temurin\n"
         "          java-version: |\n            25\n            21\n          cache: maven\n")


class Agreement(unittest.TestCase):

    def test_everything_on_one_release_passes(self):
        self.assertEqual(cjv.problems(POM, dockerfile(), {"ci.yml": SCALAR, "m.yml": BLOCK}), [])

    def test_the_i01_case_build_stage_moved_alone(self):
        issues = cjv.problems(POM, dockerfile(build=26), {"ci.yml": SCALAR})
        self.assertEqual(len(issues), 1)
        self.assertIn("build stage uses JDK 26", issues[0])

    def test_runtime_stage_moved_alone(self):
        issues = cjv.problems(POM, dockerfile(runtime=26), {"ci.yml": SCALAR})
        self.assertEqual(len(issues), 1)
        self.assertIn("runtime stage uses JRE 26", issues[0])

    def test_pom_moved_alone_flags_both_stages_and_ci(self):
        issues = cjv.problems(POM.replace("25", "26"), dockerfile(), {"ci.yml": SCALAR})
        self.assertEqual(len(issues), 3)

    def test_ci_on_another_release(self):
        issues = cjv.problems(POM, dockerfile(), {"ci.yml": SCALAR.replace("25", "26")})
        self.assertEqual(len(issues), 1)
        self.assertIn("ci.yml:3", issues[0])

    def test_extra_release_in_a_block_is_allowed_but_the_backend_one_is_required(self):
        self.assertEqual(cjv.problems(POM, dockerfile(), {"m.yml": BLOCK}), [])
        without = BLOCK.replace("            25\n", "")
        self.assertEqual(len(cjv.problems(POM, dockerfile(), {"m.yml": without})), 1)


class Parsing(unittest.TestCase):

    def test_scalar_unquoted_and_block_forms(self):
        self.assertEqual(cjv.workflow_java_versions(SCALAR), [(3, ["25"])])
        self.assertEqual(cjv.workflow_java_versions(UNQUOTED), [(3, ["25"])])
        self.assertEqual(cjv.workflow_java_versions(BLOCK), [(4, ["25", "21"])])

    def test_no_java_version_anywhere_fails(self):
        issues = cjv.problems(POM, dockerfile(), {"ci.yml": "jobs: {}\n"})
        self.assertEqual(len(issues), 1)
        self.assertIn("checking nothing", issues[0])

    def test_unreadable_pom_raises(self):
        with self.assertRaises(ValueError):
            cjv.pom_release("<properties></properties>")
        with self.assertRaises(ValueError):
            cjv.pom_release(POM + POM)

    def test_unexpected_dockerfile_shape_raises(self):
        with self.assertRaises(ValueError):  # a third stage
            cjv.dockerfile_releases(dockerfile() + "FROM alpine:3.20\n")
        with self.assertRaises(ValueError):  # build stage not from the maven image
            cjv.dockerfile_releases(dockerfile().replace("maven:3.9-eclipse-temurin-25", "gradle:8-jdk25"))
        with self.assertRaises(ValueError):  # runtime is a JDK, not a JRE
            cjv.dockerfile_releases(dockerfile().replace("25-jre-alpine", "25-jdk-alpine"))


class RepositoryFiles(unittest.TestCase):

    def test_the_real_files_parse(self):
        # Shape only: whether they agree is the check's job, not this test's.
        cjv.pom_release(cjv.POM.read_text())
        cjv.dockerfile_releases(cjv.DOCKERFILE.read_text())
        steps = [s for p in cjv.WORKFLOWS.glob("*.yml") for s in cjv.workflow_java_versions(p.read_text())]
        self.assertGreater(len(steps), 0)


if __name__ == "__main__":
    unittest.main()
