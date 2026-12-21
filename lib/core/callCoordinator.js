import Gio from 'gi://Gio';

import {AlertDisplayStyle, CallSource, RingMode, RingState} from '../constants.js';
import {createCallRecord} from '../helpers/callRecord.js';
import {isQuietHoursActive} from '../helpers/quietHours.js';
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
 * Events:
 *  - `'state-changed'` () — active call or minimized state changed (for the tray)
 *  - `'real-call-started'` () — signals `AlertCoordinator` to yield immediately
 *  - `'overlay-alert-closed'` () — user manually closed an overlay-mode custom alert
 *  - `'call-muted-on-laptop'` (call) — user triggered remote Mute Phone from the UI
 *  - `'device-name-resolved'` (deviceId, name) — GSConnect device name resolved
 */
export class CallCoordinator extends EventEmitter {
    #settings;
    #tracker;
    #audio;
    #gsconnect;
    #overlay;
    #callBanner;
    #nowDate;
    #disposables = new Disposables();
    #cancellable = new Gio.Cancellable();
    #userMutedRing = false;
    #minimized = false;
    #showingEndedCall = false;
    #expandedToOverlay = false;
    #alertDisplayOptions = null;

    /**
     * @param {object} deps
     * @param {import('./settingsStore.js').SettingsStore} deps.settings
     * @param {import('../services/callTracker.js').CallTracker} deps.tracker
     * @param {import('../services/audio/audioManager.js').AudioManager} deps.audio
     * @param {import('../services/gsconnectClient.js').GSConnectClient} deps.gsconnect
     * @param {import('../components/callOverlay/callOverlay.js').CallOverlay} deps.overlay
     * @param {import('../components/alertBanner/alertBanner.js').AlertBanner} deps.callBanner
     * @param {() => Date} [deps.nowDate]
     */
    constructor({settings, tracker, audio, gsconnect, overlay, callBanner, nowDate = () => new Date()}) {
        super();
        this.#settings = settings;
        this.#tracker = tracker;
        this.#audio = audio;
        this.#gsconnect = gsconnect;
        this.#overlay = overlay;
        this.#callBanner = callBanner;
        this.#nowDate = nowDate;

        this.#wireSignals();
    }

    get activeCall() {
        return this.#tracker.activeCall;
    }

    get isMinimized() {
        return this.#minimized && this.#tracker.activeCall !== null;
    }

    get isTestCallActive() {
        const source = this.#tracker.activeCall?.source;
        return source === CallSource.TEST || source === CallSource.PREVIEW;
    }

