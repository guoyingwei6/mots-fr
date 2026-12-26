#!/usr/bin/env bash
set -euo pipefail

umask 022

usage() {
  cat <<'EOF'
Usage: mots-autodeploy.sh [--force] [-h|--help]

Pull the latest verified release bundle from GitHub Releases and atomically
deploy server/, dist/, deploy/, and migrations/ without Node.js on the host.

Environment variables:
  MOTS_REPO            GitHub owner/repo (default: guoyingwei6/mots-fr)
  MOTS_RELEASE_TAG     Rolling release tag (default: latest-build)
  MOTS_INSTALL_DIR     Install directory (default: /opt/mots-fr)
  MOTS_SERVICE         systemd service name (default: mots-fr)
  MOTS_LOCK_FILE       Lock file path (default: /run/lock/mots-autodeploy.lock)
  MOTS_SKIP_SYSTEMCTL  Set to 1 to skip systemctl restart/check (default: 0)
  MOTS_MANIFEST_URL    Override manifest download URL
  MOTS_BUNDLE_URL      Override bundle download URL
EOF
}

FORCE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --force)
      FORCE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

MOTS_REPO="${MOTS_REPO:-guoyingwei6/mots-fr}"
MOTS_RELEASE_TAG="${MOTS_RELEASE_TAG:-latest-build}"
MOTS_INSTALL_DIR="${MOTS_INSTALL_DIR:-/opt/mots-fr}"
MOTS_SERVICE="${MOTS_SERVICE:-mots-fr}"
MOTS_LOCK_FILE="${MOTS_LOCK_FILE:-/run/lock/mots-autodeploy.lock}"
MOTS_SKIP_SYSTEMCTL="${MOTS_SKIP_SYSTEMCTL:-0}"
MOTS_MANIFEST_URL="${MOTS_MANIFEST_URL:-https://github.com/${MOTS_REPO}/releases/download/${MOTS_RELEASE_TAG}/mots-fr-manifest.json}"
MOTS_BUNDLE_URL="${MOTS_BUNDLE_URL:-https://github.com/${MOTS_REPO}/releases/download/${MOTS_RELEASE_TAG}/mots-fr-bundle.tar.gz}"

append_cache_buster() {
  local url="$1"
  case "$url" in
    http://*|https://*)
      if [[ "$url" == *\?* ]]; then
        printf '%s&t=%s' "$url" "$(date +%s)"
      else
        printf '%s?t=%s' "$url" "$(date +%s)"
      fi
      ;;
    *)
      printf '%s' "$url"
      ;;
  esac
}

lock_file="$MOTS_LOCK_FILE"
lock_dir="$(dirname "$lock_file")"
if [[ ! -d "$lock_dir" || ! -w "$lock_dir" ]]; then
  mkdir -p "$MOTS_INSTALL_DIR"
  lock_file="${MOTS_INSTALL_DIR}/.autodeploy.lock"
fi

exec 9>"$lock_file"
if ! flock -n 9; then
  exit 0
fi

TMP_DIR="$(mktemp -d)"
CLEAN_NEXT=0

