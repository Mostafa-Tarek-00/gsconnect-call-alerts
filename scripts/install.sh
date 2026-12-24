#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UUID="$(sed -n 's/.*"uuid"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$ROOT_DIR/metadata.json" | head -n 1)"

if [[ -z "$UUID" ]]; then
    echo "Error: could not read uuid from $ROOT_DIR/metadata.json" >&2
    exit 1
fi

EXT_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
TARGET="$EXT_DIR/$UUID"

if [[ "${1:-}" == "--uninstall" ]]; then
    if [[ -L "$TARGET" || -e "$TARGET" ]]; then
        rm -rf "$TARGET"
        echo "Removed: $TARGET"
    else
        echo "Not installed at: $TARGET"
    fi
    exit 0
fi

GLIB_COMPILE_SCHEMAS="/usr/bin/glib-compile-schemas"
if [[ ! -x "$GLIB_COMPILE_SCHEMAS" ]]; then
    GLIB_COMPILE_SCHEMAS="$(command -v glib-compile-schemas)"
fi

echo "Compiling GSettings schemas..."
"$GLIB_COMPILE_SCHEMAS" --strict "$ROOT_DIR/schemas"

if command -v msgfmt >/dev/null; then
    echo "Compiling translations..."
    bash "$ROOT_DIR/scripts/translations.sh" compile
else
    echo "gettext not found: the extension will be in English only."
fi

mkdir -p "$EXT_DIR"
if [[ -L "$TARGET" ]]; then
    rm "$TARGET"
elif [[ -e "$TARGET" ]]; then
    echo "Error: $TARGET already exists and is not a symlink. Remove it first." >&2
    exit 1
fi

ln -s "$ROOT_DIR" "$TARGET"
echo "Installed symlink: $TARGET -> $ROOT_DIR"
echo
echo "Next steps:"
echo "  1. On Wayland, log out and log back in so GNOME Shell discovers the new extension."
echo "  2. Enable it:  gnome-extensions enable $UUID"
echo "  3. Open prefs: gnome-extensions prefs $UUID"
echo "  4. Logs:       journalctl -f -o cat /usr/bin/gnome-shell | grep -iE 'GSConnect Call Alerts|$UUID'"
