import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {HistoryStorage} from '../constants.js';
import {fileLoadUtf8, fileQueryEtag, fileRename, fileWriteUtf8} from '../utils/gioAsync.js';
import {logger} from '../utils/logger.js';
import {SerialQueue} from '../utils/serialQueue.js';

/** Etag no real file can have: makes a write fail if someone else just created the file. */
const ETAG_FILE_ABSENT = 'absent';

/**
 * JSON list on disk under `$XDG_DATA_HOME`, shared by the call and message
 * history. Two processes write to it (the Shell and Preferences), so every write
 * names the version it was based on; if the file changed in between, it is read
 * again and the change is applied to the new content.
 *
 *  - New entries are collected for a moment and written together.
 *  - A file that cannot be read is never overwritten; a damaged one is renamed
 *    to `<name>.corrupt-<time>` first.
 *  - Files are readable by the owner only (`0600` in a `0700` directory).
 *
 * @template T
 */
export class JsonHistoryFile {
    #file;
    #label;
    #parse;
    #serialize;
    #append;
    #remove;
    #trim;
    #writeDelayMs;
    #queue = new SerialQueue();
    /** @type {{entries: T[], etag: string}|null} last known content of the file */
    #cache = null;
    /** @type {{entry: Partial<T>, retention: object}[]} */
    #pending = [];
    /** @type {{promise: Promise<T[]>, resolve: Function, reject: Function}|null} */
    #pendingWrite = null;
    #writeTimerId = 0;
    #closed = false;

    /**
     * @param {object} options
     * @param {string} options.filePath
     * @param {string} options.label
     * @param {(text: string) => T[]} options.parse must throw on damaged input
     * @param {(entries: T[]) => string} options.serialize
     * @param {(entries: T[], raw: Partial<T>, retention: object) => T[]} options.append
     * @param {(entries: T[], id: string) => T[]} options.remove
     * @param {(entries: T[], retention: object) => T[]} options.trim
     * @param {number} [options.writeDelayMs]
     */
    constructor({
        filePath,
        label,
        parse,
        serialize,
        append,
        remove,
        trim,
        writeDelayMs = HistoryStorage.WRITE_DELAY_MS,
    }) {
        this.#file = Gio.File.new_for_path(filePath);
        this.#label = label;
        this.#parse = parse;
        this.#serialize = serialize;
        this.#append = append;
        this.#remove = remove;
        this.#trim = trim;
        this.#writeDelayMs = writeDelayMs;
    }

    get filePath() {
        return this.#file.get_path();
    }

