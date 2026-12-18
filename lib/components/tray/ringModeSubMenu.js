import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {RING_MODES} from '../../constants.js';
import {SettingKey} from '../../core/settingsStore.js';
import {ringModeLabel} from '../../helpers/ringStatusFormatter.js';
import {Disposables} from '../../utils/disposables.js';
import {_} from '../../utils/i18n.js';

/**
 * Top-bar submenu allowing quick switching between all {@link RING_MODES}.
 * Stays synchronized with `SettingsStore` in both directions.
 */
export class RingModeSubMenu {
    #settings;
    #subMenu;
    #items = new Map();
    #disposables = new Disposables();

    /** @param {import('../../core/settingsStore.js').SettingsStore} settings */
    constructor(settings) {
        this.#settings = settings;
        this.#subMenu = new PopupMenu.PopupSubMenuMenuItem(_('Ring Mode'), true);
        this.#subMenu.icon.icon_name = 'audio-speakers-symbolic';

        for (const mode of RING_MODES) {
            const item = new PopupMenu.PopupMenuItem(ringModeLabel(mode));
            this.#disposables.connect(item, 'activate', () => {
                this.#settings.ringMode = mode;
            });
            this.#subMenu.menu.addMenuItem(item);
            this.#items.set(mode, item);
        }

        this.#disposables.connect(this.#settings, 'changed', key => {
            if (key === SettingKey.RING_MODE)
                this.#syncSelection();
        });
        this.#syncSelection();
    }

    get menuItem() {
        return this.#subMenu;
    }

    destroy() {
        this.#disposables.dispose();
        this.#items.clear();
    }

    #syncSelection() {
        const active = this.#settings.ringMode;
        for (const [mode, item] of this.#items) {
            item.setOrnament(mode === active
                ? PopupMenu.Ornament.DOT
                : PopupMenu.Ornament.NONE);
        }
    }
}