cleanup() {
  if [[ "$CLEAN_NEXT" -eq 1 ]]; then
    rm -rf "${MOTS_INSTALL_DIR}/server.next" "${MOTS_INSTALL_DIR}/dist.next"
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

MANIFEST_PATH="${TMP_DIR}/mots-fr-manifest.json"
manifest_fetch_url="$(append_cache_buster "$MOTS_MANIFEST_URL")"

curl_rc=0
case "$manifest_fetch_url" in
  http://*|https://*)
    http_code="$(curl -4 -sSL --retry 2 --retry-delay 2 --connect-timeout 15 --max-time 25 \
      -o "$MANIFEST_PATH" -w '%{http_code}' "$manifest_fetch_url")" || curl_rc=$?
    if [[ "$curl_rc" -ne 0 ]]; then
      curl_rc=0
      http_code="$(curl -sSL --retry 2 --retry-delay 2 --connect-timeout 15 --max-time 25 \
        -o "$MANIFEST_PATH" -w '%{http_code}' "$manifest_fetch_url")" || curl_rc=$?
    fi
    if [[ "$curl_rc" -ne 0 ]]; then
      echo "error: failed to fetch manifest from ${MOTS_MANIFEST_URL} (curl exit ${curl_rc})" >&2
      exit "$curl_rc"
    fi
    if [[ "$http_code" == "404" ]]; then
      echo "manifest not found yet (HTTP 404): ${MOTS_MANIFEST_URL}"
      exit 0
    fi
    if [[ ! "$http_code" =~ ^2[0-9][0-9]$ ]]; then
      echo "error: unexpected HTTP status ${http_code} fetching manifest from ${MOTS_MANIFEST_URL}" >&2
      exit 1
    fi
    ;;
  *)
    curl -sSL -o "$MANIFEST_PATH" "$manifest_fetch_url" || curl_rc=$?
    if [[ "$curl_rc" -ne 0 ]]; then
      echo "error: failed to fetch manifest from ${MOTS_MANIFEST_URL} (curl exit ${curl_rc})" >&2
      exit "$curl_rc"
    fi
    ;;
esac

parsed_lines=()
mapfile -t parsed_lines < <(python3 - "$MANIFEST_PATH" <<'PY'
import json
import re
import sys

with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)

if not isinstance(data, dict):
    raise SystemExit("manifest must be a JSON object")

commit = data.get("commit")
bundle_file = data.get("bundleFile")
bundle_sha256 = data.get("bundleSha256")

if not isinstance(commit, str) or not re.fullmatch(r"[0-9a-fA-F]{40}", commit):
    raise SystemExit("manifest field 'commit' must be 40 hex characters")
if (
    not isinstance(bundle_file, str)
    or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", bundle_file)
    or ".." in bundle_file
):
    raise SystemExit("manifest field 'bundleFile' is invalid")
if not isinstance(bundle_sha256, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", bundle_sha256):
    raise SystemExit("manifest field 'bundleSha256' must be 64 hex characters")

print(commit.lower())
print(bundle_file)
print(bundle_sha256.lower())
PY
)

if [[ "${#parsed_lines[@]}" -ne 3 ]]; then
  echo "error: failed to parse manifest metadata" >&2
  exit 1
fi

COMMIT="${parsed_lines[0]}"
BUNDLE_FILE="${parsed_lines[1]}"
BUNDLE_SHA256="${parsed_lines[2]}"

DEPLOYED_SHA_FILE="${MOTS_INSTALL_DIR}/.deployed_sha"
if [[ "$FORCE" -eq 0 && -f "$DEPLOYED_SHA_FILE" ]]; then
  deployed_sha="$(tr -d '[:space:]' < "$DEPLOYED_SHA_FILE" | tr '[:upper:]' '[:lower:]')"
  if [[ "$deployed_sha" == "$COMMIT" ]]; then
    exit 0
  fi
fi

BUNDLE_PATH="${TMP_DIR}/${BUNDLE_FILE}"
bundle_fetch_url="$(append_cache_buster "$MOTS_BUNDLE_URL")"

case "$bundle_fetch_url" in
  http://*|https://*)
    if ! curl -4 -fsSL --retry 2 --retry-delay 2 --connect-timeout 15 --max-time 80 \
      -o "$BUNDLE_PATH" "$bundle_fetch_url"; then
      curl -fsSL --retry 2 --retry-delay 2 --connect-timeout 15 --max-time 80 \
        -o "$BUNDLE_PATH" "$bundle_fetch_url"
    fi
    ;;
  *)
    curl -fsSL -o "$BUNDLE_PATH" "$bundle_fetch_url"
    ;;
esac

actual_sha256="$(sha256sum "$BUNDLE_PATH" | awk '{print tolower($1)}')"
if [[ "$actual_sha256" != "$BUNDLE_SHA256" ]]; then
  echo "error: bundle sha256 mismatch (expected ${BUNDLE_SHA256}, got ${actual_sha256})" >&2
  exit 1
