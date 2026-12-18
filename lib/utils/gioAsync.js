/**
 * Zero-mutation callback-to-Promise wrappers for Gio async APIs.
 *
 * Avoids monkey-patching shared Gio prototypes (`Gio.DBusConnection`,
 * `Gio.Subprocess`) because mutating global prototypes inside GNOME Shell can
 * change the behavior of Shell internals (such as `extensionSystem.js` calling
 * `Gio.DBus.session.call` fire-and-forget with `null` callback).
 */

/**
 * Promisified wrapper around `Gio.DBusConnection.prototype.call`.
 *
 * @param {Gio.DBusConnection} connection
 * @param {object} params
 * @param {string|null} params.busName
 * @param {string} params.objectPath
 * @param {string} params.interfaceName
 * @param {string} params.methodName
 * @param {GLib.Variant|null} [params.parameters]
 * @param {GLib.VariantType|null} [params.replyType]
 * @param {Gio.DBusCallFlags} params.flags
 * @param {number} params.timeoutMsec
 * @param {Gio.Cancellable|null} [params.cancellable]
 * @returns {Promise<GLib.Variant>}
 */
export function dbusCall(connection, {
    busName,
    objectPath,
    interfaceName,
    methodName,
    parameters = null,
    replyType = null,
    flags,
    timeoutMsec,
    cancellable = null,
}) {
    return new Promise((resolve, reject) => {
        connection.call(
            busName,
            objectPath,
            interfaceName,
            methodName,
            parameters,
            replyType,
            flags,
            timeoutMsec,
            cancellable,
            (conn, result) => {
                try {
                    resolve(conn.call_finish(result));
                } catch (error) {
                    reject(error);
                }
            }
        );
    });
}

/**
 * Promisified wrapper around `Gio.Subprocess.prototype.communicate_utf8_async`.
 *
 * @param {Gio.Subprocess} process
 * @param {string|null} [stdinBuf]
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<[string|null, string|null]>}
 */
export function subprocessCommunicateUtf8(process, stdinBuf = null, cancellable = null) {
    return new Promise((resolve, reject) => {
        process.communicate_utf8_async(stdinBuf, cancellable, (proc, result) => {
            try {
                const [, stdout, stderr] = proc.communicate_utf8_finish(result);
                resolve([stdout, stderr]);
            } catch (error) {
                reject(error);
            }
        });
    });
}

/**
 * Promisified wrapper around `Gio.Subprocess.prototype.wait_async`.
 *
 * @param {Gio.Subprocess} process
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<boolean>}
 */
export function subprocessWait(process, cancellable = null) {
    return new Promise((resolve, reject) => {
        process.wait_async(cancellable, (proc, result) => {
            try {
                resolve(proc.wait_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}
