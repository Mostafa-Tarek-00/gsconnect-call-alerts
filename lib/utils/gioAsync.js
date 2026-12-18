import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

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

/**
 * Reads a UTF-8 text file asynchronously via `Gio.File.load_contents_async`.
 *
 * @param {Gio.File} file
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<string>}
 */
export function fileReadUtf8(file, cancellable = null) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (source, result) => {
            try {
                const [ok, bytes] = source.load_contents_finish(result);
                if (!ok) {
                    reject(new Error('Could not read file'));
                    return;
                }
                resolve(new TextDecoder('utf-8').decode(bytes));
            } catch (error) {
                reject(error);
            }
        });
    });
}

/**
 * Writes a UTF-8 text file atomically and asynchronously via
 * `Gio.File.replace_contents_bytes_async`.
 *
 * @param {Gio.File} file
 * @param {string} text
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<void>}
 */
export function fileWriteUtf8(file, text, cancellable = null) {
    const bytes = new GLib.Bytes(new TextEncoder().encode(text));
    return new Promise((resolve, reject) => {
        file.replace_contents_bytes_async(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            cancellable,
            (source, result) => {
                try {
                    source.replace_contents_finish(result);
                    resolve();
                } catch (error) {
                    reject(error);
                }
            }
        );
    });
}
