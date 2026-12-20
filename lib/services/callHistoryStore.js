import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {CallHistoryDefaults} from '../constants.js';
import {
    appendHistoryEntry,
    applyHistoryRetention,
    parseHistoryFile,
    removeHistoryEntry,
    serializeHistoryFile,
} from '../helpers/callHistory.js';
import {fileReadUtf8, fileWriteUtf8} from '../utils/gioAsync.js';
import {logger} from '../utils/logger.js';
import {SerialQueue} from '../utils/serialQueue.js';

/**
 * Async JSON file persistence for call history under `$XDG_DATA_HOME`.
 *
 * Uses `Gio.File` async I/O + `SerialQueue` so Shell and Preferences never
 * block the main loop and concurrent writes never race or corrupt the file.
 * Pure GLib/Gio only — safe to import from Shell, Preferences, and unit tests.
 */
export class CallHistoryStore {
    #filePath;
    #dirPath;
    #queue = new SerialQueue();

    /** @param {{filePath?: string}} [options] */
    constructor({filePath = defaultHistoryFilePath()} = {}) {
        this.#filePath = filePath;
        this.#dirPath = GLib.path_get_dirname(filePath);
    }

    get filePath() {
        return this.#filePath;
    }

    /**
     * Reads all stored call-history entries (newest first). Returns `[]` if the
     * file does not exist yet.
     *
     * @param {Gio.Cancellable|null} [cancellable]
     * @returns {Promise<import('../helpers/callHistory.js').CallHistoryEntry[]>}
     */
    async load(cancellable = null) {
        try {
            const text = await fileReadUtf8(Gio.File.new_for_path(this.#filePath), cancellable);
            return parseHistoryFile(text);
        } catch (error) {
            if (isNotFoundError(error) || isCancelledError(error))
                return [];
            logger.warn('Failed to read call history file', error);
            return [];
        }
    }

    /**
     * Prepends a single call record and enforces the retention policy.
     *
     * @param {Partial<import('../helpers/callHistory.js').CallHistoryEntry>} entry
     * @param {{unlimited?: boolean, limit?: number}} [retention]
     * @returns {Promise<import('../helpers/callHistory.js').CallHistoryEntry[]>}
     */
    append(entry, retention = {}) {
        return this.#mutate(current => appendHistoryEntry(current, entry, retention));
    }

    /**
     * Removes one entry by id.
     *
     * @param {string} id
     * @returns {Promise<import('../helpers/callHistory.js').CallHistoryEntry[]>}
     */
    remove(id) {
        return this.#mutate(current => removeHistoryEntry(current, id));
    }

    /**
     * Trims existing history when the user lowers the retention cap.
     *
     * @param {{unlimited?: boolean, limit?: number}} retention
     * @returns {Promise<{entries: import('../helpers/callHistory.js').CallHistoryEntry[], changed: boolean}>}
     */
    enforceRetention(retention) {
        let changed = false;
        return this.#mutate(current => {
            const trimmed = applyHistoryRetention(current, retention);
            changed = trimmed.length !== current.length;
            return changed ? trimmed : null;
        }).then(entries => ({entries, changed}));
    }

    /**
     * Clears every stored entry.
     *
     * @returns {Promise<import('../helpers/callHistory.js').CallHistoryEntry[]>}
     */
    clear() {
        return this.#mutate(() => []);
    }

    /**
     * Serialized read-modify-write helper. Returning `null` from `transform`
     * skips writing when nothing changed.
     */
    #mutate(transform) {
        return this.#queue.run(async () => {
            const current = await this.load();
            const next = transform(current);
            if (next === null)
                return current;

            GLib.mkdir_with_parents(this.#dirPath, 0o700);
            await fileWriteUtf8(
                Gio.File.new_for_path(this.#filePath),
                serializeHistoryFile(next)
            );
            return next;
        });
    }
}

export function defaultHistoryFilePath() {
    return GLib.build_filenamev([
        GLib.get_user_data_dir(),
        CallHistoryDefaults.DATA_DIR_NAME,
        CallHistoryDefaults.FILE_NAME,
    ]);
}

function isNotFoundError(error) {
    return Boolean(error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND));
}

function isCancelledError(error) {
    return Boolean(error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED));
}
