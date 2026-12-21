# GSConnect Call Alerts

A native **GNOME Shell 45–50** extension written in modern **GJS (ESModules)** that displays a prominent, Wayland-native incoming-call **Overlay Window** or **Pinned Floating Banner** above all applications whenever any Android phone connected via **GSConnect** rings — complete with a top-bar quick-control tray, safe dynamic PipeWire / PulseAudio ringtone routing, customizable themes/wallpapers, and custom alert rules for Android apps (MacroDroid, WhatsApp, SMS, and more).

> العربية؟ اقرأ النسخة العربية في [README.ar.md](README.ar.md).  
> Architecture diagrams & engineering notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Screenshots

| Incoming Call Overlay (Windowed, Non-Blocking) | Pinned Floating Banners & Top Bar Tray |
|---|---|
| ![Incoming Call Overlay](docs/screenshots/01-call-overlay.png) | ![Pinned Floating Banner and Top Bar Tray](docs/screenshots/02-pinned-banner-and-tray.png) |

| Preferences — Appearance & Live Preview | Preferences — Custom Phone App Alert Rules |
|---|---|
| ![Preferences Appearance](docs/screenshots/03-prefs-appearance.png) | ![Preferences Custom Alerts](docs/screenshots/04-prefs-alerts.png) |

---

## Why This Extension?

On GNOME / Wayland, incoming phone calls from GSConnect only show a brief system notification that is easy to miss if you are wearing headphones, watching a fullscreen video, coding, or away from your phone. **GSConnect Call Alerts** solves this natively inside GNOME Shell — with zero Python scripts, zero `dbus-monitor`, zero systemd user services, and zero hardcoded device names.

---

## Prerequisites — What You Must Install (and What You Don't Need)

