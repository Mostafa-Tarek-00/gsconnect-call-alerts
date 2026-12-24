import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {GSConnect} from '../constants.js';
import {EventEmitter} from '../utils/eventEmitter.js';
import {logger} from '../utils/logger.js';

const ADD_METHOD = 'AddNotificationAsync';
const REMOVE_METHOD = 'RemoveNotificationAsync';

/**
 * Reports what GSConnect sends to GNOME's `org.gtk.Notifications` service.
 *
 * Watching the message tray alone is not enough: GSConnect updates existing
 * notifications in place, which emits no signal, and a withdrawal goes
 * unnoticed once the user has closed the notification. Both D-Bus methods are
 * therefore wrapped with the `InjectionManager` of the extension. GNOME always
 * handles the call first and its behaviour does not change.
 *
 * Events:
 *  - `'posted'` ({@link import('./phoneNotificationTracker.js').PostedNotification})
 *  - `'withdrawn'` (id)
 */
export class GtkNotificationTap extends EventEmitter {
    #injections;
    #daemon = null;

    /** @param {import('resource:///org/gnome/shell/extensions/extension.js').InjectionManager} injections */
    constructor(injections) {
        super();
        this.#injections = injections;
    }

    get isActive() {
        return this.#daemon !== null;
    }

    start() {
        const daemon = Main.notificationDaemon?._gtkNotificationDaemon;
        if (typeof daemon?.[ADD_METHOD] !== 'function' || typeof daemon?.[REMOVE_METHOD] !== 'function') {
            logger.warn('This GNOME version hides its notification service; updated notifications may be missed');
            return;
        }

        this.#daemon = daemon;
        this.#runAfter(ADD_METHOD, ([, id, content]) => this.emit('posted', {
            id,
            title: content.title?.unpack() ?? '',
            body: content.body?.unpack() ?? '',
            serialized: new GLib.Variant('a{sv}', content),
        }));
        this.#runAfter(REMOVE_METHOD, ([, id]) => this.emit('withdrawn', id));
    }

    stop() {
        if (!this.#daemon)
            return;
        this.#injections.restoreMethod(this.#daemon, ADD_METHOD);
        this.#injections.restoreMethod(this.#daemon, REMOVE_METHOD);
        this.#daemon = null;
    }

    destroy() {
        this.stop();
        this.clearHandlers();
    }

    #runAfter(methodName, report) {
        this.#injections.overrideMethod(this.#daemon, methodName, original => function (params, ...rest) {
            const result = original.call(this, params, ...rest);
            try {
                if (params[0] === GSConnect.APP_ID)
                    report(params);
            } catch (error) {
                logger.error('Could not process a GSConnect notification', error);
            }
            return result;
        });
    }
}
