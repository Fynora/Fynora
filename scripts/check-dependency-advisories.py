#!/usr/bin/env python3
"""Fails when an app has a shipped-code advisory nobody has explicitly accepted.

WHY THIS EXISTS
---------------
`npm audit` in this repo reports 18 vulnerability entries across the three JS apps, and every one
of them is already known and already judged not to apply. That is the problem. A command whose
output is always non-empty is a command everyone learns to skip, and the next real advisory arrives
into a stream people have been trained to ignore. Item 4 of the repo improvement proposal is the
worked example: a genuine open-redirect in react-router sat in that noise.

So the point of this script is not to find vulnerabilities -- `npm audit` already does that. It is
to make the output mean something: every advisory is either **allowlisted here, with a reason and a
name for what would change the answer**, or it fails the build. There is no third state where an
advisory is merely tolerated.

WHAT IT CHECKS
--------------
What actually ships, per app -- i.e. what `npm audit --omit=dev` would report, computed from a
single plain `npm audit --json` plus package-lock.json's own per-package `dev` flags rather than
by actually calling `--omit=dev` (see audit()'s own doc comment for why: that exact flag
combination hung 100% of the time in real CI, unrelated to registry health). Dev-only advisories
are reported but do not fail: they are build and deploy tooling, not code a user runs. The most
numerous ones today (five `undici` highs) reach the tree through @cloudflare/vite-plugin ->
miniflare, which exists to emulate Cloudflare locally.

Note `--omit=dev` is NOT the same as "does not run on a user's device" for the mobile app: the Expo
CLI toolchain is a transitive dependency of the `expo` package itself, which is a production
dependency, so build-time tooling appears in a production audit. The allowlist says so explicitly
rather than leaving the next reader to work it out.

THE BACKEND (added 2026-11-22, audit D-02)
------------------------------------------
`backend` is checked the same way, with a different source. Maven has no `npm audit`, and
Dependabot does not cover the gap: GitHub's dependency graph for backend/pom.xml listed 41 Maven
packages on 2026-11-22, while the backend ships 271, so libraries pulled in indirectly raise no
alert at all. That day 14 of them had published advisories (Jackson, Netty, the PostgreSQL driver,
okhttp and others), none of which had ever surfaced. So this asks Maven for the full resolved
runtime list (`mvn dependency:list -DincludeScope=runtime`, i.e. compile and runtime scope, what
goes into the jar; test scope plays the part `dev` plays for npm) and queries every artifact
against OSV.dev, which publishes GitHub's reviewed advisories among others. Same rule after that:
accepted here with a reason, or the build fails.
"""

import json
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
APPS = ["frontend", "admin-portal", "mobile", "backend"]
MAVEN_APP = "backend"

# Warm cache: about 10s. A cold runner also downloads maven-dependency-plugin first. Generous, but
# finite: a hang fails loudly instead of eating the job's whole timeout.
MAVEN_TIMEOUT_SECONDS = 300
OSV_QUERYBATCH_URL = "https://api.osv.dev/v1/querybatch"
OSV_QUERY_URL = "https://api.osv.dev/v1/query"
OSV_VULN_URL = "https://api.osv.dev/v1/vulns/"
OSV_TIMEOUT_SECONDS = 60
# OSV documents 1,000 queries per batch; the backend has fewer than 300 artifacts.
OSV_BATCH_SIZE = 500

# `npm audit` hits the registry for advisory data; a stalled registry response otherwise hangs this
# subprocess forever with nothing to kill it -- observed for real in CI (2026-09-04): this step
# normally finishes in ~2s but sat for ~12 minutes before the run was cancelled, eating almost the
# entire 15-minute job budget for a check that runs before Test/Build in every one of the three JS
# jobs. 60s is generous against that ~2s baseline while still failing fast and loud instead of
# silently consuming the whole timeout.
AUDIT_TIMEOUT_SECONDS = 60


class Accepted:
    """One advisory somebody has looked at and decided not to act on."""

    def __init__(self, ghsa, apps, summary, why, revisit):
        self.ghsa = ghsa
        self.apps = apps
        self.summary = summary
        self.why = why
        self.revisit = revisit


# One reason for the six domutils advisories below (accepted by Sid on 2026-12-23): they share the
# library, the way it gets into the tree, and the answer.
_REACTOR_WHY = (
    "Needs a call to Flux.bufferTimeout or Flux.windowTimeout. reactor-core comes in only through "
    "lettuce-core, the Redis client. No class in the 282 runtime libraries outside reactor-core names "
    "either method (scanned 2026-12-24), and nothing under backend/src/main uses Reactor. The 3.7 fix "
    "(3.7.20) is Enterprise Support only; the first open-source fix is 3.8.7, and Spring Boot 3.5 "
    "manages the 3.7 line."
)
_REACTOR_REVISIT = (
    "When Spring Boot manages reactor-core 3.8.7 or later, delete this entry. Re-check at once if the "
    "backend uses Reactor directly, or on a major lettuce-core upgrade."
)
_DOMUTILS_WHY = (
    "domutils is in the lockfile only as react-native-svg -> css-select 5.2.2 -> domutils 3.2.2, and "
    "css-select is used by react-native-svg's CSS styling entry (react-native-svg/css), which this "
    "app does not import. Measured 2026-12-23: the source maps of the Android (2,708 files) and iOS "
    "(2,704 files) bundles hold react-native-svg but nothing from css-select or domutils. The fix is "
    "domutils 4.1.0, a major version css-select 5.2.2 does not accept; forcing it has not been tried."
)
_DOMUTILS_REVISIT = (
    "When react-native-svg or css-select takes domutils 4.1.0 or later, upgrade and delete the six "
    "domutils entries. Re-check at once if the app imports react-native-svg/css (SvgCss, SvgCssUri "
    "and the like) or anything else that brings css-select or domutils into a bundle."
)


