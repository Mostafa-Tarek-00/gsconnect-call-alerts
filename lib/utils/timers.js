import GLib from 'gi://GLib';

/**
 * Cancellable async sleep that never leaks its GLib source.
 *
 * @param {number} milliseconds
 * @param {Gio.Cancellable|null} [cancellable]
 * @returns {Promise<boolean>} `true` when the full delay elapsed, `false` when cancelled
 */
export function delay(milliseconds, cancellable = null) {
    return new Promise(resolve => {
        if (cancellable?.is_cancelled()) {
            resolve(false);
            return;
        }

        let cancelHandlerId = 0;
        const sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
            if (cancelHandlerId)
                cancellable.disconnect(cancelHandlerId);
            resolve(true);
            return GLib.SOURCE_REMOVE;
        });

        if (cancellable) {
            cancelHandlerId = cancellable.connect(() => {
                GLib.source_remove(sourceId);
                resolve(false);
            });
        }
    });
}
