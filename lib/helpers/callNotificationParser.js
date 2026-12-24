import GLib from 'gi://GLib';

import {
    CallSource,
    CallState,
    DEVICE_ID_PATTERN,
    FDO_IGNORE_KEYWORDS,
    FDO_INCOMING_KEYWORDS,
    GSConnect,
    NOTIFICATION_ID_SEPARATOR,
} from '../constants.js';
import {logger} from '../utils/logger.js';
import {createCallRecord} from './callRecord.js';

const STRING_TYPE = new GLib.VariantType('s');

/** GSConnect appends `|<uuid>` to notifications that can be replied to. */
const REPLY_ID_SUFFIX = /\|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Turns raw notification data into {@link import('./callRecord.js').CallRecord}s.
 * Pure parsing: no Shell objects are touched here.
 */

/**
 * Returns the part of a GSConnect notification id that stays the same when the
 * notification is updated. The reply id is new every time, and GSConnect leaves
 * it out when it withdraws the notification.
 *
 * @param {string} notificationId
 * @returns {string}
 */
export function toStableNotificationId(notificationId) {
    return notificationId.replace(REPLY_ID_SUFFIX, '');
}

/**
 * Splits a GSConnect notification id `<device_id>|<state>|<caller>`.
 *
 * @param {unknown} notificationId
 * @returns {{deviceId: string, state: string, caller: string}|null}
 */
export function parseGsconnectNotificationId(notificationId) {
    if (typeof notificationId !== 'string')
        return null;

    const [deviceId, state, ...callerParts] = notificationId.split(NOTIFICATION_ID_SEPARATOR);
    if (!deviceId || !state)
        return null;
    return {deviceId, state, caller: callerParts.join(NOTIFICATION_ID_SEPARATOR)};
}

/**
 * Finds the `muteCall` button of a serialized GTK notification (`a{sv}`) and
 * keeps its original target variant so it can be replayed verbatim.
 *
 * @param {GLib.Variant|null} serialized
 * @returns {{actionName: string, target: GLib.Variant}|null}
 */
export function extractMuteAction(serialized) {
    try {
        const buttons = serialized?.lookup_value('buttons', null);
        for (let index = 0; buttons && index < buttons.n_children(); index++) {
            const button = buttons.get_child_value(index);
            const action = button.lookup_value('action', STRING_TYPE)?.get_string()[0];
            const target = button.lookup_value('target', null);
            if (action?.startsWith(GSConnect.APP_ACTION_PREFIX) && isMuteCallTarget(target))
                return {actionName: action.slice(GSConnect.APP_ACTION_PREFIX.length), target};
        }
    } catch (error) {
        logger.warn('Could not read notification buttons', error);
    }
    return null;
}

/**
 * @param {object} notification
 * @param {string} notification.id
 * @param {string} [notification.title]
 * @param {GLib.Variant|null} [notification.serialized]
 * @param {number} [notification.startedAtMs]
 * @returns {import('./callRecord.js').CallRecord|null} `null` unless the call is *ringing*
 */
export function createGsconnectCall({id, title, serialized = null, startedAtMs = Date.now()}) {
    const parsed = parseGsconnectNotificationId(id);
    if (!parsed || parsed.state !== CallState.RINGING || !DEVICE_ID_PATTERN.test(parsed.deviceId))
        return null;

    return createCallRecord({
        id,
        source: CallSource.GSCONNECT,
        deviceId: parsed.deviceId,
        caller: title || parsed.caller,
        // The body is always "Incoming call" in the language of GSConnect.
        details: '',
        muteAction: extractMuteAction(serialized),
        startedAtMs,
    });
}

/**
 * Parses a GSConnect ongoing-call (`|talking|`) notification for call-history
 * duration & answered-state tracking. Never triggers an incoming-call overlay.
 *
 * @param {{id: string, title?: string, body?: string}} notification
 * @returns {{id: string, deviceId: string, caller: string, details: string}|null}
 */
export function parseTalkingNotification({id, title = '', body = ''}) {
    const parsed = parseGsconnectNotificationId(id);
    if (!parsed || parsed.state !== CallState.TALKING || !DEVICE_ID_PATTERN.test(parsed.deviceId))
        return null;

    return {
        id,
        deviceId: parsed.deviceId,
        caller: (title || parsed.caller || '').trim(),
        details: (body ?? '').trim(),
    };
}

/**
 * Keyword fallback for GSConnect notifications sent through
 * org.freedesktop.Notifications.
 *
 * @param {{summary?: string, body?: string, startedAtMs?: number}} notification
 * @returns {import('./callRecord.js').CallRecord|null}
 */
export function createFallbackCall({summary = '', body = '', startedAtMs = Date.now()}) {
    const text = `${summary} ${body}`.toLowerCase();
    const isIgnored = FDO_IGNORE_KEYWORDS.some(keyword => text.includes(keyword));
    const isIncoming = FDO_INCOMING_KEYWORDS.some(keyword => text.includes(keyword));
    if (isIgnored || !isIncoming)
        return null;

    return createCallRecord({
        id: `fdo:${summary}|${body}`,
        source: CallSource.FDO_FALLBACK,
        caller: summary,
        details: body,
        startedAtMs,
    });
}

function isMuteCallTarget(target) {
    if (!target?.is_container() || target.n_children() < 2)
        return false;

    const name = target.get_child_value(1);
    return name.get_type_string() === 's' && name.get_string()[0] === GSConnect.MUTE_CALL_ACTION;
}
