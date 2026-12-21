import GLib from 'gi://GLib';

import {
    AlertDisplayStyle,
    AlertSoundMode,
    CallSource,
    RingMode,
    RingState,
    Volume,
} from '../constants.js';
import {createCallRecord} from '../helpers/callRecord.js';
import {shouldRecordMessage} from '../helpers/messageHistory.js';
import {recordRecentNotification} from '../helpers/notificationHistory.js';
import {isQuietHoursActive} from '../helpers/quietHours.js';
import {findMatchingRule} from '../helpers/ruleMatcher.js';
import {maxSpeakerVolume} from '../helpers/volumePolicy.js';
import {Disposables} from '../utils/disposables.js';
import {EventEmitter} from '../utils/eventEmitter.js';
import {_} from '../utils/i18n.js';
import {logger} from '../utils/logger.js';
import {clamp} from '../utils/math.js';

/**
 * Coordinates custom Phone (GSConnect) notification alert rules, recent-app
 * caching, anti-spam cooldowns, auto-dismiss timers, and strict call priority.
 *
 * Events:
 *  - `'state-changed'` () — active alert state changed (keeps Tray stop button in sync)
 */
export class AlertCoordinator extends EventEmitter {
    #settings;
    #audio;
    #banner;
    #messageStore;
    #resolveDeviceName;
    #nowDate;
    #hasActiveCall;
    #showOverlayAlert;
    #dismissOverlayAlert;
    #disposables = new Disposables();
    /** @type {Map<string, number>} ruleId -> epoch ms when sound last started */
    #lastSoundAt = new Map();
    #activeRuleId = null;
    #activeNotificationId = null;
    #lastPacketSignature = '';
    #lastPacketAt = 0;
    #activeStyle = null;
    #ownsAudio = false;
    #startingAudio = false;
    #audioToken = 0;
    #dismissTimerId = 0;

