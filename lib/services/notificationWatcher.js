import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {
    createFallbackCall,
    createGsconnectCall,
    parseTalkingNotification,
} from '../helpers/callNotificationParser.js';
import {extractAndroidPackage, normalizePhoneNotification} from '../helpers/ruleMatcher.js';
import {Disposables} from '../utils/disposables.js';
import {EventEmitter} from '../utils/eventEmitter.js';
import {logger} from '../utils/logger.js';

/**
 * Watches GNOME Shell's `Main.messageTray` on the main thread strictly for
 * GSConnect phone notifications:
 *  1. Incoming phone calls (`'call-added'` / `'call-removed'`)
 *  2. Mirrored Android app notifications (`'notification-observed'` /
 *     `'observed-removed'`) for custom phone alert rules.
 *
 * Non-GSConnect desktop notifications are ignored immediately with zero overhead.
 */
export class NotificationWatcher extends EventEmitter {
    #fdoFallbackEnabled;
    #running = false;
    #disposables = new Disposables();
    /** @type {Set<string>} ids currently reported as active ringing calls */
    #activeCallIds = new Set();
    /** @type {Set<string>} ids currently reported as active ongoing talking calls */
    #activeTalkingIds = new Set();

    /** @param {{fdoFallbackEnabled?: boolean}} [options] */
    constructor({fdoFallbackEnabled = true} = {}) {
        super();
        this.#fdoFallbackEnabled = Boolean(fdoFallbackEnabled);
    }

    get isRunning() {
        return this.#running;
    }

    setFdoFallbackEnabled(enabled) {
        this.#fdoFallbackEnabled = Boolean(enabled);
    }

    start() {
        if (this.#running)
            return;

        this.#running = true;
        this.#disposables.connect(Main.messageTray, 'source-added', (_tray, source) => {
            this.#watchSource(source);
        });
        this.#disposables.connect(Main.messageTray, 'source-removed', (_tray, source) => {
            this.#disposables.disposeOwner(source);
        });

        for (const source of Main.messageTray.getSources())
            this.#watchSource(source);

        logger.debug('NotificationWatcher started');
    }

    stop() {
        if (!this.#running)
            return;

        this.#running = false;
        this.#disposables.dispose();
        this.#activeCallIds.clear();
        this.#activeTalkingIds.clear();
        logger.debug('NotificationWatcher stopped');
    }

    destroy() {
        this.stop();
        this.clearHandlers();
    }

    #watchSource(source) {
        if (!source)
            return;

        // Attach to every source and inspect on `notification-added`, because
        // FdoNotificationDaemonSource populates `_appName` after `source-added`.
        this.#disposables.connect(source, 'notification-added', (_src, notification) => {
            this.#handleNotificationAdded(source, notification);
        });
        this.#disposables.connect(source, 'destroy', () => {
            this.#disposables.disposeOwner(source);
        });
    }

    #handleNotificationAdded(source, notification) {
        if (!this.#running || !isGsconnectSource(source))
            return;

        const id = readNotificationId(notification);
        const title = notification.title ?? '';
        const body = readNotificationBody(notification);

        if (id !== null) {
            this.#handleGtkNotification(notification, {id, title, body});
            return;
        }

        if (this.#fdoFallbackEnabled) {
            const call = createFallbackCall({summary: title, body});
            if (call) {
                logger.debug(`Incoming call detected via FDO fallback: id="${call.id}"`);
                this.#trackCallNotification(notification, call);
            }
        }
    }

    #handleGtkNotification(notification, {id, title, body}) {
        const serialized = readSerializedVariant(notification);
        const call = createGsconnectCall({id, title, body, serialized});

        if (call) {
            logger.debug(`Incoming GSConnect call detected: id="${id}"`);
            this.#trackCallNotification(notification, call);
            return;
        }
        if (this.#activeCallIds.has(id)) {
            logger.debug(`Notification updated to non-ringing: id="${id}"`);
            this.#activeCallIds.delete(id);
            this.emit('call-removed', id);
            return;
        }

        const talking = parseTalkingNotification({id, title, body});
        if (talking) {
            logger.debug(`Ongoing GSConnect call detected: id="${id}"`);
            this.#trackTalkingNotification(notification, talking);
            return;
        }

        // Mirrored Android app notification (e.g. WhatsApp, MacroDroid, SMS).
        const pkg = extractAndroidPackage(id);
        if (!pkg)
            return;

        const normalized = normalizePhoneNotification({
            packageName: pkg.packageName,
            title,
            body,
        });
        this.#trackObservedNotification(notification, id);
        this.emit('notification-observed', {
            deviceId: pkg.deviceId,
            appId: pkg.packageName,
            appName: normalized.appName,
            title: normalized.title,
            body: normalized.body,
            notificationId: id,
        });
    }

    #trackObservedNotification(notification, notificationId) {
        this.#disposables.disposeOwner(notification);
        this.#disposables.connect(notification, 'destroy', (_notif, reason) => {
            this.#disposables.disposeOwner(notification);
            if (reason === MessageTray.NotificationDestroyedReason.SOURCE_CLOSED)
                this.emit('observed-removed', notificationId);
        });
    }

    #trackTalkingNotification(notification, talking) {
        this.#activeTalkingIds.add(talking.id);

        this.#disposables.disposeOwner(notification);
        this.#disposables.connect(notification, 'destroy', (_notif, reason) => {
            this.#disposables.disposeOwner(notification);
            if (reason === MessageTray.NotificationDestroyedReason.REPLACED)
                return;
            logger.debug(`GSConnect ended ongoing call: id="${talking.id}" (reason=${reason})`);
            this.#activeTalkingIds.delete(talking.id);
            this.emit('talking-ended', talking.id);
        });

        this.emit('talking-started', talking);
    }

    #trackCallNotification(notification, call) {
        this.#activeCallIds.add(call.id);

        this.#disposables.disposeOwner(notification);
        this.#disposables.connect(notification, 'destroy', (_notif, reason) => {
            this.#disposables.disposeOwner(notification);
            if (reason === MessageTray.NotificationDestroyedReason.SOURCE_CLOSED) {
                logger.debug(`GSConnect withdrew notification: id="${call.id}"`);
                this.#activeCallIds.delete(call.id);
                this.emit('call-removed', call.id);
            }
        });

        this.emit('call-added', call);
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

/** GNOME 46+ exposes `notification.id`; GNOME 45 stored `notification._id`. */
function readNotificationId(notification) {
    const id = notification.id ?? notification._id;
    return typeof id === 'string' && id.length > 0 ? id : null;
}

/** GNOME 46+ exposes `notification.body`; GNOME 45 used `bannerBodyText`. */
function readNotificationBody(notification) {
    return notification.body ?? notification.bannerBodyText ?? '';
}

function readSerializedVariant(notification) {
    if (typeof notification.serialize !== 'function')
        return null;
    try {
        return notification.serialize();
    } catch (error) {
        logger.debug(`Could not serialize notification: ${error.message}`);
        return null;
    }
}
