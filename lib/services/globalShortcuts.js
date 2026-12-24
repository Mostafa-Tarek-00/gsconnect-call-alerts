import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const ACTION_MODES = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP;

/**
 * System-wide shortcuts that exist only while something is ringing or displayed,
 * so they never take a key combination away from other applications the rest of
 * the time. They can be changed or removed, and are never active on the lock screen.
 */
export class GlobalShortcuts {
    #settings;
    #handlers;
    #isActive = false;

    /**
     * @param {Gio.Settings} settings
     * @param {Record<string, () => void>} handlers GSettings key (type `as`) -> action
     */
    constructor(settings, handlers) {
        this.#settings = settings;
        this.#handlers = handlers;
    }

    setActive(active) {
        if (this.#isActive === active)
            return;
        this.#isActive = active;

        for (const [key, handler] of Object.entries(this.#handlers)) {
            if (active) {
                Main.wm.addKeybinding(key, this.#settings,
                    Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, ACTION_MODES, () => handler());
            } else {
                Main.wm.removeKeybinding(key);
            }
        }
    }

    destroy() {
        this.setActive(false);
    }
}
