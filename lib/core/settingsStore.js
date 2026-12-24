import {
    ALERT_DISPLAY_STYLES,
    AlertDisplayStyle,
    BackgroundSize,
    CallHistoryDefaults,
    MaxRing,
    MESSAGE_HISTORY_MODES,
    MessageHistoryDefaults,
    MessageHistoryMode,
    MONITOR_MODES,
    MonitorMode,
    OverlayTheme,
    QuietHoursDefaults,
    RING_MODES,
    RingMode,
    Volume,
} from '../constants.js';
import {parseRulesJson, serializeRulesJson} from '../helpers/alertRule.js';
import {normalizeAppIdList, parseSelectedAppsJson} from '../helpers/messageHistory.js';
import {parseRecentApps, serializeRecentApps} from '../helpers/notificationHistory.js';
import {parseQuietSchedule, sanitizeTimeString} from '../helpers/quietHours.js';
import {sanitizeHexColor} from '../helpers/themeHelper.js';
import {maxSpeakerVolume} from '../helpers/volumePolicy.js';
import {EventEmitter} from '../utils/eventEmitter.js';
import {clamp} from '../utils/math.js';

export const SettingKey = Object.freeze({
    MONITORING_ENABLED: 'monitoring-enabled',
    RING_MODE: 'ring-mode',
    SPEAKER_RING_VOLUME: 'speaker-ring-volume',
    ALLOW_VOLUME_BOOST: 'allow-volume-boost',
    EXTERNAL_RING_VOLUME: 'external-ring-volume',
    OVERRIDE_MUTE: 'override-mute',
    FALLBACK_TO_SPEAKER: 'fallback-to-speaker',
    PREFERRED_EXTERNAL_SINK: 'preferred-external-sink',
    RINGTONE_FILE: 'ringtone-file',
    RING_PAUSE_MS: 'ring-pause-ms',
    MAX_RING_SECONDS: 'max-ring-seconds',
    RING_WHEN_LOCKED: 'ring-when-locked',
    RESPECT_DO_NOT_DISTURB: 'respect-do-not-disturb',
    CALL_DISPLAY_STYLE: 'call-display-style',
    START_FULLSCREEN: 'start-fullscreen',
    MONITOR_MODE: 'monitor-mode',
    AUTO_CLOSE_ON_REMOVE: 'auto-close-on-remove',
    SHOW_MUTE_PHONE_BUTTON: 'show-mute-phone-button',
    SHORTCUT_STOP_RINGING: 'shortcut-stop-ringing',
    SHORTCUT_TOGGLE_MUTE: 'shortcut-toggle-mute',
    FDO_FALLBACK_ENABLED: 'fdo-fallback-enabled',
    DEBUG_LOGGING: 'debug-logging',
    OVERLAY_BG_COLOR: 'overlay-bg-color',
    OVERLAY_ACCENT_COLOR: 'overlay-accent-color',
    OVERLAY_BG_IMAGE: 'overlay-bg-image',
    OVERLAY_BG_DIM_OPACITY: 'overlay-bg-dim-opacity',
    OVERLAY_BG_SIZE: 'overlay-bg-size',
    PREVIEW_REQUEST_ID: 'preview-request-id',
    PHONE_RULES_ENABLED: 'phone-rules-enabled',
    CUSTOM_ALERT_RULES: 'custom-alert-rules',
    RECENT_NOTIFICATIONS_CACHE: 'recent-notifications-cache',
    RULE_TEST_REQUEST: 'rule-test-request',
    SOUND_PREVIEW_REQUEST: 'sound-preview-request',
    PENDING_AUDIO_RESTORE: 'pending-audio-restore',
    CALL_HISTORY_ENABLED: 'call-history-enabled',
    CALL_HISTORY_TRACK_OUTGOING: 'call-history-track-outgoing',
    CALL_HISTORY_UNLIMITED: 'call-history-unlimited',
    CALL_HISTORY_LIMIT: 'call-history-limit',
    CALL_HISTORY_UPDATED: 'call-history-updated',
    QUIET_HOURS_ENABLED: 'quiet-hours-enabled',
    QUIET_HOURS_START: 'quiet-hours-start',
    QUIET_HOURS_END: 'quiet-hours-end',
    QUIET_HOURS_PER_DAY: 'quiet-hours-per-day',
    QUIET_HOURS_SCHEDULE: 'quiet-hours-schedule',
    QUIET_HOURS_APPLY_ALERTS: 'quiet-hours-apply-alerts',
    MESSAGE_HISTORY_ENABLED: 'message-history-enabled',
    MESSAGE_HISTORY_MODE: 'message-history-mode',
    MESSAGE_HISTORY_APPS: 'message-history-apps',
    MESSAGE_HISTORY_UNLIMITED: 'message-history-unlimited',
    MESSAGE_HISTORY_LIMIT: 'message-history-limit',
    MESSAGE_HISTORY_UPDATED: 'message-history-updated',
    PREFS_TARGET_PAGE: 'prefs-target-page',
});