    get hasRealActiveCall() {
        const source = this.#tracker.activeCall?.source;
        return Boolean(source) && source !== CallSource.ALERT;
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
        if (this.#tracker.activeCall && !this.#minimized)
            this.#syncPresentation();
    }

    /** Handles a ringing call detected by `NotificationWatcher`. */
    handleIncomingCall(call) {
        this.dismissOverlayAlert();
        this.emit('real-call-started');

        const hadActiveCall = this.#tracker.activeCall !== null;
        this.#tracker.upsert(call);

        if (call.deviceId && !call.deviceName)
            this.#resolveDeviceName(call.deviceId);

        if (this.#showingEndedCall)
            this.#showingEndedCall = false;

        if (!hadActiveCall) {
            const isRealCall = call.source === CallSource.GSCONNECT || call.source === CallSource.FDO_FALLBACK;
            const silencedByQuietHours = isRealCall &&
                isQuietHoursActive(this.#settings.getQuietHoursConfig(), this.#nowDate());
            const silentCall = call.source === CallSource.PREVIEW ||
                this.#settings.ringMode === RingMode.SILENT ||
                silencedByQuietHours;
            this.#userMutedRing = silentCall;
            this.#minimized = false;
            this.#expandedToOverlay = call.source === CallSource.PREVIEW;
        }

        if (!this.#syncPresentation()) {
            this.#tracker.remove(call.id);
            this.#audio.stopRing().catch(() => {});
            this.emit('state-changed');
            return;
        }

        if (!hadActiveCall)
            this.#startRingIfAllowed();

        this.emit('state-changed');
    }

    /** Handles a withdrawn/ended ringing notification. */
    handleCallRemoved(callId) {
        const removed = this.#tracker.remove(callId);
        if (!removed)
            return;

        if (this.#tracker.activeCall) {
            this.#syncPresentation();
            this.emit('state-changed');
            return;
        }

        this.#audio.stopRing().catch(error => {
            logger.warn('Failed to stop ring after call ended', error);
        });
        this.#minimized = false;

        const isVisible = this.#overlay.isOpen || this.#callBanner.isOpen;
        if (this.#settings.autoCloseOnRemove || !isVisible) {
            this.#showingEndedCall = false;
            this.#closeVisuals();
        } else {
            this.#showingEndedCall = true;
            if (this.#overlay.isOpen)
                this.#overlay.showCallEnded(removed);
            if (this.#callBanner.isOpen)
                this.#showCallInBanner(removed, {ended: true});
        }

        this.emit('state-changed');
    }

    /** Launches a synthetic incoming call so the user can test UI and audio routing. */
    startTestCall() {
        this.#tracker.remove(TEST_CALL_ID);
        this.handleIncomingCall(createCallRecord({
            id: TEST_CALL_ID,
            source: CallSource.TEST,
            deviceName: _('Test Device'),
            caller: _('Incoming Test Call'),
            details: _('Testing call display and laptop ringtone routing'),
        }));
    }

    /** Launches a silent live overlay preview triggered from Preferences → Appearance. */
    startPreviewCall() {
        this.#tracker.remove(PREVIEW_CALL_ID);
        this.handleIncomingCall(createCallRecord({
            id: PREVIEW_CALL_ID,
            source: CallSource.PREVIEW,
            deviceName: _('Theme Preview'),
            caller: _('Caller Name — اسم المتصل'),
            details: _('Silent live preview — press Esc to close'),
        }));
    }

    /** Displays a custom phone alert rule using the shared `CallOverlay`. */
    showOverlayAlert(record, options) {
        if (this.hasRealActiveCall)
            return;

        this.dismissOverlayAlert();
        this.#alertDisplayOptions = options;
        this.#minimized = false;
        this.#showingEndedCall = false;
        this.#userMutedRing = Boolean(options?.ringMuted);
        this.#expandedToOverlay = true;
        this.#tracker.upsert(record);
        this.#syncPresentation();
        this.emit('state-changed');
    }

    /** Closes any currently displayed custom overlay alert without affecting real calls. */
    dismissOverlayAlert() {
        const active = this.#tracker.activeCall;
        if (!active || active.source !== CallSource.ALERT)
            return;

        this.#alertDisplayOptions = null;
        this.#tracker.remove(active.id);
        this.#minimized = false;
        this.#closeVisuals();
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

    /** Stops every active real, test, preview, or overlay alert. */
    stopAllCalls() {
        this.#alertDisplayOptions = null;
        this.#tracker.clear();
        this.#minimized = false;
        this.#showingEndedCall = false;
        this.#expandedToOverlay = false;
        this.#closeVisuals();
        this.#audio.stopRing().catch(error => {
            logger.warn('Failed to stop ring', error);
        });
        this.emit('overlay-alert-closed');
        this.emit('state-changed');
    }

    destroy() {
        this.#cancellable.cancel();
        this.#disposables.dispose();
        this.clearHandlers();
    }

    #wireSignals() {
        this.#disposables.connect(this.#audio, 'status-changed', status => {
            const muted = this.#isVisuallyMuted(status);
            this.#overlay.setAudioStatus(status);
            this.#overlay.setRingMuted(muted);
            this.#callBanner.setRingMuted(muted);
        });

