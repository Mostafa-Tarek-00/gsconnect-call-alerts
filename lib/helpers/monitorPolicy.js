import {MonitorMode} from '../constants.js';
import {_} from '../utils/i18n.js';

/**
 * Pure multi-monitor placement policy.
 * Keeps monitor selection testable outside GNOME Shell.
 */

/**
 * Resolves which monitor holds the interactive overlay (`primaryTarget`) and
 * which additional monitors receive synced mirrors (`mirrorTargets`).
 *
 * @template T
 * @param {object} input
 * @param {T[]} input.monitors
 * @param {number} input.currentIndex
 * @param {number} input.primaryIndex
 * @param {string} input.mode - one of {@link MonitorMode}
 * @returns {{primaryTarget: T|null, mirrorTargets: T[]}}
 */
export function selectTargetMonitors({monitors, currentIndex, primaryIndex, mode}) {
    if (!Array.isArray(monitors) || monitors.length === 0)
        return {primaryTarget: null, mirrorTargets: []};

    const fallback = monitors[primaryIndex] ?? monitors[0];
    const current = monitors[currentIndex] ?? fallback;

    if (mode === MonitorMode.PRIMARY)
        return {primaryTarget: fallback, mirrorTargets: []};

    if (mode === MonitorMode.ALL) {
        const primaryTarget = current;
        const mirrorTargets = monitors.filter(monitor => monitor !== primaryTarget);
        return {primaryTarget, mirrorTargets};
    }

    return {primaryTarget: current, mirrorTargets: []};
}

/** @returns {string} translated display label for a {@link MonitorMode} */
export function monitorModeLabel(mode) {
    switch (mode) {
    case MonitorMode.ACTIVE:
        return _('Active monitor (where cursor is)');
    case MonitorMode.PRIMARY:
        return _('Primary monitor only');
    case MonitorMode.ALL:
        return _('All monitors');
    default:
        return mode;
    }
}

const WINDOWED_MAX_WIDTH = 820;
const WINDOWED_MAX_HEIGHT = 480;
const WINDOWED_MARGIN = 48;
const MAXIMIZED_MARGIN = 12;

/**
 * Computes `{x, y, width, height, isFullscreen}` for a card on `monitor`
 * according to `windowMode` (`windowed` | `maximized` | `fullscreen`).
 * Shared by `CallOverlay` and `MirrorOverlay` so secondary monitors mirror the
 * exact sizing mode without forcing fullscreen.
 *
 * @param {{x: number, y: number, width: number, height: number}} monitor
 * @param {{x: number, y: number, width: number, height: number}} workArea
 * @param {'fullscreen'|'maximized'|'windowed'} windowMode
 */
export function computeOverlayGeometry(monitor, workArea, windowMode) {
    const area = workArea ?? monitor;
    if (windowMode === 'fullscreen') {
        return {
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
            isFullscreen: true,
        };
    }

    if (windowMode === 'maximized') {
        const width = Math.max(480, area.width - MAXIMIZED_MARGIN * 2);
        const height = Math.max(360, area.height - MAXIMIZED_MARGIN * 2);
        return {
            x: area.x + Math.floor((area.width - width) / 2),
            y: area.y + Math.floor((area.height - height) / 2),
            width,
            height,
            isFullscreen: false,
        };
    }

    const width = Math.min(WINDOWED_MAX_WIDTH, Math.max(460, area.width - WINDOWED_MARGIN * 2));
    const height = Math.min(WINDOWED_MAX_HEIGHT, Math.max(360, area.height - WINDOWED_MARGIN * 2));
    return {
        x: area.x + Math.floor((area.width - width) / 2),
        y: area.y + Math.floor((area.height - height) / 2),
        width,
        height,
        isFullscreen: false,
    };
}
