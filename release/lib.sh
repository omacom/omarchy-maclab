# What a Lab release is made of and how it is signed. Sourced by the scripts
# beside it; the two install scripts and Deploy verify the same way.
# shellcheck shell=bash

RELEASE_SIGNER="release@omarchy-m-testing.org"
RELEASE_NAMESPACE="omarchy-m-test-release"
RELEASE_BUNDLE="lab-server-darwin-arm64.tar.gz"
RELEASE_MACOS_RUNNER="lab-macos-runner-darwin-arm64.tar.gz"
# A Mac lab controller: oobd, the reset tool and the install script, for
# any Mac that resets Macs cabled to it. Unpacks to lab-controller/.
RELEASE_CONTROLLER="lab-controller-darwin-arm64.tar.gz"
# The benchmark programs the lab builds (release/bench.sh), each in an
# archive of its own, bench-PROGRAM-SYSTEM-arm64.tar.gz, unpacking to
# bench-PROGRAM/: for macOS, built on the macOS runner, and for Omarchy, on
# the arm64 Linux one.
RELEASE_BENCH_DARWIN=(coremark stream clpeak fio ane-bench smc-power mlx-bench)
RELEASE_BENCH_LINUX=(coremark stream clpeak fio)
release_bench() {
  local p
  for p in "${RELEASE_BENCH_DARWIN[@]}"; do printf 'bench-%s-darwin-arm64.tar.gz\n' "$p"; done
  for p in "${RELEASE_BENCH_LINUX[@]}"; do printf 'bench-%s-linux-arm64.tar.gz\n' "$p"; done
}
read -r -d '' -a RELEASE_BENCH < <(release_bench) || true
RELEASE_FILES=(omarchy-m-test.tar.gz VERSION lab-darwin-arm64 lab-linux-arm64 lab-linux-amd64 "$RELEASE_BUNDLE" "$RELEASE_MACOS_RUNNER" "$RELEASE_CONTROLLER" "${RELEASE_BENCH[@]}")

# LAB_RELEASE_WITHOUT: benchmark archives a release made on this machine
# leaves out, because this machine cannot build them (release/local.sh). No
# other file can be left out, and the release workflow leaves out none.
release_without() {
  local f keep=()
  for f in ${LAB_RELEASE_WITHOUT:-}; do
    [[ " ${RELEASE_BENCH[*]} " == *" $f "* ]] || { echo "LAB_RELEASE_WITHOUT: $f is not a benchmark program's archive" >&2; return 1; }
  done
  for f in "${RELEASE_FILES[@]}"; do
    [[ " ${LAB_RELEASE_WITHOUT:-} " == *" $f "* ]] || keep+=("$f")
  done
  RELEASE_FILES=("${keep[@]}")
}
release_without || return 1
RELEASE_AGENT="lab-server/bin/lab-agent-linux-arm64"
# What the macOS runner's install.sh checks against its own signature before
# it installs anything.
RELEASE_RUNNER_SIGNED=(lab-macos-runner/bin/lab-macos-runner lab-macos-runner/org.omarchy.maclab.macos-runner.plist)
RELEASE_TAG='^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$'

# The lab's web (ADR 0007) rides in the mini's bundle, built by release/web.sh:
#   lab-server/node/      the Node release/node-pin pins: bin/node and its LICENSE
#   lab-server/web/       the web at the root: the Docs address, and the Lab
#                         address after the switch
#   lab-server/web-next/  the web under /next, for the side-by-side week
# Each build is its .next, its server.mjs and its production dependencies.
RELEASE_WEB_BUILDS=(web web-next)
# The most a build may hold, unpacked: 512 MiB. One of 2026-12 held 368 MiB,
# 360 of them its dependencies (Next alone 190, its compiler 90).
RELEASE_WEB_BOUND=$((512 * 1024 * 1024))
RELEASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# GNU install and tar: Homebrew keeps them out of PATH on macOS.
gnu_tools() {
  local d
  for d in coreutils gnu-tar; do
    if [[ -d /opt/homebrew/opt/$d/libexec/gnubin ]]; then PATH="/opt/homebrew/opt/$d/libexec/gnubin:$PATH"; fi
  done
  export PATH
  tar --version 2>/dev/null | grep -q 'GNU tar' || { echo "the release scripts need GNU tar and install (macOS: brew install gnu-tar coreutils)" >&2; return 1; }
}