    /**
     * Reads the history. An unreadable file is reported in the log and shown as
     * empty, but it is left untouched.
     *
     * @returns {Promise<T[]>}
     */
    load(cancellable = null) {
        this.flush();
        return this.#queue.run(async () => {
            try {
                return (await this.#read(cancellable)).entries;
            } catch (error) {
                if (!matchesIoError(error, Gio.IOErrorEnum.CANCELLED))
                    logger.warn(`Failed to read ${this.#label} file`, error);
                return [];
            }
        });
    }

    /**
     * Adds an entry. Entries added shortly after each other are written at once.
     *
     * @returns {Promise<T[]>} settles after the entry has reached the disk
     */
    append(entry, retention = {}) {
        this.#pending.push({entry, retention});
        this.#pendingWrite ??= createDeferred();
        const {promise} = this.#pendingWrite;

        if (this.#closed || this.#writeDelayMs <= 0) {
            this.flush();
        } else if (!this.#writeTimerId) {
            this.#writeTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.#writeDelayMs, () => {
                this.#writeTimerId = 0;
                this.flush();
                return GLib.SOURCE_REMOVE;
            });
        }
        return promise;
    }

    /** @returns {Promise<T[]>} */
    remove(id) {
        this.flush();
        return this.#mutate(current => this.#remove(current, id));
    }

    /** @returns {Promise<{entries: T[], changed: boolean}>} */
    async enforceRetention(retention) {
        this.flush();
        let changed = false;
        const entries = await this.#mutate(current => {
            const trimmed = this.#trim(current, retention);
            changed = trimmed.length !== current.length;
            return changed ? trimmed : null;
        });
        return {entries, changed};
    }

    /** @returns {Promise<T[]>} */
    clear() {
        this.flush();
        return this.#mutate(() => []);
    }

    /** Writes collected entries now instead of waiting for the timer. */
    flush() {
        if (this.#writeTimerId) {
            GLib.source_remove(this.#writeTimerId);
            this.#writeTimerId = 0;
        }
        if (!this.#pendingWrite)
            return;

        const batch = this.#pending;
        const {resolve, reject} = this.#pendingWrite;
        this.#pending = [];
        this.#pendingWrite = null;
        this.#mutate(current => batch.reduce(
            (entries, {entry, retention}) => this.#append(entries, entry, retention), current
        )).then(resolve, reject);
    }

    /** Writes what is left and never uses a timer again. Call when disabling. */
    close() {
        this.#closed = true;
        this.flush();
    }

    /**
     * @param {(entries: T[]) => T[]|null} transform returns `null` to leave the file as it is
     * @returns {Promise<T[]>}
     */
    #mutate(transform) {
        return this.#queue.run(async () => {
            for (let attempt = 1; ; attempt++) {
                const {entries, etag} = await this.#readForWriting();
                const next = transform(entries);
                if (next === null)
                    return entries;

                try {
                    await this.#write(next, etag);
                    return next;
                } catch (error) {
                    const isConflict = matchesIoError(error, Gio.IOErrorEnum.WRONG_ETAG);
                    if (!isConflict || attempt >= HistoryStorage.MAX_WRITE_ATTEMPTS)
                        throw error;
                    logger.debug(`The ${this.#label} file changed meanwhile; applying the change again`);
                    this.#cache = null;
                }
            }
        });
    }

    async #readForWriting() {
        try {
            return await this.#read();
        } catch (error) {
            if (error instanceof Gio.IOErrorEnum || error instanceof GLib.Error)
                throw error;
            await this.#setDamagedFileAside(error);
            return {entries: [], etag: ETAG_FILE_ABSENT};
        }
    }

    async #read(cancellable = null) {
        try {
            if (this.#cache && await fileQueryEtag(this.#file, cancellable) === this.#cache.etag)
                return this.#cache;

            const {text, etag} = await fileLoadUtf8(this.#file, cancellable);
            return this.#remember(this.#parse(text), etag);
        } catch (error) {
            if (!matchesIoError(error, Gio.IOErrorEnum.NOT_FOUND))
                throw error;
            this.#cache = null;
            return {entries: [], etag: ETAG_FILE_ABSENT};
        }
    }

    async #write(entries, etag) {
        GLib.mkdir_with_parents(this.#file.get_parent().get_path(), 0o700);
        const newEtag = await fileWriteUtf8(this.#file, this.#serialize(entries), {etag, isPrivate: true});
        this.#remember(entries, newEtag);
    }

    #remember(entries, etag) {
        const content = {entries, etag};
        this.#cache = entries.length <= HistoryStorage.MAX_CACHED_ENTRIES ? content : null;
        return content;
    }

    async #setDamagedFileAside(error) {
        const timestamp = GLib.DateTime.new_now_local().format('%Y%m%d-%H%M%S');
        const backupName = `${this.#file.get_basename()}.corrupt-${timestamp}`;
        logger.warn(`The ${this.#label} file is damaged; keeping it as ${backupName}`, error);
        await fileRename(this.#file, backupName);
        this.#cache = null;
    }
}

export function buildUserDataFilePath(dirName, fileName) {
    return GLib.build_filenamev([GLib.get_user_data_dir(), dirName, fileName]);
}

function createDeferred() {
    const deferred = {};
    deferred.promise = new Promise((resolve, reject) => Object.assign(deferred, {resolve, reject}));
    return deferred;
}

function matchesIoError(error, code) {
    return Boolean(error?.matches?.(Gio.IOErrorEnum, code));
}
