import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

import {Volume} from '../../constants.js';
import {SettingKey} from '../../core/settingsStore.js';
import {maxSpeakerVolume} from '../../helpers/volumePolicy.js';
import {Disposables} from '../../utils/disposables.js';
import {_} from '../../utils/i18n.js';
import {createBox} from '../common/uiPrimitives.js';

/**
 * Popup menu slider for the laptop speaker ring volume.
 * Range adapts automatically between 0–100% (safe default) and 0–200% (when
 * opt-in volume boost is enabled in preferences).
 */
export class VolumeSliderItem {
    #settings;
    #item;
    #icon;
    #slider;
    #valueLabel;
    #syncing = false;
    #disposables = new Disposables();

    /** @param {import('../../core/settingsStore.js').SettingsStore} settings */
    constructor(settings) {
        this.#settings = settings;
        this.#item = new PopupMenu.PopupBaseMenuItem({activate: false});

        const container = createBox({
            vertical: true,
            style_class: 'gco-tray-volume-box',
            x_expand: true,
        });

        const titleRow = createBox({x_expand: true});
        const titleLabel = new St.Label({
            text: _('Speaker Ring Volume'),
            style_class: 'gco-tray-volume-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#valueLabel = new St.Label({
            text: '',
            style_class: 'gco-tray-volume-value',
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleRow.add_child(titleLabel);
        titleRow.add_child(this.#valueLabel);

        const sliderRow = createBox({
            style_class: 'gco-tray-slider-row',
            x_expand: true,
        });
        this.#icon = new St.Icon({
            icon_name: 'audio-volume-medium-symbolic',
            style_class: 'popup-menu-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#slider = new Slider.Slider(0);
        this.#slider.accessible_name = _('Laptop speaker ring volume');
        sliderRow.add_child(this.#icon);
        sliderRow.add_child(this.#slider);

        container.add_child(titleRow);
        container.add_child(sliderRow);
        this.#item.add_child(container);

        this.#disposables.connect(this.#slider, 'notify::value', () => {
            this.#handleSliderChanged();
        });
        this.#disposables.connect(this.#settings, 'changed', key => {
            if (key === SettingKey.SPEAKER_RING_VOLUME || key === SettingKey.ALLOW_VOLUME_BOOST)
                this.#syncFromSettings();
        });

        this.#syncFromSettings();
    }

    get menuItem() {
        return this.#item;
    }

    destroy() {
        this.#disposables.dispose();
    }

    #handleSliderChanged() {
        if (this.#syncing)
            return;

        const maxPercent = maxSpeakerVolume(this.#settings.allowVolumeBoost);
        const percent = Math.round(this.#slider.value * maxPercent);
        this.#updateVisuals(percent);
        this.#settings.speakerVolume = percent;
    }

    #syncFromSettings() {
        const allowBoost = this.#settings.allowVolumeBoost;
        const maxPercent = maxSpeakerVolume(allowBoost);
        const percent = this.#settings.speakerVolume;

        this.#syncing = true;
        try {
            this.#slider.clearMarks?.();
            if (allowBoost)
                this.#slider.addMark?.(Volume.MAX_STANDARD / maxPercent);
            this.#slider.value = maxPercent > 0 ? percent / maxPercent : 0;
        } finally {
            this.#syncing = false;
        }
        this.#updateVisuals(percent);
    }

    #updateVisuals(percent) {
        this.#valueLabel.text = `${percent}%`;
        this.#icon.icon_name = iconForVolume(percent);

        if (percent > Volume.MAX_STANDARD)
            this.#valueLabel.add_style_class_name('gco-tray-volume-boost');
        else
            this.#valueLabel.remove_style_class_name('gco-tray-volume-boost');
    }
}

function iconForVolume(percent) {
    if (percent <= 0)
        return 'audio-volume-muted-symbolic';
    if (percent <= 35)
        return 'audio-volume-low-symbolic';
    if (percent <= 80)
        return 'audio-volume-medium-symbolic';
    return 'audio-volume-high-symbolic';
}