fi

if ! python3 - "$BUNDLE_PATH" <<'PY'
import posixpath
import sys
import tarfile

with tarfile.open(sys.argv[1], "r:gz") as tf:
    for member in tf.getmembers():
        name = member.name
        if name.startswith("/") or ".." in posixpath.normpath(name).split("/"):
            raise SystemExit(f"unsafe path in bundle: {name}")
PY
then
  exit 1
fi

STAGE_DIR="${TMP_DIR}/stage"
mkdir -p "$STAGE_DIR"
tar --no-same-owner -xzf "$BUNDLE_PATH" -C "$STAGE_DIR"

if [[ ! -f "${STAGE_DIR}/server/vps_server.py" ]]; then
  echo "error: staged bundle missing server/vps_server.py" >&2
  exit 1
fi
if [[ ! -f "${STAGE_DIR}/dist/index.html" ]]; then
  echo "error: staged bundle missing dist/index.html" >&2
  exit 1
fi

shopt -s nullglob
server_py_files=("${STAGE_DIR}/server/"*.py)
shopt -u nullglob
if [[ "${#server_py_files[@]}" -eq 0 ]]; then
  echo "error: staged bundle contains no Python files in server/" >&2
  exit 1
fi
python3 -m py_compile "${server_py_files[@]}"

chmod -R u+rwX,go+rX "$STAGE_DIR"
if [[ -d "${STAGE_DIR}/deploy" ]]; then
  find "${STAGE_DIR}/deploy" -type f -name '*.sh' -exec chmod 0755 {} +
fi

mkdir -p "$MOTS_INSTALL_DIR"

CLEAN_NEXT=1
for dir in server dist; do
  rm -rf "${MOTS_INSTALL_DIR}/${dir}.next"
  cp -a "${STAGE_DIR}/${dir}" "${MOTS_INSTALL_DIR}/${dir}.next"
done

had_prev_server=0
had_prev_dist=0
swapped_server=0
swapped_dist=0

rollback_app() {
  echo "error: rolling back server/ and dist/ in ${MOTS_INSTALL_DIR}" >&2
  if [[ "$swapped_server" -eq 1 ]]; then
    rm -rf "${MOTS_INSTALL_DIR}/server.failed"
    if [[ -d "${MOTS_INSTALL_DIR}/server" ]]; then
      mv "${MOTS_INSTALL_DIR}/server" "${MOTS_INSTALL_DIR}/server.failed"
    fi
    if [[ "$had_prev_server" -eq 1 && -d "${MOTS_INSTALL_DIR}/server.prev" ]]; then
      mv "${MOTS_INSTALL_DIR}/server.prev" "${MOTS_INSTALL_DIR}/server"
    fi
    rm -rf "${MOTS_INSTALL_DIR}/server.failed"
  fi
  if [[ "$swapped_dist" -eq 1 ]]; then
    rm -rf "${MOTS_INSTALL_DIR}/dist.failed"
    if [[ -d "${MOTS_INSTALL_DIR}/dist" ]]; then
      mv "${MOTS_INSTALL_DIR}/dist" "${MOTS_INSTALL_DIR}/dist.failed"
    fi
    if [[ "$had_prev_dist" -eq 1 && -d "${MOTS_INSTALL_DIR}/dist.prev" ]]; then
      mv "${MOTS_INSTALL_DIR}/dist.prev" "${MOTS_INSTALL_DIR}/dist"
    fi
    rm -rf "${MOTS_INSTALL_DIR}/dist.failed"
  fi
}

sync_dir_atomic_files() {
  local src_dir="$1"
  local dst_dir="$2"
  local chmod_sh="${3:-0}"
  mkdir -p "$dst_dir"
  while IFS= read -r -d '' src_file; do
    local rel="${src_file#"${src_dir}/"}"
    local dst_file="${dst_dir}/${rel}"
    local dst_parent
    dst_parent="$(dirname "$dst_file")"
    mkdir -p "$dst_parent"
    local tmp_file
    tmp_file="$(mktemp "${dst_parent}/.tmp.XXXXXX")"
    cp -f "$src_file" "$tmp_file"
    if [[ "$chmod_sh" -eq 1 && "$rel" == *.sh ]]; then
      chmod 0755 "$tmp_file"
    else
      chmod 0644 "$tmp_file"
    fi
    mv -f "$tmp_file" "$dst_file"
  done < <(find "$src_dir" -type f -print0)
}