export const THEME_SETTING_KEYS = Object.freeze([
    SettingKey.OVERLAY_BG_COLOR,
    SettingKey.OVERLAY_ACCENT_COLOR,
    SettingKey.OVERLAY_BG_IMAGE,
    SettingKey.OVERLAY_BG_DIM_OPACITY,
    SettingKey.OVERLAY_BG_SIZE,
]);

export const QUIET_HOURS_SETTING_KEYS = Object.freeze([
    SettingKey.QUIET_HOURS_ENABLED,
    SettingKey.QUIET_HOURS_START,
    SettingKey.QUIET_HOURS_END,
    SettingKey.QUIET_HOURS_PER_DAY,
    SettingKey.QUIET_HOURS_SCHEDULE,
]);

/**
 * Typed facade over `Gio.Settings` so GSettings keys and validation rules live
 * in one place. Pure Gio — usable in both the Shell process and `prefs.js`.
 *
 * Emits `'changed'` with `(key: string)`.
 */
export class SettingsStore extends EventEmitter {
    #settings;
    #changedHandlerId;

    /** @param {Gio.Settings} settings */
    constructor(settings) {
        super();
        this.#settings = settings;
        this.#changedHandlerId = settings.connect('changed', (_settings, key) => {
            this.emit('changed', key);
        });
    }

    /** Exposes the underlying `Gio.Settings` for GTK widget bindings in `prefs.js`. */
    get raw() {
        return this.#settings;
    }

    /** @returns {{close: string, mute: string}} accelerators, empty when not set */
    getShortcuts() {
        const [close = ''] = this.#settings.get_strv(SettingKey.SHORTCUT_STOP_RINGING);
        const [mute = ''] = this.#settings.get_strv(SettingKey.SHORTCUT_TOGGLE_MUTE);
        return {close, mute};
    }

    get monitoringEnabled() {
        return this.#settings.get_boolean(SettingKey.MONITORING_ENABLED);
    }

    set monitoringEnabled(value) {
        this.#settings.set_boolean(SettingKey.MONITORING_ENABLED, Boolean(value));
    }

    get ringMode() {
        const value = this.#settings.get_string(SettingKey.RING_MODE);
        return RING_MODES.includes(value) ? value : RingMode.ALTERNATE;
    }

    set ringMode(value) {
        if (RING_MODES.includes(value))
            this.#settings.set_string(SettingKey.RING_MODE, value);
    }

    get allowVolumeBoost() {
        return this.#settings.get_boolean(SettingKey.ALLOW_VOLUME_BOOST);
    }

    set allowVolumeBoost(enabled) {
        this.#settings.set_boolean(SettingKey.ALLOW_VOLUME_BOOST, Boolean(enabled));
        this.clampSpeakerVolumeToPolicy();
    }

    /** Ensures the persisted speaker volume respects the current boost cap. */
    clampSpeakerVolumeToPolicy() {
        const cap = maxSpeakerVolume(this.allowVolumeBoost);
        const stored = this.#settings.get_int(SettingKey.SPEAKER_RING_VOLUME);
        if (stored > cap)
            this.#settings.set_int(SettingKey.SPEAKER_RING_VOLUME, cap);
    }

    get speakerVolume() {
        const raw = this.#settings.get_int(SettingKey.SPEAKER_RING_VOLUME);
        return clamp(raw, Volume.MIN, maxSpeakerVolume(this.allowVolumeBoost));
    }

    set speakerVolume(percent) {
        const clamped = Math.round(clamp(percent, Volume.MIN, maxSpeakerVolume(this.allowVolumeBoost)));
        this.#settings.set_int(SettingKey.SPEAKER_RING_VOLUME, clamped);
    }

    get externalVolume() {
        const raw = this.#settings.get_int(SettingKey.EXTERNAL_RING_VOLUME);
        return clamp(raw, Volume.MIN, Volume.MAX_STANDARD);
    }

    set externalVolume(percent) {
        const clamped = Math.round(clamp(percent, Volume.MIN, Volume.MAX_STANDARD));
        this.#settings.set_int(SettingKey.EXTERNAL_RING_VOLUME, clamped);
    }

    get overrideMute() {
        return this.#settings.get_boolean(SettingKey.OVERRIDE_MUTE);
    }

    get fallbackToSpeaker() {
        return this.#settings.get_boolean(SettingKey.FALLBACK_TO_SPEAKER);
    }

    get preferredExternalSink() {
        return this.#settings.get_string(SettingKey.PREFERRED_EXTERNAL_SINK) || 'auto';
    }

    set preferredExternalSink(sinkName) {
        this.#settings.set_string(SettingKey.PREFERRED_EXTERNAL_SINK, sinkName || 'auto');
    }

    get ringtoneFile() {
        return this.#settings.get_string(SettingKey.RINGTONE_FILE);
    }

    set ringtoneFile(path) {
        this.#settings.set_string(SettingKey.RINGTONE_FILE, path ?? '');
    }

    get ringPauseMs() {
        return clamp(this.#settings.get_int(SettingKey.RING_PAUSE_MS), 200, 5000);
    }

    get maxRingSeconds() {
        return clamp(this.#settings.get_int(SettingKey.MAX_RING_SECONDS), MaxRing.MIN_SEC, MaxRing.MAX_SEC);
    }

    get ringWhenLocked() {
        return this.#settings.get_boolean(SettingKey.RING_WHEN_LOCKED);
    }

    get respectDoNotDisturb() {
        return this.#settings.get_boolean(SettingKey.RESPECT_DO_NOT_DISTURB);
    }

    get callDisplayStyle() {
        const value = this.#settings.get_string(SettingKey.CALL_DISPLAY_STYLE);
        return ALERT_DISPLAY_STYLES.includes(value) ? value : AlertDisplayStyle.OVERLAY;
    }

    set callDisplayStyle(style) {
        if (ALERT_DISPLAY_STYLES.includes(style))
            this.#settings.set_string(SettingKey.CALL_DISPLAY_STYLE, style);
    }

    get startFullscreen() {
        return this.#settings.get_boolean(SettingKey.START_FULLSCREEN);
    }

    get monitorMode() {
        const value = this.#settings.get_string(SettingKey.MONITOR_MODE);
        return MONITOR_MODES.includes(value) ? value : MonitorMode.ACTIVE;
    }

    set monitorMode(mode) {
        if (MONITOR_MODES.includes(mode))
            this.#settings.set_string(SettingKey.MONITOR_MODE, mode);
    }

    get autoCloseOnRemove() {
        return this.#settings.get_boolean(SettingKey.AUTO_CLOSE_ON_REMOVE);
    }

    get showMutePhoneButton() {
        return this.#settings.get_boolean(SettingKey.SHOW_MUTE_PHONE_BUTTON);
    }

    get fdoFallbackEnabled() {
        return this.#settings.get_boolean(SettingKey.FDO_FALLBACK_ENABLED);
    }

    get debugLogging() {
        return this.#settings.get_boolean(SettingKey.DEBUG_LOGGING);
    }

    get overlayBgColor() {
        return sanitizeHexColor(
            this.#settings.get_string(SettingKey.OVERLAY_BG_COLOR),
            OverlayTheme.DEFAULT_BG_COLOR
        );
    }

    set overlayBgColor(hex) {
        const clean = sanitizeHexColor(hex, OverlayTheme.DEFAULT_BG_COLOR);
        this.#settings.set_string(SettingKey.OVERLAY_BG_COLOR, clean);
    }

    get overlayAccentColor() {
        return sanitizeHexColor(
            this.#settings.get_string(SettingKey.OVERLAY_ACCENT_COLOR),
            OverlayTheme.DEFAULT_ACCENT_COLOR
        );
    }

    set overlayAccentColor(hex) {
        const clean = sanitizeHexColor(hex, OverlayTheme.DEFAULT_ACCENT_COLOR);
        this.#settings.set_string(SettingKey.OVERLAY_ACCENT_COLOR, clean);
    }

    get overlayBgImage() {
        return this.#settings.get_string(SettingKey.OVERLAY_BG_IMAGE);
    }

    set overlayBgImage(path) {
        this.#settings.set_string(SettingKey.OVERLAY_BG_IMAGE, path ?? '');
    }

    get overlayBgDimOpacity() {
        return clamp(
            this.#settings.get_int(SettingKey.OVERLAY_BG_DIM_OPACITY),
            OverlayTheme.MIN_DIM_OPACITY,
            OverlayTheme.MAX_DIM_OPACITY
        );
    }

    get overlayBgSize() {
        const value = this.#settings.get_string(SettingKey.OVERLAY_BG_SIZE);
        return value === BackgroundSize.CONTAIN ? BackgroundSize.CONTAIN : BackgroundSize.COVER;
    }

    getThemeConfig() {
        return {
            bgColor: this.overlayBgColor,
            accentColor: this.overlayAccentColor,
            bgImage: this.overlayBgImage,
            dimOpacity: this.overlayBgDimOpacity,
            bgSize: this.overlayBgSize,
        };
    }

    resetTheme() {
        this.overlayBgColor = OverlayTheme.DEFAULT_BG_COLOR;
        this.overlayAccentColor = OverlayTheme.DEFAULT_ACCENT_COLOR;
        this.overlayBgImage = '';
        this.#settings.set_int(SettingKey.OVERLAY_BG_DIM_OPACITY, OverlayTheme.DEFAULT_DIM_OPACITY);
        this.#settings.set_string(SettingKey.OVERLAY_BG_SIZE, BackgroundSize.COVER);
    }

    get previewRequestId() {
        return this.#settings.get_string(SettingKey.PREVIEW_REQUEST_ID);
    }

    requestLivePreview() {
        if (!this.#settings)
            return;
        this.#settings.set_string(SettingKey.PREVIEW_REQUEST_ID, `open:${Date.now()}`);
    }

    clearPreviewRequest() {
        if (!this.#settings)
            return;
        if (this.#settings.get_string(SettingKey.PREVIEW_REQUEST_ID) !== '')
            this.#settings.set_string(SettingKey.PREVIEW_REQUEST_ID, '');
    }

    get phoneRulesEnabled() {
        return this.#settings.get_boolean(SettingKey.PHONE_RULES_ENABLED);
    }

    get customAlertRules() {
        return parseRulesJson(this.#settings.get_string(SettingKey.CUSTOM_ALERT_RULES));
    }

    set customAlertRules(rules) {
        this.#settings.set_string(SettingKey.CUSTOM_ALERT_RULES, serializeRulesJson(rules));
    }

    /** Apps that recently sent a notification (identity only, never any text). */
    get recentApps() {
        return parseRecentApps(this.#settings.get_string(SettingKey.RECENT_NOTIFICATIONS_CACHE));
    }

    set recentApps(list) {
        if (!this.#settings)
            return;
        const serialized = serializeRecentApps(list);
        if (this.#settings.get_string(SettingKey.RECENT_NOTIFICATIONS_CACHE) !== serialized)
            this.#settings.set_string(SettingKey.RECENT_NOTIFICATIONS_CACHE, serialized);
    }

    /** Rewrites a list saved by an older version, which still contained message text. */
    scrubRecentApps() {
        const apps = this.recentApps;
        this.recentApps = apps;
    }

    get ruleTestRequest() {
        return this.#settings.get_string(SettingKey.RULE_TEST_REQUEST);
    }

    requestRuleTest(ruleId) {
        if (!this.#settings || !ruleId)
            return;
        this.#settings.set_string(SettingKey.RULE_TEST_REQUEST, `${ruleId}:${Date.now()}`);
    }

    clearRuleTestRequest() {
        if (!this.#settings)
            return;
        if (this.#settings.get_string(SettingKey.RULE_TEST_REQUEST) !== '')
            this.#settings.set_string(SettingKey.RULE_TEST_REQUEST, '');
    }

    /**
     * Asks the Shell to play a rule's sound once, exactly as the rule would.
     *
     * @param {{ringtoneFile: string, volumePercent: number|null}} sound
     */
    requestSoundPreview({ringtoneFile, volumePercent}) {
        this.#settings?.set_string(SettingKey.SOUND_PREVIEW_REQUEST, JSON.stringify({
            ringtoneFile,
            volumePercent,
            requestedAt: Date.now(),
        }));
    }

    /** @returns {{ringtoneFile: string, volumePercent: number|null}|null} the request, cleared on read */
    consumeSoundPreviewRequest() {
        const request = this.#settings.get_string(SettingKey.SOUND_PREVIEW_REQUEST);
        if (!request)
            return null;

        this.#settings.set_string(SettingKey.SOUND_PREVIEW_REQUEST, '');
        try {
            const {ringtoneFile, volumePercent} = JSON.parse(request);
            return {
                ringtoneFile: typeof ringtoneFile === 'string' ? ringtoneFile : '',
                volumePercent: Number.isFinite(volumePercent) ? volumePercent : null,
            };
        } catch {
            return null;
        }
    }

    get pendingAudioRestore() {
        return this.#settings.get_string(SettingKey.PENDING_AUDIO_RESTORE) || null;
    }

    set pendingAudioRestore(snapshot) {
        if (!this.#settings)
            return;
        this.#settings.set_string(SettingKey.PENDING_AUDIO_RESTORE, snapshot ?? '');
    }

    /**
     * Clears the crash-recovery snapshot once `restored` settles. Works after
     * `destroy()`, and leaves the key alone if a newer ring already replaced it.
     *
     * @param {Promise<void>} restored
     * @returns {Promise<void>}
     */
    clearAudioRestoreAfter(restored) {
        const settings = this.#settings;
        const snapshot = settings.get_string(SettingKey.PENDING_AUDIO_RESTORE);
        return restored.then(() => {
            if (snapshot && settings.get_string(SettingKey.PENDING_AUDIO_RESTORE) === snapshot)
                settings.set_string(SettingKey.PENDING_AUDIO_RESTORE, '');
        });
    }

    get callHistoryEnabled() {
        return this.#settings.get_boolean(SettingKey.CALL_HISTORY_ENABLED);
    }

    get callHistoryTrackOutgoing() {
        return this.#settings.get_boolean(SettingKey.CALL_HISTORY_TRACK_OUTGOING);
    }

    get callHistoryUnlimited() {
        return this.#settings.get_boolean(SettingKey.CALL_HISTORY_UNLIMITED);
    }

    get callHistoryLimit() {
        return clamp(
            this.#settings.get_int(SettingKey.CALL_HISTORY_LIMIT),
            CallHistoryDefaults.MIN_LIMIT,
            CallHistoryDefaults.MAX_LIMIT
        );
    }

    getCallHistoryRetention() {
        return {
            unlimited: this.callHistoryUnlimited,
            limit: this.callHistoryLimit,
        };
    }

    touchCallHistoryUpdated() {
        if (!this.#settings)
            return;
        this.#settings.set_string(SettingKey.CALL_HISTORY_UPDATED, `${Date.now()}`);
    }

    get quietHoursEnabled() {
        return this.#settings.get_boolean(SettingKey.QUIET_HOURS_ENABLED);
    }

    get quietHoursStart() {
        return sanitizeTimeString(
            this.#settings.get_string(SettingKey.QUIET_HOURS_START),
            QuietHoursDefaults.START
        );
    }

    set quietHoursStart(hhmm) {
        const clean = sanitizeTimeString(hhmm, QuietHoursDefaults.START);
        if (this.#settings.get_string(SettingKey.QUIET_HOURS_START) !== clean)
            this.#settings.set_string(SettingKey.QUIET_HOURS_START, clean);
    }

    get quietHoursEnd() {
        return sanitizeTimeString(
            this.#settings.get_string(SettingKey.QUIET_HOURS_END),
            QuietHoursDefaults.END
        );
    }

    set quietHoursEnd(hhmm) {
        const clean = sanitizeTimeString(hhmm, QuietHoursDefaults.END);
        if (this.#settings.get_string(SettingKey.QUIET_HOURS_END) !== clean)
            this.#settings.set_string(SettingKey.QUIET_HOURS_END, clean);
    }

    get quietHoursPerDay() {
        return this.#settings.get_boolean(SettingKey.QUIET_HOURS_PER_DAY);
    }

    /** @returns {import('../helpers/quietHours.js').QuietDay[]} seven entries, Sunday first */
    get quietHoursSchedule() {
        return parseQuietSchedule(this.#settings.get_string(SettingKey.QUIET_HOURS_SCHEDULE), {
            start: this.quietHoursStart,
            end: this.quietHoursEnd,
        });
    }

    set quietHoursSchedule(days) {
        const serialized = JSON.stringify(days);
        if (this.#settings.get_string(SettingKey.QUIET_HOURS_SCHEDULE) !== serialized)
            this.#settings.set_string(SettingKey.QUIET_HOURS_SCHEDULE, serialized);
    }

    get quietHoursApplyAlerts() {
        return this.#settings.get_boolean(SettingKey.QUIET_HOURS_APPLY_ALERTS);
    }

    getQuietHoursConfig() {
        return {
            enabled: this.quietHoursEnabled,
            start: this.quietHoursStart,
            end: this.quietHoursEnd,
            perDay: this.quietHoursPerDay,
            days: this.quietHoursSchedule,
            applyToAlerts: this.quietHoursApplyAlerts,
        };
    }

    get messageHistoryEnabled() {
        return this.#settings.get_boolean(SettingKey.MESSAGE_HISTORY_ENABLED);
    }

    get messageHistoryMode() {
        const value = this.#settings.get_string(SettingKey.MESSAGE_HISTORY_MODE);
        return MESSAGE_HISTORY_MODES.includes(value) ? value : MessageHistoryMode.MATCHED_RULES;
    }

    get messageHistoryApps() {
        return parseSelectedAppsJson(this.#settings.get_string(SettingKey.MESSAGE_HISTORY_APPS));
    }

    set messageHistoryApps(list) {
        const clean = normalizeAppIdList(list);
        this.#settings.set_string(SettingKey.MESSAGE_HISTORY_APPS, JSON.stringify(clean));
    }

    get messageHistoryUnlimited() {
        return this.#settings.get_boolean(SettingKey.MESSAGE_HISTORY_UNLIMITED);
    }

    get messageHistoryLimit() {
        return clamp(
            this.#settings.get_int(SettingKey.MESSAGE_HISTORY_LIMIT),
            MessageHistoryDefaults.MIN_LIMIT,
            MessageHistoryDefaults.MAX_LIMIT
        );
    }

    getMessageHistoryRetention() {
        return {
            unlimited: this.messageHistoryUnlimited,
            limit: this.messageHistoryLimit,
        };
    }

    getMessageHistoryConfig() {
        return {
            enabled: this.messageHistoryEnabled,
            mode: this.messageHistoryMode,
            selectedApps: this.messageHistoryApps,
        };
    }

    touchMessageHistoryUpdated() {
        if (!this.#settings)
            return;
        this.#settings.set_string(SettingKey.MESSAGE_HISTORY_UPDATED, `${Date.now()}`);
    }

    get prefsTargetPage() {
        return this.#settings.get_string(SettingKey.PREFS_TARGET_PAGE);
    }

    set prefsTargetPage(pageId) {
        if (!this.#settings)
            return;
        this.#settings.set_string(SettingKey.PREFS_TARGET_PAGE, pageId ?? '');
    }

    consumePrefsTargetPage() {
        const target = this.prefsTargetPage;
        if (target)
            this.prefsTargetPage = '';
        return target;
    }

    /**
     * Builds the audio configuration snapshot consumed by `AudioManager.startRing()`.
     *
     * @param {{ringMode?: string}} [overrides]
     */
    getAudioConfig(overrides = {}) {
        return {
            ringMode: overrides.ringMode ?? this.ringMode,
            speakerVolume: this.speakerVolume,
            externalVolume: this.externalVolume,
            allowBoost: this.allowVolumeBoost,
            overrideMute: this.overrideMute,
            fallbackToSpeaker: this.fallbackToSpeaker,
            preferredExternalSink: this.preferredExternalSink,
            ringtoneFile: this.ringtoneFile,
            ringPauseMs: this.ringPauseMs,
        };
    }

    destroy() {
        if (this.#settings && this.#changedHandlerId) {
            this.#settings.disconnect(this.#changedHandlerId);
            this.#changedHandlerId = 0;
        }
        this.#settings = null;
        this.clearHandlers();
    }
}
