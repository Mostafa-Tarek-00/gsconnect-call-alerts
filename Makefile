SHELL := /usr/bin/env bash
UUID := $(shell sed -n 's/.*"uuid"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' metadata.json | head -n 1)
GLIB_COMPILE_SCHEMAS := $(shell test -x /usr/bin/glib-compile-schemas && echo /usr/bin/glib-compile-schemas || command -v glib-compile-schemas)

# Any ESLint from version 9 on, e.g. ESLINT=eslint for an installed one.
ESLINT ?= npx --yes eslint@10

.PHONY: help compile-schemas compile-locales update-translations check lint test install uninstall pack

help:
	@echo "Targets:"
	@echo "  make compile-schemas  Compile GSettings XML schema"
	@echo "  make compile-locales  Compile po/*.po into locale/"
	@echo "  make update-translations  Update the po files after changing a text"
	@echo "  make check            Validate schema, metadata, translations, ESM syntax, and EGO rules"
	@echo "  make lint             Find undefined names and similar mistakes with ESLint"
	@echo "  make test             Run unit tests under plain gjs"
	@echo "  make install          Compile schema and translations, symlink into ~/.local/share/gnome-shell/extensions/"
	@echo "  make uninstall        Remove extension symlink"
	@echo "  make pack             Build an EGO-ready zip bundle"

compile-schemas:
	$(GLIB_COMPILE_SCHEMAS) --strict schemas/

compile-locales:
	bash scripts/translations.sh compile

update-translations:
	bash scripts/translations.sh update

check:
	bash scripts/check.sh

lint:
	$(ESLINT) .

test:
	gjs -m tests/run.js

install:
	bash scripts/install.sh

uninstall:
	bash scripts/install.sh --uninstall

pack: compile-schemas
	gnome-extensions pack \
		--force \
		--extra-source=lib \
		--extra-source=LICENSE \
		--podir=po \
		--schema=schemas/org.gnome.shell.extensions.gsconnect-call-overlay.gschema.xml \
		.
	@echo "Packed $(UUID).shell-extension.zip"
