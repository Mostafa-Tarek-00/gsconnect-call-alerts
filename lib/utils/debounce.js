import GLib from 'gi://GLib';

/**
 * Returns a function that runs `callback` once, `delayMs` after its last call.
 *
 * @template {unknown[]} A
 * @param {(...args: A) => void} callback
 * @param {number} delayMs
 * @param {import('./disposables.js').Disposables} disposables cancels a waiting call
 * @returns {(...args: A) => void}
 */
export function debounce(callback, delayMs, disposables) {
    let timerId = 0;
    const cancel = () => {
        if (timerId)
            GLib.source_remove(timerId);
        timerId = 0;
    };
    disposables.add(cancel);

    return (...args) => {
        cancel();
        timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            timerId = 0;
            callback(...args);
            return GLib.SOURCE_REMOVE;
        });
    };
}