# Every entry needs a reason that could turn out to be WRONG, and a named trigger for re-checking.
# "Low risk" is not a reason; "requires a feature this app does not use" is.
ACCEPTED = [
    # GHSA-qwww-vcr4-c8h2 (react-router: RSC Mode CSRF bypass) was here for frontend and
    # admin-portal, and was removed on 2026-08-08 because npm audit stopped reporting it for either.
    #
    # Worth recording that it did NOT go away for the reason the entry predicted. Its revisit
    # trigger was "when react-router 8.3.0 or later is published, upgrade and delete this entry",
    # and that has not happened: both apps are still on 7.18.2. The advisory was withdrawn or its
    # affected range amended upstream, which is a thing that happens and which this checker
    # deliberately notices -- it failed the build the first time the entry went stale rather than
    # letting a dead exception sit here shadowing the next real advisory in react-router.
    #
    # The reasoning is not lost if it comes back: it is in this file's history, and the finding
    # that npm's suggested remediation (downgrade to 7.11.0) would reintroduce the open redirect
    # fixed in 1ea5d13 is the part worth re-reading before anyone acts on that advice again.
    #
    # GHSA-w5hq-g745-h8pq (uuid: missing buffer bounds check in v3/v5/v6 when buf is provided) was
    # here for mobile, with the reasoning that an npm override forcing a transitive uuid version
    # inside the Expo toolchain (reached via expo -> @expo/cli -> xcode -> uuid) risked breaking
    # `expo export`. Removed 2026-08-23: added an `"overrides": {"uuid": "^11.1.1"}` entry to
    # mobile/package.json and confirmed `npx expo export --platform android` still succeeds against
    # it, so the predicted risk does not materialize.
    #
    # GHSA-5p2g-fcmc-qvqq and GHSA-w3rx-r6r6-pgpr (image-size: JXL/HEIF/ICNS parsers, denial of
    # service through infinite loops -- reached only as expo -> metro -> image-size, a build-time
    # dependency that never ships) were here for mobile. Removed 2026-08-30, and it DID go away for
    # the reason each entry's revisit trigger predicted: a routine `npm install` (no explicit Expo
    # SDK version bump) picked up @expo/metro 56.0.2 / metro 0.84.5 over the previously-locked
    # version, and that newer metro no longer resolves to a vulnerable image-size at all --
    # confirmed via `npm ls image-size` in mobile/ returning empty. Both entries are removed
    # together, as their own text said to.
    #
    # GHSA-vcc3-ghjq-m6fr (decode-uri-component: denial of service via exponential decoding of
    # malformed percent-encoded input) surfaced for mobile 2026-09-01, reached as
    # @react-navigation/core -> query-string -> decode-uri-component (query-string parses the
    # `finora://` deep-link scheme's query string -- see RootNavigator's `linking` config -- so
    # this IS externally-triggerable attack surface, not build-time-only tooling). `npm audit`
    # reported `fixAvailable: false` because query-string@7.1.3 declares `decode-uri-component:
    # ^0.4.1`, and no 0.4.x release ever fixed the advisory -- the only patched version is 0.5.0,
    # outside that declared range. Never added here as an ACCEPTED entry: fixed directly instead,
    # via an `"overrides": {"decode-uri-component": "^0.5.0"}` entry in mobile/package.json,
    # verified by the full mobile Jest suite (555 tests, including the deep-link-specific
    # useEmailChangeDeepLink.test.ts) and `tsc --noEmit` both passing clean against it -- the same
    # "override + verify, don't just accept" preference the uuid entry above already established
    # for this file.
    #
    # Surfaced 2026-10-02, fixed rather than accepted: GHSA-f596-whhp-79r4 and GHSA-m9gg-hp2v-232j
    # (@grpc/grpc-js: server-side error-message leakage, and getAuthContext reporting unauthorized
    # certificates as authorized), in all three apps, reached only as firebase ->
    # @firebase/firestore -> @grpc/grpc-js ~1.9.0. Even the newest @firebase/firestore (4.17.2)
    # still pins ~1.9.0 and the advisories are fixed only in 1.13.6 / 1.14.5, so no Firebase
    # upgrade reaches a fix. No app imports firebase/firestore (only firebase/app and
    # firebase/auth), so grpc-js is never in a bundle either way; an `"overrides":
    # {"@grpc/grpc-js": "^1.14.5"}` entry in each app's package.json removes the advisory rather
    # than recording an exception for it. And GHSA-6j4f-fj2g-mc7p / GHSA-q2hr-2g5m-vwhr /
    # GHSA-qhr7-859c-m2p7 (brace-expansion denial of service) in mobile: a lockfile update to the
    # patched 5.0.12 / 2.1.7 / 1.1.21 inside each parent's own declared range.
    #
    # Surfaced 2026-10-23 (published 2026-10-01, but GitHub reviewed it, and npm audit started
    # reporting it, only on 2026-10-23), fixed rather than accepted: GHSA-mrhx-c7xc-m3w5 (zod:
    # memory exhaustion while validating oversized constrained collections) in mobile, affected
    # range < 4.6.6 with no 3.x fix. Shipped through expo -> @expo/cli, and both the newest SDK 57
    # @expo/cli (57.0.32) and SDK 58's (58.1.14) still declare `zod: ^3.25.76`, so no Expo update,
    # not even a major one, reaches a fix. An `"overrides": {"zod": "^4.6.6"}` entry in
    # mobile/package.json moves @expo/cli onto zod 4. That is a major version, so it was checked
    # rather than assumed: @expo/cli uses zod in two files only (DevToolsPlugin.schema and
    # createMCPDevToolsExtensionSchema), and running both files unchanged under 3.25.76 and 4.6.7
    # over 77 inputs gave the same accept/reject result and parsed data for all but one: an
    # `Infinity` number argument to the MCP command schema, accepted by zod 3 and rejected by
    # zod 4. That input cannot arrive (MCP arguments are JSON, which has no Infinity), and the MCP
    # path runs only when the project installs `expo-mcp`, which mobile does not. Otherwise only
    # the wording of zod's own error messages differs, which @expo/cli shows as error text. No zod
    # module is in the app bundle itself. frontend and admin-portal had the same advisory on a
    # dev-only zod 4.4.3 (via eslint-plugin-react-hooks, which accepts ^4.0.0) and took 4.6.7 as a
    # plain lockfile update; that never failed this check, being dev tooling. npm does not
    # warn when an override breaks a declared range, so re-check on every Expo SDK update: run
    # `grep -rl 'require("zod")' node_modules/@expo/cli/build` in mobile/, and if zod is used in
    # new files, compare them under both versions again. Once @expo/cli declares zod ^4.6.6 or
    # later itself, delete the override.

    # GHSA-86w9-cpqp-85rv (node-forge: RSA PKCS#1 v1.5 signature verification accepts extra nested
    # DigestAlgorithm elements) was accepted here for mobile and removed on 2026-10-31: node-forge
    # 1.4.2 is published, mobile's lockfile moved to it (Expo's own `^1.4.0` ranges allow it, so no
    # override), and this check then stopped reporting the advisory for mobile.

    # GHSA-g3hv-75wg-m249 (minimatch: denial of service via globparts amplification) and
    # GHSA-c859-jr93-m5j4 (minimatch: escape() output matches more or less than the literal input)
    # were accepted here for mobile and removed on 2026-12-04: every minimatch in mobile's lockfile
    # is now 11.0.10, past both patches (11.0.1 and 11.0.8). @expo/fingerprint, the shipped parent,
    # still declares `^10.2.6` (0.22.0, the newest on 2026-12-04), so mobile/package.json overrides
    # its minimatch to ^11.0.8. minimatch 11 is a major that drops makeRe(), Minimatch#regexp and
    # RegExp items in Minimatch.set; @expo/fingerprint uses only new Minimatch(), .pattern, .negate
    # and .match() (utils/Path.js), and createFingerprintAsync on the mobile app gave the same hash
    # and the same 76 sources under 10.2.6 and 11.0.10. The dev copies moved too: typescript-eslint
    # 8.74 declares ^11.0.1, and test-exclude 7 is overridden to glob ^14.0.6 and minimatch ^11.0.8
    # (same shouldInstrument result for all 826 mobile files). npm does not warn when an override
    # breaks a declared range, so re-check on every Expo SDK update: run
    # `grep -rn minimatch node_modules/@expo/fingerprint/build --include=*.js` in mobile/, and if it
    # uses more than those four members, compare the fingerprint under both versions again. Once
    # @expo/fingerprint declares minimatch ^11.0.25 or later itself, delete the override.
    #
    # Surfaced 2026-12-30, fixed rather than accepted: GHSA-p9q2-3w37-w9wr (minimatch: slow
    # compiling of a crafted pattern) in mobile, reached as @expo/fingerprint and as
    # @sentry/react-native -> @sentry/bundler-plugins -> glob 14. Patched in 11.0.25, inside every
    # parent's range, so `npm update minimatch --package-lock-only` moved every 11.x copy, and the
    # two overrides above now ask for ^11.0.25. createFingerprintAsync on the mobile app gave the
    # same hash and the same sources under the old and the new version, with package.json unchanged.
    #
    # Surfaced 2026-12-31, fixed rather than accepted, all in mobile: GHSA-25qv-j4h4-x525,
    # GHSA-8862-65x6-997w, GHSA-rx28-c24h-x234 and GHSA-w7p6-25gg-jppr (ws: denial of service from
    # crafted WebSocket frames), and GHSA-c2rc-mfgr-7g6v, GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq
    # and GHSA-w4g8-mp59-hhc3 (glob: ignore rules that are skipped or match the wrong files). ws is
    # patched in 7.5.16 and 8.23.4, inside every parent's range. glob is patched for all four only
    # in 15.0.14, and @sentry/bundler-plugins 10.78.2 and Jest 30.5.2 declare ^13.0.6, so the glob
    # overrides above now ask for ^15.0.14. glob 15 removes the stream functions and needs Node 20
    # or 22 and later; those parents and test-exclude 7 call only glob() and glob.sync(), and gave
    # the same file lists on the mobile app under 14.0.7 and 15.0.20. After an upgrade of either
    # parent, look for a new use of globStream in it.
    #
    # Surfaced 2026-12-10 (published that day), fixed rather than accepted: GHSA-2xp8-p559-r942,
    # GHSA-4x64-245j-54h4 and GHSA-9j36-46c5-8qff (css-what: stack overflow on deeply nested
    # selectors when parsing and serializing, and raw CSS delimiters accepted and re-emitted) in
    # mobile, reached as react-native-svg 15.16.0 -> css-select 5.2.2 -> css-what 6.2.2. Fixed only
    # in css-what 8.1.0, outside css-select 5's ^6.1.0. Even the newest react-native-svg (15.16.2)
    # still declares css-select ^5.1.0, and css-select 7 is the first to accept css-what 8, so an
    # `"overrides": {"css-what": "^8.1.0"}` entry in mobile/package.json removes the advisories.
    # (Two PRs landed this same fix on 2026-12-10, #2786 and #2785; this note combines both.)
    # css-what is never in the app: only react-native-svg's separate `css` entry (SvgCss,
    # SvgCssUri, inlineStyles) imports css-select, the app imports only from 'react-native-svg',
    # and the Android and iOS `expo export` source maps list no css-what or css-select file, before
    # or after the change. With the override, lint, typecheck, `expo install --check`, the full Jest
    # suite and both exports pass, and the bundles hold the same source files as before.
    # css-what 8 is a major that ships ESM only. That was checked rather than assumed: css-select 5
    # require()s it, which Node 22 loads, and a probe build that imported react-native-svg/css
    # bundled css-what 8 through Metro without error. css-what 6.2.2 and 8.1.0 export the same
    # SelectorType, AttributeAction and IgnoreCaseMode values and parse 19 selectors to identical
    # ASTs, and css-select 5.2.2 returned the same matches for them on an SVG document under both.
    # npm does not warn when an override breaks a declared range, so if the app starts using
    # react-native-svg/css, test that screen on a device. Once react-native-svg depends on
    # css-select 7 or later itself, delete the override.
    #
    # Surfaced 2026-12-16 (published 2026-12-15), fixed rather than accepted: GHSA-rfgr-cjwv-66j6
    # (node-semver: ReDoS in range parsing) in mobile, which shipped semver 7.8.5 at the top level
    # (expo -> @expo/cli, @expo/config and others) and six copies of 6.3.1 under the Babel packages
    # (@babel/core, @babel/helper-compilation-targets, @babel/plugin-transform-runtime and others).
    # The patched 7.8.6 and 6.3.2 sit inside every parent's own declared range (^7 and ^6.3.1), so
    # `npm update semver --package-lock-only` moved every copy with no override. Frontend and
    # admin-portal carried the same old versions in dev tooling only and were updated the same way.
    # semver is build and install tooling here; no app source imports it.
    #
    # Surfaced 2026-12-21 (published 2026-11-06, reviewed by GitHub on 2026-12-21), fixed rather
    # than accepted: GHSA-rwwr-mcmf-whxp (plist: a small crafted binary property list crashes the
    # Node process that parses it) in mobile, which shipped plist 3.1.1 through simple-plist 1.3.1
    # (used by xcode 4.0.0 and react-native-notify-kit) and as an optional dependency of
    # react-native-notify-kit itself. Fixed only in 5.0.1. The newest react-native-notify-kit
    # (10.11.0) still declares ^3.1.0 and the newest stable simple-plist (1.4.0) ^3.0.5, so an
    # `"overrides": {"plist": "^5.0.1"}` entry in mobile/package.json removes the advisory.
    # plist runs only while building: only simple-plist requires it, only the two copies of xcode's
    # pbxProject.js require simple-plist, and the Android and iOS `expo export` source maps list no
    # plist file. (plist 3.1.1 also has no binary parser at all, but the advisory's range says every
    # version before 5.0.1, so npm audit reports it.)
    # plist 5 is ESM only. That was checked rather than assumed: simple-plist require()s it, which
    # Node 22 loads, and Expo SDK 58 already needs Node 22.13 or later. simple-plist gave the same
    # result under 3.1.1 and 5.2.2 for 56 parse, read and write comparisons, and `expo prebuild`
    # generated the same Android and iOS projects under both, apart from the random object ids
    # Xcode projects get on every run. Jest on Node 22 cannot require() it ("Must use import to
    # load ES Module"). No mobile test does today; one that starts requiring xcode or simple-plist
    # needs plist transformed or mocked.
    # npm does not warn when an override breaks a declared range, so re-check on every Expo SDK or
    # react-native-notify-kit update: run `grep -rln "require(.plist.)" node_modules` in mobile/,
    # and if anything but simple-plist appears, compare prebuild output again. Once simple-plist
    # and react-native-notify-kit both declare plist ^5.0.1 or later, delete the override.

    # Backend. Of the 14 libraries with advisories on 2026-11-22, 13 were fixed by version
    # overrides in backend/pom.xml (see its audit D-02 notes). spring-webmvc, below, has no fix to
    # move to on the Spring line Boot 3.5 uses.
    Accepted(
        "GHSA-j9f9-w8pj-32f8",
        {"backend"},
        "spring-webmvc: Server-Sent Events stream corruption while rendering view fragments",
        "Affects Spring MVC and WebFlux apps that stream view fragments over Server-Sent Events. "
        "The backend renders no views: on 2026-11-22 nothing under backend/src/main mentions "
        "SseEmitter, ServerSentEvent, FragmentsRendering, ModelAndView or a ViewResolver, and "
        "backend/pom.xml has no template engine and no webflux starter. Every controller is a "
        "@RestController; none is a plain @Controller. spring-webmvc 6.2.19 is what Spring Boot 3.5.16 manages, "
        "and 3.5.16 is the newest 3.5.x release (checked 2026-11-22). OSV lists 6.2.19 as the last "
        "affected 6.2 release with no open-source 6.2 fix; the first fixed release is 7.0.9, i.e. "
        "Spring Framework 7, which means moving to Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Framework 7.0.9 or later), or a Boot 3.5 "
        "release manages a fixed spring-webmvc, delete this entry. Re-check at once if backend code "
        "starts streaming Server-Sent Events or rendering views.",
    ),
    Accepted(
        "GHSA-pc63-qcmh-9cmg",
        {"backend"},
        "spring-webmvc: improper path limitation in XsltView (SSRF, remote code execution)",
        "Needs XsltView, plus a \"/**\" mapping that renders a view whose name is not set "
        "explicitly. Nothing under backend/src/main mentions XsltView, ModelAndView or a "
        "ViewResolver (checked 2026-11-22); the backend renders no views at all, and every "
        "controller is a @RestController. No open-source fix exists on the 6.2 line Spring Boot "
        "3.5.16 manages (6.2.19 is the last affected release, 3.5.16 the newest Boot 3.5.x); the "
        "first fixed release is 7.0.9, i.e. Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Framework 7.0.9 or later), or a Boot 3.5 "
        "release manages a fixed spring-webmvc, delete this entry. Re-check at once if backend code "
        "adds XsltView or any server-side view rendering.",
    ),
    # Accepted by Sid on 2026-12-04, after main's CI turned red on this advisory with no code change.
    Accepted(
        "GHSA-549f-4rpc-3rw9",
        {"backend"},
        "spring-web: cross-site scripting via EscapedErrors field-error accessors",
        "Needs a data-binding Errors object with HTML escaping switched on (EscapedErrors, as JSP "
        "form tags and RequestContext hand out) whose field errors are then rendered into an HTML "
        "page through the no-argument getFieldErrors()/getFieldError(). On 2026-12-04 nothing under "
        "backend/src/main mentions EscapedErrors, RequestContext, BindStatus, ModelAndView or a "
        "ViewResolver; there is no template engine in backend/pom.xml, no resources/templates and "
        "no webapp folder; every controller is a @RestController. The one getFieldErrors() call, in "
        "GlobalExceptionHandler.handleValidation, reads the plain BindingResult of "
        "MethodArgumentNotValidException (no escaping wrapper) and returns the text inside a JSON "
        "ApiResponse, never an HTML page. The backend's other HTML escaping is HtmlUtils.htmlEscape in "
        "email builders, which the advisory does not involve. spring-web 6.2.19 is what Spring Boot "
        "3.5.16 manages, and 3.5.16 is the newest Boot 3.5.x on Maven Central (checked 2026-12-04); "
        "the 6.2 fix (6.2.20) is Enterprise Support only, and the first open-source fix is 7.0.9, "
        "i.e. Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Framework 7.0.9 or later), or a Boot 3.5 "
        "release manages a fixed spring-web, delete this entry. Re-check at once if backend code "
        "starts rendering server-side views or HTML pages that show validation errors.",
    ),
    # The next two were accepted by Sid on 2026-12-23: GitHub updated both records late on
    # 2026-12-22 and main's CI turned red with no code change.
    Accepted(
        "GHSA-qrf8-rpgm-gx6r",
        {"backend"},
        "spring-boot: EndpointRequest and PathRequest matchers may miss a trailing slash",
        "Needs a security rule built with EndpointRequest or PathRequest. Nothing under backend/src "
        "uses either (checked 2026-12-23): SecurityConfig's rules are plain path strings, it permits "
        "by name and ends in anyRequest().authenticated(), so a path no rule matches is refused, not "
        "opened. It is the only SecurityFilterChain, and there is no H2 console, whose own rules "
        "use PathRequest. TrailingSlashAuthorizationIT asks every mapped route over the real filter "
        "chain and fails if a trailing slash gets an anonymous caller past a route that refuses one; "
        "the public /api/v1/auth/** tree is left out, being open with or without it. There is no "
        "open-source fix on Spring Boot 3.5: the first fixed releases are 4.0.10 and 4.1.3.",
        "When the backend moves to Spring Boot 4.0.10 or later, or a Boot 3.5 release fixes it, "
        "delete this entry. Re-check at once if backend code adds EndpointRequest, PathRequest, a "
        "second SecurityFilterChain or the H2 console, or if TrailingSlashAuthorizationIT is changed "
        "to leave more routes out.",
    ),
    Accepted(
        "GHSA-53cv-4frm-9p27",
        {"backend"},
        "spring-web: Jetty reactive adapter drops the SameSite response-cookie attribute",
        "Needs a WebFlux application on Jetty 12's reactive adapter. This backend is a servlet "
        "application on Tomcat: none of its 282 runtime libraries is Jetty or spring-webflux "
        "(mvn dependency:list, 2026-12-23). No open-source fix exists on the 6.2 line Spring Boot "
        "3.5.16 manages; the first fixed release is 7.0.9, i.e. Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Framework 7.0.9 or later), delete this "
        "entry. Re-check at once if the backend adds WebFlux or changes its web server to Jetty.",
    ),
    # GitHub updated the next seven records on 2026-12-23 and main's CI turned red with no code
    # change. None has an open-source fix on the versions in use.
    Accepted(
        "GHSA-j78m-9g88-c867",
        {"backend"},
        "jjwt-impl: unlimited unpacking of a compressed encrypted token (JWE)",
        "Needs a parser that holds a decryption key, because the token is decrypted before it is "
        "unpacked. The backend has two kinds of jjwt parser and neither holds one: JwtService only "
        "verifies its own HMAC signature, and AppleIdTokenVerifierService only has Apple's public "
        "key. CompressedTokenBombTest sends both a token that unpacks to 64 MB, encrypted and "
        "signed five ways, and fails if a refusal uses more than 16 MB. 0.13.0 is the last affected "
        "release and no fixed one is listed (checked 2026-12-24).",
        "When a jjwt release after 0.13.0 fixes it, upgrade and delete this entry. Re-check at once "
        "if backend code calls decryptWith, or a key locator returns a private or secret key.",
    ),
    Accepted(
        "GHSA-96vf-qc2m-7q49",
        {"backend"},
        "spring-beans: unlimited list growth while binding request parameters to an object",
        "Needs Spring's data binding to apply property names a caller chose, onto an object with a "
        "list that creates its own elements. No route binds request parameters to an object: JSON "
        "bodies are read by Jackson. UnusedSpringWebFeaturesIT asks the running application about "
        "every argument of every route and fails if one does. Nothing under backend/src/main uses "
        "DataBinder, BeanWrapper or @ModelAttribute (checked 2026-12-24). The 6.2 fix (6.2.20) is "
        "Enterprise Support only; the first open-source fix is 7.0.9, i.e. Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Framework 7.0.9 or later), delete this "
        "entry. Re-check at once if UnusedSpringWebFeaturesIT is loosened.",
    ),
    Accepted(
        "GHSA-cqhh-73qg-8434",
        {"backend"},
        "spring-webmvc: Server-Sent Events stream corruption in the functional web framework",
        "Needs a RouterFunction that streams with ServerResponse.sse(). The backend has no "
        "functional routes: UnusedSpringWebFeaturesIT fails if the running application has a "
        "RouterFunction. The 6.2 fix (6.2.20) is Enterprise Support only; the first open-source fix "
        "is 7.0.9, i.e. Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Framework 7.0.9 or later), delete this "
        "entry. Re-check at once if the backend adds a functional route.",
    ),
    Accepted(
        "GHSA-jvvm-h938-83p5",
        {"backend"},
        "spring-security-web: ELRequestMatcher evaluates an expression without limits",
        "Needs untrusted input bound to a property of type ELRequestMatcher or RequestMatcher. "
        "Nothing under backend/src/main uses ELRequestMatcher, and of the 282 runtime libraries only "
        "spring-security-web itself mentions it (scanned 2026-12-24). No route binds request "
        "parameters to an object either, which UnusedSpringWebFeaturesIT checks. The 6.5 fix "
        "(6.5.13) is Enterprise Support only; the first open-source fix is 7.0.9, i.e. Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Security 7.0.9 or later), delete this "
        "entry. Re-check at once if backend code uses ELRequestMatcher.",
    ),
    Accepted(
        "GHSA-vj7f-9q44-g5xv",
        {"backend"},
        "spring-security: some secrets compared in a time that depends on the guess",
        "Affects DigestAuthenticationFilter, KeyBasedPersistenceTokenService, the Balloon and PBKDF2 "
        "Password4j encoders and InMemoryOAuth2AuthorizationService. The backend uses none of them "
        "(checked 2026-12-24): passwords use BCryptPasswordEncoder, requests carry a signed token, "
        "and it is not an OAuth2 authorization server. No open-source fix exists on the 6.5 line; "
        "the first is 7.0.7, i.e. Spring Boot 4.",
        "When the backend moves to Spring Boot 4 (Spring Security 7.0.7 or later), delete this "
        "entry. Re-check at once if backend code adds one of the classes named above.",
    ),
    Accepted("GHSA-5jp2-w3vg-5w3x", {"backend"},
             "reactor-core: Flux.bufferTimeout can hang with fair backpressure",
             _REACTOR_WHY, _REACTOR_REVISIT),
    Accepted("GHSA-p9xf-3946-vr35", {"backend"},
             "reactor-core: Flux.windowTimeout can hang with fair backpressure",
             _REACTOR_WHY, _REACTOR_REVISIT),
    Accepted("GHSA-42h4-gpjh-8xhf", {"mobile"},
             "domutils: excessive CPU in removeSubsets() on deep or wide documents",
             _DOMUTILS_WHY, _DOMUTILS_REVISIT),
    Accepted("GHSA-5pwf-qwq7-cwxj", {"mobile"},
             "domutils: stack overflow in findOne(), existsOne() and getElementById()",
             _DOMUTILS_WHY, _DOMUTILS_REVISIT),
    Accepted("GHSA-67qx-9g9r-35qr", {"mobile"},
             "domutils: nested feed items multiply media objects in getFeed()",
             _DOMUTILS_WHY, _DOMUTILS_REVISIT),
    Accepted("GHSA-f3vc-4w2g-4762", {"mobile"},
             "domutils: stack overflow during text extraction",
             _DOMUTILS_WHY, _DOMUTILS_REVISIT),
    Accepted("GHSA-pvqx-4ghw-x6gp", {"mobile"},
             "domutils: quadratic time comparing positions of deeply nested nodes",
             _DOMUTILS_WHY, _DOMUTILS_REVISIT),
    Accepted("GHSA-qx47-vpjg-465w", {"mobile"},
             "domutils: quadratic time in find() and findAll() on deeply nested documents",
             _DOMUTILS_WHY, _DOMUTILS_REVISIT),
    # GHSA-fc5q-39xc-vjpf (picomatch: ReDoS through single-branch repeated extglobs) was accepted here
    # for mobile on 2026-11-18 and removed on 2026-11-20: GitHub WITHDREW the advisory at 15:38 UTC
    # on 2026-11-18 (its title now begins "Withdrawn Advisory"), `npm audit` stopped reporting it,
    # and main's CI failed with "STALE ALLOWLIST ENTRY" on the next merge that ran the mobile job.
    # Nothing was fixed in picomatch (the lockfile still has 4.0.7 and 2.3.2); the exception was
    # simply no longer needed. Same history as the braces entry below.
    # GHSA-gcqx-w48m-w2h4 (deepmerge: mergeObject() prototype poisoning) was accepted here for mobile
    # from 2026-10-30 and removed on 2026-11-10: the npm-minor-and-patch group bump (#2498) dropped
    # the @sentry/react-native -> @expo/config -> deepmerge path, so deepmerge 4.3.1 is now marked
    # `dev` in mobile/package-lock.json and its only dependent there is jest-config (test tooling).
    # `npm audit` still reports the advisory -- nothing was fixed (it has no patched version and
    # 4.3.1 is the latest) -- but it no longer reaches shipped code, which is all this check lists,
    # and main's CI failed with "STALE ALLOWLIST ENTRY" on the merge commit until this was removed.
    # If a shipped path to deepmerge comes back, this check fails again and the entry belongs here.
    # GHSA-vfj7-8cjw-p6xm (braces: stack-exhaustion denial of service) was accepted here for mobile
    # from 2026-10-03 and removed on 2026-10-23: GitHub WITHDREW the advisory at 12:53 UTC that day
    # (its title now begins "Withdrawn Advisory"), `npm audit` stopped reporting it, and this check
    # then failed on every pull request that touches mobile with "STALE ALLOWLIST ENTRY". Nothing
    # was fixed in braces (3.0.3 is still the latest); the exception was simply no longer needed.
]

