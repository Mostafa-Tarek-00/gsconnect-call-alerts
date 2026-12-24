import {CallDirection, CallHistoryDefaults, CallOutcome} from '../constants.js';
import {formatClockDuration} from './durationFormatter.js';
import {
    applyRetentionLimit,
    buildUtf8Csv,
    cleanText,
    formatHistoryTimestamp,
    normalizeRetentionPolicy,
    parseEntries,
    serializeEntries,
    toEpochMs,
    toNonNegativeInt,
} from './historyCommon.js';

export {formatHistoryTimestamp, normalizeRetentionPolicy};

/**
 * Pure call-history data model, retention policy, filtering, statistics, and
 * JSON / CSV serialization. Zero GNOME Shell or GTK dependencies.
 *
 * @typedef {object} CallHistoryEntry
 * @property {string} id
 * @property {string|null} deviceId
 * @property {string} deviceName
 * @property {string} caller
 * @property {string} details
 * @property {string} direction       'incoming' | 'outgoing'
 * @property {string} outcome         'answered' | 'missed' | 'outgoing'
 * @property {number} startedAtMs     epoch ms when ringing (or outgoing call) began
 * @property {number|null} answeredAtMs epoch ms when talking began, or null
 * @property {number} endedAtMs       epoch ms when the call/ring finished
 * @property {number} ringDurationSec integer seconds >= 0
 * @property {number} talkDurationSec integer seconds >= 0
 * @property {boolean} mutedOnLaptop  true if user clicked Mute Phone from the extension
 */

const VALID_DIRECTIONS = new Set(Object.values(CallDirection));
const VALID_OUTCOMES = new Set(Object.values(CallOutcome));

/**
 * Normalizes raw input into a frozen {@link CallHistoryEntry}.
 *
 * @param {Partial<CallHistoryEntry>} raw
 * @returns {CallHistoryEntry}
 */
export function createHistoryEntry(raw = {}) {
    const startedAtMs = toEpochMs(raw.startedAtMs, Date.now());
    const endedAtMs = Math.max(startedAtMs, toEpochMs(raw.endedAtMs, startedAtMs));
    const answeredAtMs = raw.answeredAtMs !== null && raw.answeredAtMs !== undefined
        ? Math.max(startedAtMs, toEpochMs(raw.answeredAtMs, startedAtMs))
        : null;

    const outcome = VALID_OUTCOMES.has(raw.outcome) ? raw.outcome : CallOutcome.MISSED;
    const defaultDirection = outcome === CallOutcome.OUTGOING
        ? CallDirection.OUTGOING
        : CallDirection.INCOMING;
    const direction = VALID_DIRECTIONS.has(raw.direction) ? raw.direction : defaultDirection;

    return Object.freeze({
        id: cleanText(raw.id) || `call-${startedAtMs}-${Math.floor(Math.random() * 1e6)}`,
        deviceId: cleanText(raw.deviceId) || null,
        deviceName: cleanText(raw.deviceName),
        caller: cleanText(raw.caller) || 'Unknown Caller',
        details: cleanText(raw.details),
        direction,
        outcome,
        startedAtMs,
        answeredAtMs,
        endedAtMs,
        ringDurationSec: toNonNegativeInt(raw.ringDurationSec),
        talkDurationSec: toNonNegativeInt(raw.talkDurationSec),
        mutedOnLaptop: Boolean(raw.mutedOnLaptop),
    });
}

/**
 * Builds the id of a call from its own data, so that a call saved early (screen
 * locked, extension disabled) and saved again when it ends is one entry.
 *
 * @param {{deviceId?: string|null, caller?: string, startedAtMs: number}} call
 * @returns {string}
 */
export function buildCallEntryId({deviceId, caller, startedAtMs}) {
    let hash = 0;
    for (const char of `${deviceId ?? ''}|${caller ?? ''}`)
        hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    return `call-${startedAtMs}-${hash.toString(16)}`;
}

/**
 * Prepends an entry (newest first), replacing an older one with the same id,
 * and applies retention trimming.
 *
 * @param {CallHistoryEntry[]} entries
 * @param {Partial<CallHistoryEntry>} rawEntry
 * @param {{unlimited?: boolean, limit?: number}} [policy]
 * @returns {CallHistoryEntry[]}
 */
