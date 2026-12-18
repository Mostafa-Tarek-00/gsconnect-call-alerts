import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {computeOverlayGeometry} from '../../helpers/monitorPolicy.js';
import {_} from '../../utils/i18n.js';
import {createBox} from '../common/uiPrimitives.js';
import {CallDetails} from './callDetails.js';

/**
 * Secondary-monitor mirror overlay used when `monitor-mode === "all"`.
 * Reuses `CallDetails`, `computeOverlayGeometry`, and the exact same theme
 * styles as the primary `CallOverlay`, matching `windowed` / `maximized` /
 * `fullscreen` cleanly without blocking input on secondary screens.
 */
export class MirrorOverlay {
    #card;
    #scrim;
    #details;
    #hint;

    constructor() {
        this.#card = new St.Bin({
            style_class: 'gco-card gco-card-windowed',
            reactive: false,
            visible: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
        });

        this.#scrim = createBox({
            vertical: true,
            style_class: 'gco-card-scrim gco-card-scrim-windowed',
            x_expand: true,
            y_expand: true,
        });

        this.#details = new CallDetails();
        this.#hint = new St.Label({
            text: _('Controls on main screen'),
            style_class: 'gco-shortcut-hint',
            x_align: Clutter.ActorAlign.CENTER,
        });

        this.#scrim.add_child(this.#details.actor);
        this.#scrim.add_child(this.#hint);
        this.#card.set_child(this.#scrim);

        Main.layoutManager.addTopChrome(this.#card, {trackFullscreen: false});
    }

    /**
     * Positions the mirror on `monitor` and renders the active call/alert state.
     *
     * @param {object} params
     * @param {object} params.monitor
     * @param {'fullscreen'|'maximized'|'windowed'} params.windowMode
     * @param {import('../../helpers/callRecord.js').CallRecord} params.call
     * @param {number} params.activeCount
     * @param {boolean} params.ended
     * @param {number} params.elapsedSeconds
     * @param {ReturnType<import('../../helpers/themeHelper.js').buildOverlayStyles>|null} params.styles
     * @param {object} [params.displayMeta]
     */
    sync({monitor, windowMode, call, activeCount, ended, elapsedSeconds, styles, displayMeta = {}}) {
        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index) ?? monitor;
        const geo = computeOverlayGeometry(monitor, workArea, windowMode);

        this.#setFullscreenClasses(geo.isFullscreen);
        this.#card.set_position(geo.x, geo.y);
        this.#card.set_size(geo.width, geo.height);
        this.#details.setCall(call, {activeCount, ended, elapsedSeconds, ...displayMeta});
        if (styles)
            this.applyTheme(styles);
    }

    setDuration(elapsedSeconds, ended) {
        this.#details.setDuration(elapsedSeconds, ended);
    }

    applyTheme(styles) {
        this.#card.set_style(styles.cardStyle);
        this.#scrim.set_style(styles.scrimStyle);
        this.#details.applyTheme(styles);
        this.#hint.set_style(styles.hintStyle);
    }

    destroy() {
        if (!this.#card)
            return;
        Main.layoutManager.removeChrome(this.#card);
        this.#card.destroy();
        this.#card = null;
        this.#scrim = null;
        this.#details = null;
        this.#hint = null;
    }

    #setFullscreenClasses(isFullscreen) {
        if (isFullscreen) {
            this.#card.add_style_class_name('gco-card-fullscreen');
            this.#card.remove_style_class_name('gco-card-windowed');
            this.#scrim.add_style_class_name('gco-card-scrim-fullscreen');
            this.#scrim.remove_style_class_name('gco-card-scrim-windowed');
        } else {
            this.#card.remove_style_class_name('gco-card-fullscreen');
            this.#card.add_style_class_name('gco-card-windowed');
            this.#scrim.remove_style_class_name('gco-card-scrim-fullscreen');
            this.#scrim.add_style_class_name('gco-card-scrim-windowed');
        }
    }
}
