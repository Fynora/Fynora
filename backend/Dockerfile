# Multi-stage build: compile with Maven, run on a slim JRE.
#
# Both base images are pinned by DIGEST as well as tag (audit finding F-10, 2026-09-19). A bare tag
# such as `eclipse-temurin:25-jre-alpine` is a moving pointer, resolved whenever the image is
# built. Railway builds from this file (see railway.json, `builder: DOCKERFILE`), so a rebuild
# could pick up a different base image -- a new Alpine release, a new JRE build, or, in the worst
# case, a tampered tag -- with no change to this repository at all. With the digest, a rebuild of
# the same commit starts from the same base image; the base only changes when this file does.
#
# The tag stays in the reference on purpose: it is what a human reads, and it is what Dependabot's
# `docker` ecosystem (.github/dependabot.yml, /backend) matches to propose a newer tag AND its new
# digest together, as one reviewable PR. The digest is the multi-arch index digest, not one
# platform's manifest, so this builds the same on amd64 and arm64.
#
# What this does NOT pin: `apk add` below still resolves package versions at build time, from the
# package index of whichever Alpine release the pinned base is. Pinning exact apk versions was
# considered and rejected -- Alpine removes superseded package versions from its repositories, so
# an exact pin turns a routine rebuild into a hard failure with no security gain over the digest
# pin plus the nightly image scan (.github/workflows/image-scan-nightly.yml), which is what actually
# reports a vulnerable package.
#
# The JDK in the build stage and the JRE in the runtime stage are the same Java release, and the
# same one pom.xml's java.version and every CI `java-version` name (audit I-01, 2026-11-22). From
# 2026-10-23 to 2026-11-22 they were not: Dependabot reads the `-temurin-25` in this tag as a version
# and PR #2069 moved the build stage to temurin-26, while the runtime stayed on 25-jre. The jar still
# ran, because Spring Boot's parent sets maven.compiler.release to java.version, and an image built
# then showed it (manifest Build-Jdk-Spec 26, all 2,400 own classes class file 69.0, i.e. Java 25).
# But production was the only build compiled by a JDK that CI never compiles with, and the next bump
# would have merged the same way. scripts/check-java-versions.py, in ci.yml's repo-hygiene job, now
# fails when these disagree, so a Dependabot PR that moves only one of them fails its own checks
# and should be closed, not merged. Move all of them together, on purpose, or none.
FROM maven:3.10.2-eclipse-temurin-27@sha256:f290c21ed5f807f94c4d9cb4bfd7d73fa2be3b3905ee508130352935eea0e23f AS build
WORKDIR /app
COPY pom.xml .
RUN mvn dependency:go-offline -B
COPY src ./src
RUN mvn package -DskipTests -B

FROM eclipse-temurin:25-jre-alpine@sha256:3c0a9084927a221ccd1d007fcaf614465672c0af37aaa834c5184483afe56d61
WORKDIR /app

# The engine behind TesseractRecogniser (com.finora.imports.pdf.ocr) -- an operational dependency
# of THIS deployment, not a library the build pulls in. See
# docs/engineering/import/ocr-engine-evaluation.md for the evidence that justified deploying it:
# measured through the real parser, not just for character accuracy. -data-eng is separate from
# the engine package because Alpine ships trained-data packages per language rather than bundling
# English into the base install.
#
# libexpat is named here so it is brought to the newest version Alpine ships, not left at the
# version baked into the pinned base. The base image is rebuilt upstream only occasionally, and
# between rebuilds a newly published fix (libexpat 2.9.0-r0 for the CVE that failed the nightly
# image scan on 2026-10-18) sits in the Alpine repository while the base still holds the old build.
# `--upgrade` on a named package keeps the rest of the base as pinned; it is not an exact-version
# pin, so it cannot turn a routine rebuild into a failure. Once a base image newer than 2.9.0-r0
# is pinned above, the extra name is harmless and can be dropped.
#
# musl-utils is named for the same reason: the pinned base holds musl-utils 1.2.6-r2, and the
# nightly image scan failed from 2026-11-07 on CVE-2026-107891 (HIGH, regcomp integer overflow,
# fixed in 1.2.6-r3). Same rule -- drop the name once the pinned base ships 1.2.6-r3 or later.
#
# libfontenc is named for the same reason, and it comes from the base, not from tesseract (the pinned
# base holds libfontenc 1.1.9-r0 before anything here is installed; mkfontscale in the base requires
# it). The nightly image scan failed on CVE-2026-109908 (HIGH, file parsing validation failure, fixed
# in 1.1.10-r0) on each of the four nights from 2026-11-21 to 2026-11-24, and Alpine's repository
# offers 1.1.10-r0 for the base's release. Drop the name once the pinned base ships 1.1.10-r0 or
# later.
#
# openssl, libcrypto3, libssl3, busybox, busybox-binsh and ssl_client are named for the same reason:
# the pinned base holds OpenSSL 3.5.8-r0 and BusyBox 1.37.0-r31. The nightly image scan failed on
# 2026-12-01 on CVE-2026-124709 (HIGH, OpenSSL, fixed in 3.5.9-r2), and on 2026-12-03 and 2026-12-04
# also on CVE-2026-107494 (HIGH, OpenSSL, fixed in 3.5.10-r0) and CVE-2026-140044 (HIGH, BusyBox,
# fixed in 1.37.0-r32). Drop the six names once the pinned base ships 3.5.10-r0 and 1.37.0-r32 or
# later.
RUN apk add --no-cache --upgrade libexpat libfontenc musl-utils openssl libcrypto3 libssl3 \
    busybox busybox-binsh ssl_client tesseract-ocr tesseract-ocr-data-eng