# pack PARENT NAME EPOCH: PARENT/NAME as a tarball on stdout, the same bytes every time.
pack() { tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$3" -C "$1" -cf - "$2" | gzip -9n; }

# sha256: the checksum of standard input.
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | awk '{ print $1 }'
}

# macho_arm64 FILE: whether FILE is a program for macOS on arm64.
macho_arm64() { [[ "$(od -An -tx1 -N8 "$1" 2>/dev/null | tr -d ' \n')" == cffaedfe0c000001 ]]; }

# elf_arm64 FILE: whether FILE is a 64-bit program for Linux on arm64.
elf_arm64() { [[ "$(od -An -tx1 -N20 "$1" 2>/dev/null | tr -d ' \n')" =~ ^7f454c460201[0-9a-f]{24}b700$ ]]; }

# release_key FILE: the key of an allowed_signers file, as "type base64".
release_key() { awk '!/^#/ && NF { print $(NF-1), $NF; exit }' "$1"; }

# sign KEY FILE: FILE.sig, made new.
sign() {
  rm -f "$2.sig"
  ssh-keygen -q -Y sign -f "$1" -n "$RELEASE_NAMESPACE" "$2" </dev/null
}

# verified ALLOWED_SIGNERS FILE: whether FILE.sig is the release key's signature of FILE.
verified() {
  ssh-keygen -Y verify -f "$1" -I "$RELEASE_SIGNER" -n "$RELEASE_NAMESPACE" -s "$2.sig" < "$2" >/dev/null 2>&1
}

# bundled_sources: the files of builder/, deploy/ and scripts/mini/ that the
# mini's bundle carries, from the tree in the current folder, in order. Not
# deploy/mini.conf: it is the owner's own, git-ignored, and names the mini's
# address and the old lab's account.
bundled_sources() {
  local d
  for d in builder deploy scripts/mini; do
    if [[ -d $d ]]; then find "$d" -type f ! -name '*.pyc' ! -path '*/__pycache__/*' ! -name '.DS_Store' ! -path deploy/mini.conf; fi
  done | sort
}

# pinned NAME: "SHA256 FILE" of what release/node-pin pins as NAME: node or
# corepack.
pinned() { awk -v n="$1-" '!/^#/ && NF == 2 && index($2, n) == 1 { print $1, $2; exit }' "$RELEASE_DIR/node-pin"; }

# node_version: the pinned Node's version, vX.Y.Z.
node_version() {
  local f
  f="$(pinned node | cut -d' ' -f2)"
  f="${f#node-}"
  echo "${f%%-*}"
}

# refused_pin NAME FILE: why FILE is not what release/node-pin pins as NAME,
# or nothing when it is.
refused_pin() {
  local sum file
  read -r sum file < <(pinned "$1")
  if [[ ! -f $2 ]]; then
    echo "there is no $file"
  elif [[ "$(basename "$2")" != "$file" ]]; then
    echo "$(basename "$2") is not $file, which release/node-pin pins"
  elif [[ "$(sha256 < "$2")" != "$sum" ]]; then
    echo "$file does not match its SHA-256 in release/node-pin"
  fi
}

# web_base BUILD: the path the web's BUILD is served under; nothing at the root.
web_base() { if [[ $1 == web-next ]]; then echo /next; fi; }

# web_refused DIR BUILD: why DIR may not ship as the web's BUILD, or nothing
# when it may. It is built to be served where BUILD is (web_base), with
# server.mjs beside its .next; holds every production dependency of
# web/package.json and none of its development ones; holds none of the
# web's tests, and so none of the fixtures its pages play; holds files, folders
# and links to within itself alone; and is no larger than RELEASE_WEB_BOUND.
web_refused() {
  python3 - "$1" "$2" "$(web_base "$2")" "$RELEASE_WEB_BOUND" "$RELEASE_DIR/../web/package.json" <<'PY'
import json, os, stat, sys
top, build, base, bound, package = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5]
def no(why):
    print(f"the web's {build}: {why}")
    sys.exit(0)
if not os.path.isdir(top) or os.path.islink(top):
    no("there is no such build")
