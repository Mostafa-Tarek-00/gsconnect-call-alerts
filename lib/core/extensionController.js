import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {CallOutcome, PrefsPageId} from '../constants.js';
import {AlertBanner} from '../components/alertBanner/alertBanner.js';
import {CallOverlay} from '../components/callOverlay/callOverlay.js';
import {TrayIndicator} from '../components/tray/trayIndicator.js';
import {AudioManager} from '../services/audio/audioManager.js';
import {CallHistoryStore} from '../services/callHistoryStore.js';
import {CallTracker} from '../services/callTracker.js';
import {GSConnectClient} from '../services/gsconnectClient.js';
import {MessageHistoryStore} from '../services/messageHistoryStore.js';
import {NotificationWatcher} from '../services/notificationWatcher.js';
import {Disposables} from '../utils/disposables.js';
import {logger} from '../utils/logger.js';
import {AlertCoordinator} from './alertCoordinator.js';
import {CallCoordinator} from './callCoordinator.js';
import {CallHistoryRecorder} from './callHistoryRecorder.js';
import {SettingKey, SettingsStore, THEME_SETTING_KEYS} from './settingsStore.js';

/**
 * Top-level composition root for the enabled GNOME Shell extension.
 * Wires all services and UI components together and tears everything down in
 * strict reverse order on `destroy()`.
 */
export class ExtensionController {
    #settings;
    #audio;
    #gsconnect;
    #tracker;
    #overlay;
    #callBanner;
    #alertBanner;
    #coordinator;
    #alertCoordinator;
    #historyStore;
    #messageHistoryStore;
    #historyRecorder;
    #watcher;
    #tray;
    #destroyed = false;
    #disposables = new Disposables();

