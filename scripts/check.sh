#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

GLIB_COMPILE_SCHEMAS="/usr/bin/glib-compile-schemas"
if [[ ! -x "$GLIB_COMPILE_SCHEMAS" ]]; then
    GLIB_COMPILE_SCHEMAS="$(command -v glib-compile-schemas)"
fi

echo "==> Checking GSettings schema..."
"$GLIB_COMPILE_SCHEMAS" --strict --dry-run "$ROOT_DIR/schemas"

echo "==> Checking metadata.json..."
python3 -c "
import json, sys
with open('$ROOT_DIR/metadata.json', encoding='utf-8') as f:
    meta = json.load(f)
for key in ('uuid', 'name', 'description', 'shell-version', 'settings-schema'):
    assert key in meta and meta[key], f'Missing metadata key: {key}'
print('  UUID:', meta['uuid'], 'Shell versions:', ', '.join(meta['shell-version']))
"

echo "==> Checking ESM syntax on all JavaScript files..."
NODE_BIN="$(command -v node || true)"
if [[ -n "$NODE_BIN" ]]; then
    JS_COUNT=0
    while IFS= read -r -d '' file; do
        "$NODE_BIN" --input-type=module --check < "$file"
        JS_COUNT=$((JS_COUNT + 1))
    done < <(find "$ROOT_DIR" -maxdepth 5 -name '*.js' -not -path '*/.*' -print0 | sort -z)
    echo "  Parsed $JS_COUNT JavaScript files cleanly."
else
    echo "  Warning: node not found; skipping standalone ESM syntax check."
fi

echo "==> Checking architecture & EGO review boundaries..."
# 1. Pure layers must never import GNOME Shell UI modules.
if grep -rn "resource:///org/gnome/shell" "$ROOT_DIR/lib/utils" "$ROOT_DIR/lib/helpers" "$ROOT_DIR/lib/prefs" "$ROOT_DIR/prefs.js" 2>/dev/null; then
    echo "FAIL: Forbidden Shell import in pure/prefs layer!" >&2
    exit 1
fi

# 2. Shell modules must never import Gtk/Adw/prefs.
if grep -rnE "gi://(Gtk|Adw)|extensions/prefs\.js" "$ROOT_DIR/extension.js" "$ROOT_DIR/lib/core" "$ROOT_DIR/lib/components" "$ROOT_DIR/lib/services" 2>/dev/null; then
    echo "FAIL: Forbidden GTK/Adw import in Shell extension layer!" >&2
    exit 1
fi

# 3. No eval() or new Function() (EGO rule).
if grep -rnE "\beval\s*\(|new\s+Function\s*\(" "$ROOT_DIR/extension.js" "$ROOT_DIR/prefs.js" "$ROOT_DIR/lib" 2>/dev/null; then
    echo "FAIL: Forbidden eval() / new Function() detected!" >&2
    exit 1
fi

# 4. No Gio._promisify global prototype mutations (breaks Shell internals).
if grep -rn "Gio\._promisify" "$ROOT_DIR/extension.js" "$ROOT_DIR/prefs.js" "$ROOT_DIR/lib" 2>/dev/null; then
    echo "FAIL: Forbidden Gio._promisify prototype mutation detected!" >&2
    exit 1
fi

# 5. No GNOME 50-incompatible addTopChrome parameter `affectsInputRegion`.
if grep -rn "affectsInputRegion" "$ROOT_DIR/extension.js" "$ROOT_DIR/lib" 2>/dev/null; then
    echo "FAIL: Deprecated affectsInputRegion parameter detected (removed in GNOME 50)!" >&2
    exit 1
fi

# 6. No hardcoded device names or personal paths in source code.
if grep -rnE "HONOR|/home/" "$ROOT_DIR/extension.js" "$ROOT_DIR/prefs.js" "$ROOT_DIR/lib" "$ROOT_DIR/schemas" "$ROOT_DIR/stylesheet.css" 2>/dev/null; then
    echo "FAIL: Hardcoded device name or home path found in source!" >&2
    exit 1
fi

echo "All static checks passed."
