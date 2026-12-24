/**
 * Shared constants. Pure data: safe to import from the Shell process, the
 * preferences process and plain-gjs unit tests.
 */

export const EXTENSION_NAME = 'GSConnect Call Alerts';
export const SETTINGS_SCHEMA_ID = 'org.gnome.shell.extensions.gsconnect-call-overlay';

/** D-Bus identifiers exposed by the GSConnect GNOME Shell extension. */
export const GSConnect = Object.freeze({
    APP_ID: 'org.gnome.Shell.Extensions.GSConnect',
    OBJECT_PATH: '/org/gnome/Shell/Extensions/GSConnect',
    DEVICE_INTERFACE: 'org.gnome.Shell.Extensions.GSConnect.Device',
    OBJECT_MANAGER_INTERFACE: 'org.freedesktop.DBus.ObjectManager',
    ACTIONS_INTERFACE: 'org.gtk.Actions',
    MUTE_CALL_ACTION: 'muteCall',
    APP_ACTION_PREFIX: 'app.',
    DBUS_TIMEOUT_MS: 2000,
});

/** GSConnect notification ids look like `<device_id>|<state>|<caller>`. */
export const NOTIFICATION_ID_SEPARATOR = '|';
export const CallState = Object.freeze({RINGING: 'ringing', TALKING: 'talking'});
export const CallSource = Object.freeze({
    GSCONNECT: 'gsconnect',
    FDO_FALLBACK: 'fdo-fallback',
    TEST: 'test',
    PREVIEW: 'preview',
    ALERT: 'alert',
});

export const AlertDisplayStyle = Object.freeze({
    BANNER: 'banner',
    OVERLAY: 'overlay',
});
export const ALERT_DISPLAY_STYLES = Object.freeze(Object.values(AlertDisplayStyle));

export const AlertMatchField = Object.freeze({
    TITLE: 'title',
    BODY: 'body',
    BOTH: 'both',
});
export const ALERT_MATCH_FIELDS = Object.freeze(Object.values(AlertMatchField));

export const AlertSoundMode = Object.freeze({
    ONCE: 'once',
    REPEAT: 'repeat',
    LOOP: 'loop',
    SILENT: 'silent',
});
export const ALERT_SOUND_MODES = Object.freeze(Object.values(AlertSoundMode));
export const DEVICE_ID_PATTERN = /^[\w-]{4,64}$/;

/** Words that disqualify a fallback (freedesktop) notification from being an incoming call. */
export const FDO_IGNORE_KEYWORDS = Object.freeze([
    'missed', 'ended', 'outgoing', 'ongoing', 'active call',
    'فائتة', 'لم يرد', 'انتهت', 'صادرة', 'جارية',
]);
export const FDO_INCOMING_KEYWORDS = Object.freeze([
    'incoming call', 'is calling', 'مكالمة واردة', 'يتصل بك',
]);

export const RingMode = Object.freeze({
    ALTERNATE: 'alternate',
    SPEAKER_ONLY: 'speaker_only',
    WIRED_ONLY: 'wired_only',
    EXTERNAL_ONLY: 'external_only',
    EXTERNAL_AND_SPEAKER: 'external_and_speaker',
    SILENT: 'silent',
});
/** Display order for menus and preference rows. */
export const RING_MODES = Object.freeze(Object.values(RingMode));

/** Output category a ring can be routed to. Determines the volume cap. */
export const RouteKind = Object.freeze({
    SPEAKER: 'speaker',
    WIRED: 'wired',
    EXTERNAL: 'external',
    DEFAULT: 'default',
});

export const RingState = Object.freeze({
    IDLE: 'idle',
    RINGING: 'ringing',
    MUTED: 'muted',
    SILENT_MODE: 'silent-mode',
    QUIET_HOURS: 'quiet-hours',
    DO_NOT_DISTURB: 'do-not-disturb',
    SCREEN_LOCKED: 'screen-locked',
    NO_PLAYER: 'no-player',
    NO_RINGTONE: 'no-ringtone',
    NO_ROUTE: 'no-route',
    FAILED: 'failed',
});

/** States in which the laptop stays quiet on purpose (nothing is broken). */
export const SILENCED_RING_STATES = Object.freeze([
    RingState.MUTED,
    RingState.SILENT_MODE,
    RingState.QUIET_HOURS,
    RingState.DO_NOT_DISTURB,
    RingState.SCREEN_LOCKED,
]);

export const ToolchainIssue = Object.freeze({
    PACTL_MISSING: 'pactl-missing',
    PLAYER_MISSING: 'player-missing',
});
export const PlayerKind = Object.freeze({PW_PLAY: 'pw-play', PAPLAY: 'paplay'});

export const Volume = Object.freeze({
    MIN: 0,
    MAX_STANDARD: 100,
    MAX_BOOST: 200,
    STEP: 5,
});

