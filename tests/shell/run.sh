#!/usr/bin/env bash
# Headless screenshot harness for OMP Usage.
# Usage: tests/shell/run.sh <light|dark> <fake-mode> <output.png> [key=value ...]
# Never touches the real user dconf: HOME and all XDG dirs are temporary.
set -euo pipefail

if [[ $# -lt 3 ]]; then
    echo "usage: $0 <light|dark> <fake-mode> <output.png> [key=value ...]" >&2
    exit 2
fi

theme=$1
mode=$2
out=$3
shift 3

case "$theme" in
    light|dark) ;;
    *)
        echo "theme must be 'light' or 'dark'" >&2
        exit 2
        ;;
esac

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
uuid="omp-usage@campanelli"
harness_uuid="omp-usage-harness@campanelli"

mkdir -p "$(dirname "$out")"
out="$(cd "$(dirname "$out")" && pwd)/$(basename "$out")"
rm -f "$out"

tmp=$(mktemp -d)
cleanup() {
    if [[ "${KEEP_TMP:-0}" != "1" ]]; then
        rm -rf "$tmp"
    fi
}
trap cleanup EXIT

mkdir -p "$tmp/home" "$tmp/config" "$tmp/data" "$tmp/cache" "$tmp/runtime" "$tmp/data/omp"
: > "$tmp/data/omp/stats.db"
chmod 700 "$tmp/runtime"

ext_dir="$tmp/data/gnome-shell/extensions"
mkdir -p "$ext_dir"
cp -a "$root/$uuid" "$ext_dir/$uuid"
cp -a "$root/tests/shell/harness" "$ext_dir/$harness_uuid"

# User-level schema so the gsettings CLI sees the extension schema too.
schema_dir="$tmp/data/glib-2.0/schemas"
mkdir -p "$schema_dir"
cp "$root/$uuid/schemas/"*.xml "$schema_dir/"
glib-compile-schemas "$schema_dir"
glib-compile-schemas "$ext_dir/$uuid/schemas"

export HOME="$tmp/home"
export XDG_CONFIG_HOME="$tmp/config"
export XDG_DATA_HOME="$tmp/data"
export XDG_CACHE_HOME="$tmp/cache"
export XDG_RUNTIME_DIR="$tmp/runtime"
export FAKE_OMP_MODE="$mode"
export FAKE_OMP_LOG="$tmp/fake-omp.log"
export HARNESS_SHOT="$out"
export HARNESS_ENABLED_EXTENSIONS="['$uuid', '$harness_uuid']"
unset DISPLAY WAYLAND_DISPLAY WAYLAND_SOCKET || true

log="$tmp/shell.log"

session_script='
set -euo pipefail
theme=$1; root=$2; uuid=$3; harness_uuid=$4; shift 4

gsettings set org.gnome.desktop.interface color-scheme "prefer-$theme"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "$HARNESS_ENABLED_EXTENSIONS"
gsettings set org.gnome.shell.extensions.omp-usage omp-path "$root/tests/fake-omp"

for pair in "$@"; do
    key=${pair%%=*}
    val=${pair#*=}
    if [[ "$key" == "tab" ]]; then
        export HARNESS_TAB="$val"
        continue
    fi
    if [[ "$key" == "expand" ]]; then
        export HARNESS_EXPAND="$val"
        continue
    fi
    if [[ "$key" == "period" ]]; then
        export HARNESS_PERIOD="$val"
        continue
    fi
    gsettings set org.gnome.shell.extensions.omp-usage "$key" "$val"
done

exec timeout -k 5 60 gnome-shell --headless --virtual-monitor 1280x900
'

set +e
dbus-run-session -- bash -c "$session_script" harness "$theme" "$root" "$uuid" "$harness_uuid" "$@" >"$log" 2>&1
rc=$?
set -e

failed=0
if [[ $rc -ne 0 ]]; then
    echo "gnome-shell exited with status $rc" >&2
    failed=1
fi
if [[ ! -s "$out" ]]; then
    echo "screenshot was not created: $out" >&2
    failed=1
fi
if grep -q "JS ERROR" "$log"; then
    echo "shell log contains JS ERROR" >&2
    failed=1
fi
if grep -qE "omp-usage@campanelli/.*\.js:[0-9]+" "$log"; then
    echo "shell log contains an extension stack trace" >&2
    failed=1
fi

if [[ $failed -ne 0 ]]; then
    echo "---- shell log ----" >&2
    cat "$log" >&2
    exit 1
fi

echo "screenshot written to $out"