for f in ("server.mjs", "package.json", ".next/BUILD_ID", ".next/required-server-files.json"):
    if os.path.islink(os.path.join(top, f)) or not os.path.isfile(os.path.join(top, f)):
        no(f"it has no {f}")
if os.path.islink(os.path.join(top, ".next/static")) or not os.path.isdir(os.path.join(top, ".next/static")):
    no("it has no .next/static")
try:
    made = json.load(open(os.path.join(top, ".next/required-server-files.json")))["config"].get("basePath", "")
except (ValueError, KeyError, TypeError, AttributeError) as e:
    no(f".next/required-server-files.json names no configuration: {e!r}")
if made != base:
    no(f"it was built to be served under {made or '/'}, not {base or '/'}")
if os.path.lexists(os.path.join(top, "test")):
    no("it holds the web's tests, fixtures among them")
wanted = json.load(open(package))
modules = os.path.join(top, "node_modules")
store = os.listdir(os.path.join(modules, ".pnpm")) if os.path.isdir(os.path.join(modules, ".pnpm")) else []
for name in wanted.get("dependencies", {}):
    if not os.path.isfile(os.path.join(modules, name, "package.json")):
        no(f"it lacks the production dependency {name}")
# A development dependency at the top is one; deeper, it is one only when no
# package of the build asks for it (a production package may ask for a name
# the web also tests with, such as a types package).
dev = set(wanted.get("devDependencies", {}))
asked = set()
for folder, dirs, files in os.walk(modules):
    up = folder.split(os.sep)
    if "package.json" in files and (up[-2] == "node_modules" or (up[-2].startswith("@") and up[-3] == "node_modules")):
        try:
            got = json.load(open(os.path.join(folder, "package.json")))
        except (ValueError, OSError):
            continue
        for field in ("dependencies", "optionalDependencies", "peerDependencies"):
            if isinstance(got.get(field), dict):
                asked.update(got[field])
for name in dev:
    if os.path.lexists(os.path.join(modules, name)):
        no(f"it holds the development dependency {name}")
    if name not in asked and any(e.startswith(name.replace("/", "+") + "@") for e in store):
        no(f"it holds the development dependency {name}, which none of its packages asks for")
inside = os.path.realpath(top) + os.sep
size, seen = 0, set()
for folder, dirs, files in os.walk(top):
    for name in dirs + files:
        path = os.path.join(folder, name)
        here = os.path.relpath(path, top)
        st = os.lstat(path)
        # A package anywhere under a node_modules, nested ones too.
        parts = here.split(os.sep)
        for i, part in enumerate(parts[:-1]):
            if part == "node_modules" and ("/".join(parts[i + 1:]) in dev - asked):
                no(f"it holds the development dependency {'/'.join(parts[i + 1:])} at {here}")
        if stat.S_ISLNK(st.st_mode):
            # Read as written, not as this machine resolves it: a link that
            # leaves the build and comes back in names a folder the mini
            # does not have.
            to = os.readlink(path)
            within = os.path.normpath(os.path.join(os.path.dirname(here), to))
            if os.path.isabs(to) or within == ".." or within.startswith(".." + os.sep) or not os.path.exists(path) or not os.path.realpath(path).startswith(inside):
                no(f"{here} links to {to}: to nothing, or outside the build")
        elif stat.S_ISREG(st.st_mode):
            if (st.st_dev, st.st_ino) not in seen:
                seen.add((st.st_dev, st.st_ino))
                size += st.st_size
        elif not stat.S_ISDIR(st.st_mode):
            no(f"{here} is neither a file, a folder nor a link")
if size > bound:
    no(f"it holds {size} bytes, more than the {bound} a build may")
PY
}

# web_links DIR: each file of DIR/web-next that is DIR/web's at the same
# place, byte for byte and mode for mode, made a second name of it, so that
# the bundle carries it once (tar packs a second name as a link).
web_links() {
  python3 - "$1/web" "$1/web-next" <<'PY'
import filecmp, os, stat, sys
web, other = sys.argv[1], sys.argv[2]
for folder, dirs, files in os.walk(other):
    for name in files:
        there = os.path.join(folder, name)
        here = os.path.join(web, os.path.relpath(there, other))
        if not os.path.lexists(here):
            continue
        a, b = os.lstat(there), os.lstat(here)
        if not stat.S_ISREG(a.st_mode) or not stat.S_ISREG(b.st_mode) or (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino):
            continue
        if a.st_mode == b.st_mode and filecmp.cmp(here, there, shallow=False):
            os.unlink(there)
            os.link(here, there)
PY
}