    /**
     * @param {object} deps
     * @param {import('./settingsStore.js').SettingsStore} deps.settings
     * @param {import('../services/audio/audioManager.js').AudioManager} deps.audio
     * @param {import('../components/alertBanner/alertBanner.js').AlertBanner} deps.banner
     * @param {import('../services/messageHistoryStore.js').MessageHistoryStore|null} [deps.messageStore]
     * @param {(deviceId: string) => Promise<string|null>} [deps.resolveDeviceName]
     * @param {() => Date} [deps.nowDate]
     * @param {() => boolean} deps.hasActiveCall
     * @param {(record: object, options: object) => void} deps.showOverlayAlert
     * @param {() => void} deps.dismissOverlayAlert
     */
    constructor({
        settings,
        audio,
        banner,
        messageStore = null,
        resolveDeviceName = null,
        nowDate = () => new Date(),
        hasActiveCall,
        showOverlayAlert,
        dismissOverlayAlert,
    }) {
        super();
        this.#settings = settings;
        this.#audio = audio;
        this.#banner = banner;
        this.#messageStore = messageStore;
        this.#resolveDeviceName = resolveDeviceName;
        this.#nowDate = nowDate;
        this.#hasActiveCall = hasActiveCall;
        this.#showOverlayAlert = showOverlayAlert;
        this.#dismissOverlayAlert = dismissOverlayAlert;

        this.#disposables.connect(this.#banner, 'close-requested', () => {
            this.dismissActiveAlert();
        });
        this.#disposables.connect(this.#banner, 'toggle-ring-mute', () => {
            this.#stopAlertAudio();
        });
        this.#disposables.connect(this.#audio, 'status-changed', status => {
            if (this.#startingAudio)
                return;
            if (this.#ownsAudio && status.code !== RingState.RINGING) {
                this.#ownsAudio = false;
                this.#banner.setSoundButtonVisible(false);
            }
            this.emit('state-changed');
        });
    }

    get hasActiveAlert() {
        return this.#activeRuleId !== null || this.#banner.isOpen;
    }

    /** Processes any observed mirrored Android phone notification from GSConnect. */
    handleObservedNotification(notification) {
        this.#cacheRecent(notification);

        // Ignore exact back-to-back duplicate packets (e.g. GSConnect icon download update).
        const now = Date.now();
        const signature = `${notification.notificationId}|${notification.title}|${notification.body}`;
        if (signature === this.#lastPacketSignature && (now - this.#lastPacketAt) < 3000)
            return;
        this.#lastPacketSignature = signature;
        this.#lastPacketAt = now;

        const rule = this.#settings.phoneRulesEnabled
            ? findMatchingRule(this.#settings.customAlertRules, notification)
            : null;

        this.#maybeRecordMessageHistory(notification, rule, now);

        if (!rule)
            return;

        // Real incoming calls always hold strict priority over custom alert rules.
        if (this.#hasActiveCall()) {
            logger.debug(`Skipping custom alert "${rule.name || rule.id}" because a call is active`);
            return;
        }

        this.#triggerRule(rule, notification, {isManualTest: false});
    }

    /** Auto-closes an active alert if the user cleared its notification on the phone. */
    handleObservedRemoved(notificationId) {
        if (!notificationId || this.#activeNotificationId !== notificationId)
            return;
        this.dismissActiveAlert();
    }

    /** Live-tests a specific rule by id (triggered from Preferences → Alerts). */
    testRule(ruleId) {
        const rule = this.#settings.customAlertRules.find(item => item.id === ruleId);
        if (!rule)
            return;

        const sampleKeyword = rule.includeKeywords[0] ?? '';
        const title = sampleKeyword || rule.name || rule.appId || _('Test Alert');
        const body = _('Testing custom phone app alert rule');

        this.#lastSoundAt.delete(rule.id);
        this.#triggerRule(rule, {
            deviceId: null,
            appId: rule.appId || 'test',
            appName: rule.appId || _('Phone App'),
            title,
            body,
            notificationId: `rule-test:${rule.id}`,
        }, {isManualTest: true});
    }

    /** Dismisses any visible custom alert and stops its audio unless yielding to a real call. */
    dismissActiveAlert({stopAudio = true} = {}) {
        this.#clearDismissTimer();
        this.#audioToken++;
        this.#startingAudio = false;

        const style = this.#activeStyle;
        this.#activeRuleId = null;
        this.#activeNotificationId = null;
        this.#activeStyle = null;

        this.#banner.close();
        if (style === AlertDisplayStyle.OVERLAY)
            this.#dismissOverlayAlert();

        // Defense in depth: stop any active alert audio whenever no real call owns it.
        if (stopAudio && !this.#hasActiveCall() && (this.#ownsAudio || this.#audio.isRinging))
            this.#stopAlertAudio();
        else
            this.#ownsAudio = false;

        this.emit('state-changed');
    }

    /** Called by `CallCoordinator` when user closes an overlay-mode alert manually. */
    handleOverlayAlertClosed() {
        if (this.#activeStyle !== AlertDisplayStyle.OVERLAY)
            return;

        this.#clearDismissTimer();
        this.#audioToken++;
        this.#startingAudio = false;
        this.#activeRuleId = null;
        this.#activeNotificationId = null;
        this.#activeStyle = null;
        this.#ownsAudio = false;
        this.emit('state-changed');
    }

    destroy() {
        this.dismissActiveAlert({stopAudio: false});
        this.#disposables.dispose();
        this.#lastSoundAt.clear();
        this.clearHandlers();
    }

    #cacheRecent(notification) {
        const current = this.#settings.recentNotifications;
        const updated = recordRecentNotification(current, {
            appId: notification.appId,
            appName: notification.appName,
            title: notification.title,
            body: notification.body,
            seenAt: Date.now(),
        });
        this.#settings.recentNotifications = updated;
    }

    #triggerRule(rule, notification, {isManualTest = false} = {}) {
        const now = Date.now();
        const lastSound = this.#lastSoundAt.get(rule.id) ?? 0;
        const inCooldown = rule.cooldownSec > 0 && (now - lastSound) < rule.cooldownSec * 1000;

        const quietHours = typeof this.#settings.getQuietHoursConfig === 'function'
            ? this.#settings.getQuietHoursConfig()
            : null;
        const silencedByQuietHours = !isManualTest &&
            Boolean(quietHours?.applyToAlerts) &&
            !rule.overrideQuietHours &&
            isQuietHoursActive(quietHours, this.#nowDate());

        const theme = this.#resolveRuleTheme(rule);
        const shouldPlaySound = !inCooldown &&
            !silencedByQuietHours &&
            rule.soundMode !== AlertSoundMode.SILENT;

        if (this.#activeStyle && this.#activeStyle !== rule.displayStyle)
            this.dismissActiveAlert({stopAudio: shouldPlaySound});

        this.#activeRuleId = rule.id;
        this.#activeNotificationId = notification.notificationId ?? null;
        this.#activeStyle = rule.displayStyle;

        if (rule.displayStyle === AlertDisplayStyle.OVERLAY) {
            const record = createCallRecord({
                id: `alert:${rule.id}`,
                source: CallSource.ALERT,
                deviceName: rule.name || notification.appName,
                caller: notification.title || rule.name || notification.appName,
                details: notification.body || '',
            });
            this.#showOverlayAlert(record, {
                theme,
                customHeading: rule.name || notification.appName,
                customIconPath: rule.iconPath || null,
                showTimer: false,
                ringMuted: !shouldPlaySound,
            });
        } else {
            this.#banner.show({
                heading: rule.name || notification.appName,
                title: notification.title,
                body: notification.body,
                iconPath: rule.iconPath,
                fallbackIcon: 'smartphone-symbolic',
                theme,
                showMuteButton: shouldPlaySound || this.#ownsAudio,
                ringMuted: false,
            });
        }

        if (shouldPlaySound)
            this.#playRuleSound(rule, now);

        this.#scheduleAutoDismiss(rule.autoDismissSec);
        this.emit('state-changed');
    }

    #playRuleSound(rule, nowMs) {
        const baseConfig = this.#settings.getAudioConfig();
        const ringMode = baseConfig.ringMode === RingMode.SILENT
            ? RingMode.ALTERNATE
            : baseConfig.ringMode;

        const hasCustomVolume = Number.isFinite(rule.volumePercent);
        const speakerVolume = hasCustomVolume
            ? clamp(rule.volumePercent, Volume.MIN, maxSpeakerVolume(baseConfig.allowBoost))
            : baseConfig.speakerVolume;
        const externalVolume = hasCustomVolume
            ? clamp(rule.volumePercent, Volume.MIN, Volume.MAX_STANDARD)
            : baseConfig.externalVolume;

        const maxCycles = rule.soundMode === AlertSoundMode.ONCE
            ? 1
            : (rule.soundMode === AlertSoundMode.REPEAT ? rule.repeatCount : null);

        const token = ++this.#audioToken;
        this.#lastSoundAt.set(rule.id, nowMs);
        this.#startingAudio = true;
        this.#ownsAudio = true;
        this.#banner.setSoundButtonVisible(true);

        this.#audio.startRing({
            ...baseConfig,
            ringMode,
            speakerVolume,
            externalVolume,
            ringtoneFile: rule.ringtoneFile || baseConfig.ringtoneFile,
            maxCycles,
        }).then(status => {
            if (token !== this.#audioToken)
                return;
            this.#startingAudio = false;
            this.#ownsAudio = status.code === RingState.RINGING;
            this.#banner.setSoundButtonVisible(this.#ownsAudio);
            this.emit('state-changed');
        }).catch(error => {
            if (token !== this.#audioToken)
                return;
            this.#startingAudio = false;
            this.#ownsAudio = false;
            this.#banner.setSoundButtonVisible(false);
            logger.warn(`Failed to play custom alert sound for "${rule.name || rule.id}"`, error);
        });
    }

    #maybeRecordMessageHistory(notification, matchedRule, nowMs) {
        if (!this.#messageStore || typeof this.#settings.getMessageHistoryConfig !== 'function')
            return;
        const config = this.#settings.getMessageHistoryConfig();
        if (!shouldRecordMessage(config, notification, matchedRule))
            return;

        const persist = deviceName => {
            this.#messageStore.append({
                deviceId: notification.deviceId ?? null,
                deviceName: deviceName || '',
                appId: notification.appId,
                appName: notification.appName,
                title: notification.title,
                body: notification.body,
                matchedRuleName: matchedRule?.name || null,
                receivedAtMs: nowMs,
            }, this.#settings.getMessageHistoryRetention())
                .then(() => this.#settings.touchMessageHistoryUpdated?.())
                .catch(error => logger.warn('Failed to save message history entry', error));
        };

        if (this.#resolveDeviceName && notification.deviceId) {
            this.#resolveDeviceName(notification.deviceId)
                .then(name => persist(name))
                .catch(() => persist(''));
        } else {
            persist('');
        }
    }

    #stopAlertAudio() {
        this.#audioToken++;
        this.#startingAudio = false;
        this.#ownsAudio = false;
        this.#banner.setSoundButtonVisible(false);
        this.#audio.stopRing().catch(error => {
            logger.warn('Failed to stop custom alert sound', error);
        });
    }

    #resolveRuleTheme(rule) {
        const base = this.#settings.getThemeConfig();
        return {
            ...base,
            bgColor: rule.bgColor || base.bgColor,
            accentColor: rule.accentColor || base.accentColor,
            bgImage: rule.bgImage || base.bgImage,
        };
    }

    #scheduleAutoDismiss(seconds) {
        this.#clearDismissTimer();
        if (!seconds || seconds <= 0)
            return;

        this.#dismissTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, seconds * 1000, () => {
            this.#dismissTimerId = 0;
            this.dismissActiveAlert();
            return GLib.SOURCE_REMOVE;
        });
    }

    #clearDismissTimer() {
        if (!this.#dismissTimerId)
            return;
        GLib.source_remove(this.#dismissTimerId);
        this.#dismissTimerId = 0;
    }
}
