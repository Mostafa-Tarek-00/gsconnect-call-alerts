import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from '../utils/eventEmitter.js';

const DESKTOP_NOTIFICATIONS_SCHEMA = 'org.gnome.desktop.notifications';
const SHOW_BANNERS_KEY = 'show-banners';
const MS_PER_MINUTE = 60_000;

/**
 * Notices that Do Not Disturb was switched or that Quiet Hours may have started
 * or ended while the laptop is ringing.
 *
 * Events:
 *  - `'changed'` ()
 */
export class SilenceMonitor extends EventEmitter {
    #desktopNotifications = new Gio.Settings({schema_id: DESKTOP_NOTIFICATIONS_SCHEMA});
    #handlerId;
    #timerId = 0;

    constructor() {
        super();
        this.#handlerId = this.#desktopNotifications.connect(`changed::${SHOW_BANNERS_KEY}`,
            () => this.emit('changed'));
    }

    get isDoNotDisturbOn() {
        return !this.#desktopNotifications.get_boolean(SHOW_BANNERS_KEY);
    }

    /**
     * Quiet Hours begin and end on a full minute, so that is the only moment to
     * look at the clock, and only while something rings.
     *
     * @param {boolean} isWatching
     */
    setWatchingClock(isWatching) {
        if (isWatching === (this.#timerId !== 0))
            return;
        if (isWatching)
            this.#scheduleNextMinute();
        else
            this.#stopTimer();
    }

    destroy() {
        this.#stopTimer();
        this.#desktopNotifications.disconnect(this.#handlerId);
        this.clearHandlers();
    }

    #scheduleNextMinute() {
        const delayMs = MS_PER_MINUTE - Date.now() % MS_PER_MINUTE;
        this.#timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this.#scheduleNextMinute();
            this.emit('changed');
            return GLib.SOURCE_REMOVE;
        });
    }

    #stopTimer() {
        if (!this.#timerId)
            return;
        GLib.source_remove(this.#timerId);
        this.#timerId = 0;
    }
}
