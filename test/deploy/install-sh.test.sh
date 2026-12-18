#!/usr/bin/env bash
# Checks deploy/install.sh against a stub `docker`: the image checksum check and
# the permissions of a new .env. Needs bash, tar, sha256sum or shasum. No docker.
#   bash test/deploy/install-sh.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
FAILS=0
ok()   { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; FAILS=$((FAILS + 1)); }
skip() { echo "skip - $1"; }
check() { if [ "$2" = "0" ]; then ok "$1"; else fail "$1"; fi; }

case "$(uname -m)" in
  x86_64|amd64)  ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) echo "skip - unknown CPU $(uname -m)"; exit 0 ;;
esac
# The image version install.sh expects when .env does not say.
VER="$(sed -n 's/.*APP_IMAGE_TAG:-maxco-chat-cs:\([0-9.]*\)}.*/\1/p' "$ROOT/deploy/install.sh" | head -n1)"
[ -n "$VER" ] || { echo "FAIL - cannot read the default image version from install.sh"; exit 1; }
TARNAME="maxco-chat-cs_${VER}_linux-${ARCH}.tar"
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi

# A docker that records `load` and answers the rest like a healthy host.
STUBS="$TMP/stubs"; mkdir -p "$STUBS"
cat > "$STUBS/docker" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  load) echo "load $*" >> "$STUB_LOG" ;;
  image) exit 1 ;;
  inspect) case "$*" in
      *Health*) echo healthy ;;
      *Labels*) echo "$STUB_VER" ;;
      *) echo "maxco-chat-cs:$STUB_VER" ;;
    esac ;;
esac
exit 0
STUB
chmod +x "$STUBS/docker"

# A fake image tarball: just what install.sh reads (manifest.json + image config).
IMG="$TMP/img"; mkdir -p "$IMG"
printf '[{"Config":"cfg.json","RepoTags":["maxco-chat-cs:%s"],"Layers":[]}]' "$VER" > "$IMG/manifest.json"
printf '{"architecture":"%s"}' "$ARCH" > "$IMG/cfg.json"
(cd "$IMG" && tar -cf "$TMP/$TARNAME" manifest.json cfg.json)
GOOD_SUM="$($SHA "$TMP/$TARNAME" | awk '{print $1}')"

# new_case [with-env]: a fresh kit folder in $WORK.
new_case() {
  WORK="$(mktemp -d "$TMP/case.XXXXXX")"
  cp "$ROOT/deploy/install.sh" "$WORK/"
  cp "$ROOT/deploy/.env.example" "$WORK/"
  cp "$TMP/$TARNAME" "$WORK/"
  [ "${1:-}" = "with-env" ] && printf 'APP_IMAGE=maxco-chat-cs:%s\n' "$VER" > "$WORK/.env"
  : > "$WORK/stub.log"
}
run_install() {
  (cd "$WORK" && PATH="$STUBS:$PATH" STUB_LOG="$WORK/stub.log" STUB_VER="$VER" bash ./install.sh > "$WORK/out.txt" 2>&1)
  RC=$?
}
loaded() { grep -q '^load' "$WORK/stub.log"; }

new_case with-env
echo "$GOOD_SUM *$TARNAME" > "$WORK/$TARNAME.sha256"
run_install
check "matching checksum: image is loaded" "$([ $RC -eq 0 ] && loaded; echo $?)"
check "matching checksum: says so" "$(grep -q 'Checksum OK' "$WORK/out.txt"; echo $?)"

new_case with-env
echo "0000000000000000000000000000000000000000000000000000000000000000 *$TARNAME" > "$WORK/$TARNAME.sha256"
run_install
check "wrong checksum: install stops" "$([ $RC -ne 0 ]; echo $?)"
check "wrong checksum: image is NOT loaded" "$(loaded; [ $? -ne 0 ]; echo $?)"
check "wrong checksum: message names the mismatch" "$(grep -q 'checksum mismatch' "$WORK/out.txt"; echo $?)"

new_case with-env
printf '%s *%s\r\n' "$GOOD_SUM" "$TARNAME" > "$WORK/$TARNAME.sha256"
run_install
check "checksum file with CRLF line ends: image is loaded" "$([ $RC -eq 0 ] && loaded; echo $?)"

new_case with-env
run_install
check "no checksum file: image is loaded" "$([ $RC -eq 0 ] && loaded; echo $?)"
check "no checksum file: says it is skipped" "$(grep -q 'skipping the checksum' "$WORK/out.txt"; echo $?)"

new_case with-env
echo "not a hash" > "$WORK/$TARNAME.sha256"
run_install
check "unreadable checksum file: image is loaded, with a note" "$([ $RC -eq 0 ] && loaded && grep -q 'skipping the checksum' "$WORK/out.txt"; echo $?)"

# New .env: only its owner may read it. Skipped where the file system cannot show modes (Git Bash on NTFS).
PROBE="$TMP/probe"; : > "$PROBE"; chmod 600 "$PROBE"
if [ "$(stat -c %a "$PROBE" 2>/dev/null || stat -f %Lp "$PROBE")" = "600" ]; then
  new_case
  run_install
  MODE="$(stat -c %a "$WORK/.env" 2>/dev/null || stat -f %Lp "$WORK/.env")"
  check "new .env is created with mode 600 (got $MODE)" "$([ "$MODE" = "600" ]; echo $?)"
else
  skip "new .env mode: this file system does not keep modes"
fi

[ "$FAILS" -eq 0 ] && echo "all passed" || echo "$FAILS failed"
exit "$FAILS"
