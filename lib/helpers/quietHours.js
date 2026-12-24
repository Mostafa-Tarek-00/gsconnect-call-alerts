import {QuietHoursDefaults} from '../constants.js';
import {clamp} from '../utils/math.js';

/** Weekday indexes follow `Date.getDay()`: 0 is Sunday. */
export const DAYS_PER_WEEK = 7;

/**
 * Pure schedule evaluator for Quiet Hours (e.g. 23:00 – 07:00), with one range
 * for the whole week or one range per weekday. A range that crosses midnight
 * belongs to the day it starts on.
 *
 * @typedef {{enabled: boolean, start: string, end: string}} QuietDay
 * @typedef {object} QuietHoursConfig
 * @property {boolean} enabled
 * @property {string} start
 * @property {string} end
 * @property {boolean} [applyToAlerts]
 * @property {boolean} [perDay]   use `days` instead of `start` / `end`
 * @property {QuietDay[]} [days]  seven entries, Sunday first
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
 * Parses the per-day schedule. Missing or damaged entries use `fallback`.
 *
 * @param {string} json
 * @param {{start: string, end: string}} fallback
 * @returns {QuietDay[]} always seven entries, Sunday first
 */
export function parseQuietSchedule(json, fallback) {
    let days = [];
    try {
        const parsed = JSON.parse(json || '[]');
        if (Array.isArray(parsed))
            days = parsed;
    } catch {
        // Damaged setting: every day falls back to the common range.
    }

    return Array.from({length: DAYS_PER_WEEK}, (_unused, index) => ({
        enabled: days[index]?.enabled !== false,
        start: sanitizeTimeString(days[index]?.start, fallback.start),
        end: sanitizeTimeString(days[index]?.end, fallback.end),
    }));
}

/**
 * Finds the quiet range `nowDate` falls into. Ranges with equal start and end
 * are ignored so a typo can never mute the laptop permanently.
 *
 * @param {QuietHoursConfig|null} config
 * @param {Date} [nowDate]
 * @returns {{start: string, end: string}|null}
 */
export function findActiveQuietRange(config, nowDate = new Date()) {
    if (!config?.enabled)
        return null;

    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
    const today = nowDate.getDay();
    const yesterday = (today + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;

    const todayRange = quietRangeForDay(config, today);
    if (todayRange && nowMin >= todayRange.startMin &&
        (todayRange.isOvernight || nowMin < todayRange.endMin))
        return {start: todayRange.start, end: todayRange.end};

    const lastNight = quietRangeForDay(config, yesterday);
    if (lastNight?.isOvernight && nowMin < lastNight.endMin)
        return {start: lastNight.start, end: lastNight.end};
    return null;
}

/**
 * @param {QuietHoursConfig|null} config
 * @param {Date} [nowDate]
 * @returns {boolean}
 */
export function isQuietHoursActive(config, nowDate = new Date()) {
    return findActiveQuietRange(config, nowDate) !== null;
}

/**
 * Formats a compact range (e.g. `"23:00 – 07:00"`).
 *
 * @param {{start: string, end: string}} range
 * @returns {string}
 */
export function formatQuietHoursRange(range) {
    const start = sanitizeTimeString(range?.start, QuietHoursDefaults.START);
    const end = sanitizeTimeString(range?.end, QuietHoursDefaults.END);
    return `${start} – ${end}`;
}

function quietRangeForDay(config, weekday) {
    const day = config.perDay ? config.days?.[weekday] : config;
    if (!day || day.enabled === false)
        return null;

    const startMin = parseTimeMinutes(day.start);
    const endMin = parseTimeMinutes(day.end);
    if (startMin === null || endMin === null || startMin === endMin)
        return null;
    return {start: day.start, end: day.end, startMin, endMin, isOvernight: startMin > endMin};
}
