import {EventEmitter} from '../utils/eventEmitter.js';

/**
 * Tracks all active incoming calls across one or more connected phones.
 *
 * Calls dismissed by the user remain tracked until their notification is
 * withdrawn so repeated notification updates for the same call do not reopen
 * the overlay.
 *
 * Events:
 *  - `'call-added'` (call)
 *  - `'call-updated'` (call)
 *  - `'call-removed'` (call)
 *  - `'changed'` ()
 */
export class CallTracker extends EventEmitter {
    /** @type {Map<string, import('../helpers/callRecord.js').CallRecord>} */
    #calls = new Map();

    /** @returns {import('../helpers/callRecord.js').CallRecord|null} first undismissed call */
    get activeCall() {
        for (const call of this.#calls.values()) {
            if (!call.dismissed)
                return call;
        }
        return null;
    }

    /** @returns {number} count of undismissed ringing calls */
    get activeCount() {
        let count = 0;
        for (const call of this.#calls.values()) {
            if (!call.dismissed)
                count++;
        }
        return count;
    }

    /** @returns {import('../helpers/callRecord.js').CallRecord[]} */
    get allCalls() {
        return [...this.#calls.values()];
    }

    /** @param {string} id */
    has(id) {
        return this.#calls.has(id);
    }

    /**
     * Adds a new call or updates an existing one in place while keeping its
     * `dismissed` state intact.
     *
     * @param {import('../helpers/callRecord.js').CallRecord} incoming
     * @returns {{call: import('../helpers/callRecord.js').CallRecord, isNew: boolean}}
     */
    upsert(incoming) {
        const existing = this.#calls.get(incoming.id);
        if (existing) {
            Object.assign(existing, {
                caller: incoming.caller || existing.caller,
                details: incoming.details || existing.details,
                deviceName: incoming.deviceName ?? existing.deviceName,
                muteAction: incoming.muteAction ?? existing.muteAction,
            });
            this.emit('call-updated', existing);
            this.emit('changed');
            return {call: existing, isNew: false};
        }

        const record = {...incoming};
        this.#calls.set(record.id, record);
        this.emit('call-added', record);
        this.emit('changed');
        return {call: record, isNew: true};
    }

    /**
     * Attaches a resolved device name to every active call from `deviceId`.
     *
     * @param {string} deviceId
     * @param {string} deviceName
     */
    setDeviceName(deviceId, deviceName) {
        if (!deviceId || !deviceName)
            return;

        let changed = false;
        for (const call of this.#calls.values()) {
            if (call.deviceId === deviceId && call.deviceName !== deviceName) {
                call.deviceName = deviceName;
                this.emit('call-updated', call);
                changed = true;
            }
        }
        if (changed)
            this.emit('changed');
    }

    /**
     * Marks a call as dismissed by the user (closed without hanging up).
     *
     * @param {string} id
     * @returns {boolean} `true` if the call existed and was not already dismissed
     */
    dismiss(id) {
        const call = this.#calls.get(id);
        if (!call || call.dismissed)
            return false;

        call.dismissed = true;
        this.emit('changed');
        return true;
    }

    /**
     * Removes a call completely (e.g. notification withdrawn or test call closed).
     *
     * @param {string} id
     * @returns {import('../helpers/callRecord.js').CallRecord|null}
     */
    remove(id) {
        const call = this.#calls.get(id);
        if (!call)
            return null;

        this.#calls.delete(id);
        this.emit('call-removed', call);
        this.emit('changed');
        return call;
    }

    clear() {
        if (this.#calls.size === 0)
            return;
        this.#calls.clear();
        this.emit('changed');
    }

    destroy() {
        this.#calls.clear();
        this.clearHandlers();
    }
}
