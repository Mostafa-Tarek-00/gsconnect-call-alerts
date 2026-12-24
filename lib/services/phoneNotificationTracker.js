import GLib from 'gi://GLib';

import {NotificationTiming} from '../constants.js';
import {
    createFallbackCall,
    createGsconnectCall,
    parseTalkingNotification,
    toStableNotificationId,
} from '../helpers/callNotificationParser.js';
import {extractAndroidPackage, normalizePhoneNotification} from '../helpers/ruleMatcher.js';
import {EventEmitter} from '../utils/eventEmitter.js';
import {logger} from '../utils/logger.js';
import {toDevicePathId} from './gsconnectClient.js';

const CallKind = Object.freeze({RINGING: 'ringing', TALKING: 'talking'});

/**
 * Turns the stream of GSConnect notifications into calls and app alerts.
 *
 * A notification is not an event by itself: GSConnect posts the same one again
 * when an icon arrives, the phone re-sends everything after a reconnect, and a
 * lost "call ended" message leaves an old one behind. This class knows what was
 * posted before and reports each real event exactly once. It has no Shell
 * dependencies; {@link import('./notificationWatcher.js').NotificationWatcher}
 * feeds it.
 *
 * Events:
 *  - `'call-added'` (call) — a phone rings (repeated when its data is updated)
 *  - `'call-dismissed'` (callId) — the user closed the GNOME notification
 *  - `'call-removed'` (callId) — answered, rejected, missed or timed out
 *  - `'talking-started'` (talking) / `'talking-ended'` (talkingId)
 *  - `'notification-observed'` ({@link import('../helpers/ruleMatcher.js').ObservedPhoneNotification})
 *  - `'observed-removed'` (notificationId) — cleared on the phone
 *
 * @typedef {object} PostedNotification
 * @property {string} id
 * @property {string} [title]
 * @property {string} [body]
 * @property {GLib.Variant|null} [serialized]
 * @property {number} [postedAtMs]
 *
 * @typedef {object} TrackerState what survives `disable()` / `enable()`
 * @property {Map<string, {startedAtMs: number}>} calls
 * @property {Map<string, {signature: string, seenAtMs: number}>} apps
 */
export class PhoneNotificationTracker extends EventEmitter {
    #getMaxRingMs;
    #now;
    /** @type {Map<string, {kind: string, startedAtMs: number, postedAtMs: number, timerId: number}>} */
    #calls = new Map();
    /** @type {Map<string, {signature: string, seenAtMs: number}>} least recently seen first */
    #apps = new Map();
    /**
     * @type {Map<string, {connectedAtMs: number, lastPostAtMs: number, resentIds: Set<string>}>}
     * device path id -> phone that has just (re)connected and is sending its notifications again
     */
    #replays = new Map();

    /**
     * @param {object} deps
     * @param {() => number} deps.getMaxRingMs
     * @param {() => number} [deps.now]
     */
    constructor({getMaxRingMs, now = () => Date.now()}) {
        super();
        this.#getMaxRingMs = getMaxRingMs;
        this.#now = now;
    }

