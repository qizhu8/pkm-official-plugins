#!/bin/sh
# Builds both programs into ./out and prints size and SHA-256 for src/parts.ts. Needs Docker, about ten minutes; the same sources give the same bytes.
set -eu
cd "$(dirname "$0")"
docker build -q -t pkm-natural-build . >/dev/null
mkdir -p "${OUT:-out}"
docker run --rm --user "$(id -u):$(id -g)" -e JOBS="${JOBS:-16}" -e PROGRAMS="${PROGRAMS:-}" -e MODELS="${MODELS:-}" -e ONLY="${ONLY:-linux windows}" -v "$PWD/${OUT:-out}:/out" --tmpfs /build:exec,mode=1777,size=12g pkm-natural-build
cd "${OUT:-out}" && for f in *.tgz; do echo "$f $(stat -c %s "$f") $(sha256sum "$f" | cut -d' ' -f1)"; done
