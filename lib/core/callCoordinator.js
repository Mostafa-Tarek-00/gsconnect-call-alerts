import Gio from 'gi://Gio';

import {AlertDisplayStyle, CallSource, RingMode, RingState, SILENCED_RING_STATES} from '../constants.js';
import {createCallRecord, isRealCall} from '../helpers/callRecord.js';
import {resolveCallSilence} from '../helpers/silencePolicy.js';
import {Disposables} from '../utils/disposables.js';
import {EventEmitter} from '../utils/eventEmitter.js';
import {_, format} from '../utils/i18n.js';
import {logger} from '../utils/logger.js';

const TEST_CALL_ID = '__test__|ringing|demo';
const PREVIEW_CALL_ID = '__preview__|ringing|demo';

/**
 * Coordinates incoming calls, the visual presentation (`CallOverlay` window or
 * pinned `AlertBanner`), ringtone playback, and remote phone muting.
 *
 * Real calls always win: they replace a running test, preview or custom alert,
 * and none of those can start while a real call is ringing.
 *
 * Events:
 *  - `'state-changed'` () — active call or minimized state changed
 *  - `'real-call-started'` () — signals `AlertCoordinator` to yield immediately
 *  - `'overlay-alert-closed'` () — an overlay-mode custom alert was closed here
 *  - `'overlay-alert-mute-toggled'` () — mute button pressed on such an alert
 *  - `'call-muted-on-laptop'` (call) — user triggered remote Mute Phone from the UI
 *  - `'device-name-resolved'` (deviceId, name) — GSConnect device name resolved
 *
 * @typedef {object} CallPauseState what survives `disable()` / `enable()`
 * @property {string[]} dismissedCallIds
 * @property {boolean} isRingMuted
 */
export class CallCoordinator extends EventEmitter {
    #settings;
    #tracker;
    #audio;
    #gsconnect;
    #overlay;
    #callBanner;
    #getSilenceContext;
    #previousState;
    #disposables = new Disposables();
    #cancellable = new Gio.Cancellable();
    #isLocked;
    #userMutedRing = false;
    /** Why the policy keeps the current call silent, or `null`. */
    #silenceCode = null;
    #minimized = false;
    #showingEndedCall = false;
    #expandedToOverlay = false;
    /** The user switched the sound on although the laptop would have to stay quiet. */
    #isSoundForced = false;
    #alertDisplayOptions = null;

    /**
     * @param {object} deps
     * @param {import('./settingsStore.js').SettingsStore} deps.settings
     * @param {import('../services/callTracker.js').CallTracker} deps.tracker
     * @param {import('../services/audio/audioManager.js').AudioManager} deps.audio
     * @param {import('../services/gsconnectClient.js').GSConnectClient} deps.gsconnect
     * @param {import('../components/callOverlay/callOverlay.js').CallOverlay} deps.overlay
     * @param {import('../components/alertBanner/alertBanner.js').AlertBanner} deps.callBanner
     * @param {() => import('../helpers/silencePolicy.js').SilenceContext} deps.getSilenceContext
     * @param {boolean} [deps.isLocked]
     * @param {CallPauseState|null} [deps.previousState]
     */
    constructor({
        settings,
        tracker,
        audio,
        gsconnect,
        overlay,
        callBanner,
        getSilenceContext,
        isLocked = false,
        previousState = null,
    }) {
        super();
        this.#settings = settings;
        this.#tracker = tracker;
        this.#audio = audio;
        this.#gsconnect = gsconnect;
        this.#overlay = overlay;
        this.#callBanner = callBanner;
        this.#getSilenceContext = getSilenceContext;
        this.#isLocked = isLocked;
        this.#previousState = previousState;

        this.#wireSignals();
    }

    get activeCall() {
        return this.#tracker.activeCall;
    }

    get isMinimized() {
        return this.#minimized && this.#tracker.activeCall !== null;
    }