    /** @returns {TrackerState} */
    get state() {
        return {calls: new Map(this.#calls), apps: new Map(this.#apps)};
    }

    /**
     * Handles a notification GSConnect just posted or updated.
     *
     * @param {PostedNotification} notification
     */
    post({id, title = '', body = '', serialized = null, postedAtMs = this.#now()}) {
        const stableId = toStableNotificationId(id);
        const call = createGsconnectCall({id: stableId, title, serialized, startedAtMs: postedAtMs});
        if (call) {
            this.#postCall(CallKind.RINGING, call, postedAtMs);
            return;
        }

        const talking = parseTalkingNotification({id: stableId, title, body});
        if (talking) {
            this.#postCall(CallKind.TALKING, talking, postedAtMs);
            return;
        }
        this.#postAppNotification({id: stableId, title, body, serialized, postedAtMs});
    }

    /**
     * Handles a notification sent through org.freedesktop.Notifications.
     *
     * @param {{title: string, body: string}} notification
     * @returns {string|null} id for {@link dismiss} / {@link withdraw}, or `null` if it is not a call
     */
    postFallback({title, body}) {
        const call = createFallbackCall({summary: title, body, startedAtMs: this.#now()});
        if (!call)
            return null;
        this.#postCall(CallKind.RINGING, call, call.startedAtMs);
        return call.id;
    }

    /**
     * Takes over the notifications that are already in the message tray when
     * watching starts, so that a call or alert which arrived in the meantime
     * (screen locked, extension disabled) is not lost.
     *
     * @param {PostedNotification[]} notifications
     * @param {TrackerState|null} previous state from before the pause, `null` on the first start
     */
    resume(notifications, previous = null) {
        for (const notification of notifications) {
            const id = toStableNotificationId(notification.id);
            const {title = '', body = '', serialized = null, postedAtMs} = notification;
            const startedAtMs = previous?.calls.get(id)?.startedAtMs ?? postedAtMs;

            const call = createGsconnectCall({id, title, serialized, startedAtMs});
            if (call) {
                // Old ones are leftovers of calls whose end was never reported.
                if (this.#now() - startedAtMs < this.#getMaxRingMs())
                    this.#startCall(CallKind.RINGING, call, startedAtMs, postedAtMs);
                continue;
            }

            const talking = parseTalkingNotification({id, title, body});
            if (talking) {
                if (previous)
                    this.#startCall(CallKind.TALKING, talking, startedAtMs, postedAtMs);
                continue;
            }
            this.#resumeAppNotification({id, title, body, serialized, postedAtMs}, previous);
        }
    }

    /** GSConnect removed the notification (call over, or cleared on the phone). */
    withdraw(id) {
        const stableId = toStableNotificationId(id);
        if (this.#calls.has(stableId)) {
            this.#endCall(stableId);
            return;
        }
        this.#apps.delete(stableId);
        if (extractAndroidPackage(stableId))
            this.emit('observed-removed', stableId);
    }

    /** The user closed the notification in GNOME. The phone may still be ringing. */
    dismiss(id) {
        const stableId = toStableNotificationId(id);
        this.#apps.delete(stableId);
        if (this.#calls.get(stableId)?.kind === CallKind.RINGING)
            this.emit('call-dismissed', stableId);
    }

    /** @param {string} devicePathId see {@link toDevicePathId} */
    handleDeviceConnected(devicePathId) {
        const nowMs = this.#now();
        this.#replays.set(devicePathId, {connectedAtMs: nowMs, lastPostAtMs: nowMs, resentIds: new Set()});
    }

    /** Forgets everything without reporting it. */
    clear() {
        for (const id of [...this.#calls.keys()])
            this.#forgetCall(id);
        this.#apps.clear();
        this.#replays.clear();
    }

    destroy() {
        this.clear();
        this.clearHandlers();
    }

    #postCall(kind, call, postedAtMs) {
        const known = this.#calls.get(call.id);
        if (known && postedAtMs - known.postedAtMs < NotificationTiming.SAME_CALL_MS) {
            known.postedAtMs = postedAtMs;
            this.#announceCall(kind, call, known.startedAtMs);
            return;
        }

        if (known) {
            logger.debug(`Same caller again; the end of the previous call was never reported: "${call.id}"`);
            this.#endCall(call.id);
        }
        this.#startCall(kind, call, postedAtMs, postedAtMs);
    }

    #startCall(kind, call, startedAtMs, postedAtMs) {
        const timerId = kind === CallKind.RINGING
            ? this.#scheduleRingLimit(call.id, startedAtMs)
            : 0;
        this.#calls.set(call.id, {kind, startedAtMs, postedAtMs, timerId});
        this.#announceCall(kind, call, startedAtMs);
    }

    #announceCall(kind, call, startedAtMs) {
        logger.debug(`Phone call ${kind}: "${call.id}"`);
        this.emit(kind === CallKind.RINGING ? 'call-added' : 'talking-started', {...call, startedAtMs});
    }

    #endCall(id) {
        const kind = this.#forgetCall(id);
        logger.debug(`Phone call no longer ${kind}: "${id}"`);
        this.emit(kind === CallKind.RINGING ? 'call-removed' : 'talking-ended', id);
    }

    #forgetCall(id) {
        const {kind, timerId} = this.#calls.get(id);
        if (timerId)
            GLib.source_remove(timerId);
        this.#calls.delete(id);
        return kind;
    }

    #scheduleRingLimit(id, startedAtMs) {
        const remainingMs = Math.max(0, this.#getMaxRingMs() - (this.#now() - startedAtMs));
        return GLib.timeout_add(GLib.PRIORITY_DEFAULT, remainingMs, () => {
            const entry = this.#calls.get(id);
            if (entry) {
                entry.timerId = 0;
                logger.info('Stopped ringing: the end of the call was never reported');
                this.#endCall(id);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    #postAppNotification({id, title, body, serialized, postedAtMs}) {
        const app = extractAndroidPackage(id);
        if (!app)
            return;

        const signature = buildSignature(title, body);
        const known = this.#apps.get(id);
        const isRepeat = known?.signature === signature;
        const isResent = this.#isResent(app.deviceId, id, postedAtMs);
        if (isRepeat && isResent) {
            known.seenAtMs = postedAtMs;
            return;
        }
        if (isRepeat && postedAtMs - known.seenAtMs < NotificationTiming.ICON_REFRESH_MS)
            return;

        this.#rememberApp(id, signature, postedAtMs);
        this.#announceAppNotification(app, {id, title, body, serialized, postedAtMs}, isRepeat);
    }

    #resumeAppNotification({id, title, body, serialized, postedAtMs}, previous) {
        const app = extractAndroidPackage(id);
        if (!app)
            return;

        const signature = buildSignature(title, body);
        this.#rememberApp(id, signature, postedAtMs);
        if (!previous)
            return;

        // GNOME stores whole seconds, so allow for that when comparing times.
        const known = previous.apps.get(id);
        const isRepeat = known?.signature === signature;
        if (isRepeat && postedAtMs <= known.seenAtMs + 1000)
            return;

        this.#announceAppNotification(app, {id, title, body, serialized, postedAtMs}, isRepeat);
    }

    #announceAppNotification({deviceId, packageName}, {id, title, body, serialized, postedAtMs}, isRepeat) {
        this.emit('notification-observed', {
            deviceId,
            appId: packageName,
            ...normalizePhoneNotification({packageName, notificationId: id, title, body, serialized}),
            notificationId: id,
            receivedAtMs: postedAtMs,
            isRepeat,
        });
    }

    #rememberApp(id, signature, seenAtMs) {
        this.#apps.delete(id);
        this.#apps.set(id, {signature, seenAtMs});
        if (this.#apps.size > NotificationTiming.MAX_TRACKED)
            this.#apps.delete(this.#apps.keys().next().value);
    }

    /**
     * Whether the phone sends this notification only because it has just
     * reconnected. It does so once for each, so a second one is a new event.
     */
    #isResent(deviceId, id, atMs) {
        const devicePathId = toDevicePathId(deviceId);
        const replay = this.#replays.get(devicePathId);
        if (!replay)
            return false;

        const connectedForMs = atMs - replay.connectedAtMs;
        const isStillSending = connectedForMs < NotificationTiming.RECONNECT_REPLAY_START_MS ||
            (connectedForMs < NotificationTiming.RECONNECT_REPLAY_MAX_MS &&
             atMs - replay.lastPostAtMs < NotificationTiming.RECONNECT_REPLAY_GAP_MS);
        if (!isStillSending) {
            this.#replays.delete(devicePathId);
            return false;
        }

        replay.lastPostAtMs = atMs;
        const isFirstTime = !replay.resentIds.has(id);
        replay.resentIds.add(id);
        return isFirstTime;
    }
}

function buildSignature(title, body) {
    return `${title}\n${body}`;
}