ACCEPTED_BY_GHSA = {a.ghsa: a for a in ACCEPTED}


def audit(app):
    """npm audit --json (no --omit=dev). Exit code is non-zero whenever anything is found, so it
    is ignored; the JSON body is the actual result.

    Used to also make a SECOND call with --omit=dev, asking npm to do the shipped-vs-dev split
    itself. That call hung 100% of the time in CI (2026-09-04), across every app, on every one of
    9 attempts across 3 separate runs -- while this exact call, right next to it in the same
    script, always succeeded. NPM_CONFIG_LOGLEVEL=verbose (added while debugging that) proved it
    wasn't a network stall: npm's own verbose log shows nothing at all after argv parsing, no
    "npm http fetch" line ever appears -- so it never even reached the network. That means it was
    stuck in npm's own internal tree computation for the omit-filtered view, specific to that flag
    combination -- not something a timeout, a retry, or a DNS fix could ever have addressed, which
    is exactly why two rounds of exactly that did nothing. See dev_only_nodes() for how the
    shipped/dev split is now computed instead, without needing that call at all.

    Retries up to 3 times on a timeout, in case *this* call (which has never once failed live) is
    ever the one that stalls."""
    cmd = ["npm", "audit", "--json"]
    max_attempts = 3
    for attempt in range(1, max_attempts + 1):
        try:
            proc = subprocess.run(
                cmd, cwd=REPO_ROOT / app, capture_output=True, text=True,
                shell=(sys.platform == "win32"), timeout=AUDIT_TIMEOUT_SECONDS,
            )
            break
        except subprocess.TimeoutExpired:
            if attempt == max_attempts:
                raise RuntimeError(
                    f"npm audit for {app} did not finish within {AUDIT_TIMEOUT_SECONDS}s, "
                    f"{max_attempts} times in a row -- this call has been reliable historically, "
                    "so treat this as a real registry problem rather than the known --omit=dev bug."
                )
            print(f"npm audit for {app} timed out after {AUDIT_TIMEOUT_SECONDS}s "
                  f"(attempt {attempt}/{max_attempts}), retrying...", file=sys.stderr)
    if not proc.stdout.strip():
        raise RuntimeError(f"npm audit produced no output for {app}: {proc.stderr[:300]}")
    return json.loads(proc.stdout)


