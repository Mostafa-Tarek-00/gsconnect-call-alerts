import Clutter from 'gi://Clutter';

import {RingState} from '../../constants.js';
import {EventEmitter} from '../../utils/eventEmitter.js';
import {_} from '../../utils/i18n.js';
import {ActionButton, createBox} from '../common/uiPrimitives.js';

/**
 * Primary action buttons at the bottom of the call overlay:
 *  - Close (answer on phone) [Esc]
 *  - Mute / Unmute laptop ringtone
 *  - Mute phone + laptop (only shown when GSConnect exposes `muteCall`)
 *
 * Events:
 *  - `'close-requested'`
 *  - `'toggle-ring-mute'`
 *  - `'mute-phone-requested'`
 */
export class OverlayActions extends EventEmitter {
    #actor;
    #closeBtn;
    #muteRingBtn;
    #mutePhoneBtn;

    constructor() {
        super();

        this.#actor = createBox({
            style_class: 'gco-actions',
            x_align: Clutter.ActorAlign.CENTER,
        });

        this.#closeBtn = new ActionButton({
            label: _('Close (Answer on Phone)'),
            iconName: 'window-close-symbolic',
            styleClasses: ['gco-btn', 'gco-btn-close'],
            onClick: () => this.emit('close-requested'),
        });

        this.#muteRingBtn = new ActionButton({
            label: _('Mute Laptop Ring'),
            iconName: 'audio-volume-muted-symbolic',
            styleClasses: ['gco-btn', 'gco-btn-ring-mute'],
            onClick: () => this.emit('toggle-ring-mute'),
        });

        this.#mutePhoneBtn = new ActionButton({
            label: _('Mute Phone + Laptop'),
            iconName: 'call-stop-symbolic',
            styleClasses: ['gco-btn', 'gco-btn-mute-phone'],
            onClick: () => this.emit('mute-phone-requested'),
        });
        this.#mutePhoneBtn.setVisible(false);

        this.#actor.add_child(this.#closeBtn.actor);
        this.#actor.add_child(this.#muteRingBtn.actor);
        this.#actor.add_child(this.#mutePhoneBtn.actor);
    }

    get actor() {
        return this.#actor;
    }

    get defaultFocusActor() {
        return this.#closeBtn.actor;
    }

    setMutePhoneVisible(visible) {
        this.#mutePhoneBtn.setVisible(Boolean(visible));
    }

    setRingMuted(muted) {
        if (muted) {
            this.#muteRingBtn.setLabel(_('Unmute Laptop Ring'));
            this.#muteRingBtn.setIcon('audio-volume-high-symbolic');
            this.#muteRingBtn.setStyleClasses(['gco-btn', 'gco-btn-ring-muted']);
        } else {
            this.#muteRingBtn.setLabel(_('Mute Laptop Ring'));
            this.#muteRingBtn.setIcon('audio-volume-muted-symbolic');
            this.#muteRingBtn.setStyleClasses(['gco-btn', 'gco-btn-ring-mute']);
        }
    }

    setAudioStatus(status) {
        const usable = status.code !== RingState.NO_PLAYER;
        this.#muteRingBtn.setSensitive(usable);
    }

    setEnded(ended, {simpleCloseLabel = false} = {}) {
        const label = ended || simpleCloseLabel
            ? _('Close')
            : _('Close (Answer on Phone)');
        this.#closeBtn.setLabel(label);
        this.#muteRingBtn.setVisible(!ended);
        if (ended)
            this.#mutePhoneBtn.setVisible(false);
    }

    destroy() {
        this.clearHandlers();
    }
}
