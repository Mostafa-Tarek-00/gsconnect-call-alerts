import GLib from 'gi://GLib';

import {
    AlertBlocker,
    AlertDisplayStyle,
    AlertSoundMode,
    CallSource,
    NotificationTiming,
    RingMode,
    RingState,
    Volume,
} from '../constants.js';
import {createCallRecord} from '../helpers/callRecord.js';
import {shouldRecordMessage} from '../helpers/messageHistory.js';
import {recordRecentApp} from '../helpers/notificationHistory.js';
import {findMatchingRule, isNewEvent} from '../helpers/ruleMatcher.js';
import {resolveAlertSilence} from '../helpers/silencePolicy.js';
import {maxSpeakerVolume} from '../helpers/volumePolicy.js';
import {Disposables} from '../utils/disposables.js';
import {EventEmitter} from '../utils/eventEmitter.js';
import {_} from '../utils/i18n.js';
import {logger} from '../utils/logger.js';
import {clamp} from '../utils/math.js';
import {alertPriority, AlertQueue} from './alertQueue.js';

/**
 * Coordinates custom Phone (GSConnect) notification alert rules, recent-app
 * caching, anti-spam cooldowns, auto-dismiss timers, and strict call priority.
 *
 * One alert is displayed at a time, normally the latest. None gets lost:
 *  - An alert replaced by a newer one comes back when that one is closed, unless
 *    it would have closed by itself in the meantime.
 *  - While an alert rings, less important and silent ones wait for its sound to end.
 *  - During the cooldown of a rule its window does not open again; the latest
 *    text is displayed when the cooldown is over.
 *  - During a call alerts wait until it is over. While the screen is locked only
 *    their sound is played and the content appears after unlocking.
 *
 * Events:
 *  - `'state-changed'` () — active alert state changed (keeps Tray stop button in sync)
 *
 * @typedef {import('./alertQueue.js').PendingAlert} PendingAlert
 *
 * @typedef {PendingAlert & {
 *     isVisible: boolean,
 *     silenceCode: string|null,
 *     closesAtMs: number|null,
 *     isManualTest: boolean,
 *     isSoundForced: boolean,
 * }} ActiveAlert
 */
export class AlertCoordinator extends EventEmitter {
    #settings;
    #audio;
    #banner;
    #messageStore;
    #resolveDeviceName;
    #now;
    #getSilenceContext;
    #getBlocker;
    #showOverlayAlert;
    #dismissOverlayAlert;
    #closeTestCall;
    #disposables = new Disposables();
    /** @type {Map<string, number>} ruleId -> epoch ms of its last sound or newly opened window */
    #lastAnnouncedAt = new Map();
    /** @type {ActiveAlert|null} */
    #active = null;
    /** @type {AlertQueue} */
    #queue;
    #ownsAudio = false;
    #startingAudio = false;
    #audioToken = 0;
    #timerId = 0;
    #cooldownTimerId = 0;
    #destroyed = false;

