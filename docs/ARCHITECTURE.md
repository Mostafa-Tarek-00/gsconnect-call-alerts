# Architecture — GSConnect Call Alerts

## 1. Layered Module Structure

Every module belongs to one strict layer so dependencies flow downward, duplication is impossible, and all pure logic is unit-testable outside GNOME Shell under plain `gjs -m`:

```text
gsconnect-call-overlay/
├── extension.js                 # Shell entry point (enable/disable + gettext)
├── prefs.js                     # GTK 4 / Libadwaita entry point (isolated process)
├── metadata.json
├── stylesheet.css
├── po/                          # Translation template + translations (compiled into locale/)
├── schemas/
│   └── org.gnome.shell.extensions.gsconnect-call-overlay.gschema.xml
└── lib/
    ├── constants.js             # Shared enums, D-Bus names, defaults (pure)
    ├── utils/                   # Generic primitives (pure GLib/Gio, NO Shell imports)
    │   ├── binaryLocator.js     # Trusted-path executable lookup
    │   ├── debounce.js          # Runs a callback once after a burst of calls
    │   ├── disposables.js       # Deterministic reverse-order cleanup registry
    │   ├── eventEmitter.js      # Safe synchronous JS event bus
    │   ├── gioAsync.js          # Zero-mutation callback-to-Promise wrappers for Gio
    │   ├── i18n.js              # Injected gettext, N_() marker + %s formatter
    │   ├── logger.js            # Prefixed journal logger + runtime debug toggle
    │   ├── math.js              # clamp()
    │   ├── serialQueue.js       # Async FIFO mutex for pactl/session serialization
    │   ├── subprocess.js        # Async Gio.Subprocess with LC_ALL=C
    │   ├── text.js              # truncateText()
    │   └── timers.js            # Cancellable GLib timeout promise
    ├── helpers/                 # Pure domain logic (NO Shell imports, 100% unit-testable)
    │   ├── alertRule.js         # Custom rule schema (incl. per-rule volume, Quiet Hours bypass & repeat policy), keywords & JSON Export/Import
    │   ├── audioTopology.js     # Maps sinks -> {speaker, wired, external, defaultOutput}
    │   ├── callHistory.js       # Call history model, retention, filter, stats & CSV/JSON export
    │   ├── callNotificationParser.js  # Filters |ringing| / |talking| + extracts muteCall Variant
    │   ├── callRecord.js        # CallRecord factory (incl. startedAtMs)
    │   ├── durationFormatter.js # Live ring timer clock formatting (MM:SS / H:MM:SS)
    │   ├── historyCommon.js     # Shared history retention, timestamps & RFC 4180 UTF-8 CSV builder
    │   ├── messageHistory.js    # Phone message/alert history capture filter, retention, stats & export
    │   ├── monitorPolicy.js     # Multi-monitor placement, card & banner geometry incl. HiDPI scale
    │   ├── notificationHistory.js     # Ring-buffer cache for "Pick from Recent"
    │   ├── pactlParser.js       # Parses `LC_ALL=C pactl list sinks`
    │   ├── quietHours.js        # Quiet Hours evaluator: one range or one per weekday, overnight aware
    │   ├── replyContent.js      # Title and text of chat messages, read from GSConnect's reply action
    │   ├── ringPlanner.js       # Pure planner: (mode, topology, config) -> lanes/stops
    │   ├── ringStatusFormatter.js     # Single source of truth for audio status strings
    │   ├── ruleMatcher.js       # Android package extraction, GSConnect normalization & phone rule matcher
    │   ├── shortcutHint.js      # Key combinations shown on the call window
    │   ├── silencePolicy.js     # The one place that decides whether and why the laptop stays quiet
    │   ├── sinkClassifier.js    # Classifies internal (HDA/SOF/Asahi)/bluetooth/usb/display/virtual
    │   ├── textMatcher.js       # Keyword search: whole words, accents, Arabic spelling variants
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
    │   ├── jsonHistoryFile.js   # Async JSON list store: batched writes, etag check, backup of unreadable files
    │   ├── callHistoryStore.js  # Async local JSON store for call-history.json
    │   ├── messageHistoryStore.js     # Async local JSON store for message-history.json
    │   ├── callTracker.js       # Multi-phone Map<callId, CallRecord> (pure)
    │   ├── gsconnectClient.js   # Async D-Bus: device names + org.gtk.Actions.Activate
    │   ├── deviceConnectionMonitor.js # Reports when a phone reconnects (it then re-sends everything)
    │   ├── globalShortcuts.js   # Shortcuts, grabbed only while something rings or is displayed (Shell-only)
    │   ├── gtkNotificationTap.js      # What GSConnect posts and withdraws (Shell-only)
    │   ├── notificationWatcher.js     # Feeds the tracker from the Shell (Shell-only)
    │   ├── phoneNotificationTracker.js  # Notifications -> calls & app alerts, each reported once (pure)
    │   ├── screenLockMonitor.js # Lock screen on / off (Shell-only)
    │   └── silenceMonitor.js    # Do Not Disturb, and a clock for Quiet Hours while something rings
    ├── core/                    # Application orchestration
    │   ├── settingsStore.js     # Typed GSettings facade + volume-policy clamping
    │   ├── callCoordinator.js   # Calls: tracker + overlay / banner + audio + silence policy + GSConnect
    │   ├── callHistoryRecorder.js     # Bridges |ringing| -> |talking| grace window into CallHistoryStore
    │   ├── alertQueue.js        # Alerts that wait, ordered by importance (pure)
    │   ├── alertCoordinator.js  # Custom alert rules, message history & call priority
    │   └── extensionController.js     # Composition root, strict teardown order, resume state
    ├── components/              # GNOME Shell UI (St / Clutter / PanelMenu)
    │   ├── common/
    │   │   ├── displayScale.js  # Scale factor and layout changes of the displays
    │   │   └── uiPrimitives.js  # GNOME 46–51 box layout, RTL/LTR labels, ActionButton
    │   ├── alertBanner/
    │   │   └── alertBanner.js   # Pinned non-blocking top banner (for both calls & custom app rules)
    │   ├── callOverlay/
    │   │   ├── overlayHeader.js # Audio route pill + Minimize + Maximize + Fullscreen (F11)
    │   │   ├── callDetails.js   # Badge/logo + device/rule title + caller + multi-call + live timer
    │   │   ├── overlayActions.js      # Close / Mute laptop / Mute phone+laptop
    │   │   ├── cardPlacement.js # Measures, sizes & positions a card (main and mirror)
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
        ├── audioPage.js         # Ring mode, volume caps, boost opt-in, when to ring, sink & ringtone
        ├── quietHoursGroup.js   # Quiet Hours for all days or per weekday
        ├── timePickerRow.js     # Hours : minutes row
        ├── shortcutRow.js       # Row + dialog that records a keyboard shortcut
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
4. No synchronous file access, no `Gio._promisify`, no `Main.pushModal`, no `add_filter`.
5. Libadwaita rows are built with `createPlainRow()` only.
6. The translation template matches the sources and every translation is complete.

`make lint` (ESLint) is separate because it needs a download. It catches undefined names, which a syntax check accepts.

---

## 2. Runtime Component Wiring

```mermaid
flowchart TD
    Ext["extension.js"] --> Ctrl["ExtensionController"]
    Ctrl --> Settings["SettingsStore (GSettings)"]
    Ctrl --> Watcher["NotificationWatcher"]
    Ctrl --> Alerts["AlertCoordinator"]
    Ctrl --> History["CallHistoryRecorder"]
    Ctrl --> Lock["ScreenLockMonitor"]
    Ctrl --> Keys["GlobalShortcuts"]
    Ctrl --> Coord["CallCoordinator"]
    Ctrl --> Tray["TrayIndicator (PanelMenu.Button)"]

    Tap["GtkNotificationTap"] -- "posted / withdrawn" --> Watcher
    Tray2["Main.messageTray"] -- "closed by the user" --> Watcher
    Device["DeviceConnectionMonitor"] -- "reconnected" --> Watcher
    Watcher --> Phone["PhoneNotificationTracker (pure)"]
    Phone -- "call-added / call-dismissed / call-removed" --> Coord
    Phone -- "notification-observed / observed-removed" --> Alerts
    Phone -- "ringing / talking" --> History
    Alerts --> Audio
    Coord --> Tracker["CallTracker (Map)"]
    Coord --> Overlay["CallOverlay (addTopChrome, never modal)"]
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
    participant Tray as GNOME notification daemon
    participant Watch as NotificationWatcher + PhoneNotificationTracker
    participant Coord as CallCoordinator
    participant GSC as GSConnectClient
    participant Audio as AudioManager
    participant UI as CallOverlay

    Phone->>Tray: org.gtk.Notifications.AddNotification(id="<dev>|ringing|<caller>", buttons=[muteCall])
    Tray-->>Watch: posted (wrapped AddNotificationAsync)
    Watch->>Watch: callNotificationParser (accept |ringing|, extract muteCall Variant)
    Watch-->>Coord: call-added(CallRecord)
    Coord->>GSC: GetManagedObjects() -> resolve device Name
    Coord->>Audio: startRing(audioConfig)
    Audio->>Audio: pactl list sinks -> buildTopology -> planRing -> SinkStateGuard.apply -> RingSession
    Coord->>UI: showCall(call, options)
    GSC-->>Coord: deviceName (e.g. "My Phone")
    Coord->>UI: update device title live

    alt User clicks "Mute Phone + Laptop"
        UI-->>Coord: mute-phone-requested
        Coord->>Audio: stopRing() -> kill players + restore port/vol/mute
        Coord->>GSC: org.gtk.Actions.Activate('device', [muteTarget], {})
        Coord->>UI: close()
    else Call answered or ended on phone
        Phone->>Tray: RemoveNotification(id)
        Tray-->>Watch: withdrawn (wrapped RemoveNotificationAsync)
        Watch-->>Coord: call-removed(id)
        Coord->>Audio: stopRing() -> restore original audio
        Coord->>UI: close() (or showCallEnded if auto-close is off)
    end
