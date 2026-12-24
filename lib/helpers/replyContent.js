import GLib from 'gi://GLib';

import {logger} from '../utils/logger.js';

const REPLY_ACTION = 'replyNotification';
/** `(device id, action name, has parameter, parameter)` */
const ACTION_TARGET_TYPE = '(ssbv)';
/** `(reply id, message, {appName, title, text})` */
const REPLY_PARAMETER_TYPE = '(ssa{ss})';

/**
 * Reads the original title and text of a phone notification that can be
 * replied to (nearly every chat app).
 *
 * GSConnect shows both joined as `"<title>: <text>"`, which cannot be taken
 * apart reliably: a group may be called `"Work: Team A"`. The reply action of
 * the same notification still carries them separately.
 *
 * @param {GLib.Variant|null} serialized GTK notification (`a{sv}`)
 * @returns {{title: string, text: string}|null}
 */
export function extractReplyContent(serialized) {
    try {
        const target = serialized?.lookup_value('default-action-target', null);
        if (target?.get_type_string() !== ACTION_TARGET_TYPE)
            return null;

        const [, actionName, , parameter] = target.deepUnpack();
        if (actionName !== REPLY_ACTION || !(parameter instanceof GLib.Variant) ||
            parameter.get_type_string() !== REPLY_PARAMETER_TYPE)
            return null;

        const [, , {title, text}] = parameter.deepUnpack();
        return title ? {title, text: text ?? ''} : null;
    } catch (error) {
        logger.warn('Could not read the reply action of a notification', error);
        return null;
    }
}
