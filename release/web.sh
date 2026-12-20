#!/usr/bin/env bash
# Build the lab's web for a Lab release: release/web.sh OUTDIR
#
#   OUTDIR/node-vX.Y.Z-darwin-arm64.tar.gz
#                     the Node release/node-pin pins, as nodejs.org serves it
#   OUTDIR/web/       the web at the root (release/lib.sh)
#   OUTDIR/web-next/  the web under /next
#
# Each build is web/ after next build, as pnpm deploy --prod lays it out: its
# .next, its server.mjs and its production dependencies, from the frozen
# lockfile. Left out is what names the machine it was built on and nothing
# reads: Next's build cache, pnpm's command links and its notes of the
# install. Every file of web-next/ that is web/'s too is a second name of it.
#
# The web is built and checked on the Node it ships with, by the Corepack
# release/node-pin pins and the pnpm package.json pins: each is checked
# against its SHA-256 before it runs. Only on macOS on arm64, the mini's
# system: some production dependencies are a program for the system they are
# installed on. release/build.sh puts OUTDIR into the mini's bundle.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=release/lib.sh
. "$repo/release/lib.sh"
die() { echo "release/web.sh: $*" >&2; exit 1; }

[[ $# == 1 ]] || die "usage: release/web.sh OUTDIR"
[[ "$(uname -s)-$(uname -m)" == Darwin-arm64 ]] || die "the web is built on macOS on arm64, the mini's system: some of its dependencies are programs for the system they are installed on"
version="$(node_version)"
[[ "v$(<"$repo/web/.node-version")" == "$version" ]] || die "release/node-pin pins Node $version and web/.node-version says $(<"$repo/web/.node-version"): the web ships on the Node it is tested on"
# Each path as it really is: pnpm writes a link from where it really is to
# where it was asked to go, and a folder reached through a link (macOS's
# TMPDIR, under /var) would make one that leaves the build and comes back.
out="$(mkdir -p "$1" && cd "$1" && pwd -P)"
repo="$(cd "$repo" && pwd -P)"
for b in "${RELEASE_WEB_BUILDS[@]}"; do
  [[ ! -e $out/$b ]] || die "$out/$b is there already"
done

t="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "${t:?}"' EXIT

# fetch NAME URL FILE: FILE from URL, kept only if release/node-pin pins it as NAME.
fetch() {
  local why
  curl -fsSL --retry 5 --retry-all-errors -o "$3" "$2" || die "could not download $2"
  why="$(refused_pin "$1" "$3")"
  [[ -z $why ]] || { rm -f "$3"; die "$why"; }
}
node_file="$(pinned node | cut -d' ' -f2)"
fetch node "https://nodejs.org/dist/$version/$node_file" "$out/$node_file"
tar -xzf "$out/$node_file" -C "$t" "${node_file%.tar.gz}/bin/node"
node="$t/${node_file%.tar.gz}/bin/node"
[[ "$("$node" --version)" == "$version" ]] || die "$node_file's node says $("$node" --version), not $version"
corepack_file="$(pinned corepack | cut -d' ' -f2)"
fetch corepack "https://registry.npmjs.org/corepack/-/$corepack_file" "$t/$corepack_file"
mkdir "$t/corepack"
tar -xzf "$t/$corepack_file" -C "$t/corepack"

# pnpm ARG...: pnpm, as package.json pins it, run on the pinned Node, in the tree.
pnpm() {
  (cd "$repo" && PATH="$(dirname "$node"):$PATH" COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1 \
    "$node" "$t/corepack/package/dist/corepack.js" pnpm "$@")
}
pnpm install --frozen-lockfile
# The root build last, so that web/.next is left as pnpm build makes it.
for b in web-next web; do
  LAB_WEB_BASE_PATH="$(web_base "$b")" pnpm --filter web build
  pnpm --filter ./web deploy --prod "$out/$b"
  rm -rf "${out:?}/$b/test" "${out:?}/$b/.next/cache" "${out:?}/$b/node_modules/.modules.yaml" "${out:?}/$b/node_modules/.pnpm-workspace-state-v1.json"
  find "$out/$b/node_modules" -type d -name .bin -prune -exec rm -rf {} +
done
web_links "$out"
for b in "${RELEASE_WEB_BUILDS[@]}"; do
  why="$(web_refused "$out/$b" "$b")"
  [[ -z $why ]] || die "$why"
done
echo "built the web on Node $version: $(du -sh "$out" | cut -f1) in $out"
