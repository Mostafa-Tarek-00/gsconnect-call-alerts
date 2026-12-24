import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {EventEmitter} from '../utils/eventEmitter.js';

/**
 * Tells whether the lock screen is active.
 *
 * Events:
 *  - `'changed'` (isLocked)
 */
export class ScreenLockMonitor extends EventEmitter {
    #isLocked = Main.sessionMode.isLocked;
    #handlerId;

    constructor() {
        super();
        this.#handlerId = Main.sessionMode.connect('updated', () => {
            if (this.#isLocked === Main.sessionMode.isLocked)
                return;
            this.#isLocked = Main.sessionMode.isLocked;
            this.emit('changed', this.#isLocked);
        });
    }

    get isLocked() {
        return this.#isLocked;
    }

    destroy() {
        Main.sessionMode.disconnect(this.#handlerId);
        this.clearHandlers();
    }
}
