import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {computeOverlayGeometry} from '../../helpers/monitorPolicy.js';
import {getScaleFactor} from '../common/displayScale.js';

/** Smaller texts and gaps, for screens too low for the usual ones, such as 1080p at 200%. */
const COMPACT_CLASS = 'gco-card-compact';

/**
 * Sizes and positions a call card on `monitor`. Shared by `CallOverlay` and
 * `MirrorOverlay`.
 *
 * The card has to be shown already (it may be transparent): before that, St has
 * not loaded its fonts and paddings, and its content would be measured too small.
 *
 * @param {object} params
 * @param {import('gi://St').default.Bin} params.card
 * @param {import('gi://St').default.BoxLayout} params.scrim - the content of the card
 * @param {object} params.monitor
 * @param {'fullscreen'|'maximized'|'windowed'} params.windowMode
 */
export function placeCard({card, scrim, monitor, windowMode}) {
    // The paddings depend on the mode, so the classes come before measuring.
    const isFullscreen = windowMode === 'fullscreen';
    setModeClass(card, 'gco-card', isFullscreen);
    setModeClass(scrim, 'gco-card-scrim', isFullscreen);

    const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index) ?? monitor;
    const measureHeight = cardWidth => scrim.get_preferred_height(cardWidth)[1];
    const computeGeometry = () => computeOverlayGeometry(monitor, workArea, windowMode, {
        scale: getScaleFactor(),
        measureHeight,
    });

    card.remove_style_class_name(COMPACT_CLASS);
    let geometry = computeGeometry();
    if (measureHeight(geometry.width) > geometry.height) {
        card.add_style_class_name(COMPACT_CLASS);
        geometry = computeGeometry();
    }
    card.set_position(geometry.x, geometry.y);
    card.set_size(geometry.width, geometry.height);
}

function setModeClass(widget, prefix, isFullscreen) {
    widget.remove_style_class_name(`${prefix}-${isFullscreen ? 'windowed' : 'fullscreen'}`);
    widget.add_style_class_name(`${prefix}-${isFullscreen ? 'fullscreen' : 'windowed'}`);
}
