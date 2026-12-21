# Architecture — GSConnect Call Alerts

## 1. Layered Module Structure

Every module belongs to one strict layer so dependencies flow downward, duplication is impossible, and all pure logic is unit-testable outside GNOME Shell under plain `gjs -m`:

```text
gsconnect-call-overlay/
├── extension.js                 # Shell entry point (enable/disable + gettext)
├── prefs.js                     # GTK 4 / Libadwaita entry point (isolated process)
├── metadata.json
├── stylesheet.css
├── schemas/
│   └── org.gnome.shell.extensions.gsconnect-call-overlay.gschema.xml
└── lib/
    ├── constants.js             # Shared enums, D-Bus names, defaults (pure)
    ├── utils/                   # Generic primitives (pure GLib/Gio, NO Shell imports)
    │   ├── binaryLocator.js     # Trusted-path executable lookup
    │   ├── disposables.js       # Deterministic reverse-order cleanup registry
    │   ├── eventEmitter.js      # Safe synchronous JS event bus
    │   ├── gioAsync.js          # Zero-mutation callback-to-Promise wrappers for Gio
    │   ├── i18n.js              # Injected gettext + %s formatter
    │   ├── logger.js            # Prefixed journal logger + runtime debug toggle
    │   ├── math.js              # clamp()
    │   ├── serialQueue.js       # Async FIFO mutex for pactl/session serialization
    │   ├── subprocess.js        # Async Gio.Subprocess with LC_ALL=C
    │   └── timers.js            # Cancellable GLib timeout promise
    ├── helpers/                 # Pure domain logic (NO Shell imports, 100% unit-testable)
    │   ├── alertRule.js         # Custom rule schema (incl. per-rule volume & Quiet Hours bypass), keywords & JSON Export/Import
    │   ├── audioTopology.js     # Maps sinks -> {speaker, wired, external, defaultOutput}
    │   ├── callHistory.js       # Call history model, retention, filter, stats & CSV/JSON export
    │   ├── callNotificationParser.js  # Filters |ringing| / |talking| + extracts muteCall Variant
    │   ├── callRecord.js        # CallRecord factory (incl. startedAtMs)
    │   ├── durationFormatter.js # Live ring timer clock formatting (MM:SS / H:MM:SS)
    │   ├── historyCommon.js     # Shared history retention, timestamps & RFC 4180 UTF-8 CSV builder
    │   ├── messageHistory.js    # Phone message/alert history capture filter, retention, stats & export
    │   ├── monitorPolicy.js     # Multi-monitor placement (active / primary / all)
    │   ├── notificationHistory.js     # Ring-buffer cache for "Pick from Recent"
    │   ├── pactlParser.js       # Parses `LC_ALL=C pactl list sinks`
    │   ├── quietHours.js        # 24-hour / overnight Quiet Hours schedule evaluator
    │   ├── ringPlanner.js       # Pure planner: (mode, topology, config) -> lanes/stops
    │   ├── ringStatusFormatter.js     # Single source of truth for audio status strings
    │   ├── ruleMatcher.js       # Android package extraction, GSConnect normalization & phone rule matcher
    │   ├── sinkClassifier.js    # Classifies internal (HDA/SOF/Asahi)/bluetooth/usb/display/virtual
    │   ├── themeHelper.js       # Presets, WCAG contrast, safe file:// background URI & styles
    │   └── volumePolicy.js      # Single source of truth for 25%/100%/200% caps
    ├── services/                # Side-effecting services
    │   ├── audio/
    │   │   ├── toolchain.js     # Detects pactl, pw-play, paplay & missing-tool issues
    │   │   ├── pactlClient.js   # Async facade over pactl
    │   │   ├── ringtoneLocator.js     # XDG sound-theme discovery + custom path
    │   │   ├── ringtonePlayer.js      # Non-blocking pw-play/paplay runner + killAll()
    │   │   ├── sinkStateGuard.js      # Per-port snapshot/restore + crash-recovery JSON
    │   │   ├── ringSession.js         # Executes multi-lane RingPlan concurrently
    │   │   └── audioManager.js        # High-level audio facade (with mid-ring failover)
    │   ├── jsonHistoryFile.js   # Shared SerialQueue + async Gio.File JSON list store
    │   ├── callHistoryStore.js  # Async local JSON store for call-history.json
    │   ├── messageHistoryStore.js     # Async local JSON store for message-history.json
    │   ├── callTracker.js       # Multi-phone Map<callId, CallRecord> (pure)
    │   ├── gsconnectClient.js   # Async D-Bus: device names + org.gtk.Actions.Activate
    │   └── notificationWatcher.js     # Shell Main.messageTray observer (Shell-only)
    ├── core/                    # Application orchestration
    │   ├── settingsStore.js     # Typed GSettings facade + volume-policy clamping
    │   ├── callCoordinator.js   # Connects tracker + overlay + audio + Quiet Hours + GSConnect
    │   ├── callHistoryRecorder.js     # Bridges |ringing| -> |talking| grace window into CallHistoryStore
    │   ├── alertCoordinator.js  # Custom alert rules, per-rule volume, Quiet Hours, message history & call priority
    │   └── extensionController.js     # Composition root + strict teardown order
    ├── components/              # GNOME Shell UI (St / Clutter / PanelMenu)
    │   ├── common/
    │   │   └── uiPrimitives.js  # GNOME 45–50 box layout, RTL/LTR labels, ActionButton
    │   ├── alertBanner/
    │   │   └── alertBanner.js   # Pinned non-blocking top banner (for both calls & custom app rules)
    │   ├── callOverlay/
    │   │   ├── overlayHeader.js # Audio route pill + Minimize + Maximize + Fullscreen (F11)
    │   │   ├── callDetails.js   # Badge/logo + device/rule title + caller + multi-call + live timer
    │   │   ├── overlayActions.js      # Close / Mute laptop / Mute phone+laptop
    │   │   ├── mirrorOverlay.js # Synced secondary-monitor mirror (reuses CallDetails)
    │   │   └── callOverlay.js   # Wayland-native non-modal addTopChrome overlay (windowed default)
    │   └── tray/
    │       ├── ringModeSubMenu.js     # Quick ring-mode radio submenu
    │       ├── volumeSliderItem.js    # Quick speaker slider (0–100% or 0–200%)
    │       └── trayIndicator.js       # PanelMenu.Button composition wrapper
    └── prefs/                   # GTK 4 / Libadwaita preferences pages (prefs process only)
        ├── rowFactory.js        # Reusable GSettings-bound rows, file/color pickers, toasts & export wiring
        ├── generalPage.js       # Monitoring, overlay/banner style, monitor mode & debug settings
        ├── appearancePage.js    # Live preview, color presets, custom colors, custom background image
        ├── themePreviewCard.js  # Real-time GTK 4 CSS miniature preview card
        ├── audioPage.js         # Ring mode, volume caps, boost opt-in, Quiet Hours, sink & ringtone
        ├── rulesPage.js         # Phone Custom Alerts page (generic examples, Test, Export/Import JSON)
        ├── ruleEditorDialog.js  # Modal rule editor (Presets, Recent, keywords, per-rule volume & Quiet Hours bypass)
        ├── historyPage.js       # History page with Calls | Messages & Alerts switcher
        ├── messageHistorySection.js   # Opt-in phone message/alert history controls, filter & CSV/JSON export
        └── diagnosticsPage.js   # Live tools, audio outputs & GSConnect device probe
```

