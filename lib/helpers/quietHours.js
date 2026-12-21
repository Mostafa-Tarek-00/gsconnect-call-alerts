import {QuietHoursDefaults} from '../constants.js';
import {clamp} from '../utils/math.js';

/**
 * Pure schedule evaluator for Quiet Hours (e.g. 23:00 – 07:00).
 * Supports both same-day windows and overnight windows crossing midnight.
 *
 * @typedef {{enabled: boolean, start: string, end: string, applyToAlerts?: boolean}} QuietHoursConfig
 */

const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

/**
 * Parses `"HH:MM"` (24-hour) into minutes since midnight (`0..1439`), or `null`.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
export function parseTimeMinutes(value) {
    if (typeof value !== 'string')
        return null;
    const match = TIME_PATTERN.exec(value.trim());
    if (!match)
        return null;

    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59)
        return null;
    return hours * 60 + minutes;
}

/**
 * Formats `{hours, minutes}` into zero-padded `"HH:MM"`.
 *
 * @param {number} hours
 * @param {number} minutes
 * @returns {string}
 */
export function formatHourMinute(hours, minutes) {
    const h = clamp(Math.floor(Number(hours) || 0), 0, 23);
    const m = clamp(Math.floor(Number(minutes) || 0), 0, 59);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Splits `"HH:MM"` into `{hours, minutes}` using `fallback` if invalid.
 *
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {{hours: number, minutes: number}}
 */
export function splitTimeString(value, fallback = QuietHoursDefaults.START) {
    const total = parseTimeMinutes(value) ?? parseTimeMinutes(fallback) ?? 0;
    return {
        hours: Math.floor(total / 60),
        minutes: total % 60,
    };
}

/**
 * Sanitizes an `"HH:MM"` string or returns `fallback`.
 *
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
export function sanitizeTimeString(value, fallback) {
    const total = parseTimeMinutes(value);
    if (total === null)
        return fallback;
    return formatHourMinute(Math.floor(total / 60), total % 60);
}

/**
 * Returns `true` when `nowDate` falls inside the configured Quiet Hours window.
 * Equal start and end times return `false` to prevent accidental permanent muting.
 *
 * @param {QuietHoursConfig} config
 * @param {Date} [nowDate]
 * @returns {boolean}
 */
export function isQuietHoursActive(config, nowDate = new Date()) {
    if (!config?.enabled)
        return false;

    const startMin = parseTimeMinutes(config.start);
    const endMin = parseTimeMinutes(config.end);
    if (startMin === null || endMin === null || startMin === endMin)
        return false;

    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
    if (startMin < endMin)
        return nowMin >= startMin && nowMin < endMin;

    // Overnight window crossing midnight (e.g. 23:00 -> 07:00).
    return nowMin >= startMin || nowMin < endMin;
}

/**
 * Formats a compact schedule summary (e.g. `"23:00 – 07:00"`).
 *
 * @param {{start: string, end: string}} config
 * @returns {string}
 */
export function formatQuietHoursRange(config) {
    const start = sanitizeTimeString(config?.start, QuietHoursDefaults.START);
    const end = sanitizeTimeString(config?.end, QuietHoursDefaults.END);
    return `${start} – ${end}`;
}