rm -rf "${MOTS_INSTALL_DIR}/server.prev" "${MOTS_INSTALL_DIR}/dist.prev"

if [[ -d "${MOTS_INSTALL_DIR}/server" ]]; then
  mv "${MOTS_INSTALL_DIR}/server" "${MOTS_INSTALL_DIR}/server.prev"
  had_prev_server=1
fi
if ! mv "${MOTS_INSTALL_DIR}/server.next" "${MOTS_INSTALL_DIR}/server"; then
  if [[ "$had_prev_server" -eq 1 && -d "${MOTS_INSTALL_DIR}/server.prev" ]]; then
    mv "${MOTS_INSTALL_DIR}/server.prev" "${MOTS_INSTALL_DIR}/server"
  fi
  exit 1
fi
swapped_server=1

if [[ -d "${MOTS_INSTALL_DIR}/dist" ]]; then
  mv "${MOTS_INSTALL_DIR}/dist" "${MOTS_INSTALL_DIR}/dist.prev"
  had_prev_dist=1
fi
if ! mv "${MOTS_INSTALL_DIR}/dist.next" "${MOTS_INSTALL_DIR}/dist"; then
  if [[ "$had_prev_dist" -eq 1 && -d "${MOTS_INSTALL_DIR}/dist.prev" ]]; then
    mv "${MOTS_INSTALL_DIR}/dist.prev" "${MOTS_INSTALL_DIR}/dist"
  fi
  rollback_app
  exit 1
fi
swapped_dist=1
CLEAN_NEXT=0

if [[ "$MOTS_SKIP_SYSTEMCTL" != "1" ]]; then
  restart_ok=1
  if ! systemctl restart "$MOTS_SERVICE"; then
    restart_ok=0
  else
    sleep 1
    if ! systemctl is-active --quiet "$MOTS_SERVICE"; then
      restart_ok=0
    fi
  fi
  if [[ "$restart_ok" -ne 1 ]]; then
    echo "error: service ${MOTS_SERVICE} failed to restart or stay active" >&2
    rollback_app
    systemctl restart "$MOTS_SERVICE" || true
    exit 1
  fi
fi

if [[ -d "${STAGE_DIR}/deploy" ]]; then
  sync_dir_atomic_files "${STAGE_DIR}/deploy" "${MOTS_INSTALL_DIR}/deploy" 1
fi
if [[ -d "${STAGE_DIR}/migrations" ]]; then
  sync_dir_atomic_files "${STAGE_DIR}/migrations" "${MOTS_INSTALL_DIR}/migrations" 0
fi

if [[ -f "${STAGE_DIR}/BUILD_SHA" ]]; then
  build_sha_tmp="$(mktemp "${MOTS_INSTALL_DIR}/.BUILD_SHA.XXXXXX")"
  cp -f "${STAGE_DIR}/BUILD_SHA" "$build_sha_tmp"
  chmod 0644 "$build_sha_tmp"
  mv -f "$build_sha_tmp" "${MOTS_INSTALL_DIR}/BUILD_SHA"
fi

rm -rf "${MOTS_INSTALL_DIR}/server.prev" "${MOTS_INSTALL_DIR}/dist.prev"

sha_tmp="$(mktemp "${MOTS_INSTALL_DIR}/.deployed_sha.XXXXXX")"
printf '%s\n' "$COMMIT" > "$sha_tmp"
chmod 0644 "$sha_tmp"
mv -f "$sha_tmp" "$DEPLOYED_SHA_FILE"

echo "deployed ${COMMIT:0:7} to ${MOTS_INSTALL_DIR}"