### Hard Layer Boundary Rules (enforced by `scripts/check.sh`)
1. `lib/utils/`, `lib/helpers/`, `lib/prefs/`, and `prefs.js` **must never** import `resource:///org/gnome/shell/...`.
2. `extension.js`, `lib/core/`, `lib/components/`, and `lib/services/` **must never** import `gi://Gtk`, `gi://Adw`, or `extensions/prefs.js`.
3. No `eval()`, no `new Function()`, no hardcoded device names, no hardcoded `/home/...` paths.

---

## 2. Runtime Component Wiring

```mermaid
flowchart TD
    Ext["extension.js"] --> Ctrl["ExtensionController"]
    Ctrl --> Settings["SettingsStore (GSettings)"]
    Ctrl --> Watcher["NotificationWatcher (Main.messageTray)"]
    Ctrl --> Coord["CallCoordinator"]
    Ctrl --> Tray["TrayIndicator (PanelMenu.Button)"]

    Watcher -- "call-added / call-removed" --> Coord
    Coord --> Tracker["CallTracker (Map)"]
    Coord --> Overlay["CallOverlay (addTopChrome + pushModal)"]
    Coord --> GSC["GSConnectClient (Session D-Bus)"]
    Coord --> Audio["AudioManager"]

    Audio --> Pactl["PactlClient (LC_ALL=C pactl)"]
    Audio --> Guard["SinkStateGuard (per-port snapshot)"]
    Audio --> Session["RingSession"]
    Session --> Guard
    Session --> Player["RingtonePlayer (pw-play / paplay)"]
    Guard -- "pending-audio-restore" --> Settings
```

---

## 3. Incoming Call Data Flow

