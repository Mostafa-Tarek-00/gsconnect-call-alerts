import {CallHistoryDefaults, HistoryStorage} from '../constants.js';
import {clamp} from '../utils/math.js';

/**
 * Shared pure utilities for local history records (call history & message
 * history): retention, JSON documents, timestamps, and CSV export.
 */

/** Text a spreadsheet would run as a formula (`=1+1`, `@SUM(...)`, ...). */
const CSV_FORMULA_START = /^[=+\-@\t\r]/;
/** Phone numbers start with `+` as well but are harmless and must stay readable. */
const PHONE_NUMBER = /^\+?\d[\d ]*$/;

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
 * Trims a list to match the retention policy. "Unlimited" still stops at
 * {@link HistoryStorage.HARD_LIMIT} so the file stays quick to rewrite.
 *
 * @template T
 * @param {T[]} entries
 * @param {{unlimited?: boolean, limit?: number}} [policy]
 * @returns {T[]}
 */
export function applyRetentionLimit(entries, policy = {}) {
    const list = Array.isArray(entries) ? entries.slice() : [];
    const {unlimited, limit} = normalizeRetentionPolicy(policy);
    return list.slice(0, unlimited ? HistoryStorage.HARD_LIMIT : limit);
}

/**
 * Builds the JSON document of a history file or export.
 *
 * @param {object[]} entries
 * @param {{version: number, pretty?: boolean}} options `pretty` for exports people read
 * @returns {string}
 */
export function serializeEntries(entries, {version, pretty = false}) {
    const list = Array.isArray(entries) ? entries : [];
    return pretty
        ? JSON.stringify({version, exportedAt: new Date().toISOString(), entries: list}, null, 2)
        : JSON.stringify({version, entries: list});
}

/**
 * Parses a history document (`{entries: [...]}` or a bare array). Empty text is
 * an empty history; anything unreadable throws, so that callers never mistake a
 * damaged file for an empty one and overwrite it.
 *
 * @template T
 * @param {string} text
 * @param {(raw: object) => T} createEntry
 * @returns {T[]}
 */
export function parseEntries(text, createEntry) {
    if (!text || !text.trim())
        return [];

    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : parsed?.entries;
    if (!Array.isArray(list))
        throw new Error('History document has no entries list');
    return list.filter(item => item && typeof item === 'object').map(createEntry);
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

/**
 * Escapes a single CSV field per RFC 4180. Callers and message senders control
 * this text, so anything a spreadsheet would execute is prefixed with `'`.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeCsvField(value) {
    const raw = String(value ?? '');
    const isFormula = CSV_FORMULA_START.test(raw) && !PHONE_NUMBER.test(raw);
    const text = isFormula ? `'${raw}` : raw;
    if (/[",\r\n]/.test(text))
        return `"${text.replace(/"/g, '""')}"`;
    return text;
}

/**
 * Builds an RFC 4180 CSV string with a leading UTF-8 BOM for clean Excel and
 * LibreOffice Arabic/Unicode rendering.
 *
 * @param {string[]} headers
 * @param {unknown[][]} rowValues
 * @returns {string}
 */
export function buildUtf8Csv(headers, rowValues) {
    const lines = [headers.join(',')];
    for (const values of rowValues)
        lines.push(values.map(escapeCsvField).join(','));
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function cleanText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

export function toEpochMs(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

export function toNonNegativeInt(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}