# The English model OCR was evaluated and tuned against: tessdata_fast 4.1.0, pinned by checksum.
# Alpine's tesseract-ocr-data-eng ships the larger standard model instead, and every OCR measurement
# in this repo -- the engine evaluation, the sparse-retry thresholds in TesseractEngine, the scanned
# statement fixtures -- was taken on the fast one (Homebrew's default). Measured through the real
# pipeline with this image's own engine (5.5.2), on a phone-scanned Union Bank of India statement:
# the package's model read 9 as 8 in over a hundred dates, 2026 as 2006, mangled the letterhead into
# another bank's name and dropped the "IFSC" label; with this model the same engine staged all 289
# transactions with every date in period, identical to the evaluated local run. On the HSBC scan in
# the corpus the package's model also inserted a stray digit into every UPI reference; this one did
# not. The package stays installed for its configs; only the model file is replaced.
RUN wget -q -O /usr/share/tessdata/eng.traineddata \
        https://github.com/tesseract-ocr/tessdata_fast/raw/4.1.0/eng.traineddata \
    && echo "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2  /usr/share/tessdata/eng.traineddata" \
        | sha256sum -c -

# Which commit this image was built from, surfaced by Platform Diagnostics.
#
# git-commit-id-maven-plugin cannot supply it here: it reads a .git directory at build time, and
# there is none to read. The build context is backend/ while .git sits at the repository root, so
# it is out of reach rather than merely uncopied -- and copying it in would mean moving the build
# context to the root, shipping the whole history in a layer, and busting the Docker cache on every
# commit. For one string, passing the string is proportionate.
#
# Declared in the RUNTIME stage on purpose. Put in the build stage it would invalidate the cached
# dependency and compile layers on every commit, turning a fast rebuild into a full one for a value
# nothing compiles against.
#
# Optional. Unset, the app falls back to RAILWAY_GIT_COMMIT_SHA, and reports unavailable if that
# is absent too -- see application.yml's app.build.commit.
ARG GIT_COMMIT=""
ENV GIT_COMMIT=${GIT_COMMIT}

# Railway exposes its own variables to a Dockerfile build as BUILD ARGUMENTS, which a build only
# receives if it declares them -- an undeclared ARG is simply not passed, silently. Declaring it
# here covers the case where the platform provides this at build time but not in the running
# container's environment, which is invisible from outside: the field just stays blank, exactly as
# it did when git-commit-id-maven-plugin had no .git to read.
#
# Baking it as ENV is safe even when the platform ALSO injects it at runtime -- a runtime
# environment variable takes precedence over an image ENV, so the live value wins and this is only
# ever the fallback. Defaulted empty so a plain `docker build` with no args still works.
ARG RAILWAY_GIT_COMMIT_SHA=""
ENV RAILWAY_GIT_COMMIT_SHA=${RAILWAY_GIT_COMMIT_SHA}

# Production-readiness pass: this image used to run as root (Alpine JRE images default to root
# if nothing says otherwise) — a container compromise via any dependency vulnerability then has
# root inside the container for free, no privilege escalation needed. A dedicated, unprivileged
# user costs nothing functionally (the app doesn't write anywhere in the container that isn't
# already writable) and is standard container-security hygiene for anything handling real user
# financial data.
RUN addgroup -S finora && adduser -S finora -G finora
COPY --from=build /app/target/finora-backend-*.jar app.jar
COPY docker-entrypoint.sh docker-entrypoint.sh
# -R (not just the two files above) because docker-entrypoint.sh's own GOOGLE_APPLICATION_CREDENTIALS_BASE64
# handling writes a new file into /app at container startup -- the unprivileged finora user needs
# write access to the directory itself for that, not just execute/read on the files that already
# existed at build time.
RUN chown -R finora:finora /app && chmod +x docker-entrypoint.sh
USER finora

# EXPOSE is documentation only -- it doesn't control which port the app actually binds to (that's
# server.port / $PORT, see application.yml's own comment) or affect Railway's own port detection,
# which reads $PORT directly. 8080 is simply the local/Docker default when $PORT is unset.
EXPOSE 8080

# The container also listens on management.server.port (9091 by default) for the actuator context
# -- health and prometheus, reachable only from inside the private network. See application.yml.
#
# Deliberately NOT a second EXPOSE line, and the reason is an unknown rather than a known. To
# Docker, EXPOSE is documentation. What Railway does with it when no PORT variable is set -- and
# this service has none; its public routing is pinned on the domains' target ports instead -- is
# not something this repository can test. A second exposed port would introduce that uncertainty
# into production deploys in exchange for a line that only documents. So it documents here, where
# the cost is zero. If the port ever needs declaring, set PORT explicitly first.

# The heap is capped at a fixed -Xmx, set in docker-entrypoint.sh -- see the comment there for why
# a fixed cap replaced -XX:MaxRAMPercentage, and how much memory the container needs around it.
#
# Shell-form entrypoint script now (not exec-form `java -jar` directly) -- see
# docker-entrypoint.sh's own doc comment: it needs to run BEFORE the JVM starts, to decode
# GOOGLE_APPLICATION_CREDENTIALS_BASE64 into a real file and export GOOGLE_APPLICATION_CREDENTIALS,
# since Railway (and most PaaS providers) have no other way to get an actual file into the container.
ENTRYPOINT ["./docker-entrypoint.sh"]
