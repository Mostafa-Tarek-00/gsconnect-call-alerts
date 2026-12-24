import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

import {AlertBlocker, CallOutcome, PrefsPageId} from '../constants.js';
import {AlertBanner} from '../components/alertBanner/alertBanner.js';
import {CallOverlay} from '../components/callOverlay/callOverlay.js';
import {TrayIndicator} from '../components/tray/trayIndicator.js';
import {AudioManager} from '../services/audio/audioManager.js';
import {CallHistoryStore} from '../services/callHistoryStore.js';
import {CallTracker} from '../services/callTracker.js';
import {GlobalShortcuts} from '../services/globalShortcuts.js';
import {GSConnectClient} from '../services/gsconnectClient.js';
import {MessageHistoryStore} from '../services/messageHistoryStore.js';
import {NotificationWatcher} from '../services/notificationWatcher.js';
import {PhoneNotificationTracker} from '../services/phoneNotificationTracker.js';
import {ScreenLockMonitor} from '../services/screenLockMonitor.js';
import {SilenceMonitor} from '../services/silenceMonitor.js';
import {Disposables} from '../utils/disposables.js';
import {logger} from '../utils/logger.js';
import {AlertCoordinator} from './alertCoordinator.js';
import {CallCoordinator} from './callCoordinator.js';
import {CallHistoryRecorder} from './callHistoryRecorder.js';
import {QUIET_HOURS_SETTING_KEYS, SettingKey, SettingsStore, THEME_SETTING_KEYS} from './settingsStore.js';

/** Settings that decide whether the laptop has to stay quiet. */
const SILENCE_SETTING_KEYS = Object.freeze([
    SettingKey.RING_MODE,
    SettingKey.RESPECT_DO_NOT_DISTURB,
    SettingKey.QUIET_HOURS_APPLY_ALERTS,
    ...QUIET_HOURS_SETTING_KEYS,
]);

/**
 * Top-level composition root for the enabled GNOME Shell extension.
 * Wires all services and UI components together and tears everything down in
 * strict reverse order on `destroy()`.
 *
 * GNOME disables and enables extensions again whenever the screen is locked or
 * another extension is switched off. `destroy()` therefore returns what a call
 * or alert in progress needs to continue, and the next controller takes it over.
 *
 * @typedef {object} ResumeState
 * @property {import('../services/phoneNotificationTracker.js').TrackerState} phone
 * @property {import('./callCoordinator.js').CallPauseState} calls
 * @property {import('./alertCoordinator.js').PendingAlert[]} alerts
 * @property {import('./callHistoryRecorder.js').RecorderSessions} history
 * @property {Promise<void>} audioRestored
 */
export class ExtensionController {
    #settings;
    #injections = new InjectionManager();
    #screenLock = new ScreenLockMonitor();
    #silence = new SilenceMonitor();
    #audio;
    #gsconnect;
    #callTracker;
    #overlay;
    #callBanner;
    #alertBanner;
    #coordinator;
    #alertCoordinator;
    #historyStore;
    #messageHistoryStore;
    #historyRecorder;
    #phone;
    #watcher;
    #shortcuts;
    #tray;
    #destroyed = false;
    #disposables = new Disposables();

