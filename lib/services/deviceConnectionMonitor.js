import Gio from 'gi://Gio';

import {GSConnect} from '../constants.js';
import {EventEmitter} from '../utils/eventEmitter.js';

const PROPERTIES_INTERFACE = 'org.freedesktop.DBus.Properties';

/**
 * Reports when a phone (re)connects to GSConnect. The phone then sends all of
 * its active notifications again, which must not be mistaken for new ones.
 *
 * Events:
 *  - `'device-connected'` (devicePathId) — last part of the device's object path
 */
export class DeviceConnectionMonitor extends EventEmitter {
    #connection;
    #subscriptionId = 0;

    /** @param {Gio.DBusConnection} [connection] */
    constructor(connection = Gio.DBus.session) {
        super();
        this.#connection = connection;
    }

    start() {
        if (this.#subscriptionId)
            return;
        this.#subscriptionId = this.#connection.signal_subscribe(
            GSConnect.APP_ID,
            PROPERTIES_INTERFACE,
            'PropertiesChanged',
            null,
            GSConnect.DEVICE_INTERFACE,
            Gio.DBusSignalFlags.NONE,
            (_connection, _sender, objectPath, _interface, _signal, parameters) => {
                const [, changed] = parameters.recursiveUnpack();
                if (changed.Connected === true)
                    this.emit('device-connected', objectPath.split('/').pop());
            }
        );
    }

    stop() {
        if (!this.#subscriptionId)
            return;
        this.#connection.signal_unsubscribe(this.#subscriptionId);
        this.#subscriptionId = 0;
    }

    destroy() {
        this.stop();
        this.clearHandlers();
    }
}
