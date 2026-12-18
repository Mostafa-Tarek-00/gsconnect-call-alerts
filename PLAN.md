# PLAN — task checklist and roadmap

Legend: `[x]` done & verified · `[~]` written & static-checked (needs live GNOME Shell Wayland session) · `[ ]` todo

## Phase 0 — Research
- [x] Read Python prototype (`audio_utils.py`, `call_overlay.py`, `call_watcher.py`)
- [x] Capture real GSConnect notification shape & `muteCall` target variant from prototype log
- [x] Verify `Gio.DBusConnection.add_filter` segfault -> switch to `Main.messageTray` observation
- [x] Inspect GNOME Shell 50 sources (`messageTray`, `notificationDaemon`, `main`, `layout`, `panelMenu`, `popupMenu`, `slider`, `modalDialog`)

## Phase 1 — Foundation
- [x] `metadata.json` (GNOME 45–50), GSettings XML schema, `lib/constants.js`
- [x] `lib/utils/`: `logger`, `i18n`, `math`, `eventEmitter`, `disposables`, `serialQueue`, `timers`, `gioAsync`, `subprocess`, `binaryLocator`
- [x] `lib/helpers/`: `pactlParser`, `sinkClassifier`, `audioTopology`, `volumePolicy`, `ringPlanner`, `callRecord`, `callNotificationParser`, `ringStatusFormatter`, `themeHelper`, `durationFormatter`, `monitorPolicy`, `alertRule`, `ruleMatcher`, `notificationHistory`

## Phase 2 — Services & Core
- [x] `lib/services/audio/`: `toolchain`, `pactlClient`, `ringtoneLocator`, `ringtonePlayer`, `sinkStateGuard`, `ringSession`, `audioManager`
- [x] `lib/services/`: `gsconnectClient`, `callTracker`, `notificationWatcher`
- [x] `lib/core/`: `settingsStore`, `callCoordinator`, `alertCoordinator`, `extensionController`

## Phase 3 — UI Components & Preferences
- [~] `lib/components/common/uiPrimitives.js` (GNOME 45–50 box layout, RTL/LTR labels, `ActionButton`)
- [~] `lib/components/callOverlay/`: `overlayHeader`, `callDetails` (w/ timer + custom icon), `overlayActions`, `mirrorOverlay`, `callOverlay` (non-modal, windowed default)
- [~] `lib/components/alertBanner/`: `alertBanner` (non-blocking floating top banner)
- [~] `lib/components/tray/`: `ringModeSubMenu`, `volumeSliderItem`, `trayIndicator`
- [x] `lib/prefs/`: `rowFactory`, `generalPage`, `appearancePage`, `themePreviewCard`, `audioPage`, `rulesPage`, `ruleEditorDialog`, `diagnosticsPage` (all 5 pages + editor verified live, 0 warnings)
- [x] Root entrypoints: `extension.js`, `prefs.js`, `stylesheet.css`

## Phase 4 — Tooling, Tests & Documentation
- [x] `Makefile`, `scripts/install.sh`, `scripts/check.sh`
- [x] Unit test suite: `tests/{harness,alertCoordinator,audio,calls,display,guard,rules,theme,run}.js` (37/37 passing)
- [x] `README.md`, `README.ar.md`, `docs/ARCHITECTURE.md`, `MEMORY.md`, `PLAN.md`

## Verification Checklist
- [x] `glib-compile-schemas --strict` passes & compiled `schemas/gschemas.compiled`
- [x] `make check`: all 68 JS files parse as valid ESM + EGO/layer/no-`_promisify`/no-`affectsInputRegion` rules pass
- [x] `make test`: 37/37 unit tests pass under `gjs -m` (Phone-only custom rules, `AlertCoordinator` loop + auto-dismiss & phone-clear regression tests, GSConnect normalization, wildcard guard, JSON Export/Import, duration timer, multi-monitor geometry, Asahi/SOF audio & theming)
- [x] Non-modal `CallOverlay` (windowed default, zero `Main.pushModal`) + Pinned Call Banner mode (`call-display-style`: `overlay` | `banner`, never hides on hover/leave)
- [x] Phone-only Custom Alert Rules Engine (Desktop Alerts removed cleanly), 10 Quick Android App Presets, Pick from Recent, built-in generic Examples guide, Test Rule, JSON Export/Import — verified live with 0 GTK 4 / Adwaita warnings
- [x] Full privacy & clean-code audit completed (zero real device IDs, zero personal names/numbers in source, tests, or docs)
- [x] Live GSettings schema + `SettingsStore` defaults (`25%` speaker / `50%` external / boost cap) verified
- [x] Live `GSConnectClient` D-Bus device discovery verified
- [x] Live `AudioManager` ring + exact PipeWire port/volume/mute restoration verified
- [x] Live GTK 4 / Libadwaita prefs instantiation verified (zero warnings)
- [x] Live Wayland GNOME 50 session verification (calls + MacroDroid clearable notification + clean audio restore, 0 Shell errors)
- [x] Permanent EGO UUID (`gsconnect-call-overlay@mostafa-tarek-00.github.io`), GitHub repo URL (`https://github.com/Mostafa-Tarek-00/gsconnect-call-alerts`), and `make pack` EGO zip verified
- [ ] **User step:** Push to GitHub and upload `gsconnect-call-overlay@mostafa-tarek-00.github.io.shell-extension.zip` to `extensions.gnome.org`

## Future Roadmap
- [ ] Arabic gettext catalog (`po/ar.po`) + `gnome-extensions pack --podir`
- [ ] Auto-pause media playback (MPRIS) during ringing and auto-resume on close
- [ ] Crescendo / fade-in ringtone volume option
- [ ] Optional lock-screen support (`unlock-dialog` session mode) after evaluating EGO review requirements
- [ ] Contact avatar display if exposed by GSConnect
