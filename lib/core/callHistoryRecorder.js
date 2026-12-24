import GLib from 'gi://GLib';

import {
    CallDirection,
    CallHistoryDefaults,
    CallOutcome,
} from '../constants.js';
import {buildCallEntryId} from '../helpers/callHistory.js';
import {isRealCall} from '../helpers/callRecord.js';
import {logger} from '../utils/logger.js';

/**
 * Tracks real call lifecycles (ringing -> answered talking -> ended, missed
 * incoming calls, and optional outgoing calls) and persists finished records to
 * {@link import('../services/callHistoryStore.js').CallHistoryStore}.
 *
 * GSConnect always withdraws `|ringing|<caller>` right *before* showing
 * `|talking|<caller>` when the user answers. A short grace window bridges that
 * handoff so answered calls are recorded as one single `ANSWERED` entry with
 * both accurate ring duration and talk duration.
 *
 * When the extension is disabled during a call, the call is saved with what is
 * known so far. If it is still going on when the extension returns, the session
 * continues and replaces that entry, which has the same id.
 *
 * @typedef {object} RecorderSessions what survives `disable()` / `enable()`
 * @property {Map<string, object>} ringing
 * @property {Map<string, object>} talking
 * @property {number} pausedAtMs
 */
export class CallHistoryRecorder {
    #settings;
    #store;
    #resolveDeviceName;
    #now;
    #answerGraceMs;
    /** @type {Map<string, object>} notificationId -> active ringing session */
    #ringingById = new Map();
    /** @type {Map<string, {session: object, timerId: number}>} matchKey -> recently ended ring awaiting possible talking */
    #pendingMissed = new Map();
    /** @type {Map<string, object>} talkingNotificationId -> active talking session */
    #talkingById = new Map();
    /** @type {RecorderSessions} sessions from before a pause that have not been seen again yet */
    #paused;
    #destroyed = false;

    /**
     * @param {object} deps
     * @param {import('./settingsStore.js').SettingsStore} deps.settings
     * @param {import('../services/callHistoryStore.js').CallHistoryStore} deps.store
     * @param {(deviceId: string) => Promise<string|null>} [deps.resolveDeviceName]
     * @param {() => number} [deps.now]
     * @param {number} [deps.answerGraceMs]
     * @param {RecorderSessions|null} [deps.previousSessions]
     */
    constructor({
        settings,
        store,
        resolveDeviceName = null,
        now = () => Date.now(),
        answerGraceMs = CallHistoryDefaults.ANSWER_GRACE_MS,
        previousSessions = null,
    }) {
        this.#settings = settings;
        this.#store = store;
        this.#resolveDeviceName = resolveDeviceName;
        this.#now = now;
        this.#answerGraceMs = answerGraceMs;
        this.#paused = previousSessions ?? {ringing: new Map(), talking: new Map(), pausedAtMs: 0};
    }