    /**
     * @param {{extension: import('resource:///org/gnome/shell/extensions/extension.js').Extension}} deps
     */
    constructor({extension}) {
        this.#settings = new SettingsStore(extension.getSettings());
        this.#settings.clearPreviewRequest();
        this.#settings.clearRuleTestRequest();
        logger.setDebug(this.#settings.debugLogging);

        this.#audio = new AudioManager({
            onSnapshotChange: snapshot => {
                this.#settings.pendingAudioRestore = snapshot;
            },
            pendingRestore: this.#settings.pendingAudioRestore,
        });
        this.#audio.recoverPendingRestore().catch(error => {
            logger.warn('Pending audio recovery failed', error);
        });

        this.#gsconnect = new GSConnectClient();
        this.#tracker = new CallTracker();
        this.#overlay = new CallOverlay();
        this.#callBanner = new AlertBanner();
        this.#alertBanner = new AlertBanner();

        this.#coordinator = new CallCoordinator({
            settings: this.#settings,
            tracker: this.#tracker,
            audio: this.#audio,
            gsconnect: this.#gsconnect,
            overlay: this.#overlay,
            callBanner: this.#callBanner,
        });

        this.#historyStore = new CallHistoryStore();
        this.#messageHistoryStore = new MessageHistoryStore();
        this.#historyRecorder = new CallHistoryRecorder({
            settings: this.#settings,
            store: this.#historyStore,
            resolveDeviceName: deviceId => this.#gsconnect.resolveDeviceName(deviceId),
        });

        this.#alertCoordinator = new AlertCoordinator({
            settings: this.#settings,
            audio: this.#audio,
            banner: this.#alertBanner,
            messageStore: this.#messageHistoryStore,
            resolveDeviceName: deviceId => this.#gsconnect.resolveDeviceName(deviceId),
            hasActiveCall: () => this.#coordinator.hasRealActiveCall,
            showOverlayAlert: (record, opts) => this.#coordinator.showOverlayAlert(record, opts),
            dismissOverlayAlert: () => this.#coordinator.dismissOverlayAlert(),
        });

        this.#watcher = new NotificationWatcher({
            fdoFallbackEnabled: this.#settings.fdoFallbackEnabled,
        });

        const openPrefs = (targetPage = '') => {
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
            onStopActiveCall: () => {
                this.#alertCoordinator.dismissActiveAlert();
                this.#coordinator.stopAllCalls();
            },
            onOpenPreferences: () => openPrefs(''),
            onOpenHistory: () => openPrefs(PrefsPageId.HISTORY),
            onRestoreOverlay: () => this.#coordinator.restoreOverlay(),
        });
        Main.panel.addToStatusArea(extension.uuid, this.#tray.button);

        this.#wireSignals();
        this.#refreshTrayLastMissed();
        if (this.#settings.monitoringEnabled)
            this.#watcher.start();
    }

    destroy() {
        this.#destroyed = true;
        this.#disposables.dispose();

        // Clear crash-recovery key synchronously while SettingsStore is alive;
        // AudioManager.destroy() performs the actual async pactl restore cleanly.
        this.#settings.pendingAudioRestore = '';

        this.#watcher.destroy();
        this.#historyRecorder.destroy();
        this.#alertCoordinator.destroy();
        this.#coordinator.destroy();
        this.#tray.destroy();
        this.#callBanner.destroy();
        this.#alertBanner.destroy();
        this.#overlay.destroy();
        this.#audio.destroy();
        this.#tracker.destroy();
        this.#settings.destroy();

        logger.setDebug(false);
    }

    #wireSignals() {
        this.#disposables.connect(this.#watcher, 'call-added', call => {
            this.#historyRecorder.handleRingingStarted(call);
            this.#coordinator.handleIncomingCall(call);
        });
        this.#disposables.connect(this.#watcher, 'call-removed', callId => {
            this.#historyRecorder.handleRingingEnded(callId);
            this.#coordinator.handleCallRemoved(callId);
        });
        this.#disposables.connect(this.#watcher, 'talking-started', talking => {
            this.#historyRecorder.handleTalkingStarted(talking);
        });
        this.#disposables.connect(this.#watcher, 'talking-ended', talkingId => {
            this.#historyRecorder.handleTalkingEnded(talkingId);
        });
        this.#disposables.connect(this.#watcher, 'notification-observed', notification => {
            this.#alertCoordinator.handleObservedNotification(notification);
        });
        this.#disposables.connect(this.#watcher, 'observed-removed', notificationId => {
            this.#alertCoordinator.handleObservedRemoved(notificationId);
        });

        this.#disposables.connect(this.#coordinator, 'call-muted-on-laptop', call => {
            this.#historyRecorder.handleMutedOnLaptop(call);
        });
        this.#disposables.connect(this.#coordinator, 'device-name-resolved', (deviceId, name) => {
            this.#historyRecorder.handleDeviceNameResolved(deviceId, name);
        });

        this.#disposables.connect(this.#coordinator, 'real-call-started', () => {
            this.#alertCoordinator.dismissActiveAlert({stopAudio: false});
        });
        this.#disposables.connect(this.#coordinator, 'overlay-alert-closed', () => {
            this.#alertCoordinator.handleOverlayAlertClosed();
        });
        const syncTrayState = () => {
            this.#tray.setCallState({
                hasActiveCall: this.#coordinator.activeCall !== null ||
                    this.#alertCoordinator.hasActiveAlert ||
                    this.#audio.isRinging,
                isMinimized: this.#coordinator.isMinimized,
                isTestCall: this.#coordinator.isTestCallActive,
            });
        };

        this.#disposables.connect(this.#coordinator, 'state-changed', syncTrayState);
        this.#disposables.connect(this.#alertCoordinator, 'state-changed', syncTrayState);

        this.#disposables.connect(this.#settings, 'changed', key => {
            this.#handleSettingChanged(key);
        });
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
            if (this.#settings.monitoringEnabled) {
                this.#watcher.start();
            } else {
                this.#watcher.stop();
                this.#alertCoordinator.dismissActiveAlert();
                this.#coordinator.stopAllCalls();
            }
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
