SHELL := /usr/bin/env bash
UUID := $(shell sed -n 's/.*"uuid"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' metadata.json | head -n 1)
GLIB_COMPILE_SCHEMAS := $(shell test -x /usr/bin/glib-compile-schemas && echo /usr/bin/glib-compile-schemas || command -v glib-compile-schemas)

.PHONY: help compile-schemas check test install uninstall pack

help:
	@echo "Targets:"
	@echo "  make compile-schemas  Compile GSettings XML schema"
	@echo "  make check            Validate schema, metadata, ESM syntax, and EGO rules"
	@echo "  make test             Run unit tests under plain gjs"
	@echo "  make install          Compile schema and symlink into ~/.local/share/gnome-shell/extensions/"
	@echo "  make uninstall        Remove extension symlink"
	@echo "  make pack             Build an EGO-ready zip bundle"

compile-schemas:
	$(GLIB_COMPILE_SCHEMAS) --strict schemas/

check:
	bash scripts/check.sh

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
		--schema=schemas/org.gnome.shell.extensions.gsconnect-call-overlay.gschema.xml \
		.
	@echo "Packed $(UUID).shell-extension.zip"