    /** Records start of a real incoming call (ignores Test, Preview, and Alerts). */
    handleRingingStarted(call) {
        if (this.#destroyed || !this.#settings.callHistoryEnabled)
            return;
        if (!isRealCall(call) || this.#ringingById.has(call.id))
            return;

        const paused = this.#paused.ringing.get(call.id);
        if (paused) {
            this.#paused.ringing.delete(call.id);
            this.#ringingById.set(call.id, paused);
            return;
        }

        // If the same caller rings again inside the missed grace window, flush
        // the earlier missed ring first so it cannot be confused with this call.
        const key = buildMatchKey(call.deviceId, call.caller);
        const previousMissed = this.#pendingMissed.get(key);
        if (previousMissed) {
            GLib.source_remove(previousMissed.timerId);
            this.#pendingMissed.delete(key);
            this.#persistMissed(previousMissed.session);
        }

        const startedAtMs = call.startedAtMs ?? this.#now();
        const session = {
            entryId: buildCallEntryId({...call, startedAtMs}),
            deviceId: call.deviceId ?? null,
            deviceName: call.deviceName ?? '',
            caller: call.caller || 'Unknown Caller',
            details: call.details ?? '',
            ringStartedAtMs: startedAtMs,
            ringEndedAtMs: null,
            mutedOnLaptop: false,
        };
        this.#ringingById.set(call.id, session);
        this.#populateDeviceName(session);
    }

    /** Updates cached device name once resolved asynchronously by `GSConnectClient`. */
    handleDeviceNameResolved(deviceId, deviceName) {
        if (!deviceId || !deviceName)
            return;
        for (const session of this.#ringingById.values()) {
            if (session.deviceId === deviceId)
                session.deviceName = deviceName;
        }
        for (const pending of this.#pendingMissed.values()) {
            if (pending.session.deviceId === deviceId)
                pending.session.deviceName = deviceName;
        }
        for (const session of this.#talkingById.values()) {
            if (session.deviceId === deviceId)
                session.deviceName = deviceName;
        }
    }

    /** Marks that the user clicked "Mute Phone + Laptop" while this call was ringing. */
    handleMutedOnLaptop(call) {
        if (!call)
            return;
        const session = this.#ringingById.get(call.id);
        if (session)
            session.mutedOnLaptop = true;
    }

    /**
     * Called when `|ringing|` is withdrawn by GSConnect. Holds the session for
     * a short grace window so an immediately following `|talking|` upgrades it
     * to `ANSWERED` instead of logging a false `MISSED`.
     */
    handleRingingEnded(callId) {
        const session = this.#ringingById.get(callId);
        if (!session)
            return;

        this.#ringingById.delete(callId);
        session.ringEndedAtMs = this.#now();

        const key = buildMatchKey(session.deviceId, session.caller);
        this.#clearPendingMissed(key);

        if (this.#answerGraceMs <= 0) {
            this.#persistMissed(session);
            return;
        }

        const timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.#answerGraceMs, () => {
            const entry = this.#pendingMissed.get(key);
            if (entry?.timerId === timerId)
                this.#pendingMissed.delete(key);
            this.#persistMissed(session);
            return GLib.SOURCE_REMOVE;
        });
        this.#pendingMissed.set(key, {session, timerId});
    }