```mermaid
sequenceDiagram
    participant Phone as Android / GSConnect
    participant Tray as GNOME Main.messageTray
    participant Watch as NotificationWatcher
    participant Coord as CallCoordinator
    participant GSC as GSConnectClient
    participant Audio as AudioManager
    participant UI as CallOverlay

    Phone->>Tray: org.gtk.Notifications.AddNotification(id="<dev>|ringing|<caller>", buttons=[muteCall])
    Tray-->>Watch: source notification-added
    Watch->>Watch: callNotificationParser (accept |ringing|, extract muteCall Variant)
    Watch-->>Coord: call-added(CallRecord)
    Coord->>GSC: GetManagedObjects() -> resolve device Name
    Coord->>Audio: startRing(audioConfig)
    Audio->>Audio: pactl list sinks -> buildTopology -> planRing -> SinkStateGuard.apply -> RingSession
    Coord->>UI: showCall(call, options)
    GSC-->>Coord: deviceName (e.g. "Pixel 9")
    Coord->>UI: update device title live

    alt User clicks "Mute Phone + Laptop"
        UI-->>Coord: mute-phone-requested
        Coord->>Audio: stopRing() -> kill players + restore port/vol/mute
        Coord->>GSC: org.gtk.Actions.Activate('device', [muteTarget], {})
        Coord->>UI: close()
    else Call answered or ended on phone
        Phone->>Tray: RemoveNotification(id)
        Tray-->>Watch: notification destroy(SOURCE_CLOSED)
        Watch-->>Coord: call-removed(id)
        Coord->>Audio: stopRing() -> restore original audio
        Coord->>UI: close() (or showCallEnded if auto-close is off)
    end
```

---

## 4. Why `Main.messageTray` Instead of `Gio.DBusConnection.add_filter()`?

- `Gio.DBusConnection.add_filter()` executes its callback on GDBus's internal worker thread. Invoking a GJS JS closure from a non-main thread causes an immediate **segmentation fault (exit 139)** in SpiderMonkey/GJS.
- In GNOME Shell 45–50, `GtkNotificationDaemon` (`org.gtk.Notifications`) and `FdoNotificationDaemon` (`org.freedesktop.Notifications`) run **inside the GNOME Shell process itself** and publish every notification onto `Main.messageTray` on the main thread.
- `GtkNotificationDaemonNotification` preserves `.id` (or `._id` in GNOME 45), `.title`, `.body` (or `.bannerBodyText`), and `.serialize()` (the exact `a{sv}` dictionary including `buttons` and the `muteCall` target `GLib.Variant`).
- `RemoveNotification` destroys the notification with `MessageTray.NotificationDestroyedReason.SOURCE_CLOSED`, which we distinguish cleanly from `REPLACED` (in-place update) and `EXPIRED` / `DISMISSED`.

---

## 5. Safe Audio State Guard & Crash Recovery

PipeWire stores volume and mute **independently per sink port** (e.g., `analog-output-headphones` vs `analog-output-speaker` on the same PCI sink).

1. Before changing volume, mute, or active port, `SinkStateGuard` captures the original active port and per-port `(volume, muted)` state.
2. Dirty state is persisted as JSON into the internal GSettings key `pending-audio-restore` **before** issuing `pactl set-sink-*`.
3. On normal stop (`Close`, `Mute`, `RemoveNotification`, or `disable()`), all active `pw-play`/`paplay` subprocesses are terminated immediately and every dirty port is restored, switching back to `originalPort` **last** so the user's original port ends up active with its original volume and mute flag.
4. If GNOME Shell crashes mid-ring (`SIGKILL`), `pending-audio-restore` remains populated and `AudioManager.recoverPendingRestore()` restores the user's audio automatically on next `enable()`.

---

## 6. GNOME 45–50 Compatibility Notes

- **Box orientation:** `createBox({vertical: true})` sets `box.layout_manager.orientation = Clutter.Orientation.VERTICAL` (works on GNOME 45–50 without the deprecated `St.BoxLayout:vertical` property).
- **Tray composition:** `TrayIndicator` wraps `new PanelMenu.Button(...)` by composition rather than `GObject.registerClass` subclassing, avoiding `_init` vs ES6 `#private` field ordering issues across GJS versions.
- **Notification properties:** `NotificationWatcher` reads `notification.id ?? notification._id` and `notification.body ?? notification.bannerBodyText`.
- **Chrome tracking (`addTopChrome`):** GNOME Shell 50 removed `affectsInputRegion` from `LayoutManager.addTopChrome` defaults; we pass only `{trackFullscreen: false}` (valid across GNOME 45–50).
- **Zero global prototype mutation:** Uses `lib/utils/gioAsync.js` callback wrappers instead of `Gio._promisify` so Shell internals (`openExtensionPrefs`, etc.) are never altered.
- **Keyboard shortcuts:** `Esc` and `F11` are intercepted in `captured-event` (`Clutter.EventType.KEY_PRESS`) on the overlay root so they work regardless of which child widget holds focus.
