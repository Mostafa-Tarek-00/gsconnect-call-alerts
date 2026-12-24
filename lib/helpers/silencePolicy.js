import {RingMode, RingState} from '../constants.js';
import {isQuietHoursActive} from './quietHours.js';

/**
 * The single place that decides whether the laptop has to stay quiet and why.
 * Used for real calls and for custom alert rules.
 *
 * @typedef {object} SilenceContext
 * @property {string} [ringMode]        a {@link RingMode}; only calls honour `silent`
 * @property {import('./quietHours.js').QuietHoursConfig|null} [quietHours]
 * @property {boolean} [doNotDisturb]   Do Not Disturb is on and should be respected
 * @property {boolean} [lockedSilently] the screen is locked and ringing while locked is off
 * @property {Date} [nowDate]
 */

/**
 * @param {SilenceContext} context
 * @returns {string|null} the {@link RingState} explaining the silence, or `null` to ring
 */
export function resolveCallSilence({
    ringMode,
    quietHours = null,
    doNotDisturb = false,
    lockedSilently = false,
    nowDate = new Date(),
}) {
    if (lockedSilently)
        return RingState.SCREEN_LOCKED;
    if (ringMode === RingMode.SILENT)
        return RingState.SILENT_MODE;
    if (doNotDisturb)
        return RingState.DO_NOT_DISTURB;
    return isQuietHoursActive(quietHours, nowDate) ? RingState.QUIET_HOURS : null;
}

/**
 * @param {import('./alertRule.js').AlertRule} rule
 * @param {SilenceContext} context
 * @returns {string|null} the {@link RingState} explaining the silence, or `null` to ring
 */
export function resolveAlertSilence(rule, {
    quietHours = null,
    doNotDisturb = false,
    lockedSilently = false,
    nowDate = new Date(),
}) {
    if (lockedSilently)
        return RingState.SCREEN_LOCKED;
    if (rule.overrideQuietHours)
        return null;
    if (doNotDisturb)
        return RingState.DO_NOT_DISTURB;
    return quietHours?.applyToAlerts && isQuietHoursActive(quietHours, nowDate)
        ? RingState.QUIET_HOURS
        : null;
}