def dev_only_nodes(app):
    """The set of package-lock.json 'packages' keys (e.g. "node_modules/foo") that are reachable
    ONLY through devDependencies -- npm's own Arborist marks these with a `dev: true` flag on the
    lockfile entry itself (prod packages simply omit the key, confirmed against this repo's real
    lockfiles rather than assumed), which is the exact same signal `npm audit --omit=dev` uses
    internally to filter its tree before auditing. Reading it straight from the lockfile needs no
    subprocess at all, let alone the one that hangs."""
    lockfile = REPO_ROOT / app / "package-lock.json"
    packages = json.loads(lockfile.read_text()).get("packages", {})
    return {path for path, meta in packages.items() if isinstance(meta, dict) and meta.get("dev")}


def advisories(report, dev_paths=None):
    """GHSA id -> (severity, title). npm nests the same advisory under every affected package, so
    this collapses them; 14 reported 'vulnerabilities' in mobile are one advisory.

    When dev_paths is given, only keeps advisories where at least one of the vulnerable package's
    `nodes` locations falls outside dev_paths -- i.e. it ships in production too, not only through
    devDependencies. A node whose path isn't in dev_paths at all (rather than explicitly listed as
    non-dev) is treated as shipped: unrecognized is not the same as known-safe."""
    found = {}
    for entry in (report.get("vulnerabilities") or {}).values():
        if dev_paths is not None:
            nodes = entry.get("nodes") or []
            if nodes and all(node in dev_paths for node in nodes):
                continue
        for via in entry.get("via") or []:
            if isinstance(via, dict) and via.get("url", "").startswith("https://github.com/advisories/"):
                found[via["url"].rsplit("/", 1)[-1]] = (entry.get("severity"), via.get("title", ""))
    return found


