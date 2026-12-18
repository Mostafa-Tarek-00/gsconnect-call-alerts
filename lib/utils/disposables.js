import {logger} from './logger.js';

/**
 * Collects cleanup callbacks (signal handlers, timeouts, child objects) and
 * runs them exactly once, in reverse order. Every long-lived object owns one
 * and calls {@link Disposables#dispose} from its `destroy()`; this is what
 * guarantees a leak-free `disable()`.
 */
export class Disposables {
    #entries = [];

    /**
     * @param {() => void} dispose - cleanup callback
     * @param {object} [owner] - optional key used by {@link Disposables#disposeOwner}
     * @returns {() => void} the same callback, for convenience
     */
    add(dispose, owner = null) {
        this.#entries.push({dispose, owner});
        return dispose;
    }

    /**
     * Connects a signal on any object exposing `connect`/`disconnect`
     * (GObject, EventEmitter) and tracks the handler.
     *
     * @returns {number} the handler id
     */
    connect(emitter, signalName, handler) {
        const id = emitter.connect(signalName, handler);
        this.add(() => emitter.disconnect(id), emitter);
        return id;
    }

    /** Runs and forgets only the cleanups registered for `owner`. */
    disposeOwner(owner) {
        const mine = this.#entries.filter(entry => entry.owner === owner);
        this.#entries = this.#entries.filter(entry => entry.owner !== owner);
        mine.reverse().forEach(entry => Disposables.#run(entry));
    }

    dispose() {
        const entries = this.#entries.reverse();
        this.#entries = [];
        entries.forEach(entry => Disposables.#run(entry));
    }

    static #run({dispose}) {
        try {
            dispose();
        } catch (error) {
            logger.warn('Cleanup callback failed', error);
        }
    }
}