    get isTestCallActive() {
        return isTestOrPreview(this.#tracker.activeCall);
    }

    /** `true` while a phone rings and the user has not closed its overlay. */
    get hasRealActiveCall() {
        return this.#tracker.allCalls.some(call => !call.dismissed && isRealCall(call));
    }

    /** `true` while the overlay belongs to a call, including one that just ended. */
    get isBusyWithCall() {
        return this.hasRealActiveCall || this.#showingEndedCall;
    }

    /** @returns {CallPauseState} */
    get pauseState() {
        return {
            dismissedCallIds: this.#tracker.allCalls.filter(call => call.dismissed).map(call => call.id),
            isRingMuted: this.#userMutedRing && this.hasRealActiveCall,
        };
    }

    /** Re-applies colors and background image live when preferences change. */
    applyTheme() {
        const theme = this.#settings.getThemeConfig();
        this.#overlay.applyTheme(theme);
        this.#callBanner.applyTheme(theme);
    }

    /** Re-applies multi-monitor placement live when preferences change. */
    applyMonitorMode() {
        this.#overlay.setMonitorMode(this.#settings.monitorMode);
    }

    /** Re-applies Overlay vs Banner call display style live if a call is visible. */
    applyCallDisplayStyle() {
        this.#expandedToOverlay = false;
        this.#syncPresentation();
    }

    /**
     * Nothing is displayed on the lock screen, because callers and messages are
     * private. Whatever is still active appears after unlocking.
     */
    setLocked(isLocked) {
        if (this.#isLocked === isLocked)
            return;
        this.#isLocked = isLocked;

        if (isLocked) {
            this.closeTestCall();
            this.#showingEndedCall = false;
            this.#closeVisuals();
        }
        if (this.hasRealActiveCall) {
            const wasLockSilenced = this.#silenceCode === RingState.SCREEN_LOCKED;
            const isLockSilenced =
                this.#resolveSilence(this.#tracker.activeCall) === RingState.SCREEN_LOCKED;
            if (wasLockSilenced !== isLockSilenced)
                this.#applyRingPolicy();
            this.#syncPresentation();
        }
        this.emit('state-changed');
    }

    /** Do Not Disturb, Quiet Hours or the ring mode may have changed while a phone rings. */
    refreshSilence() {
        const call = this.#tracker.activeCall;
        if (isRealCall(call) && !this.#isSoundForced && this.#resolveSilence(call) !== this.#silenceCode)
            this.#applyRingPolicy();
    }

    /** Handles a ringing call reported by `PhoneNotificationTracker`. */
    handleIncomingCall(call) {
        if (this.#tracker.has(call.id)) {
            this.#tracker.upsert(call);
            return;
        }

        const wasRinging = this.hasRealActiveCall && this.#audio.isRinging;
        const isFirstCall = !this.hasRealActiveCall;
        this.#removeSyntheticCalls();
        // Closed by the user before the extension was paused: stay quiet.
        const dismissed = this.#previousState?.dismissedCallIds.includes(call.id) ?? false;
        this.#tracker.upsert({...call, dismissed});
        if (call.deviceId && !call.deviceName)
            this.#resolveDeviceName(call.deviceId);
        if (dismissed)
            return;

        this.emit('real-call-started');
        this.#showingEndedCall = false;
        this.#minimized = false;
        this.#userMutedRing = this.#previousState?.isRingMuted ?? false;
        this.#isSoundForced = false;
        if (isFirstCall)
            this.#expandedToOverlay = false;

        this.#present(call.id, {keepRinging: wasRinging});
    }

    /** All calls from before the pause have been reported again. */
    finishResume() {
        this.#previousState = null;
    }

    /**
     * The user closed the call's notification in GNOME: same as closing the
     * overlay. The phone keeps ringing, so the call stays known until it ends.
     */
    handleCallDismissed(callId) {
        if (this.#tracker.dismiss(callId))
            this.#settleAfterClose();
    }

    /** Handles a call that was answered, rejected, missed or timed out. */
    handleCallRemoved(callId) {
        const removed = this.#tracker.remove(callId);
        if (!removed)
            return;

        if (removed.dismissed || this.#tracker.activeCall) {
            this.#syncPresentation();
            this.emit('state-changed');
            return;
        }

        this.#stopAudio();
        this.#minimized = false;

        const isVisible = this.#overlay.isOpen || this.#callBanner.isOpen;
        this.#showingEndedCall = isVisible && !this.#settings.autoCloseOnRemove;
        if (!this.#showingEndedCall) {
            this.#closeVisuals();
        } else {
            if (this.#overlay.isOpen)
                this.#overlay.showCallEnded(removed);
            if (this.#callBanner.isOpen)
                this.#showCallInBanner(removed, {ended: true});
        }
        this.emit('state-changed');
    }

    /** Launches a synthetic incoming call so the user can test UI and audio routing. */
    startTestCall() {
        this.#startSyntheticCall(createCallRecord({
            id: TEST_CALL_ID,
            source: CallSource.TEST,
            deviceName: _('Test Device'),
            caller: _('Incoming Test Call'),
            details: _('Testing call display and laptop ringtone routing'),
        }));
    }

    /** Launches a silent live overlay preview triggered from Preferences → Appearance. */
    startPreviewCall() {
        this.#startSyntheticCall(createCallRecord({
            id: PREVIEW_CALL_ID,
            source: CallSource.PREVIEW,
            deviceName: _('Theme Preview'),
            caller: _('Caller Name — اسم المتصل'),
            details: _('Silent live preview'),
        }));
    }

