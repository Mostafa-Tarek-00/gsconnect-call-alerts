#!/usr/bin/env bash
#
# Everything about gettext in one place:
#   translations.sh update   Rewrite the template from the sources, merge it into po/*.po
#   translations.sh check    Fail on an outdated template or an unfinished translation
#   translations.sh compile  Build locale/<language>/LC_MESSAGES/<domain>.mo
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

DOMAIN="$(sed -n 's/.*"gettext-domain"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' metadata.json | head -n 1)"
TEMPLATE="po/$DOMAIN.pot"

require() {
    local tool
    for tool in "$@"; do
        if ! command -v "$tool" >/dev/null; then
            echo "Error: $tool not found. Install the gettext package." >&2
            exit 1
        fi
    done
}

extract_to() {
    find extension.js prefs.js lib -name '*.js' | LC_ALL=C sort | xgettext \
        --files-from=- \
        --from-code=UTF-8 \
        --language=JavaScript \
        --keyword=_ \
        --keyword=N_ \
        --add-comments=Translators \
        --package-name="GSConnect Call Alerts" \
        --msgid-bugs-address="https://github.com/Mostafa-Tarek-00/gsconnect-call-alerts/issues" \
        --output="$1"
}

# The texts alone: line numbers and dates change without any text changing.
list_texts() {
    msgcat --no-location --no-wrap --sort-output "$1" | grep '^msgid '
}

update() {
    require xgettext msgmerge
    extract_to "$TEMPLATE"
    sed -i \
        -e 's/^# SOME DESCRIPTIVE TITLE\.$/# Translation template of GSConnect Call Alerts./' \
        -e '/^# Copyright (C) YEAR/d' \
        -e '/^# FIRST AUTHOR/d' \
        -e 's/charset=CHARSET/charset=UTF-8/' \
        "$TEMPLATE"
    local po
    for po in po/*.po; do
        msgmerge --quiet --update --backup=none --no-fuzzy-matching "$po" "$TEMPLATE"
    done
}

check() {
    require xgettext msgcat msgfmt msgattrib
    local current po unfinished
    current="$(mktemp)"
    trap 'rm -f "$current"' RETURN
    extract_to "$current"
    if ! diff <(list_texts "$TEMPLATE") <(list_texts "$current"); then
        echo "FAIL: $TEMPLATE does not match the sources. Run: make update-translations" >&2
        return 1
    fi
    for po in po/*.po; do
        msgfmt --check --output-file=/dev/null "$po"
        unfinished="$(msgattrib --no-obsolete --untranslated "$po"; msgattrib --no-obsolete --only-fuzzy "$po")"
        if [[ -n "$unfinished" ]]; then
            echo "FAIL: $po has untranslated texts:" >&2
            echo "$unfinished" >&2
            return 1
        fi
        if ! diff <(list_texts "$TEMPLATE") <(msgattrib --no-obsolete "$po" | list_texts -); then
            echo "FAIL: $po does not match the template. Run: make update-translations" >&2
            return 1
        fi
    done
    echo "  Translations are complete: $(basename -s .po -a po/*.po | paste -sd ' ')"
}

compile() {
    require msgfmt
    local po target
    for po in po/*.po; do
        target="locale/$(basename "$po" .po)/LC_MESSAGES"
        mkdir -p "$target"
        msgfmt --output-file="$target/$DOMAIN.mo" "$po"
    done
}

case "${1:-}" in
    update | check | compile) "$1" ;;
    *)
        echo "Usage: $(basename "$0") update|check|compile" >&2
        exit 2
        ;;
esac
