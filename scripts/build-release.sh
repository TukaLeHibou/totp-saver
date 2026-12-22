#!/usr/bin/env bash
# Builds the release archive, reproducibly. Run it in Debian 13 (rustc 1.85, libsqlite3-dev):
#   bash scripts/build-release.sh v1.0.0
# Produces dist/totp-saver-<version>-linux-amd64.tar.gz and dist/SHA256SUMS.
# Same sources + same Debian 13 toolchain = same SHA-256 as the GitHub release.
set -euo pipefail

VERSION=${1:?usage: build-release.sh <version, e.g. v1.0.0>}
cd "$(dirname "$0")/.."
ROOT=$(pwd)
NAME="totp-saver-${VERSION}-linux-amd64"

grep -q "^version = \"${VERSION#v}\"" Cargo.toml || { echo "Cargo.toml version differs from $VERSION" >&2; exit 1; }

# Paths are removed from the binary so that the build folder does not change the result.
RUSTFLAGS="--remap-path-prefix=$ROOT=. --remap-path-prefix=$HOME/.cargo=cargo" \
  cargo build --release --locked --offline

rm -rf dist && mkdir -p "dist/$NAME"
cp target/release/totp-saver packaging/totp-saver.service packaging/nftables.conf.in LICENSE README.md "dist/$NAME/"
chmod 0755 "dist/$NAME/totp-saver"
chmod 0644 "dist/$NAME"/{totp-saver.service,nftables.conf.in,LICENSE,README.md}

# Fixed order, dates and owners: the archive is reproducible too.
( cd "dist/$NAME" && tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner -cf - . ) | gzip -n -9 > "dist/$NAME.tar.gz"
rm -rf "dist/$NAME"
( cd dist && sha256sum "$NAME.tar.gz" > SHA256SUMS && cat SHA256SUMS )
echo "binary: $(sha256sum target/release/totp-saver | cut -d' ' -f1)"