    /**
     * @param {object} deps
     * @param {import('resource:///org/gnome/shell/extensions/extension.js').Extension} deps.extension
     * @param {ResumeState|null} [deps.resumeState]
     */
    constructor({extension, resumeState = null}) {
        this.#createServices(extension, resumeState);
        this.#createCoordinators(resumeState);
        this.#createTray(extension);
        this.#wireSignals();

        this.#tray.setVisible(!this.#screenLock.isLocked);
        this.#refreshTrayLastMissed();
        if (this.#settings.monitoringEnabled)
            this.#watcher.start(resumeState?.phone);
        this.#coordinator.finishResume();
        this.#historyRecorder.finishResume();
        this.#handleStateChanged();
    }

    /** @returns {ResumeState} */
    destroy() {
        this.#destroyed = true;
        this.#disposables.dispose();

        const resumeState = {
            phone: this.#phone.state,
            calls: this.#coordinator.pauseState,
            alerts: this.#alertCoordinator.pendingAlerts,
            history: this.#historyRecorder.destroy(),
        };

        this.#shortcuts.destroy();
        this.#watcher.destroy();
        this.#phone.destroy();
        this.#injections.clear();
        this.#alertCoordinator.destroy();
        this.#coordinator.destroy();
        this.#tray.destroy();
        this.#callBanner.destroy();
        this.#alertBanner.destroy();
        this.#overlay.destroy();
        // The crash-recovery snapshot must outlive the asynchronous restore.
        resumeState.audioRestored = this.#settings
            .clearAudioRestoreAfter(this.#audio.destroy())
            .catch(error => logger.warn('Failed to restore the original audio state', error));
        this.#historyStore.close();
        this.#messageHistoryStore.close();
        this.#callTracker.destroy();
        this.#screenLock.destroy();
        this.#silence.destroy();
        this.#settings.destroy();

        logger.setDebug(false);
        return resumeState;
    }

    #createServices(extension, resumeState) {
        this.#settings = new SettingsStore(extension.getSettings());
        this.#settings.clearPreviewRequest();
        this.#settings.clearRuleTestRequest();
        this.#settings.consumeSoundPreviewRequest();
        this.#settings.scrubRecentApps();
        logger.setDebug(this.#settings.debugLogging);

        this.#audio = new AudioManager({
            onSnapshotChange: snapshot => {
                this.#settings.pendingAudioRestore = snapshot;
            },
            pendingRestore: resumeState ? null : this.#settings.pendingAudioRestore,
            startAfter: resumeState?.audioRestored,
        });
        this.#audio.recoverPendingRestore().catch(error => {
            logger.warn('Pending audio recovery failed', error);
        });

        this.#gsconnect = new GSConnectClient();
        this.#historyStore = new CallHistoryStore();
        this.#messageHistoryStore = new MessageHistoryStore();
        this.#phone = new PhoneNotificationTracker({
            getMaxRingMs: () => this.#settings.maxRingSeconds * 1000,
        });
        this.#watcher = new NotificationWatcher({
            tracker: this.#phone,
            injections: this.#injections,
            fdoFallbackEnabled: this.#settings.fdoFallbackEnabled,
        });
        this.#shortcuts = new GlobalShortcuts(this.#settings.raw, {
            [SettingKey.SHORTCUT_STOP_RINGING]: () => this.#stopEverything(),
            [SettingKey.SHORTCUT_TOGGLE_MUTE]: () => this.#toggleMute(),
        });
    }

    #createCoordinators(resumeState) {
        const getSilenceContext = () => this.#getSilenceContext();
        const resolveDeviceName = deviceId => this.#gsconnect.resolveDeviceName(deviceId);

        this.#callTracker = new CallTracker();
        this.#overlay = new CallOverlay();
        this.#callBanner = new AlertBanner();
        this.#alertBanner = new AlertBanner();

        this.#coordinator = new CallCoordinator({
            settings: this.#settings,
            tracker: this.#callTracker,
            audio: this.#audio,
            gsconnect: this.#gsconnect,
            overlay: this.#overlay,
            callBanner: this.#callBanner,
            getSilenceContext,
            isLocked: this.#screenLock.isLocked,
            previousState: resumeState?.calls,
        });
        this.#historyRecorder = new CallHistoryRecorder({
            settings: this.#settings,
            store: this.#historyStore,
            resolveDeviceName,
            previousSessions: resumeState?.history,
        });
        this.#alertCoordinator = new AlertCoordinator({
            settings: this.#settings,
            audio: this.#audio,
            banner: this.#alertBanner,
            messageStore: this.#messageHistoryStore,
            resolveDeviceName,
            getSilenceContext,
            getBlocker: () => this.#getAlertBlocker(),
            showOverlayAlert: (record, options) => this.#coordinator.showOverlayAlert(record, options),
            dismissOverlayAlert: () => this.#coordinator.dismissOverlayAlert(),
            closeTestCall: () => this.#coordinator.closeTestCall(),
            deferred: resumeState?.alerts,
        });
    }

    #createTray(extension) {
        const openPreferences = (targetPage = '') => {
            this.#settings.prefsTargetPage = targetPage;
            try {
                extension.openPreferences();
            } catch (error) {
                logger.warn('Failed to open preferences window', error);
            }
        };

        this.#tray = new TrayIndicator({
            settings: this.#settings,
            toolchainIssues: this.#audio.toolchain.issues,
            onTestCall: () => this.#coordinator.startTestCall(),
            onStopActiveCall: () => this.#stopEverything(),
            onOpenPreferences: () => openPreferences(),
            onOpenHistory: () => openPreferences(PrefsPageId.HISTORY),
            onRestoreOverlay: () => this.#coordinator.restoreOverlay(),
        });
        Main.panel.addToStatusArea(extension.uuid, this.#tray.button);
    }

    #wireSignals() {
        this.#connectAll(this.#phone, {
            'call-added': call => {
                this.#historyRecorder.handleRingingStarted(call);
                this.#coordinator.handleIncomingCall(call);
            },
            'call-dismissed': callId => this.#coordinator.handleCallDismissed(callId),
            'call-removed': callId => {
                this.#historyRecorder.handleRingingEnded(callId);
                this.#coordinator.handleCallRemoved(callId);
            },
            'talking-started': talking => this.#historyRecorder.handleTalkingStarted(talking),
            'talking-ended': talkingId => this.#historyRecorder.handleTalkingEnded(talkingId),
            'notification-observed': notification => {
                this.#alertCoordinator.handleObservedNotification(notification);
            },
            'observed-removed': notificationId => {
                this.#alertCoordinator.handleObservedRemoved(notificationId);
            },
        });
        this.#connectAll(this.#coordinator, {
            'call-muted-on-laptop': call => this.#historyRecorder.handleMutedOnLaptop(call),
            'device-name-resolved': (deviceId, name) => {
                this.#historyRecorder.handleDeviceNameResolved(deviceId, name);
            },
            'real-call-started': () => this.#alertCoordinator.yieldToCall(),
            'overlay-alert-closed': () => this.#alertCoordinator.handleOverlayAlertClosed(),
            'overlay-alert-mute-toggled': () => this.#alertCoordinator.toggleMute(),
            'state-changed': () => this.#handleStateChanged(),
        });
        this.#connectAll(this.#alertCoordinator, {
            'state-changed': () => this.#handleStateChanged(),
        });
        this.#connectAll(this.#screenLock, {
            'changed': isLocked => this.#handleLockChanged(isLocked),
        });
        this.#connectAll(this.#silence, {
            'changed': () => this.#refreshSilence(),
        });
        this.#connectAll(this.#settings, {
            'changed': key => this.#handleSettingChanged(key),
        });
    }

    #connectAll(emitter, handlers) {
        for (const [eventName, handler] of Object.entries(handlers))
            this.#disposables.connect(emitter, eventName, handler);
    }

    /** @returns {import('../helpers/silencePolicy.js').SilenceContext} */
    #getSilenceContext() {
        return {
            quietHours: this.#settings.getQuietHoursConfig(),
            doNotDisturb: this.#settings.respectDoNotDisturb && this.#silence.isDoNotDisturbOn,
            lockedSilently: this.#screenLock.isLocked && !this.#settings.ringWhenLocked,
            nowDate: new Date(),
        };
    }

    #getAlertBlocker() {
        if (this.#coordinator.isBusyWithCall)
            return AlertBlocker.CALL;
        return this.#screenLock.isLocked ? AlertBlocker.LOCKED : null;
    }

    #handleStateChanged() {
        const hasCall = this.#coordinator.activeCall !== null;
        if (!hasCall)
            this.#alertCoordinator.presentDeferred();

        const isActive = hasCall || this.#alertCoordinator.hasActiveAlert || this.#audio.isRinging;
        this.#tray.setCallState({
            hasActiveCall: isActive,
            isMinimized: this.#coordinator.isMinimized,
            isTestCall: this.#coordinator.isTestCallActive,
        });
        this.#shortcuts.setActive(isActive && !this.#screenLock.isLocked);
        this.#silence.setWatchingClock(this.#coordinator.hasRealActiveCall || this.#audio.isRinging);
    }

    #refreshSilence() {
        this.#coordinator.refreshSilence();
        this.#alertCoordinator.refreshSilence();
    }

    #handleLockChanged(isLocked) {
        this.#tray.setVisible(!isLocked);
        this.#coordinator.setLocked(isLocked);
        this.#alertCoordinator.setLocked(isLocked);
        this.#handleStateChanged();
    }

    #handleSettingChanged(key) {
        switch (key) {
        case SettingKey.DEBUG_LOGGING:
            logger.setDebug(this.#settings.debugLogging);
            break;
        case SettingKey.FDO_FALLBACK_ENABLED:
            this.#watcher.setFdoFallbackEnabled(this.#settings.fdoFallbackEnabled);
            break;
        case SettingKey.MONITORING_ENABLED:
            if (this.#settings.monitoringEnabled)
                this.#watcher.start();
            else
                this.#stopMonitoring();
            break;
        case SettingKey.ALLOW_VOLUME_BOOST:
            this.#settings.clampSpeakerVolumeToPolicy();
            break;
        case SettingKey.MONITOR_MODE:
            this.#coordinator.applyMonitorMode();
            break;
        case SettingKey.CALL_DISPLAY_STYLE:
            this.#coordinator.applyCallDisplayStyle();
            break;
        case SettingKey.PREVIEW_REQUEST_ID:
            if (this.#settings.previewRequestId.startsWith('open:')) {
                this.#settings.clearPreviewRequest();
                this.#coordinator.startPreviewCall();
            }
            break;
        case SettingKey.RULE_TEST_REQUEST:
            this.#handleRuleTestRequest();
            break;
        case SettingKey.SOUND_PREVIEW_REQUEST:
            this.#handleSoundPreviewRequest();
            break;
        case SettingKey.CALL_HISTORY_ENABLED:
        case SettingKey.CALL_HISTORY_UPDATED:
            this.#refreshTrayLastMissed();
            break;
        case SettingKey.CALL_HISTORY_UNLIMITED:
        case SettingKey.CALL_HISTORY_LIMIT:
            this.#historyRecorder.enforceRetention();
            break;
        case SettingKey.MESSAGE_HISTORY_UNLIMITED:
        case SettingKey.MESSAGE_HISTORY_LIMIT:
            this.#messageHistoryStore.enforceRetention(this.#settings.getMessageHistoryRetention())
                .then(({changed}) => {
                    if (!this.#destroyed && changed)
                        this.#settings.touchMessageHistoryUpdated();
                })
                .catch(error => logger.warn('Failed to trim message history', error));
            break;
        default:
            if (THEME_SETTING_KEYS.includes(key))
                this.#coordinator.applyTheme();
            else if (SILENCE_SETTING_KEYS.includes(key))
                this.#refreshSilence();
            break;
        }
    }

    #handleRuleTestRequest() {
        const request = this.#settings.ruleTestRequest;
        if (!request)
            return;

        this.#settings.clearRuleTestRequest();
        const separator = request.lastIndexOf(':');
        const ruleId = separator > 0 ? request.slice(0, separator) : request;
        if (ruleId)
            this.#alertCoordinator.testRule(ruleId);
    }

    #handleSoundPreviewRequest() {
        const sound = this.#settings.consumeSoundPreviewRequest();
        if (sound)
            this.#alertCoordinator.previewSound(sound);
    }

    /** Ends everything that rings or is displayed (tray button and global shortcut). */
    #stopEverything() {
        this.#alertCoordinator.dismissAndSilence();
        this.#coordinator.stopAllCalls();
    }

    #toggleMute() {
        if (this.#coordinator.activeCall)
            this.#coordinator.toggleRingMute();
        else
            this.#alertCoordinator.toggleMute();
    }

    #stopMonitoring() {
        this.#watcher.stop();
        this.#phone.clear();
        this.#historyRecorder.saveOpenCalls();
        this.#alertCoordinator.clear();
        this.#coordinator.forgetAllCalls();
    }

    #refreshTrayLastMissed() {
        if (!this.#settings.callHistoryEnabled) {
            this.#tray.setLastMissedCall(null);
            return;
        }
        this.#historyStore.load().then(entries => {
            if (this.#destroyed)
                return;
            const latestMissed = entries.find(entry => entry.outcome === CallOutcome.MISSED) ?? null;
            this.#tray.setLastMissedCall(latestMissed);
        }).catch(() => {});
    }
}