```

---

## 4. How Notifications Are Observed

`Gio.DBusConnection.add_filter()` is not an option: GDBus runs the callback on its worker thread, and calling a JS closure from there crashes GJS with a **segmentation fault (exit 139)**.

`GtkNotificationDaemon` (`org.gtk.Notifications`) runs inside the GNOME Shell process, so the extension can look at the same data on the main thread. The signals of `Main.messageTray` alone miss real events, though:

| What happens | Signal of the message tray | How it is noticed |
|---|---|---|
| New notification | `notification-added` | wrapped `AddNotificationAsync` |
| GSConnect updates a notification that is still in the tray (next message of a chat, next call of the same person) | **none** | wrapped `AddNotificationAsync` |
| The phone withdraws a notification the user has already closed | **none** | wrapped `RemoveNotificationAsync` |
| The user closes the GNOME notification | `destroy(DISMISSED)` | message tray |

`GtkNotificationTap` therefore wraps both methods with the `InjectionManager` of the extension. GNOME handles every call first, and `disable()` restores the original methods. Notifications sent over `org.freedesktop.Notifications` are still read from the message tray.

### From notifications to events

A notification is not an event by itself. `PhoneNotificationTracker` remembers what was posted and reports every real event once:

- The same text again within a few seconds is GSConnect adding an icon: ignored.
- The same text again later is a new event only for apps that always send the same text (`alertOnRepeat` of a rule, on by default for MacroDroid).
- What a phone sends right after reconnecting is a replay: known texts are ignored, but each notification only once, and only until the phone pauses for 4 seconds (15 seconds at most). GSConnect passes on no timestamp, so an identical text that really is new cannot be told apart in the first seconds.
- A `|ringing|` notification that is still there after `max-ring-seconds` belongs to a call whose end was never reported: the ring stops, and the next call of that person rings again.

### Which alert is displayed

Only one custom alert is visible at a time. `AlertQueue` keeps the others:

- Importance: rules that bypass Quiet Hours, then looping rules, then the rest.
- While an alert rings, a silent or less important one of another rule waits until the sound ends or the window is closed.
- An alert that was replaced comes back when the newer one is closed, for the rest of its auto-dismiss time.
- During the cooldown of a rule a closed window is not opened again. The latest text appears when the cooldown ends.

### Title and text

GSConnect joins title and text to `title: text`. Chat notifications also carry both parts in the target of their reply action, and `replyContent.js` reads them there. For all others the text is split at the first `": "`.

### What the extension cannot see

- **Ongoing (non-clearable) Android notifications:** KDE Connect on Android does not send them.
- **Anything that arrives while the phone is disconnected**, unless it is still on the phone when it reconnects.
- **Notifications GSConnect fails to process**, for example some that can be replied to but have no title or text.

---

## 5. Safe Audio State Guard & Crash Recovery

PipeWire stores volume and mute **independently per sink port** (e.g., `analog-output-headphones` vs `analog-output-speaker` on the same PCI sink).

1. Before changing volume, mute, or active port, `SinkStateGuard` captures the original active port and per-port `(volume, muted)` state.
2. Dirty state is persisted as JSON into the internal GSettings key `pending-audio-restore` **before** issuing `pactl set-sink-*`.
3. On normal stop (`Close`, `Mute`, `RemoveNotification`, or `disable()`), all active `pw-play`/`paplay` subprocesses are terminated immediately and every dirty port is restored, switching back to `originalPort` **last** so the user's original port ends up active with its original volume and mute flag.
4. If GNOME Shell crashes mid-ring (`SIGKILL`), `pending-audio-restore` remains populated and `AudioManager.recoverPendingRestore()` restores the user's audio automatically on next `enable()`.

---

GSConnect also changes the volume when the phone rings (it lowers the output, and may mute it once the call is answered). `RingSession` applies the ring volume a second time shortly after the start, and `SinkStateGuard` does not unmute an output that something else has muted in the meantime.

If the output disappears while ringing, `pw-play` would continue silently on another device and still report success. It is started with `node.dont-reconnect` and `node.dont-fallback`, so it fails instead, and `AudioManager` plans the ring once more with the outputs that are left.

---

## 6. Lock Screen and Extension Restarts

The extension declares the `unlock-dialog` session mode so that a call can ring while the screen is locked (`ring-when-locked`). Nothing is displayed there: overlay, banners and the panel button are hidden, and global shortcuts are released. App alerts wait until the screen is unlocked; at most 5 are kept.

GNOME also disables and enables extensions in a row whenever another extension is switched off. `ExtensionController.destroy()` returns a small in-memory `ResumeState` with the ringing call, the waiting alerts and the open history entries, and the next controller continues from it.

---

## 7. History Files

Both histories are JSON files that the Shell and the preferences window write independently.

- Writes are collected for a moment and done asynchronously; open entries are saved on `disable()`.
- Every write passes the etag of the version it is based on. If the other process was faster, the file is read again and the change is applied to the new content.
- A file that cannot be parsed is moved to a `.corrupt-…` backup and never overwritten.
- At most 20,000 entries are kept, also with "Unlimited".
- In CSV exports, cells that a spreadsheet could run as a formula are prefixed with an apostrophe.

---

## 8. GNOME 46–51 Compatibility Notes

The extension has been run on GNOME 50 and 51. The code avoids what is known to differ in 46–49, but these versions have not been tested live.

- **Box orientation:** `createBox({vertical: true})` sets `box.layout_manager.orientation = Clutter.Orientation.VERTICAL` instead of the deprecated `St.BoxLayout:vertical`.
- **Tray composition:** `TrayIndicator` wraps `new PanelMenu.Button(...)` by composition rather than `GObject.registerClass` subclassing, avoiding `_init` vs ES6 `#private` field ordering issues across GJS versions.
- **Chrome tracking (`addTopChrome`):** GNOME Shell 50 removed `affectsInputRegion` from `LayoutManager.addTopChrome`; only `{trackFullscreen: false}` is passed.
- **Menus:** GNOME 51 replaced the animation argument of `PopupMenu.close()` by a parameter object. `{animate: false}` closes at once in all versions, because older ones treat an object as "no animation".
- **Focus:** GNOME 51 removed `St.FocusManager.navigate_from_event()`. It is not needed: `Main.ctrlAltTabManager.addGroup()` registers the card as a focus group, and the Shell handles `Tab` inside it. The card itself must not be `can_focus`, or St never moves the focus to its buttons.
- **Zero global prototype mutation:** `lib/utils/gioAsync.js` callback wrappers instead of `Gio._promisify`, so Shell internals (`openExtensionPrefs`, etc.) are never altered.
- **Keyboard:** the overlay never takes the focus, because the user may be typing elsewhere. After a click on it or `Ctrl+Alt+Tab`, `Tab` moves between the buttons, and `Esc` and `F11` are intercepted in `captured-event`. The global shortcuts work without the focus.
- **Measuring:** St loads fonts and paddings when an actor is mapped. `placeCard()` therefore needs a card that is already shown (it may be transparent).
- **HiDPI:** St multiplies the lengths in the stylesheet by the scale factor, but not sizes set from JavaScript. `monitorPolicy.js` multiplies those.
- **Low screens:** when the content does not fit, `placeCard()` adds the class `gco-card-compact` with smaller texts and gaps.
- **Text alignment:** the theme sets it on labels, so centred texts need `text-align` in the stylesheet (`gco-centered`).
- **Icons:** only names that exist in Adwaita are used. `emblem-ok-symbolic`, for example, exists in Yaru but not there.

---

## 9. Translations

`po/gsconnect-call-overlay.pot` is generated from the sources. After changing a text, run `make update-translations` and complete `po/*.po`; `make check` fails otherwise. `make install` compiles them into `locale/`, and `make pack` includes them.

Constants are marked with `N_()` and translated with `_()` where they are displayed. GLib switches translations off when GNOME Shell itself is not translated into the language of the session, so the language support of the distribution has to be installed.