export function appendHistoryEntry(entries, rawEntry, policy = {}) {
    const entry = createHistoryEntry(rawEntry);
    const list = Array.isArray(entries) ? entries.filter(item => item.id !== entry.id) : [];
    return applyHistoryRetention([entry, ...list], policy);
}

/**
 * Trims `entries` to match the retention policy (or returns all when unlimited).
 *
 * @param {CallHistoryEntry[]} entries
 * @param {{unlimited?: boolean, limit?: number}} [policy]
 * @returns {CallHistoryEntry[]}
 */
export function applyHistoryRetention(entries, policy = {}) {
    return applyRetentionLimit(entries, policy);
}

/**
 * Removes a single entry by id without mutating `entries`.
 *
 * @param {CallHistoryEntry[]} entries
 * @param {string} id
 * @returns {CallHistoryEntry[]}
 */
export function removeHistoryEntry(entries, id) {
    if (!Array.isArray(entries))
        return [];
    return entries.filter(entry => entry.id !== id);
}

/**
 * Filters call history by outcome ('all' | 'answered' | 'missed' | 'outgoing')
 * and free-text query across caller, details, and deviceName.
 *
 * @param {CallHistoryEntry[]} entries
 * @param {{query?: string, outcome?: string}} [filters]
 * @returns {CallHistoryEntry[]}
 */
export function filterHistoryEntries(entries, {query = '', outcome = 'all'} = {}) {
    if (!Array.isArray(entries))
        return [];

    const needle = String(query ?? '').trim().toLowerCase();
    const wantOutcome = outcome && outcome !== 'all' ? outcome : null;

    return entries.filter(entry => {
        if (wantOutcome && entry.outcome !== wantOutcome)
            return false;
        if (!needle)
            return true;

        const haystack = `${entry.caller} ${entry.details} ${entry.deviceName}`.toLowerCase();
        return haystack.includes(needle);
    });
}

/**
 * Computes summary counters for the history header.
 *
 * @param {CallHistoryEntry[]} entries
 * @returns {{total: number, answered: number, missed: number, outgoing: number, totalTalkSec: number}}
 */
export function computeHistoryStats(entries) {
    const stats = {total: 0, answered: 0, missed: 0, outgoing: 0, totalTalkSec: 0};
    if (!Array.isArray(entries))
        return stats;

    for (const entry of entries) {
        stats.total++;
        if (entry.outcome === CallOutcome.ANSWERED)
            stats.answered++;
        else if (entry.outcome === CallOutcome.OUTGOING)
            stats.outgoing++;
        else
            stats.missed++;
        stats.totalTalkSec += toNonNegativeInt(entry.talkDurationSec);
    }
    return stats;
}

/**
 * @param {CallHistoryEntry[]} entries
 * @param {{pretty?: boolean}} [options]
 * @returns {string}
 */
export function serializeHistoryFile(entries, {pretty = false} = {}) {
    return serializeEntries(entries, {version: CallHistoryDefaults.VERSION, pretty});
}

/**
 * @param {string} text
 * @returns {CallHistoryEntry[]}
 * @throws when the document is damaged
 */
export function parseHistoryFile(text) {
    return parseEntries(text, createHistoryEntry);
}

/**
 * Exports entries as RFC 4180 CSV with a UTF-8 BOM so Excel and LibreOffice
 * render Arabic and Unicode caller names cleanly.
 *
 * @param {CallHistoryEntry[]} entries
 * @returns {string}
 */
export function exportHistoryCsv(entries) {
    const headers = [
        'DateTime',
        'Caller',
        'Details',
        'Device',
        'Direction',
        'Outcome',
        'RingDuration',
        'RingDurationSec',
        'TalkDuration',
        'TalkDurationSec',
        'MutedOnLaptop',
    ];
    const rows = (Array.isArray(entries) ? entries : []).map(entry => [
        formatHistoryTimestamp(entry.startedAtMs),
        entry.caller,
        entry.details,
        entry.deviceName,
        entry.direction,
        entry.outcome,
        formatClockDuration(entry.ringDurationSec),
        String(entry.ringDurationSec),
        formatClockDuration(entry.talkDurationSec),
        String(entry.talkDurationSec),
        entry.mutedOnLaptop ? 'yes' : 'no',
    ]);
    return buildUtf8Csv(headers, rows);
}
