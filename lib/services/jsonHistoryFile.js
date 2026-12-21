import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {fileReadUtf8, fileWriteUtf8} from '../utils/gioAsync.js';
import {logger} from '../utils/logger.js';
import {SerialQueue} from '../utils/serialQueue.js';

/**
 * Shared serialized async JSON list store under `$XDG_DATA_HOME`.
 * Reused by both `CallHistoryStore` and `MessageHistoryStore` so file I/O,
 * directory creation (`0700`), cancellation, and race-free queueing live once.
 *
 * @template T
 */
export class JsonHistoryFile {
    #filePath;
    #dirPath;
    #label;
    #parse;
    #serialize;
    #append;
    #remove;
    #trim;
    #queue = new SerialQueue();

    /**
     * @param {object} options
     * @param {string} options.filePath
     * @param {string} options.label
     * @param {(text: string) => T[]} options.parse
     * @param {(entries: T[]) => string} options.serialize
     * @param {(entries: T[], raw: Partial<T>, retention: object) => T[]} options.append
     * @param {(entries: T[], id: string) => T[]} options.remove
     * @param {(entries: T[], retention: object) => T[]} options.trim
     */
    constructor({filePath, label, parse, serialize, append, remove, trim}) {
        this.#filePath = filePath;
        this.#dirPath = GLib.path_get_dirname(filePath);
        this.#label = label;
        this.#parse = parse;
        this.#serialize = serialize;
        this.#append = append;
        this.#remove = remove;
        this.#trim = trim;
    }

    get filePath() {
        return this.#filePath;
    }

    /** @returns {Promise<T[]>} */
    async load(cancellable = null) {
        try {
            const text = await fileReadUtf8(Gio.File.new_for_path(this.#filePath), cancellable);
            return this.#parse(text);
        } catch (error) {
            if (isNotFoundError(error) || isCancelledError(error))
                return [];
            logger.warn(`Failed to read ${this.#label} file`, error);
            return [];
        }
    }

    /** @returns {Promise<T[]>} */
    append(entry, retention = {}) {
        return this.#mutate(current => this.#append(current, entry, retention));
    }

    /** @returns {Promise<T[]>} */
    remove(id) {
        return this.#mutate(current => this.#remove(current, id));
    }

    /** @returns {Promise<{entries: T[], changed: boolean}>} */
    enforceRetention(retention) {
        let changed = false;
        return this.#mutate(current => {
            const trimmed = this.#trim(current, retention);
            changed = trimmed.length !== current.length;
            return changed ? trimmed : null;
        }).then(entries => ({entries, changed}));
    }

    /** @returns {Promise<T[]>} */
    clear() {
        return this.#mutate(() => []);
    }

    #mutate(transform) {
        return this.#queue.run(async () => {
            const current = await this.load();
            const next = transform(current);
            if (next === null)
                return current;

            GLib.mkdir_with_parents(this.#dirPath, 0o700);
            await fileWriteUtf8(
                Gio.File.new_for_path(this.#filePath),
                this.#serialize(next)
            );
            return next;
        });
    }
}

export function buildUserDataFilePath(dirName, fileName) {
    return GLib.build_filenamev([GLib.get_user_data_dir(), dirName, fileName]);
}

function isNotFoundError(error) {
    return Boolean(error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND));
}

function isCancelledError(error) {
    return Boolean(error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED));
}