        this.#disposables.connect(this.#tracker, 'call-updated', () => {
            if (this.#tracker.activeCall && !this.#minimized)
                this.#syncPresentation();
        });

        for (const view of [this.#overlay, this.#callBanner]) {
            this.#disposables.connect(view, 'close-requested', () => this.#handleCloseRequested());
            this.#disposables.connect(view, 'toggle-ring-mute', () => this.#handleToggleRingMute());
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

    #handleCloseRequested() {
        const active = this.#tracker.activeCall;
        if (!active) {
            this.#showingEndedCall = false;
            this.#closeVisuals();
            this.emit('state-changed');
            return;
        }

        if (active.source === CallSource.ALERT) {
            this.#alertDisplayOptions = null;
            this.#tracker.remove(active.id);
            this.#minimized = false;
            this.#closeVisuals();
            this.#audio.stopRing().catch(error => {
                logger.warn('Failed to stop ring on alert close', error);
            });
            this.emit('overlay-alert-closed');
            this.emit('state-changed');
            return;
        }

        if (active.source === CallSource.TEST || active.source === CallSource.PREVIEW)
            this.#tracker.remove(active.id);
        else
            this.#tracker.dismiss(active.id);

        if (this.#tracker.activeCall) {
            this.#syncPresentation();
        } else {
            this.#minimized = false;
            this.#expandedToOverlay = false;
            this.#closeVisuals();
            this.#audio.stopRing().catch(error => {
                logger.warn('Failed to stop ring on overlay close', error);
            });
        }
        this.emit('state-changed');
    }

    #handleMinimizeRequested() {
        if (!this.#tracker.activeCall) {
            this.#closeVisuals();
            return;
        }
        this.#minimized = true;
        this.#closeVisuals();
        this.emit('state-changed');
    }

    #handleToggleRingMute() {
        if (!this.#tracker.activeCall)
            return;

        if (this.#audio.isRinging) {
            this.#userMutedRing = true;
            this.#audio.stopRing({nextCode: RingState.MUTED}).catch(error => {
                logger.warn('Failed to mute laptop ringtone', error);
            });
            return;
        }

        this.#userMutedRing = Boolean(options?.ringMuted);
        const ringMode = this.#settings.ringMode === RingMode.SILENT
            ? RingMode.ALTERNATE
            : this.#settings.ringMode;
        this.#audio.startRing(this.#settings.getAudioConfig({ringMode})).catch(error => {
            logger.warn('Failed to unmute laptop ringtone', error);
        });
    }

    #handleMutePhoneRequested() {
        const active = this.#tracker.activeCall;
        const muteAction = active?.muteAction;
        if (active)
            this.emit('call-muted-on-laptop', active);
        this.#handleCloseRequested();

        if (muteAction) {
            this.#gsconnect.activateMuteCall(muteAction, this.#cancellable).catch(error => {
                logger.warn('Failed to mute phone via GSConnect', error);
            });
        }
    }

    #startRingIfAllowed() {
        if (this.#userMutedRing) {
            this.#overlay.setAudioStatus({code: RingState.SILENT_MODE, routes: []});
            this.#overlay.setRingMuted(true);
            this.#callBanner.setRingMuted(true);
            return;
        }

        this.#audio.startRing(this.#settings.getAudioConfig()).catch(error => {
            logger.warn('Failed to start ringing', error);
        });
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
        if (!call || this.#minimized)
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

        this.#overlay.showCall(call, {
            startFullscreen: this.#settings.startFullscreen,
            monitorMode: this.#settings.monitorMode,
            showMutePhone,
            activeCount: this.#tracker.activeCount,
            audioStatus: this.#audio.status,
            ringMuted: this.#isVisuallyMuted(this.#audio.status),
            theme: alertOpts.theme ?? this.#settings.getThemeConfig(),
            customHeading: alertOpts.customHeading ?? null,
            customIconPath: alertOpts.customIconPath ?? null,
            showTimer: alertOpts.showTimer ?? true,
            simpleCloseLabel: isAlert || call.source === CallSource.PREVIEW,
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
            body: call.details || '',
            fallbackIcon: 'call-start-symbolic',
            theme: this.#settings.getThemeConfig(),
            showMuteButton: !ended && this.#audio.toolchain.player !== null,
            ringMuted: this.#isVisuallyMuted(this.#audio.status),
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

    #isVisuallyMuted(status) {
        return this.#userMutedRing ||
            status.code === RingState.MUTED ||
            status.code === RingState.SILENT_MODE;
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