export const Timing = Object.freeze({
    /** Time PipeWire needs after a port switch before volume can be set reliably. */
    PORT_SETTLE_MS: 150,
    OVERLAY_FADE_MS: 180,
    /**
     * GSConnect fades the output to 15% during the first second of a call, so
     * the ring volume is re-applied once just after that fade has finished.
     */
    VOLUME_REASSERT_MS: 1300,
});

/** Safety limit for a ring whose "call ended" message never arrives. */
export const MaxRing = Object.freeze({DEFAULT_SEC: 120, MIN_SEC: 30, MAX_SEC: 600});

/** How repeated GSConnect notifications are told apart from new events. */
export const NotificationTiming = Object.freeze({
    /** Same content again this soon is GSConnect refreshing the icon. */
    ICON_REFRESH_MS: 3000,
    /** Same ringing/talking notification again within this time is the same call. */
    SAME_CALL_MS: 10000,
    /**
     * After (re)connecting, the phone sends its active notifications again, one
     * right after the other. The first arrives within START; the last one is
     * followed by a pause longer than GAP. MAX is for phones that never pause.
     */
    RECONNECT_REPLAY_START_MS: 5000,
    RECONNECT_REPLAY_GAP_MS: 4000,
    RECONNECT_REPLAY_MAX_MS: 15000,
    /** An alert displayed later than this (after a call or unlocking) makes no sound. */
    FRESH_ALERT_MS: 120000,
    MAX_TRACKED: 200,
});

/** Alerts kept back while a call is active or the screen is locked. */
export const MAX_DEFERRED_ALERTS = 5;

/** Why a custom alert cannot be displayed right now. */
export const AlertBlocker = Object.freeze({CALL: 'call', LOCKED: 'locked'});

/**
 * Android automation apps. They re-send the very same text for every new
 * event, so an identical repeat from them is a new alert.
 */
export const AUTOMATION_APP_IDS = Object.freeze([
    'com.arlosoft.macrodroid',
    'net.dinglisch.android.taskerm',
    'com.llamalab.automate',
]);

export const BackgroundSize = Object.freeze({
    COVER: 'cover',
    CONTAIN: 'contain',
});

export const MonitorMode = Object.freeze({
    ACTIVE: 'active',
    PRIMARY: 'primary',
    ALL: 'all',
});
export const MONITOR_MODES = Object.freeze(Object.values(MonitorMode));

export const OverlayTheme = Object.freeze({
    DEFAULT_BG_COLOR: '#18090c',
    DEFAULT_ACCENT_COLOR: '#ff6b7c',
    DEFAULT_DIM_OPACITY: 55,
    MIN_DIM_OPACITY: 0,
    MAX_DIM_OPACITY: 95,
});

export const RESTORE_SNAPSHOT_VERSION = 1;
export const NO_PORT = '';
export const AUTO_SINK = 'auto';
export const DEFAULT_RINGTONE_NAME = 'phone-incoming-call';

export const CallDirection = Object.freeze({
    INCOMING: 'incoming',
    OUTGOING: 'outgoing',
});

export const CallOutcome = Object.freeze({
    ANSWERED: 'answered',
    MISSED: 'missed',
    OUTGOING: 'outgoing',
});

export const CallHistoryDefaults = Object.freeze({
    VERSION: 1,
    LIMIT: 200,
    MIN_LIMIT: 10,
    MAX_LIMIT: 10000,
    ANSWER_GRACE_MS: 2000,
    DATA_DIR_NAME: 'gsconnect-call-overlay',
    FILE_NAME: 'call-history.json',
});

/** File handling shared by the call and message history. */
export const HistoryStorage = Object.freeze({
    /** Upper bound that still applies when "unlimited" history is enabled. */
    HARD_LIMIT: 20000,
    /** New entries are collected for this long and written together. */
    WRITE_DELAY_MS: 1500,
    /** Larger histories are re-read when needed instead of staying in memory. */
    MAX_CACHED_ENTRIES: 2000,
    MAX_WRITE_ATTEMPTS: 5,
});

export const QuietHoursDefaults = Object.freeze({
    START: '23:00',
    END: '07:00',
});

export const MessageHistoryMode = Object.freeze({
    MATCHED_RULES: 'matched_rules',
    SELECTED_APPS: 'selected_apps',
    ALL_PHONE: 'all_phone',
});
export const MESSAGE_HISTORY_MODES = Object.freeze(Object.values(MessageHistoryMode));

export const MessageHistoryDefaults = Object.freeze({
    VERSION: 1,
    LIMIT: 200,
    MIN_LIMIT: 10,
    MAX_LIMIT: 10000,
    DATA_DIR_NAME: 'gsconnect-call-overlay',
    FILE_NAME: 'message-history.json',
});

export const PrefsPageId = Object.freeze({
    GENERAL: 'general',
    APPEARANCE: 'appearance',
    AUDIO: 'audio',
    ALERTS: 'alerts',
    HISTORY: 'history',
    DIAGNOSTICS: 'diagnostics',
});
