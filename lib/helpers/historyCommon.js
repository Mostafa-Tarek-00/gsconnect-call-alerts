import {CallHistoryDefaults} from '../constants.js';
import {clamp} from '../utils/math.js';

/**
 * Shared pure utilities for local history records (call history & message
 * history): retention normalization, timestamp formatting, and RFC 4180 CSV
 * escaping. Keeps both history modules completely DRY.
 */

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
 * Trims a list to match the retention policy (or returns all when unlimited).
 *
 * @template T
 * @param {T[]} entries
 * @param {{unlimited?: boolean, limit?: number}} [policy]
 * @returns {T[]}
 */
export function applyRetentionLimit(entries, policy = {}) {
    const list = Array.isArray(entries) ? entries.slice() : [];
    const {unlimited, limit} = normalizeRetentionPolicy(policy);
    return unlimited ? list : list.slice(0, limit);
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
 * Escapes a single CSV field per RFC 4180.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeCsvField(value) {
    const text = String(value ?? '');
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