| Component | Required? | Details |
|---|---|---|
| **GNOME Shell 45 – 50** | **Required** | Works on Wayland and X11 across Ubuntu, Fedora, Arch, Debian, openSUSE, and Linux on Mac (Intel Macs & Apple Silicon via Asahi Linux). |
| **GSConnect** (GNOME Shell Extension) | **Required** | Must be installed and enabled on GNOME (`gsconnect@andyholmes.github.io`). **Do NOT use the standalone `kdeconnect` desktop app** — GSConnect is GNOME's native implementation and conflicts with the standalone KDE Connect desktop daemon. |
| **KDE Connect** (Android App) | **Required** | Install on your Android phone from [Google Play](https://play.google.com/store/apps/details?id=org.kde.kdeconnect_tp) or [F-Droid](https://f-droid.org/packages/org.kde.kdeconnect_tp/), then pair it with GSConnect. |
| **PipeWire / PulseAudio tools** (`pactl` + `pw-play` or `paplay`) | **Recommended** | Preinstalled on most GNOME desktops. Needed for laptop ringtone playback and safe volume/output routing; if missing, the visual overlay still works gracefully with a clear notice. |
| **Chrome / Firefox GSConnect Extension** | **Not required** | Browser extensions for GSConnect are completely unrelated and **not needed**. |
| **GNOME Shell Browser Connector** | **Optional** | Not required to run this extension. Only needed if you prefer installing extensions from `extensions.gnome.org` via a web browser (alternatively, use the **Extension Manager** app or `gnome-extensions install`). |

### Installing System Audio Dependencies (if missing)

- **Ubuntu / Debian:**
  ```bash
  sudo apt install pipewire-bin pulseaudio-utils libglib2.0-bin
  ```
- **Fedora:**
  ```bash
  sudo dnf install pipewire-utils pulseaudio-utils glib2
  ```
- **Arch Linux:**
  ```bash
  sudo pacman -S pipewire libpulse glib2
  ```

---

## Key Features

- **Wayland-Native Non-Blocking Call Display (`Overlay Window` or `Pinned Floating Banner`):**
  - Choose in **Preferences → General → Incoming Call Display Style**:
    - **Overlay Window** *(default)*: opens as a centered floating card (`Windowed`, never forces `F11` or locks your desktop!) with **Minimize**, **Maximize / Restore** (respects Top Bar & Dock), opt-in **Full Screen (`F11`)**, `Esc` to close, and **Multi-Monitor Mode** (`Active`, `Primary`, or `All monitors`).
    - **Pinned Floating Banner**: stays pinned at the top of the screen above all windows (never disappears when hovering or moving the mouse away!) until you click `×`, mute the phone, or expand it into the full window.
  - Both styles include a **live ring duration timer** (`Ringing • MM:SS`), **Mute / Unmute laptop ringtone**, dynamic **Mute Phone + Laptop** (shown only when GSConnect supplies `muteCall`), and full Arabic/English (**RTL/LTR**) typography support.
- **Safe & Dynamic Audio Management & Quiet Hours:**
  - Automatically discovers internal speakers, 3.5mm wired headphones, and Bluetooth / USB / Type-C devices via `LC_ALL=C pactl list sinks`.
  - Supports classic HDA laptops, modern Intel/AMD SOF/UCM2 split-sink laptops, Intel Macs running Linux, and Apple Silicon Macs running Asahi Linux (`speakersafetyd` DSP filter-chain).
  - **Safe volume defaults:** **25%** on laptop speakers (capped at 100% by default; opt-in boost up to **200%** with a warning in Preferences); **50%** on headphones & external devices (**always** capped at 100%).
  - Six ring modes: `alternate`, `speaker_only`, `wired_only`, `external_only`, `external_and_speaker`, `silent`, plus **Override mute & restore** and **Fallback to laptop speakers** (including automatic mid-ring failover if an external headphone disconnects mid-call).
  - **Quiet Hours (`Preferences → Audio`):** optional 24-hour schedule (supports overnight windows like `23:00 – 07:00`) that keeps visual call overlays and banners visible while muting laptop ringtones automatically, with an option to silence custom app alerts too (while allowing individual emergency rules to bypass Quiet Hours).
  - Per-port volume, mute, and active-port snapshot & restoration on close, mute, call end, `disable()`, and crash recovery via GSettings.
- **Custom Phone App Alert Rules (`Preferences → Alerts`):**
  - Trigger a **Pinned Floating Banner** or **Full Overlay Window** with custom logo, colors, **per-rule ring volume** (e.g. `120%` for emergency alerts or `35%` for VIP chats, respecting the global boost policy & 100% headphone cap), optional **Bypass Quiet Hours (Emergency)** flag, and custom sound for specific mirrored Android apps via GSConnect (e.g. **MacroDroid**, **WhatsApp** VIP contacts, **SMS** alerts).
  - Includes **10 Quick App Presets**, **Pick from Recent Phone Notifications**, **Include / Exclude** keyword & contact filtering, **Test Rule**, sound modes (`Once`, `Repeat N`, `Loop`, `Silent`), anti-spam cooldown, auto-dismiss, auto-close when cleared on the phone, strict incoming-call priority, and **JSON Export / Import**.
- **Customizable Appearance & Live Preview (`Preferences → Appearance`):**
  - Real-time miniature preview card inside Preferences + **"Preview Full Overlay"** silent preview button, 5 curated presets, custom background & accent color pickers (automatic WCAG text contrast), and custom background wallpapers (`Cover` / `Contain` + adjustable dimming).
- **Opt-In Local Call & Message History (`Preferences → History`):**
  - **Both Call History and Message/Alert History are disabled by default** for privacy and stored strictly locally under `~/.local/share/gsconnect-call-overlay/` (test and preview alerts are never recorded).
  - **Calls view:** logs incoming (`Answered` / `Missed`) and optional `Outgoing` calls with caller name, phone device, timestamp, **ring duration**, and **talk duration**.
  - **Messages & Alerts view:** choose whether to log **Matched Alert Rules only**, **Selected Android Apps** (quick toggles for WhatsApp, MacroDroid, Telegram, SMS, etc., plus custom package IDs), or **All Mirrored Phone Notifications**.
  - Both views support configurable retention (**200 entries** default, custom cap `10–10,000`, or **Unlimited**), live search & filter dropdowns, summary statistics, pagination, single-entry delete, Clear All confirmation, and **Export to CSV (UTF-8) / JSON**.
- **Top Bar Tray (`PanelMenu.Button`):**
  - Persistent **Monitor Incoming Calls** toggle (survives logins/reboots) and live **Quiet Hours active** notice when scheduled silence is in effect.
  - Quick **Ring Mode** selector & **Speaker Ring Volume** slider.
  - Clickable **Last missed call** preview (shown when Call History is enabled) + one-click **Call History** shortcut jumping straight to `Preferences → History`.
  - **Test Ring Overlay** / **Stop Test Ring**, **Stop Ringing / Close Overlay**, **Show Incoming Call Overlay** (when minimized), and **Preferences**.

---

## Custom Phone App Alert Examples (`Preferences → Alerts`)

You do **not** need to memorize Android package names — use **Quick App Preset** or **Pick from Recent Phone Notifications** (or copy the text after `?id=` in any app's Google Play Store URL).

| Goal | App Package ID | Search In | Include Keywords | Exclude Keywords | Suggested Style |
|---|---|---|---|---|---|
| **MacroDroid** network / Wi-Fi alerts only | `com.arlosoft.macrodroid` | Title & Body | `Network Lost, Wi-Fi Off` | `Airplane Mode` | Pinned Banner or Overlay + Repeat/Loop |
| **WhatsApp** selected VIP contacts only | `com.whatsapp` | Title / Sender only | `Contact 1, Contact 2, Family Group` | *(empty)* | Overlay Window or Banner + Play once |
| **SMS** from a specific sender | `com.google.android.apps.messaging` | Title / Sender only | `CarrierName` | *(empty)* | Pinned Banner + Play once |

> **Tip for MacroDroid / automation apps:** KDE Connect on Android skips **ongoing / non-clearable** notifications by design. In MacroDroid's **Display Notification** action, leave **"Prevent notification from being cleared"** unchecked (and ensure MacroDroid is enabled in **KDE Connect → Plugin Settings → Notification Sync**).

---

## Installation

### Option 1: Install from Source (Local / Development)
```bash
# 1. Clone the repository
git clone https://github.com/Mostafa-Tarek-00/gsconnect-call-alerts.git
cd gsconnect-call-alerts

# 2. Compile GSettings schemas and symlink into ~/.local/share/gnome-shell/extensions/
make install

# 3. On Wayland, log out and log back in so GNOME Shell discovers the extension.
#    (On X11, press Alt+F2, type r, and press Enter.)

# 4. Enable the extension
gnome-extensions enable gsconnect-call-overlay@mostafa-tarek-00.github.io

# 5. Open Preferences
gnome-extensions prefs gsconnect-call-overlay@mostafa-tarek-00.github.io
```

Uninstall the symlink at any time:
```bash
make uninstall
```

### Option 2: Install from a Release `.zip` Bundle
```bash
gnome-extensions install --force gsconnect-call-overlay@mostafa-tarek-00.github.io.shell-extension.zip
# Log out and log back in on Wayland, then:
gnome-extensions enable gsconnect-call-overlay@mostafa-tarek-00.github.io
```

---

## Development, Testing & Packaging for `extensions.gnome.org`

```bash
# Validate GSettings XML (--strict), metadata.json, ESM syntax across all JS files,
# architectural layer boundaries, and extensions.gnome.org review rules:
make check

# Run the pure-logic unit test suite under plain gjs (no GNOME Shell needed):
make test

# Build a clean extensions.gnome.org submission archive (.shell-extension.zip):
make pack
```

Monitor live GNOME Shell logs during development:
```bash
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -iE "GSConnect Call Alerts|gsconnect-call-overlay"
```

---

## `extensions.gnome.org` Compliance

- Strictly symmetrical `enable()` / `disable()`: all signals tracked in `Disposables`, timers cleared, subprocesses killed synchronously, chrome removed via `Main.layoutManager.removeChrome()`, audio state restored cleanly.
- Zero blocking synchronous subprocesses on the main loop (`Gio.Subprocess` async everywhere).
- Zero `Gio._promisify` global prototype mutations, zero `eval()` / `new Function()`, strict Shell vs GTK 4 `prefs.js` import separation.
- All user-visible strings wrapped in gettext (`_()`).

---

## License

GNU General Public License v3.0 — see [LICENSE](LICENSE).