# web_answers NODE DIR: each build of the web in DIR, started on NODE on a
# Unix socket as the mini starts it, from another folder and with nothing of
# this environment, answers its page and the stylesheet the page names under
# the path it is served under, and nothing under the other build's. Fails,
# saying why and what the server said, otherwise. Each server is stopped.
web_answers() {
  local node="$1" dir="$2" run b base other sock pid n why
  # Short: a socket's path holds about a hundred bytes, and TMPDIR can be longer.
  run="$(mktemp -d /tmp/lab-web.XXXXXX)"
  for b in "${RELEASE_WEB_BUILDS[@]}"; do
    base="$(web_base "$b")" other=/next
    [[ -z $base ]] || other=/
    sock="$run/$b.sock"
    (cd / && exec env -i PATH=/usr/bin:/bin HOME="$run" "$node" "$dir/$b/server.mjs" --socket "$sock") > "$run/$b.log" 2>&1 &
    pid=$!
    for (( n = 0; n < 600; n++ )); do
      grep -qF "listening on $sock" "$run/$b.log" && break
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.1
    done
    why=""
    if ! grep -qF "listening on $sock" "$run/$b.log"; then
      why="did not start on $node"
    elif [[ "$(web_asked "$sock" "${base:-/}" "$run/page")" != 200 ]]; then
      why="does not answer ${base:-/} with its page"
    elif [[ "$(web_asked "$sock" "$other" "$run/other")" != 404 ]]; then
      why="answers $other, which is the other build's"
    else
      why="$(web_fetched "$sock" "$base" "$run")"
    fi
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    if [[ -n $why ]]; then
      echo "the web's $b $why; it said:" >&2
      sed 's/^/  /' "$run/$b.log" >&2
      rm -rf "${run:?}"
      return 1
    fi
  done
  rm -rf "${run:?}"
}

# web_fetched SOCKET BASE DIR: what is wrong with what the page in DIR/page
# fetches from the web on SOCKET, or nothing: its scripts and stylesheets,
# and what each stylesheet fetches in turn (the fonts), each under
# BASE/_next/ and each answered.
web_fetched() {
  local sock="$1" base="$2" run="$3" f u n=0 css=0 js=0 fonts=0
  while read -r f; do
    [[ $f == "$base/_next/"* ]] || { echo "names $f, outside $base/_next/"; return; }
    [[ "$(web_asked "$sock" "$f" "$run/fetched")" == 200 ]] || { echo "does not answer $f, which its page names"; return; }
    n=$((n + 1))
    case "$f" in
      *.js) js=$((js + 1)) ;;
      *.css)
        css=$((css + 1))
        while read -r u; do
          u="$(python3 -c 'import posixpath, sys; print(posixpath.normpath(posixpath.join(posixpath.dirname(sys.argv[1]), sys.argv[2])))' "$f" "$u")"
          [[ "$(web_asked "$sock" "$u" "$run/font")" == 200 ]] || { echo "does not answer $u, which $f names"; return; }
          fonts=$((fonts + 1))
        done < <(grep -oE 'url\([^)]+\)' "$run/fetched" | sed -E 's/^url\(["'"'"']?//; s/["'"'"']?\)$//' | grep -v '^data:' | sort -u)
        ;;
    esac
  done < <(grep -oE '(src|href)="[^"]*/_next/[^"]+"' "$run/page" | cut -d'"' -f2 | sort -u)
  (( js > 0 && css > 0 && fonts > 0 )) || echo "fetches $js scripts, $css stylesheets and $fonts fonts, and a page of the web fetches each"
}

# web_asked SOCKET PATH FILE: the status the web on SOCKET answers PATH with,
# its answer in FILE.
web_asked() { curl -s -o "$3" -w '%{http_code}' --max-time 30 --unix-socket "$1" "http://lab$2" || true; }