    /** Ends a running test or preview, including its sound. */
    closeTestCall() {
        if (!this.isTestCallActive)
            return;
        this.#tracker.remove(this.#tracker.activeCall.id);
        this.#settleAfterClose();
    }

    /** Displays a custom phone alert rule using the shared `CallOverlay`. */
    showOverlayAlert(record, options) {
        if (this.hasRealActiveCall || this.#isLocked)
            return;

        this.#removeSyntheticCalls();
        this.#alertDisplayOptions = options;
        this.#minimized = false;
        this.#showingEndedCall = false;
        this.#userMutedRing = false;
        this.#silenceCode = options.silenceCode ?? null;
        this.#expandedToOverlay = true;
        this.#tracker.upsert(record);
        this.#syncPresentation();
        this.emit('state-changed');
    }

    /** Closes any currently displayed custom overlay alert without affecting real calls. */
    dismissOverlayAlert() {
        const alert = this.#tracker.allCalls.find(call => call.source === CallSource.ALERT);
        if (!alert)
            return;

        this.#alertDisplayOptions = null;
        this.#tracker.remove(alert.id);
        if (!this.#tracker.activeCall) {
            this.#minimized = false;
            this.#closeVisuals();
        }
        this.emit('state-changed');
    }

    /** Restores a minimized call overlay. */
    restoreOverlay() {
        if (!this.#tracker.activeCall)
            return;

        this.#minimized = false;
        this.#syncPresentation();
        this.emit('state-changed');
    }

    /** Closes the call, test or alert on screen, exactly like its Close button. */
    closeActive() {
        const active = this.#tracker.activeCall;
        if (!active) {
            this.#showingEndedCall = false;
            this.#closeVisuals();
            this.emit('state-changed');
            return;
        }

        const isAlert = active.source === CallSource.ALERT;
        if (isAlert)
            this.#alertDisplayOptions = null;

        // The phone keeps ringing, so remember that this call was closed.
        if (isRealCall(active))
            this.#tracker.dismiss(active.id);
        else
            this.#tracker.remove(active.id);

        this.#settleAfterClose();
        if (isAlert)
            this.emit('overlay-alert-closed');
    }

    /**
     * Mutes the laptop ringtone, or rings again if it is muted or silenced.
     * Does what the button says, even while the ringtone is only just starting.
     */
    toggleRingMute() {
        const active = this.#tracker.activeCall;
        if (!active)
            return;
        if (active.source === CallSource.ALERT) {
            this.emit('overlay-alert-mute-toggled');
            return;
        }

        if (!this.#isVisuallyMuted()) {
            this.#userMutedRing = true;
            this.#isSoundForced = false;
            this.#stopAudio(RingState.MUTED);
            return;
        }

        this.#userMutedRing = false;
        this.#isSoundForced = true;
        this.#silenceCode = null;
        this.#startAudio(this.#settings.ringMode === RingMode.SILENT
            ? {ringMode: RingMode.ALTERNATE}
            : {});
    }

    /**
     * Closes every active call, test and overlay alert. Real calls stay known
     * until they end, so later updates do not open the overlay again.
     */
    stopAllCalls() {
        const closedAlert = this.#removeSyntheticCalls();
        for (const call of this.#tracker.allCalls)
            this.#tracker.dismiss(call.id);

        this.#showingEndedCall = false;
        this.#settleAfterClose();
        if (closedAlert)
            this.emit('overlay-alert-closed');
    }

    /** Like {@link stopAllCalls}, for when the end of a call will not be reported any more. */
    forgetAllCalls() {
        this.stopAllCalls();
        this.#tracker.clear();
    }

    destroy() {
        this.#cancellable.cancel();
        this.#disposables.dispose();
        this.clearHandlers();
    }

    #wireSignals() {
        this.#disposables.connect(this.#audio, 'status-changed', () => this.#syncAudioStatus());

        this.#disposables.connect(this.#tracker, 'call-updated', () => this.#syncPresentation());

        for (const view of [this.#overlay, this.#callBanner]) {
            this.#disposables.connect(view, 'close-requested', () => this.closeActive());
            this.#disposables.connect(view, 'toggle-ring-mute', () => this.toggleRingMute());
            this.#disposables.connect(view, 'mute-phone-requested', () => this.#handleMutePhoneRequested());
        }

        this.#disposables.connect(this.#overlay, 'minimize-requested', () => {
            this.#handleMinimizeRequested();
        });
        this.#disposables.connect(this.#callBanner, 'expand-requested', () => {
            this.#expandedToOverlay = true;
            this.#syncPresentation();
        });
    }

    #startSyntheticCall(call) {
        if (this.hasRealActiveCall || this.#isLocked)
            return;

        const closedAlert = this.#removeSyntheticCalls();
        this.#showingEndedCall = false;
        this.#minimized = false;
        this.#userMutedRing = false;
        this.#expandedToOverlay = call.source === CallSource.PREVIEW;
        this.#tracker.upsert(call);
        if (closedAlert)
            this.emit('overlay-alert-closed');
        this.#present(call.id);
    }

    /** @returns {boolean} `true` when a custom alert was among them */
    #removeSyntheticCalls() {
        const synthetic = this.#tracker.allCalls.filter(call => !isRealCall(call));
        for (const call of synthetic)
            this.#tracker.remove(call.id);

        this.#alertDisplayOptions = null;
        return synthetic.some(call => call.source === CallSource.ALERT);
    }

    /** Shows the current call and rings, or gives up on `callId` when it cannot be shown. */
    #present(callId, {keepRinging = false} = {}) {
        if (!this.#syncPresentation()) {
            this.#tracker.remove(callId);
            this.#stopAudio();
        } else if (!keepRinging) {
            this.#applyRingPolicy();
        }
        this.emit('state-changed');
    }

    #settleAfterClose() {
        if (this.#tracker.activeCall) {
            this.#syncPresentation();
        } else {
            this.#minimized = false;
            this.#expandedToOverlay = false;
            this.#closeVisuals();
            this.#stopAudio();
        }
        this.emit('state-changed');
    }

    #handleMinimizeRequested() {
        if (!this.#tracker.activeCall) {
            this.closeActive();
            return;
        }
        this.#minimized = true;
        this.#closeVisuals();
        this.emit('state-changed');
    }

    #handleMutePhoneRequested() {
        const active = this.#tracker.activeCall;
        const muteAction = active?.muteAction;
        if (active)
            this.emit('call-muted-on-laptop', active);
        this.closeActive();

        if (muteAction) {
            this.#gsconnect.activateMuteCall(muteAction, this.#cancellable).catch(error => {
                logger.warn('Failed to mute phone via GSConnect', error);
            });
        }
    }

    #resolveSilence(call) {
        if (call.source === CallSource.PREVIEW)
            return RingState.SILENT_MODE;

        const {ringMode} = this.#settings;
        // A manual test must be audible even during Quiet Hours.
        return resolveCallSilence(isRealCall(call)
            ? {...this.#getSilenceContext(), ringMode}
            : {ringMode});
    }

    #applyRingPolicy() {
        const call = this.#tracker.activeCall;
        this.#silenceCode = this.#resolveSilence(call);
        if (this.#silenceCode || this.#userMutedRing) {
            // Also ends the sound of an alert or test this call just replaced.
            this.#stopAudio(this.#silenceCode ?? RingState.MUTED);
            this.#syncAudioStatus();
            return;
        }
        this.#startAudio({}, {reassertVolume: isRealCall(call)});
    }

    #startAudio(overrides, {reassertVolume = false} = {}) {
        this.#audio.startRing({
            ...this.#settings.getAudioConfig(overrides),
            reassertVolume,
        }).catch(error => {
            logger.warn('Failed to start ringing', error);
        });
    }

    #stopAudio(nextCode = RingState.IDLE) {
        this.#audio.stopRing({nextCode}).catch(error => {
            logger.warn('Failed to stop ringing', error);
        });
    }

    /** The audio status to display; explains the silence when nothing is played on purpose. */
    #displayedStatus() {
        return this.#silenceCode && !this.#audio.isRinging
            ? {code: this.#silenceCode, routes: []}
            : this.#audio.status;
    }

    #isVisuallyMuted() {
        return this.#userMutedRing || SILENCED_RING_STATES.includes(this.#displayedStatus().code);
    }

    #syncAudioStatus() {
        const status = this.#displayedStatus();
        const muted = this.#isVisuallyMuted();
        this.#overlay.setAudioStatus(status);
        this.#overlay.setRingMuted(muted);
        this.#callBanner.setAudioStatus(status);
        this.#callBanner.setRingMuted(muted);
    }

    #shouldUseBanner(call) {
        if (call.source === CallSource.ALERT || call.source === CallSource.PREVIEW)
            return false;
        if (this.#expandedToOverlay)
            return false;
        return this.#settings.callDisplayStyle === AlertDisplayStyle.BANNER;
    }

    /** @returns {boolean} `false` when displaying the visual failed */
    #syncPresentation() {
        const call = this.#tracker.activeCall;
        if (!call || this.#minimized || this.#isLocked)
            return true;

        try {
            if (this.#shouldUseBanner(call)) {
                this.#overlay.close();
                this.#showCallInBanner(call, {ended: false});
            } else {
                this.#callBanner.close();
                this.#showCallInOverlay(call);
            }
            return true;
        } catch (error) {
            logger.error('Failed to display incoming call UI; stopping ringtone for safety', error);
            return false;
        }
    }

    #showCallInOverlay(call) {
        const isAlert = call.source === CallSource.ALERT;
        const alertOpts = isAlert ? (this.#alertDisplayOptions ?? {}) : {};
        const showMutePhone = !isAlert && this.#settings.showMutePhoneButton && call.muteAction !== null;

        this.#overlay.showCall({...call, details: describeCall(call)}, {
            startFullscreen: this.#settings.startFullscreen,
            monitorMode: this.#settings.monitorMode,
            showMutePhone,
            activeCount: this.#tracker.activeCount,
            audioStatus: this.#displayedStatus(),
            ringMuted: this.#isVisuallyMuted(),
            theme: alertOpts.theme ?? this.#settings.getThemeConfig(),
            customHeading: alertOpts.customHeading ?? null,
            customIconPath: alertOpts.customIconPath ?? null,
            showTimer: alertOpts.showTimer ?? true,
            shortcuts: this.#settings.getShortcuts(),
        });
    }

    #showCallInBanner(call, {ended}) {
        const heading = ended
            ? (call.deviceName ? format(_('Call ended on %s'), call.deviceName) : _('Call ended'))
            : (call.deviceName ? format(_('Incoming call on %s'), call.deviceName) : _('Incoming call'));
        const showMutePhone = !ended && this.#settings.showMutePhoneButton && call.muteAction !== null;

        this.#callBanner.show({
            heading,
            title: call.caller || _('Unknown Caller'),
            body: ended ? call.details : describeCall(call),
            fallbackIcon: 'call-start-symbolic',
            theme: this.#settings.getThemeConfig(),
            showMuteButton: !ended && this.#audio.toolchain.player !== null,
            ringMuted: this.#isVisuallyMuted(),
            audioStatus: ended ? null : this.#displayedStatus(),
            showMutePhone,
            showExpand: !ended,
            timerStartedAtMs: call.startedAtMs,
            ended,
        });
    }

    #closeVisuals() {
        this.#overlay.close();
        this.#callBanner.close();
    }

    #resolveDeviceName(deviceId) {
        this.#gsconnect.resolveDeviceName(deviceId, this.#cancellable).then(name => {
            if (name && !this.#cancellable.is_cancelled()) {
                this.#tracker.setDeviceName(deviceId, name);
                this.emit('device-name-resolved', deviceId, name);
            }
        }).catch(error => {
            logger.debug(`Device name lookup failed: ${error.message}`);
        });
    }
}

/** The laptop cannot answer the call, so say where to do that. */
function describeCall(call) {
    return call.details || (isRealCall(call) ? _('Answer on your phone') : '');
}

function isTestOrPreview(call) {
    return call?.source === CallSource.TEST || call?.source === CallSource.PREVIEW;
}
