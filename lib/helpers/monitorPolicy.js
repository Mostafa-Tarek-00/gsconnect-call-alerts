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

/** Logical sizes; on HiDPI displays they are multiplied with the scale factor. */
const CardSize = Object.freeze({
    WINDOWED_WIDTH: 820,
    WINDOWED_MIN_WIDTH: 460,
    WINDOWED_HEIGHT: 480,
    WINDOWED_MIN_HEIGHT: 360,
    WINDOWED_MARGIN: 48,
    MAXIMIZED_MARGIN: 12,
});
const BannerSize = Object.freeze({
    WIDTH: 600,
    MIN_WIDTH: 340,
    SIDE_MARGIN: 24,
    TOP_MARGIN: 14,
});

/**
 * Computes `{x, y, width, height}` for a card on `monitor` according to
 * `windowMode` (`windowed` | `maximized` | `fullscreen`).
 * Shared by `CallOverlay` and `MirrorOverlay` so secondary monitors mirror the
 * exact sizing mode without forcing fullscreen.
 *
 * @typedef {{x: number, y: number, width: number, height: number}} Rectangle
 *
 * @param {Rectangle} monitor
 * @param {Rectangle} workArea
 * @param {'fullscreen'|'maximized'|'windowed'} windowMode
 * @param {object} [options]
 * @param {number} [options.scale] scale factor of the display
 * @param {(width: number) => number} [options.measureHeight] height the content of a windowed card needs
 * @returns {Rectangle}
 */
export function computeOverlayGeometry(monitor, workArea, windowMode, {
    scale = 1,
    measureHeight = () => 0,
} = {}) {
    if (windowMode === 'fullscreen') {
        const {x, y, width, height} = monitor;
        return {x, y, width, height};
    }

    const area = workArea ?? monitor;
    const smallestMargin = CardSize.MAXIMIZED_MARGIN * scale;
    const maxWidth = area.width - smallestMargin * 2;
    const maxHeight = area.height - smallestMargin * 2;
    if (windowMode === 'maximized')
        return centerIn(area, maxWidth, maxHeight);

    const margin = CardSize.WINDOWED_MARGIN * scale;
    const width = Math.min(maxWidth, fitSize(area.width - margin * 2,
        CardSize.WINDOWED_MIN_WIDTH * scale, CardSize.WINDOWED_WIDTH * scale));
    const usualHeight = fitSize(area.height - margin * 2,
        CardSize.WINDOWED_MIN_HEIGHT * scale, CardSize.WINDOWED_HEIGHT * scale);
    const height = Math.min(maxHeight, Math.max(usualHeight, Math.ceil(measureHeight(width))));
    return centerIn(area, width, height);
}

/**
 * Places the banner at the top center of `workArea`. Its height follows from its content.
 *
 * @param {Rectangle} workArea
 * @param {number} [scale] scale factor of the display
 * @returns {{x: number, y: number, width: number}}
 */
export function computeBannerGeometry(workArea, scale = 1) {
    const width = Math.min(workArea.width, fitSize(workArea.width - BannerSize.SIDE_MARGIN * 2 * scale,
        BannerSize.MIN_WIDTH * scale, BannerSize.WIDTH * scale));
    return {
        x: workArea.x + Math.floor((workArea.width - width) / 2),
        y: workArea.y + BannerSize.TOP_MARGIN * scale,
        width,
    };
}

function fitSize(available, min, max) {
    return Math.min(max, Math.max(min, available));
}

function centerIn(area, width, height) {
    return {
        x: area.x + Math.floor((area.width - width) / 2),
        y: area.y + Math.floor((area.height - height) / 2),
        width,
        height,
    };
}
