#!/usr/bin/env python3
"""Tests for the backend (Maven + OSV) half of check-dependency-advisories.py.
Run: python3 scripts/test-check-dependency-advisories.py

Stdlib unittest, offline: Maven and OSV are replaced with stubs, so this checks the script's own
logic -- parsing, paging, withdrawn advisories, the new/stale/accepted verdicts and, above all, that
every way of failing to check fails the run instead of reporting clean. A check that quietly
checks nothing looks exactly like a clean one.
"""

import importlib.util
import io
import json
import subprocess
import sys
import unittest
import urllib.error
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parent / "check-dependency-advisories.py"
_spec = importlib.util.spec_from_file_location("check_dependency_advisories", SCRIPT)
cda = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cda)

ACCEPTED_BACKEND = sorted(a.ghsa for a in cda.ACCEPTED if "backend" in a.apps)


def fake_osv(advisories_by_artifact, withdrawn=(), pages=None):
    """An osv_request stand-in. advisories_by_artifact: "g:a" -> [ids]; pages: token -> [ids]."""
    pages = pages or {}

    def request(url, body=None):
        if url == cda.OSV_QUERYBATCH_URL:
            results = []
            for q in body["queries"]:
                ids = advisories_by_artifact.get(q["package"]["name"], [])
                result = {"vulns": [{"id": i} for i in ids]}
                if q["package"]["name"] == "paged:lib":
                    result["next_page_token"] = "p1"
                results.append(result)
            return {"results": results}
        if url == cda.OSV_QUERY_URL:
            token = body["page_token"]
            nxt = {"p1": "p2"}.get(token)
            out = {"vulns": [{"id": i} for i in pages.get(token, [])]}
            if nxt:
                out["next_page_token"] = nxt
            return out
        vid = url.rsplit("/", 1)[-1]
        vuln = {"id": vid, "summary": f"summary of {vid}", "database_specific": {"severity": "HIGH"}}
        if vid in withdrawn:
            vuln["withdrawn"] = "2026-11-01T00:00:00Z"
        return vuln

    return request


def run_main(artifacts, osv):
    out, err = io.StringIO(), io.StringIO()
    with mock.patch.object(cda, "maven_runtime_artifacts", return_value=artifacts), \
         mock.patch.object(cda, "osv_request", side_effect=osv), \
         mock.patch.object(sys, "argv", ["x", "backend"]), \
         redirect_stdout(out), redirect_stderr(err):
        code = cda.main()
    return code, out.getvalue() + err.getvalue()


class MavenListParsing(unittest.TestCase):

    def parse(self, line):
        m = cda.MAVEN_LINE.match(line)
        return (m.group(1), m.group(2), m.group(3)) if m else None

    def test_plain_compile_and_runtime_lines(self):
        self.assertEqual(self.parse("   org.postgresql:postgresql:jar:42.7.14:runtime -- module org.postgresql.jdbc"),
                         ("org.postgresql", "postgresql", "42.7.14"))
        self.assertEqual(self.parse("   com.google.guava:guava:jar:33.8.0-jre:compile -- module com.google.common"),
                         ("com.google.guava", "guava", "33.8.0-jre"))

    def test_classifier_does_not_shift_the_version(self):
        self.assertEqual(
            self.parse("   io.netty:netty-transport-native-epoll:jar:linux-x86_64:4.1.141.Final:compile"),
            ("io.netty", "netty-transport-native-epoll", "4.1.141.Final"))

    def test_test_and_provided_scope_are_not_shipped(self):
        self.assertIsNone(self.parse("   org.junit.jupiter:junit-jupiter:jar:5.12.2:test"))
        self.assertIsNone(self.parse("   jakarta.servlet:jakarta.servlet-api:jar:6.0.0:provided"))

    def test_header_lines_are_ignored(self):
        self.assertIsNone(self.parse(""))
        self.assertIsNone(self.parse("The following files have been resolved:"))

    def test_an_empty_resolution_fails_instead_of_passing(self):
        def fake_run(cmd, **kwargs):
            out = next(a for a in cmd if a.startswith("-DoutputFile=")).split("=", 1)[1]
            Path(out).write_text("The following files have been resolved:\n   none\n")
            return subprocess.CompletedProcess(cmd, 0, "", "")
        with mock.patch.object(cda.subprocess, "run", side_effect=fake_run):
            with self.assertRaisesRegex(RuntimeError, "no runtime artifacts"):
                cda.maven_runtime_artifacts()

    def test_a_failed_maven_run_fails(self):
        with mock.patch.object(cda.subprocess, "run",
                               return_value=subprocess.CompletedProcess([], 1, "", "BUILD FAILURE")):
            with self.assertRaisesRegex(RuntimeError, "dependency:list failed"):
                cda.maven_runtime_artifacts()


