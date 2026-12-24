#!/usr/bin/env bash
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
uuid="omp-usage@campanelli"
source_dir="$here/$uuid"

for cmd in gnome-extensions glib-compile-schemas; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "Missing dependency: $cmd" >&2
        exit 1
    fi
done

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

gnome-extensions pack --force --quiet --extra-source=lib --extra-source=icons --extra-source=stylesheet-light.css --out-dir="$out" "$source_dir"
gnome-extensions install --force "$out/$uuid.shell-extension.zip"

data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
installed="$data_home/gnome-shell/extensions/$uuid"
glib-compile-schemas "$installed/schemas"

cat <<EOF
Installed $uuid.

On Wayland, GNOME Shell only loads new extensions after a session restart:
  1. Log out and log back in.
  2. Enable it with: gnome-extensions enable $uuid
  3. Open preferences: gnome-extensions prefs $uuid
EOF
