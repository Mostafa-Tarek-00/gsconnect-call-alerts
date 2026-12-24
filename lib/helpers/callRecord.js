import {CallSource} from '../constants.js';

/**
 * Normalised representation of one incoming call, independent of where the
 * notification came from.
 *
 * @typedef {object} CallRecord
 * @property {string} id            unique key (notification id)
 * @property {string} source        one of {@link CallSource}
 * @property {string|null} deviceId GSConnect device id
 * @property {string|null} deviceName resolved lazily from GSConnect
 * @property {string} caller
 * @property {string} details
 * @property {{actionName: string, target: GLib.Variant}|null} muteAction
 * @property {number} startedAtMs   epoch timestamp when ringing started
 * @property {boolean} dismissed    user closed the overlay; never re-open for this call
 */

/**
 * @param {Partial<CallRecord> & {id: string}} fields
 * @returns {CallRecord}
 */
export function createCallRecord({
    id,
    source = CallSource.GSCONNECT,
    deviceId = null,
    deviceName = null,
    caller = '',
    details = '',
    muteAction = null,
    startedAtMs = Date.now(),
}) {
    return {
        id,
        source,
        deviceId,
        deviceName,
        caller,
        details,
        muteAction,
        startedAtMs,
        dismissed: false,
    };
}

/**
 * @param {{source?: string}|null} call
 * @returns {boolean} `false` for test calls, previews and custom alerts
 */
export function isRealCall(call) {
    return call?.source === CallSource.GSCONNECT || call?.source === CallSource.FDO_FALLBACK;
}
