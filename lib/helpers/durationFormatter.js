import {_, format} from '../utils/i18n.js';

/**
 * Pure formatting utilities for the live incoming-call ring duration timer.
 */

/**
 * Computes whole elapsed seconds since `startedAtMs`, clamped at >= 0.
 *
 * @param {number} startedAtMs
 * @param {number} [nowMs]
 * @returns {number}
 */
export function elapsedSecondsSince(startedAtMs, nowMs = Date.now()) {
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs))
        return 0;
    return Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
}

/**
 * Formats seconds as `MM:SS` (or `H:MM:SS` if an hour or more).
 *
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatClockDuration(totalSeconds) {
    const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;

    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Builds the user-visible ring timer text.
 *
 * @param {number} totalSeconds
 * @param {boolean} [ended]
 * @returns {string}
 */
export function formatRingTimerLabel(totalSeconds, ended = false) {
    const clock = formatClockDuration(totalSeconds);
    return ended
        ? format(_('Rang for %s'), clock)
        : format(_('Ringing • %s'), clock);
}