    /**
     * Called when GSConnect emits `|talking|<caller>`. Upgrades a matching
     * incoming ring to `ANSWERED`, or begins an `OUTGOING` call if enabled.
     *
     * @param {{id: string, deviceId: string, caller: string, details?: string, startedAtMs?: number}} talking
     */
    handleTalkingStarted(talking) {
        if (this.#destroyed || !this.#settings.callHistoryEnabled || !talking?.id)
            return;
        if (this.#talkingById.has(talking.id))
            return;

        const paused = this.#paused.talking.get(talking.id);
        if (paused) {
            this.#paused.talking.delete(talking.id);
            this.#talkingById.set(talking.id, paused);
            return;
        }

        const answeredAtMs = talking.startedAtMs ?? this.#now();
        const key = buildMatchKey(talking.deviceId, talking.caller);
        const matchedRing = this.#claimMatchingRing(key, answeredAtMs);

        if (matchedRing) {
            const ringEndMs = matchedRing.ringEndedAtMs ?? answeredAtMs;
            this.#talkingById.set(talking.id, {
                entryId: matchedRing.entryId,
                deviceId: matchedRing.deviceId ?? talking.deviceId ?? null,
                deviceName: matchedRing.deviceName,
                caller: matchedRing.caller || talking.caller || 'Unknown Caller',
                details: matchedRing.details || talking.details || '',
                direction: CallDirection.INCOMING,
                outcome: CallOutcome.ANSWERED,
                startedAtMs: matchedRing.ringStartedAtMs,
                answeredAtMs,
                ringDurationSec: elapsedSeconds(matchedRing.ringStartedAtMs, ringEndMs),
                mutedOnLaptop: matchedRing.mutedOnLaptop,
            });
            return;
        }

        if (!this.#settings.callHistoryTrackOutgoing)
            return;

        const outgoing = {
            entryId: buildCallEntryId({...talking, startedAtMs: answeredAtMs}),
            deviceId: talking.deviceId ?? null,
            deviceName: '',
            caller: talking.caller || 'Unknown Caller',
            details: talking.details ?? '',
            direction: CallDirection.OUTGOING,
            outcome: CallOutcome.OUTGOING,
            startedAtMs: answeredAtMs,
            answeredAtMs,
            ringDurationSec: 0,
            mutedOnLaptop: false,
        };
        this.#talkingById.set(talking.id, outgoing);
        this.#populateDeviceName(outgoing);
    }

    /** Called when GSConnect withdraws `|talking|<caller>` after hangup. */
    handleTalkingEnded(talkingId) {
        const session = this.#talkingById.get(talkingId);
        if (!session)
            return;
        this.#talkingById.delete(talkingId);

        this.#persistTalk(session, this.#now());
    }

    /**
     * Every call that is still going on has been reported again by now. The
     * rest ended while the extension was paused, so save them as they were.
     */
    finishResume() {
        const {ringing, talking, pausedAtMs} = this.#paused;
        for (const session of ringing.values())
            this.#persistMissed(session, pausedAtMs);
        for (const session of talking.values())
            this.#persistTalk(session, pausedAtMs);
        ringing.clear();
        talking.clear();
    }

    /** Applies updated retention settings immediately to the stored file. */
    enforceRetention() {
        if (this.#destroyed)
            return;
        this.#store.enforceRetention(this.#settings.getCallHistoryRetention())
            .then(({changed}) => {
                if (!this.#destroyed && changed)
                    this.#settings.touchCallHistoryUpdated();
            })
            .catch(error => {
                logger.warn('Failed to trim call history', error);
            });
    }

    /** Saves every call that is still open as it is now; its end will not be reported any more. */
    saveOpenCalls() {
        const now = this.#now();
        for (const {session, timerId} of this.#pendingMissed.values()) {
            GLib.source_remove(timerId);
            this.#persistMissed(session);
        }
        for (const session of this.#ringingById.values())
            this.#persistMissed(session, now);
        for (const session of this.#talkingById.values())
            this.#persistTalk(session, now);

        this.#pendingMissed.clear();
        this.#ringingById.clear();
        this.#talkingById.clear();
    }

    /** @returns {RecorderSessions} to continue with after the next `enable()` */
    destroy() {
        const sessions = {
            ringing: new Map(this.#ringingById),
            talking: new Map(this.#talkingById),
            pausedAtMs: this.#now(),
        };
        this.saveOpenCalls();
        this.#destroyed = true;
        return sessions;
    }

    #claimMatchingRing(key, now) {
        const pending = this.#pendingMissed.get(key);
        if (pending) {
            GLib.source_remove(pending.timerId);
            this.#pendingMissed.delete(key);
            return pending.session;
        }

        // Answered without the ring being withdrawn first, or during a pause.
        for (const sessions of [this.#ringingById, this.#paused.ringing]) {
            for (const [id, session] of sessions) {
                if (buildMatchKey(session.deviceId, session.caller) === key) {
                    sessions.delete(id);
                    session.ringEndedAtMs = now;
                    return session;
                }
            }
        }
        return null;
    }

    #clearPendingMissed(key) {
        const existing = this.#pendingMissed.get(key);
        if (!existing)
            return;
        GLib.source_remove(existing.timerId);
        this.#pendingMissed.delete(key);
    }

    #persistMissed(session, endedAtMs = session.ringEndedAtMs ?? this.#now()) {
        this.#persist(session, {
            direction: CallDirection.INCOMING,
            outcome: CallOutcome.MISSED,
            startedAtMs: session.ringStartedAtMs,
            answeredAtMs: null,
            endedAtMs,
            ringDurationSec: elapsedSeconds(session.ringStartedAtMs, endedAtMs),
            talkDurationSec: 0,
        });
    }

    #persistTalk(session, endedAtMs) {
        this.#persist(session, {
            direction: session.direction,
            outcome: session.outcome,
            startedAtMs: session.startedAtMs,
            answeredAtMs: session.answeredAtMs,
            endedAtMs,
            ringDurationSec: session.ringDurationSec,
            talkDurationSec: elapsedSeconds(session.answeredAtMs, endedAtMs),
        });
    }

    #persist({entryId, deviceId, deviceName, caller, details, mutedOnLaptop}, timing) {
        if (this.#destroyed || !this.#settings.callHistoryEnabled)
            return;
        const entry = {id: entryId, deviceId, deviceName, caller, details, mutedOnLaptop, ...timing};
        this.#store.append(entry, this.#settings.getCallHistoryRetention())
            .then(() => {
                if (!this.#destroyed)
                    this.#settings.touchCallHistoryUpdated();
            })
            .catch(error => {
                logger.warn('Failed to save call history entry', error);
            });
    }

    #populateDeviceName(session) {
        if (!this.#resolveDeviceName || !session.deviceId || session.deviceName)
            return;
        this.#resolveDeviceName(session.deviceId)
            .then(name => {
                if (!this.#destroyed && name)
                    session.deviceName = name;
            })
            .catch(() => {});
    }
}

function buildMatchKey(deviceId, caller) {
    return `${deviceId ?? ''}|${String(caller ?? '').trim().toLowerCase()}`;
}

function elapsedSeconds(startMs, endMs) {
    return Math.max(0, Math.round((endMs - startMs) / 1000));
}