    /**
     * @param {object} deps
     * @param {import('./settingsStore.js').SettingsStore} deps.settings
     * @param {import('../services/audio/audioManager.js').AudioManager} deps.audio
     * @param {import('../components/alertBanner/alertBanner.js').AlertBanner} deps.banner
     * @param {import('../services/messageHistoryStore.js').MessageHistoryStore|null} [deps.messageStore]
     * @param {(deviceId: string) => Promise<string|null>} [deps.resolveDeviceName]
     * @param {() => number} [deps.now]
     * @param {() => import('../helpers/silencePolicy.js').SilenceContext} deps.getSilenceContext
     * @param {() => string|null} deps.getBlocker an {@link AlertBlocker}, or `null` when alerts may be shown
     * @param {(record: object, options: object) => void} deps.showOverlayAlert
     * @param {() => void} deps.dismissOverlayAlert
     * @param {() => void} deps.closeTestCall
     * @param {PendingAlert[]} [deps.deferred] alerts still waiting from before a pause
     */
    constructor({
        settings,
        audio,
        banner,
        messageStore = null,
        resolveDeviceName = async () => null,
        now = () => Date.now(),
        getSilenceContext,
        getBlocker,
        showOverlayAlert,
        dismissOverlayAlert,
        closeTestCall,
        deferred = [],
    }) {
        super();
        this.#settings = settings;
        this.#audio = audio;
        this.#banner = banner;
        this.#messageStore = messageStore;
        this.#resolveDeviceName = resolveDeviceName;
        this.#now = now;
        this.#getSilenceContext = getSilenceContext;
        this.#getBlocker = getBlocker;
        this.#showOverlayAlert = showOverlayAlert;
        this.#dismissOverlayAlert = dismissOverlayAlert;
        this.#closeTestCall = closeTestCall;
        this.#queue = new AlertQueue(deferred);

        this.#disposables.connect(this.#banner, 'close-requested', () => {
            this.dismissActiveAlert();
        });
        this.#disposables.connect(this.#banner, 'toggle-ring-mute', () => this.toggleMute());
        this.#disposables.connect(this.#audio, 'status-changed', status => {
            if (this.#startingAudio)
                return;
            const hasSoundEnded = this.#ownsAudio && status.code !== RingState.RINGING;
            if (hasSoundEnded) {
                this.#ownsAudio = false;
                this.#banner.setSoundButtonVisible(false);
            }
            this.emit('state-changed');
            if (hasSoundEnded)
                this.#presentUnseen();
        });
    }

    get hasActiveAlert() {
        return this.#active !== null;
    }

    /** Every alert that is not closed yet, to hand over when the extension is paused. */
    get pendingAlerts() {
        const {items} = this.#queue;
        return this.#active && !this.#active.isManualTest ? [...items, toPending(this.#active)] : items;
    }

    /** Processes any observed mirrored Android phone notification from GSConnect. */
    handleObservedNotification(notification) {
        this.#settings.recentApps = recordRecentApp(this.#settings.recentApps, notification);

        const rule = this.#settings.phoneRulesEnabled
            ? findMatchingRule(this.#settings.customAlertRules, notification)
            : null;
        if (!isNewEvent(notification, rule))
            return;

        this.#maybeRecordMessageHistory(notification, rule);
        if (!rule)
            return;

        if (this.#getBlocker() === AlertBlocker.CALL) {
            logger.debug(`Custom alert "${rule.name || rule.id}" waits until the call is over`);
            this.#queue.add({rule, notification});
            return;
        }
        this.#present({rule, notification});
    }

    /** Drops an alert the user has cleared on the phone. */
    handleObservedRemoved(notificationId) {
        this.#queue.remove(notificationId);
        if (this.#active?.notification.notificationId === notificationId)
            this.dismissActiveAlert();
    }

    /** Live-tests a specific rule by id (triggered from Preferences → Alerts). */
    testRule(ruleId) {
        const rule = this.#settings.customAlertRules.find(item => item.id === ruleId);
        if (!rule || this.#getBlocker())
            return;

        this.#present({
            rule,
            notification: {
                deviceId: null,
                appId: rule.appId || 'test',
                appName: rule.appId || _('Phone App'),
                title: rule.includeKeywords[0] || rule.name || rule.appId || _('Test Alert'),
                body: _('Testing custom phone app alert rule'),
                notificationId: `rule-test:${rule.id}`,
                receivedAtMs: this.#now(),
                isRepeat: false,
            },
        }, {isManualTest: true});
    }

    /**
     * Plays a sound once with the volume a rule would use (rule editor).
     *
     * @param {{ringtoneFile: string, volumePercent: number|null}} sound
     */
    previewSound(sound) {
        if (this.#getBlocker() || this.#active)
            return;
        this.#closeTestCall();
        this.#audio.startRing({...this.#buildSoundConfig(sound), maxCycles: 1}).catch(error => {
            logger.warn('Failed to play the sound preview', error);
        });
    }

    /** Closes the active alert and stops its sound. */
    dismissActiveAlert() {
        if (this.#active)
            this.#finishActive();
    }

    /** Same, and the alerts still waiting will be shown without their sound. */
    dismissAndSilence() {
        this.#queue.silence();
        this.dismissActiveAlert();
    }

    /** A real call starts: get out of the way at once, but do not lose the alert. */
    yieldToCall() {
        if (!this.#active)
            return;
        const interrupted = this.#active;
        this.#finishActive({stopAudio: false});
        if (!interrupted.isManualTest)
            this.#queue.add(toPending(interrupted));
    }

    /**
     * Shows the next alert that had to wait, if nothing is in the way any more.
     * The owner calls this after every `'state-changed'` that leaves room for it.
     */
    presentDeferred() {
        if (this.#active || this.#getBlocker())
            return;
        const next = this.#queue.take(this.#now(), alert => this.#hasCooledDown(alert));
        if (next)
            this.#present(next);
        else
            this.#scheduleCooldownTimer();
    }

    /** Do Not Disturb or Quiet Hours may have started while the alert rings. */
    refreshSilence() {
        const alert = this.#active;
        if (!alert || !this.#ownsAudio || alert.isSoundForced)
            return;
        const silenceCode = resolveAlertSilence(alert.rule, this.#getSilenceContext());
        if (!silenceCode)
            return;

        alert.silenceCode = silenceCode;
        this.#stopAlertAudio();
        if (alert.isVisible)
            this.#show(alert);
        this.#presentUnseen();
    }

    /** Hides the alert on the lock screen and brings it back afterwards. */
    setLocked(isLocked) {
        if (!this.#active)
            return;
        if (!isLocked) {
            this.#show(this.#active);
            this.#startLifetime();
            return;
        }
        this.#hide(this.#active);
        if (this.#ownsAudio && this.#getSilenceContext().lockedSilently)
            this.#stopAlertAudio();
    }

    /** Called when an overlay-mode alert was closed through the overlay. */
    handleOverlayAlertClosed() {
        if (this.#active?.rule.displayStyle === AlertDisplayStyle.OVERLAY)
            this.#finishActive({stopAudio: false});
    }

    /** Silences the active alert, or plays its sound again. */
    toggleMute() {
        if (this.#ownsAudio) {
            this.#stopAlertAudio(RingState.MUTED);
        } else if (this.#active) {
            this.#active.isSoundForced = true;
            this.#playRuleSound(this.#active.rule);
        }
    }

    /** Forgets everything that is active or waiting. */
    clear() {
        this.#queue.clear();
        this.#clearCooldownTimer();
        if (this.#active)
            this.#finishActive();
    }

    destroy() {
        this.#destroyed = true;
        this.#queue.clear();
        this.#clearCooldownTimer();
        if (this.#active)
            this.#finishActive({stopAudio: false});
        this.#disposables.dispose();
        this.#lastAnnouncedAt.clear();
        this.clearHandlers();
    }

    /**
     * Displays the alert, or puts it in the queue if something speaks against it.
     *
     * @param {PendingAlert} alert
     * @param {{isManualTest?: boolean}} [options]
     */
    #present(alert, {isManualTest = false} = {}) {
        const {rule} = alert;
        const isLocked = this.#getBlocker() === AlertBlocker.LOCKED;
        const silenceCode = this.#resolveSilence(rule, isManualTest);
        const playsSound = silenceCode === null && !alert.announced &&
            (isManualTest || this.#mayPlaySound(alert));

        const opensWindow = this.#active?.rule.id !== rule.id;
        const isTooSoon = opensWindow && !this.#hasCooledDown(alert);
        const mustWait = isTooSoon || (isLocked && !playsSound) || this.#isOutranked(alert, playsSound);
        if (mustWait && !isManualTest) {
            this.#queue.add(alert);
            this.#scheduleCooldownTimer();
            return;
        }

        this.#closeTestCall();
        this.#replaceActive(alert, {keepAudio: playsSound});
        if (!isManualTest && !alert.announced && (playsSound || opensWindow))
            this.#lastAnnouncedAt.set(rule.id, this.#now());

        this.#active = {
            ...alert,
            silenceCode,
            isManualTest,
            isSoundForced: isManualTest,
            isVisible: false,
            closesAtMs: null,
        };
        if (!isLocked)
            this.#show(this.#active);
        if (playsSound)
            this.#playRuleSound(rule);

        this.#startLifetime(alert.expiresAtMs);
        this.emit('state-changed');
    }

    /** Displays the next alert nobody has seen yet, even if another one is open. */
    #presentUnseen() {
        if (this.#getBlocker() === AlertBlocker.CALL)
            return;
        const next = this.#queue.take(this.#now(), alert => !alert.announced && this.#hasCooledDown(alert));
        if (next)
            this.#present(next);
    }

    /** Another alert is ringing and must not be cut off by this one. */
    #isOutranked({rule, notification}, playsSound) {
        if (!this.#ownsAudio || !this.#active || this.#active.rule.id === rule.id ||
            this.#active.notification.notificationId === notification.notificationId)
            return false;
        return !playsSound || alertPriority(this.#active.rule) > alertPriority(rule);
    }

    /** Makes room for `next`. The alert that was open comes back after it. */
    #replaceActive(next, {keepAudio}) {
        const {notificationId} = next.notification;
        this.#queue.remove(notificationId);

        const previous = this.#active;
        if (!previous)
            return;
        if (previous.notification.notificationId !== notificationId && !previous.isManualTest)
            this.#queue.add({...toPending(previous), expiresAtMs: previous.isVisible ? previous.closesAtMs : null});
        if (previous.rule.displayStyle !== next.rule.displayStyle)
            this.#hide(previous);
        if (previous.rule.id !== next.rule.id && !keepAudio && this.#ownsAudio)
            this.#stopAlertAudio();
    }

    #resolveSilence(rule, isManualTest) {
        if (rule.soundMode === AlertSoundMode.SILENT)
            return RingState.SILENT_MODE;
        return isManualTest ? null : resolveAlertSilence(rule, this.#getSilenceContext());
    }

    #mayPlaySound({rule, notification}) {
        const isFresh = this.#now() - notification.receivedAtMs <= NotificationTiming.FRESH_ALERT_MS;
        return isFresh && this.#cooldownLeftMs(rule) <= 0;
    }

    #hasCooledDown(alert) {
        return alert.announced || this.#cooldownLeftMs(alert.rule) <= 0;
    }

    #cooldownLeftMs(rule) {
        const lastAnnouncedAt = this.#lastAnnouncedAt.get(rule.id) ?? -Infinity;
        return lastAnnouncedAt + rule.cooldownSec * 1000 - this.#now();
    }

    #show(alert) {
        const {rule, notification, silenceCode} = alert;
        const theme = this.#resolveRuleTheme(rule);
        const heading = rule.name || notification.appName;
        alert.isVisible = true;

        if (rule.displayStyle === AlertDisplayStyle.OVERLAY) {
            this.#showOverlayAlert(createCallRecord({
                id: `alert:${rule.id}`,
                source: CallSource.ALERT,
                deviceName: heading,
                caller: notification.title || heading,
                details: notification.body || '',
            }), {
                theme,
                customHeading: heading,
                customIconPath: rule.iconPath || null,
                showTimer: false,
                silenceCode,
            });
            return;
        }

        this.#banner.show({
            heading,
            title: notification.title,
            body: notification.body,
            iconPath: rule.iconPath,
            fallbackIcon: 'phone-symbolic',
            theme,
            showMuteButton: this.#ownsAudio,
            ringMuted: false,
            audioStatus: silenceCode ? {code: silenceCode} : null,
        });
    }

    #hide(alert) {
        if (!alert.isVisible)
            return;
        alert.isVisible = false;
        if (alert.rule.displayStyle === AlertDisplayStyle.OVERLAY)
            this.#dismissOverlayAlert();
        else
            this.#banner.close();
    }

    #finishActive({stopAudio = true} = {}) {
        const finished = this.#active;
        this.#active = null;
        this.#clearTimer();

        // Hiding may already bring up the next alert, so settle the sound first.
        if (stopAudio && this.#ownsAudio)
            this.#stopAlertAudio();
        else
            this.#releaseAudio();
        this.#hide(finished);
        this.emit('state-changed');
    }

    #buildSoundConfig({ringtoneFile, volumePercent}) {
        const base = this.#settings.getAudioConfig();
        const custom = Number.isFinite(volumePercent) ? {
            speakerVolume: clamp(volumePercent, Volume.MIN, maxSpeakerVolume(base.allowBoost)),
            externalVolume: clamp(volumePercent, Volume.MIN, Volume.MAX_STANDARD),
        } : {};
        return {
            ...base,
            ...custom,
            ringMode: base.ringMode === RingMode.SILENT ? RingMode.ALTERNATE : base.ringMode,
            ringtoneFile: ringtoneFile || base.ringtoneFile,
        };
    }

    #playRuleSound(rule) {
        const token = ++this.#audioToken;
        this.#startingAudio = true;
        this.#ownsAudio = true;
        this.#banner.setSoundButtonVisible(true);

        this.#audio.startRing({
            ...this.#buildSoundConfig(rule),
            maxCycles: maxCyclesFor(rule),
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
            this.#releaseAudio();
            logger.warn(`Failed to play custom alert sound for "${rule.name || rule.id}"`, error);
        });
    }

    #stopAlertAudio(nextCode = RingState.IDLE) {
        this.#releaseAudio();
        this.#audio.stopRing({nextCode}).catch(error => {
            logger.warn('Failed to stop custom alert sound', error);
        });
    }

    #releaseAudio() {
        this.#audioToken++;
        this.#startingAudio = false;
        this.#ownsAudio = false;
        this.#banner.setSoundButtonVisible(false);
    }

    async #maybeRecordMessageHistory(notification, matchedRule) {
        if (!this.#messageStore ||
            !shouldRecordMessage(this.#settings.getMessageHistoryConfig(), notification, matchedRule))
            return;

        // Settings are unavailable once the extension is disabled, so read them now.
        const retention = this.#settings.getMessageHistoryRetention();
        try {
            const deviceName = notification.deviceId
                ? await this.#resolveDeviceName(notification.deviceId).catch(() => null)
                : null;
            await this.#messageStore.append({
                deviceId: notification.deviceId,
                deviceName: deviceName ?? '',
                appId: notification.appId,
                appName: notification.appName,
                title: notification.title,
                body: notification.body,
                matchedRuleName: matchedRule?.name || null,
                receivedAtMs: notification.receivedAtMs,
            }, retention);
            if (!this.#destroyed)
                this.#settings.touchMessageHistoryUpdated();
        } catch (error) {
            logger.warn('Failed to save message history entry', error);
        }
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

    /**
     * Auto-closes the alert, or at least ends a loop nobody is there to stop.
     *
     * @param {number|null} [closesAtMs] set when the alert was open before and only the rest of its time is left
     */
    #startLifetime(closesAtMs = null) {
        this.#clearTimer();
        const {rule} = this.#active;
        const closesItself = rule.autoDismissSec > 0;
        if (closesItself)
            this.#active.closesAtMs = closesAtMs ?? this.#now() + rule.autoDismissSec * 1000;
        else if (rule.soundMode !== AlertSoundMode.LOOP)
            return;

        const delayMs = closesItself
            ? Math.max(0, this.#active.closesAtMs - this.#now())
            : this.#settings.maxRingSeconds * 1000;
        this.#timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this.#timerId = 0;
            if (closesItself)
                this.#handleAutoDismiss();
            else if (this.#ownsAudio)
                this.#handleRingLimit();
            return GLib.SOURCE_REMOVE;
        });
    }

    #handleAutoDismiss() {
        const alert = this.#active;
        this.#finishActive();
        if (this.#getBlocker() === AlertBlocker.LOCKED && !alert.isManualTest)
            this.#queue.add(toPending(alert));
    }

    #handleRingLimit() {
        this.#stopAlertAudio();
        this.#presentUnseen();
    }

    #clearTimer() {
        if (!this.#timerId)
            return;
        GLib.source_remove(this.#timerId);
        this.#timerId = 0;
    }

    /** Wakes up when the first alert held back by a cooldown may be displayed. */
    #scheduleCooldownTimer() {
        this.#clearCooldownTimer();
        const waits = this.#queue.items
            .filter(alert => !alert.announced)
            .map(alert => this.#cooldownLeftMs(alert.rule))
            .filter(leftMs => leftMs > 0);
        if (waits.length === 0)
            return;

        this.#cooldownTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.min(...waits), () => {
            this.#cooldownTimerId = 0;
            this.#presentUnseen();
            this.#scheduleCooldownTimer();
            return GLib.SOURCE_REMOVE;
        });
    }

    #clearCooldownTimer() {
        if (!this.#cooldownTimerId)
            return;
        GLib.source_remove(this.#cooldownTimerId);
        this.#cooldownTimerId = 0;
    }
}

/**
 * @param {ActiveAlert} alert
 * @returns {PendingAlert}
 */
function toPending({rule, notification}) {
    return {rule, notification, announced: true};
}

function maxCyclesFor(rule) {
    switch (rule.soundMode) {
    case AlertSoundMode.LOOP: return null;
    case AlertSoundMode.REPEAT: return rule.repeatCount;
    default: return 1;
    }
}