# One line of `mvn dependency:list` output, e.g.
#   "   com.fasterxml.jackson.core:jackson-core:jar:2.21.8:compile -- module com.fasterxml..."
# groupId:artifactId:type[:classifier]:version:scope. The classifier is optional, so the version is
# the second-to-last field before the scope.
MAVEN_LINE = re.compile(r"^\s+([\w.\-]+):([\w.\-]+):[\w.\-]+(?::[\w.\-]+)?:([\w.\-]+):(compile|runtime)\b")


def maven_runtime_artifacts():
    """(groupId, artifactId, version) for everything the backend ships: Maven's resolved compile and
    runtime scope, after dependencyManagement and conflict resolution -- the versions that actually
    land in the jar, not the ones each library declares."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "dependencies.txt"
        cmd = ["./mvnw", "-B", "-q", "--no-transfer-progress", "dependency:list",
               "-DincludeScope=runtime", f"-DoutputFile={out}"]
        proc = subprocess.run(cmd, cwd=REPO_ROOT / MAVEN_APP, capture_output=True, text=True,
                              timeout=MAVEN_TIMEOUT_SECONDS)
        if proc.returncode != 0 or not out.exists():
            raise RuntimeError(f"mvn dependency:list failed (exit {proc.returncode}):\n"
                               f"{(proc.stdout + proc.stderr)[-2000:]}")
        artifacts = set()
        for line in out.read_text().splitlines():
            m = MAVEN_LINE.match(line)
            if m:
                artifacts.add((m.group(1), m.group(2), m.group(3)))
    # An empty list would make every check below pass while checking nothing.
    if not artifacts:
        raise RuntimeError("mvn dependency:list resolved no runtime artifacts; refusing to report clean")
    return sorted(artifacts)


def osv_request(url, body=None):
    """GET (body None) or POST JSON to OSV. Retries a timeout or a 5xx/429 twice; anything else, or a
    third failure, raises: an unreachable advisory database must fail the check, never pass it."""
    data = json.dumps(body).encode() if body is not None else None
    headers = {"User-Agent": "fynora-dependency-advisories"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    max_attempts = 3
    for attempt in range(1, max_attempts + 1):
        try:
            request = urllib.request.Request(url, data=data, headers=headers)
            with urllib.request.urlopen(request, timeout=OSV_TIMEOUT_SECONDS) as response:
                return json.load(response)
        except urllib.error.HTTPError as e:
            if attempt == max_attempts or not (e.code == 429 or e.code >= 500):
                raise RuntimeError(f"OSV request to {url} failed: HTTP {e.code}") from e
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt == max_attempts:
                raise RuntimeError(f"OSV request to {url} failed {max_attempts} times: {e}") from e
        print(f"OSV request failed (attempt {attempt}/{max_attempts}), retrying...", file=sys.stderr)
    raise AssertionError("unreachable")


def osv_ids_for(artifacts):
    """Advisory id -> set of "group:artifact:version" it was reported for."""
    found = {}

    def record(ids, art):
        for vid in ids:
            found.setdefault(vid, set()).add(":".join(art))

    for i in range(0, len(artifacts), OSV_BATCH_SIZE):
        chunk = artifacts[i:i + OSV_BATCH_SIZE]
        queries = [{"package": {"ecosystem": "Maven", "name": f"{g}:{a}"}, "version": v}
                   for g, a, v in chunk]
        results = osv_request(OSV_QUERYBATCH_URL, {"queries": queries}).get("results", [])
        if len(results) != len(chunk):
            raise RuntimeError(f"OSV answered {len(results)} of {len(chunk)} queries")
        for art, query, result in zip(chunk, queries, results):
            record([v["id"] for v in result.get("vulns", [])], art)
            # A package with many advisories is paged; follow the pages rather than silently
            # checking only the first.
            token = result.get("next_page_token")
            while token:
                page = osv_request(OSV_QUERY_URL, {**query, "page_token": token})
                record([v["id"] for v in page.get("vulns", [])], art)
                token = page.get("next_page_token")
    return found


def maven_advisories():
    """Same shape as advisories(): id -> (severity, title), for the backend's shipped artifacts.
    Advisories OSV marks withdrawn are dropped, as `npm audit` drops them."""
    artifacts = maven_runtime_artifacts()
    found = {}
    for vid, where in sorted(osv_ids_for(artifacts).items()):
        vuln = osv_request(OSV_VULN_URL + vid)
        if vuln.get("withdrawn"):
            continue
        severity = (vuln.get("database_specific") or {}).get("severity") or "unknown"
        title = f"{vuln.get('summary') or vid} [{', '.join(sorted(where))}]"
        found[vid] = (severity.lower(), title)
    return found, len(artifacts)


def main():
    apps = sys.argv[1:] or APPS
    unexpected = []
    stale = []

    for app in apps:
        if app == MAVEN_APP:
            shipped, artifact_count = maven_advisories()
            print(f"\n{app}: {len(shipped)} distinct advisory(ies) in shipped code "
                  f"({artifact_count} runtime artifacts checked against OSV)")
        elif not (REPO_ROOT / app / "package.json").exists():
            print(f"  {app}: no package.json, skipping")
            continue
        else:
            report = audit(app)
            dev_total = report.get("metadata", {}).get("vulnerabilities", {}).get("total", 0)
            shipped = advisories(report, dev_only_nodes(app))

            print(f"\n{app}: {len(shipped)} distinct advisory(ies) in shipped code "
                  f"({dev_total} total entries including dev tooling)")

        for ghsa, (severity, title) in sorted(shipped.items()):
            accepted = ACCEPTED_BY_GHSA.get(ghsa)
            if accepted and app in accepted.apps:
                print(f"  accepted  {severity:<8} {ghsa}  {title[:60]}")
            else:
                unexpected.append((app, ghsa, severity, title))
                print(f"  NEW       {severity:<8} {ghsa}  {title[:60]}")

        for accepted in ACCEPTED:
            if app in accepted.apps and accepted.ghsa not in shipped:
                stale.append((app, accepted))

    for app, accepted in stale:
        print(f"\nSTALE ALLOWLIST ENTRY: {accepted.ghsa} is no longer reported for {app}.")
        print(f"  Remove it from {Path(__file__).name} -- a stale exception hides the next real one.")

    if unexpected:
        print("\nBLOCKED: advisories in shipped code that nobody has accepted:\n", file=sys.stderr)
        for app, ghsa, severity, title in unexpected:
            print(f"  {app}: {severity} {ghsa} — {title}", file=sys.stderr)
        print(
            "\n  Decide, then record the decision. Either upgrade the dependency, or add an entry to\n"
            "  ACCEPTED in this script with a reason that could be wrong and a named trigger for\n"
            "  re-checking it. Do not simply raise the threshold.",
            file=sys.stderr,
        )
        return 1

    if stale:
        return 1

    print("\nClean -- every shipped-code advisory is explicitly accounted for:")
    for accepted in ACCEPTED:
        print(f"\n  {accepted.ghsa}  ({', '.join(sorted(accepted.apps))})  {accepted.summary}")
        print(f"      {accepted.why}")
        print(f"      Revisit: {accepted.revisit}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
