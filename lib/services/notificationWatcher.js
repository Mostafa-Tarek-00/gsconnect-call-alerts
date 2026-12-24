import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {Disposables} from '../utils/disposables.js';
import {logger} from '../utils/logger.js';
import {DeviceConnectionMonitor} from './deviceConnectionMonitor.js';
import {GtkNotificationTap} from './gtkNotificationTap.js';

/**
 * Connects GNOME Shell to {@link import('./phoneNotificationTracker.js').PhoneNotificationTracker}.
 * Reads three things and never changes any of them:
 *  1. what GSConnect posts and withdraws ({@link GtkNotificationTap}),
 *  2. how notifications leave the message tray (closed by the user or not),
 *  3. when a phone reconnects ({@link DeviceConnectionMonitor}).
 *
 * Notifications of other applications are ignored.
 */
export class NotificationWatcher {
    #tracker;
    #tap;
    #connectionMonitor = new DeviceConnectionMonitor();
    #fdoFallbackEnabled;
    #running = false;
    #disposables = new Disposables();

    /**
     * @param {object} deps
     * @param {import('./phoneNotificationTracker.js').PhoneNotificationTracker} deps.tracker
     * @param {import('resource:///org/gnome/shell/extensions/extension.js').InjectionManager} deps.injections
     * @param {boolean} [deps.fdoFallbackEnabled]
     */
    constructor({tracker, injections, fdoFallbackEnabled = true}) {
        this.#tracker = tracker;
        this.#tap = new GtkNotificationTap(injections);
        this.#fdoFallbackEnabled = Boolean(fdoFallbackEnabled);
    }

    setFdoFallbackEnabled(enabled) {
        this.#fdoFallbackEnabled = Boolean(enabled);
    }

    /**
     * @param {import('./phoneNotificationTracker.js').TrackerState|null} [previousState]
     *     tracker state from before a pause
     */
    start(previousState = null) {
        if (this.#running)
            return;
        this.#running = true;

        this.#disposables.connect(this.#tap, 'posted', notification => this.#tracker.post(notification));
        this.#disposables.connect(this.#tap, 'withdrawn', id => this.#tracker.withdraw(id));
        this.#disposables.connect(this.#connectionMonitor, 'device-connected', devicePathId => {
            this.#tracker.handleDeviceConnected(devicePathId);
        });
        this.#tap.start();
        this.#connectionMonitor.start();

        this.#disposables.connect(Main.messageTray, 'source-added', (_tray, source) => {
            this.#watchSource(source);
        });
        this.#disposables.connect(Main.messageTray, 'source-removed', (_tray, source) => {
            this.#disposables.disposeOwner(source);
        });
        for (const source of Main.messageTray.getSources())
            this.#watchSource(source);

        this.#resumeFromMessageTray(previousState);
        logger.debug('NotificationWatcher started');
    }

    stop() {
        if (!this.#running)
            return;
        this.#running = false;
        this.#disposables.dispose();
        this.#tap.stop();
        this.#connectionMonitor.stop();
        logger.debug('NotificationWatcher stopped');
    }

    destroy() {
        this.stop();
        this.#tap.destroy();
        this.#connectionMonitor.destroy();
    }

    #watchSource(source) {
        // Attach to every source and check it on `notification-added`, because
        // FdoNotificationDaemonSource learns its application after `source-added`.
        this.#disposables.connect(source, 'notification-added', (_source, notification) => {
            if (isGsconnectSource(source))
                this.#handleNotificationAdded(notification);
        });
    }

    #handleNotificationAdded(notification) {
        const id = readNotificationId(notification);
        if (id !== null) {
            this.#watchRemoval(notification, id);
            if (!this.#tap.isActive)
                this.#tracker.post(readNotification(notification, id));
            return;
        }

        if (!this.#fdoFallbackEnabled)
            return;
        const fallbackId = this.#tracker.postFallback(readNotification(notification, null));
        if (fallbackId)
            this.#watchRemoval(notification, fallbackId);
    }

    #watchRemoval(notification, id) {
        this.#disposables.disposeOwner(notification);
        this.#disposables.connect(notification, 'destroy', (_notification, reason) => {
            this.#disposables.disposeOwner(notification);
            if (reason === MessageTray.NotificationDestroyedReason.SOURCE_CLOSED)
                this.#tracker.withdraw(id);
            else if (reason === MessageTray.NotificationDestroyedReason.DISMISSED)
                this.#tracker.dismiss(id);
            // EXPIRED and REPLACED only concern GNOME's list, not the phone.
        });
    }

    #resumeFromMessageTray(previousState) {
        const waiting = [];
        for (const source of Main.messageTray.getSources().filter(isGsconnectSource)) {
            for (const notification of source.notifications) {
                const id = readNotificationId(notification);
                if (id === null)
                    continue;
                this.#watchRemoval(notification, id);
                waiting.push(readNotification(notification, id));
            }
        }
        this.#tracker.resume(waiting, previousState);
    }
}

function isGsconnectSource(source) {
    const identifiers = [
        source.policy?.id,
        source._appId,
        source.app?.get_id?.(),
        source._app?.get_id?.(),
        source.title,
    ];
    return identifiers.some(value =>
        typeof value === 'string' && value.toLowerCase().includes('gsconnect'));
}

/** GTK notifications carry the id chosen by GSConnect; freedesktop ones have none. */
function readNotificationId(notification) {
    return typeof notification.id === 'string' && notification.id ? notification.id : null;
}

/** @returns {import('./phoneNotificationTracker.js').PostedNotification} */
function readNotification(notification, id) {
    return {
        id,
        title: notification.title ?? '',
        body: notification.body ?? '',
        serialized: notification.serialize?.() ?? null,
        postedAtMs: notification.datetime ? notification.datetime.to_unix() * 1000 : Date.now(),
    };
}
