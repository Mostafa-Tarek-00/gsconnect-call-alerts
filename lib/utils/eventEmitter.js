import {logger} from './logger.js';

/**
 * Tiny synchronous event emitter. Handlers that throw never break the emitter
 * or the other handlers. Pure JS (no GObject) so it works in tests too.
 */
export class EventEmitter {
    #handlers = new Map();
    #nextId = 1;

    /**
     * @param {string} eventName
     * @param {Function} handler
     * @returns {number} handler id for {@link EventEmitter#disconnect}
     */
    connect(eventName, handler) {
        const id = this.#nextId++;
        const bucket = this.#handlers.get(eventName) ?? new Map();
        bucket.set(id, handler);
        this.#handlers.set(eventName, bucket);
        return id;
    }

    disconnect(id) {
        for (const bucket of this.#handlers.values()) {
            if (bucket.delete(id))
                return;
        }
    }

    emit(eventName, ...args) {
        const bucket = this.#handlers.get(eventName);
        if (!bucket)
            return;
        for (const handler of [...bucket.values()]) {
            try {
                handler(...args);
            } catch (error) {
                logger.error(`Handler for "${eventName}" failed`, error);
            }
        }
    }

    /** Drops every handler. Call from `destroy()` of the owner. */
    clearHandlers() {
        this.#handlers.clear();
    }
}