class OsvLookups(unittest.TestCase):

    def test_pages_are_followed_and_withdrawn_advisories_dropped(self):
        osv = fake_osv({"a:b": ["GHSA-aaaa", "GHSA-gone"], "paged:lib": ["GHSA-p0"]},
                       withdrawn={"GHSA-gone"}, pages={"p1": ["GHSA-p1"], "p2": ["GHSA-p2"]})
        with mock.patch.object(cda, "maven_runtime_artifacts",
                               return_value=[("a", "b", "1.0"), ("paged", "lib", "2.0"), ("c", "d", "3.0")]), \
             mock.patch.object(cda, "osv_request", side_effect=osv):
            found, count = cda.maven_advisories()
        self.assertEqual(count, 3)
        self.assertEqual(sorted(found), ["GHSA-aaaa", "GHSA-p0", "GHSA-p1", "GHSA-p2"])
        self.assertEqual(found["GHSA-aaaa"][0], "high")
        self.assertIn("a:b:1.0", found["GHSA-aaaa"][1])

    def test_a_short_batch_answer_fails(self):
        with mock.patch.object(cda, "osv_request", return_value={"results": []}):
            with self.assertRaisesRegex(RuntimeError, "answered 0 of 1"):
                cda.osv_ids_for([("a", "b", "1.0")])

    def test_client_error_fails_at_once(self):
        err = urllib.error.HTTPError("u", 404, "nf", {}, None)
        with mock.patch.object(cda.urllib.request, "urlopen", side_effect=err) as opened:
            with self.assertRaisesRegex(RuntimeError, "HTTP 404"):
                cda.osv_request("https://example.invalid/x")
        self.assertEqual(opened.call_count, 1)

    def test_server_error_is_retried_then_fails(self):
        err = urllib.error.HTTPError("u", 503, "busy", {}, None)
        with mock.patch.object(cda.urllib.request, "urlopen", side_effect=err) as opened, \
             redirect_stderr(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, "HTTP 503"):
                cda.osv_request("https://example.invalid/x")
        self.assertEqual(opened.call_count, 3)

    def test_unreachable_network_is_retried_then_fails(self):
        with mock.patch.object(cda.urllib.request, "urlopen", side_effect=urllib.error.URLError("down")) as opened, \
             redirect_stderr(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, "failed 3 times"):
                cda.osv_request("https://example.invalid/x")
        self.assertEqual(opened.call_count, 3)

    def test_success_returns_the_json_body(self):
        body = io.BytesIO(json.dumps({"ok": True}).encode())
        with mock.patch.object(cda.urllib.request, "urlopen", return_value=body):
            self.assertEqual(cda.osv_request("https://example.invalid/x", {"q": 1}), {"ok": True})


class Verdicts(unittest.TestCase):

    def test_accepted_entries_exist_for_the_backend(self):
        self.assertTrue(ACCEPTED_BACKEND)

    def test_only_accepted_advisories_pass(self):
        code, out = run_main([("org.springframework", "spring-webmvc", "6.2.19")],
                             fake_osv({"org.springframework:spring-webmvc": ACCEPTED_BACKEND}))
        self.assertEqual(code, 0, out)
        self.assertIn("Clean", out)

    def test_an_unaccepted_advisory_blocks(self):
        code, out = run_main([("org.springframework", "spring-webmvc", "6.2.19"), ("x", "y", "1")],
                             fake_osv({"org.springframework:spring-webmvc": ACCEPTED_BACKEND,
                                       "x:y": ["GHSA-new1"]}))
        self.assertEqual(code, 1)
        self.assertIn("NEW", out)
        self.assertIn("GHSA-new1", out)

    def test_an_accepted_advisory_no_longer_reported_is_stale(self):
        code, out = run_main([("x", "y", "1")], fake_osv({}))
        self.assertEqual(code, 1)
        for ghsa in ACCEPTED_BACKEND:
            self.assertIn(f"STALE ALLOWLIST ENTRY: {ghsa}", out)

    def test_a_mobile_entry_does_not_excuse_a_backend_advisory(self):
        # A made-up mobile-only entry, so the test holds whether or not the real list has one.
        mobile_only = "GHSA-mobile-only"
        entry = cda.Accepted(mobile_only, {"mobile"}, "summary", "why", "revisit")
        with mock.patch.object(cda, "ACCEPTED", cda.ACCEPTED + [entry]), \
                mock.patch.dict(cda.ACCEPTED_BY_GHSA, {mobile_only: entry}):
            code, out = run_main([("org.springframework", "spring-webmvc", "6.2.19"),
                                  ("x", "y", "1")],
                                 fake_osv({"org.springframework:spring-webmvc": ACCEPTED_BACKEND,
                                           "x:y": [mobile_only]}))
        self.assertEqual(code, 1)
        self.assertIn(f"NEW       high     {mobile_only}", out)


if __name__ == "__main__":
    unittest.main()
