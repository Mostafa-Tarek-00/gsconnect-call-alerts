---
name: Bug Report
about: Report a crash, audio routing issue, or UI bug (please redact personal phone numbers/names)
title: "[Bug]: "
labels: bug
---

## Environment
- **Linux Distro:** (e.g. Ubuntu 25.04, Fedora 42, Arch Linux, Fedora Asahi Remix)
- **GNOME Shell Version:** (`gnome-shell --version`)
- **Session Type:** (Wayland / X11)
- **GSConnect Version:**
- **Audio Server:** (PipeWire / PulseAudio — `pactl info | grep "Server Name"`)
- **Extension Version:**

## What Happened?
Describe the issue clearly.

## Steps to Reproduce
1. ...
2. ...

## Logs (Please redact any personal names or phone numbers)
```text
# Output of:
# journalctl --user -b -o cat /usr/bin/gnome-shell | grep -iE "GSConnect Call Overlay|gsconnect-call-overlay"
```
