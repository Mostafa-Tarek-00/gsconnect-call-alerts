import {RingMode, RingState, RouteKind, ToolchainIssue} from '../constants.js';
import {_, format} from '../utils/i18n.js';
import {PlanNotice} from './ringPlanner.js';

/**
 * Human-readable text for audio state. All user-facing audio strings live here
 * so UI components stay free of formatting logic.
 */

/** @returns {string} translated label of a ring mode */
export function ringModeLabel(mode) {
    switch (mode) {
    case RingMode.ALTERNATE: return _('Alternate (laptop ↔ 3.5mm, plus Bluetooth/USB)');
    case RingMode.SPEAKER_ONLY: return _('Laptop speaker only');
    case RingMode.WIRED_ONLY: return _('3.5mm headphones only');
    case RingMode.EXTERNAL_ONLY: return _('Bluetooth / USB / Type-C only');
    case RingMode.EXTERNAL_AND_SPEAKER: return _('Laptop speaker + Bluetooth / USB');
    case RingMode.SILENT: return _('Silent (overlay only)');
    default: return mode;
    }
}

/** @returns {string} translated label of a route kind */
export function routeKindLabel(kind) {
    switch (kind) {
    case RouteKind.SPEAKER: return _('Laptop speaker');
    case RouteKind.WIRED: return _('3.5mm headphones');
    case RouteKind.EXTERNAL: return _('External device');
    default: return _('Default output');
    }
}

/**
 * @param {{code: string, routes?: {kind: string, deviceLabel: string, volume: number|null}[], notice?: string}} status
 * @returns {string}
 */
export function formatRingStatus({code, routes = [], notice = PlanNotice.NONE}) {
    switch (code) {
    case RingState.RINGING:
        return formatRinging(routes, notice);
    case RingState.MUTED:
        return _('Laptop ringtone muted');
    case RingState.SILENT_MODE:
        return _('Silent mode — overlay only');
    case RingState.QUIET_HOURS:
        return _('Quiet Hours — ringtone silenced');
    case RingState.DO_NOT_DISTURB:
        return _('Do Not Disturb — ringtone silenced');
    case RingState.SCREEN_LOCKED:
        return _('Screen locked — ringtone silenced');
    case RingState.NO_PLAYER:
        return _('No audio player found (install pipewire-bin or pulseaudio-utils)');
    case RingState.NO_RINGTONE:
        return _('No ringtone file found — choose one in preferences');
    case RingState.NO_ROUTE:
        return _('No output available for the selected ring mode, or its volume is 0%');
    case RingState.FAILED:
        return _('Ringtone playback failed');
    default:
        return '';
    }
}

/**
 * Same, but only the reason for the silence, for places with little room.
 *
 * @param {{code: string}} status
 * @returns {string}
 */
export function formatShortRingStatus(status) {
    switch (status.code) {
    case RingState.SILENT_MODE: return _('Silent mode');
    case RingState.QUIET_HOURS: return _('Quiet Hours');
    case RingState.DO_NOT_DISTURB: return _('Do Not Disturb');
    default: return formatRingStatus(status);
    }
}

/** @returns {string} translated description of a missing system tool */
export function formatToolchainIssue(issue) {
    switch (issue) {
    case ToolchainIssue.PACTL_MISSING:
        return _('pactl not found: ring volume and output routing are disabled');
    case ToolchainIssue.PLAYER_MISSING:
        return _('Neither pw-play nor paplay found: the laptop cannot ring');
    default:
        return issue;
    }
}

function formatRinging(routes, notice) {
    const outputs = routes.map(({kind, volume}) =>
        volume === null ? routeKindLabel(kind) : `${routeKindLabel(kind)} ${volume}%`);
    const text = format(_('Ringing: %s'), outputs.join(' + '));

    switch (notice) {
    case PlanNotice.FALLBACK_TO_SPEAKER:
        return `${text} (${_('selected device not connected — fell back to laptop speaker')})`;
    case PlanNotice.DEFAULT_OUTPUT:
        return `${text} (${_('volume left unmanaged')})`;
    default:
        return text;
    }
}
