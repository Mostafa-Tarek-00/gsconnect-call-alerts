# Contributing to GSConnect Call Overlay

Thank you for your interest in **GSConnect Call Overlay**!

## Current Contribution Status
This repository is **public and open-source (GPL-3.0)** so anyone can inspect the code, install it, fork it, and verify how it handles notifications and audio safely.

At this time, **pull requests are temporarily paused** while the maintainer focuses on core stability and initial releases on `extensions.gnome.org`. Please do not open unsolicited pull requests yet — we will update this notice once external contributions open.

## Reporting Bugs
If you find a bug on your GNOME version, Linux distribution, or hardware (including Intel/AMD SOF laptops or Macs running Linux + GNOME), please open an Issue using the Bug Report template and include:
- GNOME Shell version (`gnome-shell --version`) and display server (`echo $XDG_SESSION_TYPE`)
- Linux distribution and GSConnect version
- Relevant journal output (with personal names/numbers redacted):
  ```bash
  journalctl --user -b -o cat /usr/bin/gnome-shell | grep -iE "GSConnect Call Overlay|gsconnect-call-overlay"
  ```

## Local Verification (for Forks)
Before opening anything or publishing a fork, always run:
```bash
make check   # strict GSettings schema, ESM syntax, architecture & EGO checks
make test    # pure-logic unit test suite under plain gjs
```
