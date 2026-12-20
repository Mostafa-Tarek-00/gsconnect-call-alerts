import {CallDirection, CallHistoryDefaults, CallOutcome} from '../constants.js';
import {clamp} from '../utils/math.js';
import {formatClockDuration} from './durationFormatter.js';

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
        id: cleanString(raw.id) || `call-${startedAtMs}-${Math.floor(Math.random() * 1e6)}`,
        deviceId: cleanString(raw.deviceId) || null,
        deviceName: cleanString(raw.deviceName),
        caller: cleanString(raw.caller) || 'Unknown Caller',
        details: cleanString(raw.details),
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
 * Normalizes retention settings (`unlimited` flag + integer `limit`).
 *
 * @param {{unlimited?: boolean, limit?: number}} [policy]
 * @returns {{unlimited: boolean, limit: number}}
 */
export function normalizeRetentionPolicy(policy = {}) {
    return {
        unlimited: Boolean(policy.unlimited),
        limit: clamp(
            Math.round(Number(policy.limit ?? CallHistoryDefaults.LIMIT)),
            CallHistoryDefaults.MIN_LIMIT,
            CallHistoryDefaults.MAX_LIMIT
        ),
    };
}

/**
 * Prepends a new entry (newest first) and applies retention trimming.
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
    const list = Array.isArray(entries) ? entries.slice() : [];
    const {unlimited, limit} = normalizeRetentionPolicy(policy);
    return unlimited ? list : list.slice(0, limit);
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
 * Serializes history entries into a portable, pretty-printed versioned JSON document.
 *
 * @param {CallHistoryEntry[]} entries
 * @returns {string}
 */
export function serializeHistoryFile(entries) {
    return JSON.stringify({
        version: CallHistoryDefaults.VERSION,
        exportedAt: new Date().toISOString(),
        entries: Array.isArray(entries) ? entries : [],
    }, null, 2);
}

/**
 * Parses a call history JSON document (object `{entries: [...]}` or bare array).
 * Returns `[]` safely if input is empty or invalid.
 *
 * @param {string} text
 * @returns {CallHistoryEntry[]}
 */
export function parseHistoryFile(text) {
    if (!text || !text.trim())
        return [];
    try {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : parsed?.entries;
        if (!Array.isArray(list))
            return [];
        return list.map(createHistoryEntry);
    } catch {
        return [];
    }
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
    const rows = [headers.join(',')];

    for (const entry of Array.isArray(entries) ? entries : []) {
        const values = [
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
        ];
        rows.push(values.map(escapeCsvField).join(','));
    }

    return `\uFEFF${rows.join('\r\n')}\r\n`;
}

/**
 * Formats an epoch-ms timestamp in local `YYYY-MM-DD HH:MM` form.
 *
 * @param {number} epochMs
 * @returns {string}
 */
export function formatHistoryTimestamp(epochMs) {
    const date = new Date(toEpochMs(epochMs, Date.now()));
    const pad = value => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
        `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function escapeCsvField(value) {
    const text = String(value ?? '');
    if (/[",\r\n]/.test(text))
        return `"${text.replace(/"/g, '""')}"`;
    return text;
}

function cleanString(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function toEpochMs(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

function toNonNegativeInt(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}
