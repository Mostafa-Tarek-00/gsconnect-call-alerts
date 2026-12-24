import {CallHistoryDefaults} from '../constants.js';
import {
    appendHistoryEntry,
    applyHistoryRetention,
    parseHistoryFile,
    removeHistoryEntry,
    serializeHistoryFile,
} from '../helpers/callHistory.js';
import {JsonHistoryFile, buildUserDataFilePath} from './jsonHistoryFile.js';

/**
 * Async local JSON persistence for call history (`call-history.json`).
 * Thin typed wrapper over {@link JsonHistoryFile}.
 */
export class CallHistoryStore extends JsonHistoryFile {
    /** @param {{filePath?: string, writeDelayMs?: number}} [options] */
    constructor({filePath = defaultHistoryFilePath(), writeDelayMs} = {}) {
        super({
            filePath,
            writeDelayMs,
            label: 'call history',
            parse: parseHistoryFile,
            serialize: serializeHistoryFile,
            append: appendHistoryEntry,
            remove: removeHistoryEntry,
            trim: applyHistoryRetention,
        });
    }
}

export function defaultHistoryFilePath() {
    return buildUserDataFilePath(CallHistoryDefaults.DATA_DIR_NAME, CallHistoryDefaults.FILE_NAME);
}
