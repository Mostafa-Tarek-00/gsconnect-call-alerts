import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {GSConnect} from '../constants.js';
import {dbusCall} from '../utils/gioAsync.js';
import {logger} from '../utils/logger.js';

/**
 * Async D-Bus client for the GSConnect GNOME Shell extension.
 * Pure GLib/Gio — safe to import from the Shell process, preferences window
 * and unit tests.
 *
 * @typedef {object} GSConnectDevice
 * @property {string} id
 * @property {string} name
 * @property {boolean} connected
 * @property {boolean} paired
 * @property {string} type
 */
export class GSConnectClient {
    #connection;

    /** @param {Gio.DBusConnection} [connection] */
    constructor(connection = Gio.DBus.session) {
        this.#connection = connection;
    }

    /**
     * Queries GSConnect's ObjectManager for all known devices.
     *
     * @param {Gio.Cancellable|null} [cancellable]
     * @returns {Promise<GSConnectDevice[]>} empty array when GSConnect is unreachable
     */
    async listDevices(cancellable = null) {
        try {
            const reply = await dbusCall(this.#connection, {
                busName: GSConnect.APP_ID,
                objectPath: GSConnect.OBJECT_PATH,
                interfaceName: GSConnect.OBJECT_MANAGER_INTERFACE,
                methodName: 'GetManagedObjects',
                parameters: null,
                replyType: new GLib.VariantType('(a{oa{sa{sv}}})'),
                flags: Gio.DBusCallFlags.NO_AUTO_START,
                timeoutMsec: GSConnect.DBUS_TIMEOUT_MS,
                cancellable,
            });
            return parseManagedDevices(reply);
        } catch (error) {
            if (!cancellable?.is_cancelled())
                logger.debug(`GSConnect device lookup unavailable: ${error.message}`);
            return [];
        }
    }

    /**
     * Resolves a human-readable device name (such as "My Phone") from its GSConnect id.
     *
     * @param {string|null} deviceId
     * @param {Gio.Cancellable|null} [cancellable]
     * @returns {Promise<string|null>}
     */
    async resolveDeviceName(deviceId, cancellable = null) {
        if (!deviceId)
            return null;

        const devices = await this.listDevices(cancellable);
        return devices.find(device => device.id === deviceId)?.name ?? null;
    }

    /**
     * Activates a GSConnect notification button action (such as `muteCall`)
     * via `org.gtk.Actions.Activate`.
     *
     * @param {{actionName: string, target: GLib.Variant}|null} muteAction
     * @param {Gio.Cancellable|null} [cancellable]
     * @returns {Promise<boolean>}
     */
    async activateMuteCall(muteAction, cancellable = null) {
        if (!muteAction?.actionName || !muteAction?.target)
            return false;

        try {
            const parameters = new GLib.Variant('(sava{sv})', [
                muteAction.actionName,
                [muteAction.target],
                {},
            ]);
            await dbusCall(this.#connection, {
                busName: GSConnect.APP_ID,
                objectPath: GSConnect.OBJECT_PATH,
                interfaceName: GSConnect.ACTIONS_INTERFACE,
                methodName: 'Activate',
                parameters,
                replyType: null,
                flags: Gio.DBusCallFlags.NO_AUTO_START,
                timeoutMsec: GSConnect.DBUS_TIMEOUT_MS,
                cancellable,
            });
            return true;
        } catch (error) {
            if (!cancellable?.is_cancelled())
                logger.warn('Failed to activate GSConnect muteCall action', error);
            return false;
        }
    }
}

/**
 * GSConnect replaces everything but word characters when it puts a device id
 * into an object path (`.../Device/<id>`).
 *
 * @param {string} deviceId
 * @returns {string}
 */
export function toDevicePathId(deviceId) {
    return deviceId.replace(/\W+/g, '_');
}

/**
 * Extracts {@link GSConnectDevice} records from a `GetManagedObjects` reply.
 * Exported so it can be unit-tested without D-Bus.
 *
 * @param {GLib.Variant} reply - `(a{oa{sa{sv}}})`
 * @returns {GSConnectDevice[]}
 */
export function parseManagedDevices(reply) {
    const [objects] = reply.recursiveUnpack();
    const devices = [];

    for (const [objectPath, interfaces] of Object.entries(objects ?? {})) {
        const props = interfaces?.[GSConnect.DEVICE_INTERFACE];
        if (!props)
            continue;

        const id = props.Id || objectPath.split('/').pop() || '';
        const name = props.Name || '';
        if (!id)
            continue;

        devices.push({
            id,
            name: name || id,
            connected: Boolean(props.Connected),
            paired: Boolean(props.Paired),
            type: props.Type || 'phone',
        });
    }

    return devices;
}
