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
 * Reads a UTF-8 text file together with its etag (a marker that changes with
 * every write, used by {@link fileWriteUtf8} to detect other writers).
 *
 * @param {Gio.File} file
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<{text: string, etag: string|null}>}
 */
export function fileLoadUtf8(file, cancellable = null) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (source, result) => {
            try {
                const [ok, bytes, etag] = source.load_contents_finish(result);
                if (!ok) {
                    reject(new Error('Could not read file'));
                    return;
                }
                resolve({text: new TextDecoder('utf-8').decode(bytes), etag});
            } catch (error) {
                reject(error);
            }
        });
    });
}

/**
 * Reads a UTF-8 text file asynchronously.
 *
 * @param {Gio.File} file
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<string>}
 */
export async function fileReadUtf8(file, cancellable = null) {
    const {text} = await fileLoadUtf8(file, cancellable);
    return text;
}

/**
 * Reads only the current etag of a file.
 *
 * @param {Gio.File} file
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<string|null>}
 */
export function fileQueryEtag(file, cancellable = null) {
    return new Promise((resolve, reject) => {
        file.query_info_async(
            Gio.FILE_ATTRIBUTE_ETAG_VALUE,
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (source, result) => {
                try {
                    resolve(source.query_info_finish(result).get_etag());
                } catch (error) {
                    reject(error);
                }
            }
        );
    });
}

/**
 * Renames a file inside its own directory.
 *
 * @param {Gio.File} file
 * @param {string} newName
 * @returns {Promise<void>}
 */
export function fileRename(file, newName) {
    return new Promise((resolve, reject) => {
        file.set_display_name_async(newName, GLib.PRIORITY_DEFAULT, null, (source, result) => {
            try {
                source.set_display_name_finish(result);
                resolve();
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
 * @param {object} [options]
 * @param {string|null} [options.etag] fail with `WRONG_ETAG` when the file no longer matches
 * @param {boolean} [options.isPrivate] only the owner may read the file
 * @param {Gio.Cancellable|null} [options.cancellable]
 * @returns {Promise<string>} etag of the written file
 */
export function fileWriteUtf8(file, text, {etag = null, isPrivate = false, cancellable = null} = {}) {
    const bytes = new GLib.Bytes(new TextEncoder().encode(text));
    const flags = Gio.FileCreateFlags.REPLACE_DESTINATION |
        (isPrivate ? Gio.FileCreateFlags.PRIVATE : Gio.FileCreateFlags.NONE);

    return new Promise((resolve, reject) => {
        file.replace_contents_bytes_async(bytes, etag, false, flags, cancellable, (source, result) => {
            try {
                const [, newEtag] = source.replace_contents_finish(result);
                resolve(newEtag);
            } catch (error) {
                reject(error);
            }
        });
    });
}
