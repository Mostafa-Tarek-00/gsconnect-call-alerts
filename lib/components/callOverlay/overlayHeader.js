import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {RingState, SILENCED_RING_STATES} from '../../constants.js';
import {formatRingStatus} from '../../helpers/ringStatusFormatter.js';
import {EventEmitter} from '../../utils/eventEmitter.js';
import {_} from '../../utils/i18n.js';
import {ActionButton, createBox} from '../common/uiPrimitives.js';

/**
 * Top bar of the call overlay: audio route status badge on the start side and
 * Minimize / Maximize / Fullscreen (`F11`) controls on the end side.
 *
 * Events:
 *  - `'minimize-requested'`
 *  - `'toggle-maximize-requested'`
 *  - `'toggle-fullscreen-requested'`
 */
export class OverlayHeader extends EventEmitter {
    #actor;
    #statusBox;
    #statusIcon;
    #statusLabel;
    #minimizeBtn;
    #maximizeBtn;
    #fullscreenBtn;

    constructor() {
        super();

        this.#actor = createBox({
            style_class: 'gco-header',
            x_expand: true,
        });

        this.#statusBox = createBox({
            style_class: 'gco-audio-pill',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#statusIcon = new St.Icon({
            icon_name: 'audio-volume-high-symbolic',
            style_class: 'gco-audio-pill-icon',
        });
        this.#statusLabel = new St.Label({
            text: '',
            style_class: 'gco-audio-pill-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#statusBox.add_child(this.#statusIcon);
        this.#statusBox.add_child(this.#statusLabel);

        const spacer = new St.Widget({x_expand: true});

        const controls = createBox({
            style_class: 'gco-header-controls',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.#minimizeBtn = new ActionButton({
            label: _('Minimize'),
            iconName: 'window-minimize-symbolic',
            styleClasses: ['gco-btn', 'gco-btn-subtle'],
            onClick: () => this.emit('minimize-requested'),
        });

        this.#maximizeBtn = new ActionButton({
            label: _('Maximize'),
            iconName: 'window-maximize-symbolic',
            styleClasses: ['gco-btn', 'gco-btn-subtle'],
            onClick: () => this.emit('toggle-maximize-requested'),
        });

        this.#fullscreenBtn = new ActionButton({
            label: _('Exit Full Screen (F11)'),
            iconName: 'view-restore-symbolic',
            styleClasses: ['gco-btn', 'gco-btn-subtle'],
            onClick: () => this.emit('toggle-fullscreen-requested'),
        });

        controls.add_child(this.#minimizeBtn.actor);
        controls.add_child(this.#maximizeBtn.actor);
        controls.add_child(this.#fullscreenBtn.actor);

        this.#actor.add_child(this.#statusBox);
        this.#actor.add_child(spacer);
        this.#actor.add_child(controls);
    }

    get actor() {
        return this.#actor;
    }

    /** @param {'fullscreen'|'maximized'|'windowed'} windowMode */
    setWindowMode(windowMode) {
        if (windowMode === 'fullscreen') {
            this.#fullscreenBtn.setLabel(_('Exit Full Screen (F11)'));
            this.#fullscreenBtn.setIcon('view-restore-symbolic');
            this.#maximizeBtn.setLabel(_('Maximize'));
            this.#maximizeBtn.setIcon('window-maximize-symbolic');
        } else if (windowMode === 'maximized') {
            this.#fullscreenBtn.setLabel(_('Full Screen (F11)'));
            this.#fullscreenBtn.setIcon('view-fullscreen-symbolic');
            this.#maximizeBtn.setLabel(_('Restore'));
            this.#maximizeBtn.setIcon('window-restore-symbolic');
        } else {
            this.#fullscreenBtn.setLabel(_('Full Screen (F11)'));
            this.#fullscreenBtn.setIcon('view-fullscreen-symbolic');
            this.#maximizeBtn.setLabel(_('Maximize'));
            this.#maximizeBtn.setIcon('window-maximize-symbolic');
        }
    }

    setLightSurface(isLight) {
        const subtleClasses = isLight
            ? ['gco-btn', 'gco-btn-subtle', 'gco-btn-subtle-light']
            : ['gco-btn', 'gco-btn-subtle'];

        this.#minimizeBtn.setStyleClasses(subtleClasses);
        this.#maximizeBtn.setStyleClasses(subtleClasses);
        this.#fullscreenBtn.setStyleClasses(subtleClasses);

        if (isLight) {
            this.#statusBox.add_style_class_name('gco-audio-pill-light');
            this.#statusIcon.add_style_class_name('gco-audio-pill-light-text');
            this.#statusLabel.add_style_class_name('gco-audio-pill-light-text');
        } else {
            this.#statusBox.remove_style_class_name('gco-audio-pill-light');
            this.#statusIcon.remove_style_class_name('gco-audio-pill-light-text');
            this.#statusLabel.remove_style_class_name('gco-audio-pill-light-text');
        }
    }

    setAudioStatus(status) {
        this.#statusLabel.text = formatRingStatus(status);
        this.#statusIcon.icon_name = iconForStatus(status.code);
    }

    destroy() {
        this.clearHandlers();
    }
}

function iconForStatus(code) {
    if (SILENCED_RING_STATES.includes(code))
        return 'audio-volume-muted-symbolic';

    switch (code) {
    case RingState.RINGING:
        return 'audio-volume-high-symbolic';
    case RingState.MUTED:
        return 'audio-volume-muted-symbolic';
    case RingState.NO_PLAYER:
    case RingState.NO_RINGTONE:
    case RingState.NO_ROUTE:
    case RingState.FAILED:
        return 'dialog-warning-symbolic';
    default:
        return 'audio-volume-medium-symbolic';
    }
}
