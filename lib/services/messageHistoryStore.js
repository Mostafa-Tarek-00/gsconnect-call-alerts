import {MessageHistoryDefaults} from '../constants.js';
import {
    appendMessageEntry,
    applyMessageRetention,
    parseMessageFile,
    removeMessageEntry,
    serializeMessageFile,
} from '../helpers/messageHistory.js';
import {JsonHistoryFile, buildUserDataFilePath} from './jsonHistoryFile.js';

/**
 * Async local JSON persistence for phone message/notification history
 * (`message-history.json`). Thin typed wrapper over {@link JsonHistoryFile}.
 */
export class MessageHistoryStore extends JsonHistoryFile {
    /** @param {{filePath?: string, writeDelayMs?: number}} [options] */
    constructor({filePath = defaultMessageHistoryFilePath(), writeDelayMs} = {}) {
        super({
            filePath,
            writeDelayMs,
            label: 'message history',
            parse: parseMessageFile,
            serialize: serializeMessageFile,
            append: appendMessageEntry,
            remove: removeMessageEntry,
            trim: applyMessageRetention,
        });
    }
}

export function defaultMessageHistoryFilePath() {
    return buildUserDataFilePath(MessageHistoryDefaults.DATA_DIR_NAME, MessageHistoryDefaults.FILE_NAME);
}
