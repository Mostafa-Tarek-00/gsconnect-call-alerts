import {AlertSoundMode, MAX_DEFERRED_ALERTS} from '../constants.js';

/**
 * How important an alert is. While it rings, it is not replaced by a less
 * important one.
 *
 * @param {import('../helpers/alertRule.js').AlertRule} rule
 * @returns {number}
 */
export function alertPriority({overrideQuietHours, soundMode}) {
    if (overrideQuietHours)
        return 2;
    return soundMode === AlertSoundMode.LOOP ? 1 : 0;
}

/**
 * Alerts that cannot be displayed right now, oldest first. There is at most one
 * per phone notification, always with its latest text.
 *
 * @typedef {object} PendingAlert
 * @property {import('../helpers/alertRule.js').AlertRule} rule
 * @property {import('../helpers/ruleMatcher.js').ObservedPhoneNotification} notification
 * @property {boolean} [announced]         it was displayed or heard before, so it comes back quietly
 * @property {number|null} [expiresAtMs]   when it would have closed by itself; not shown again after that
 */
export class AlertQueue {
    /** @type {PendingAlert[]} */
    #items = [];

    /** @param {PendingAlert[]} [items] */
    constructor(items = []) {
        items.forEach(alert => this.add(alert));
    }

    /** @returns {PendingAlert[]} */
    get items() {
        return [...this.#items];
    }

    /** @param {PendingAlert} alert */
    add({rule, notification, announced = false, expiresAtMs = null}) {
        this.remove(notification.notificationId);
        this.#items.push({rule, notification, announced, expiresAtMs});
        if (this.#items.length > MAX_DEFERRED_ALERTS)
            this.#items.splice(this.#items.indexOf(leastImportant(this.#items)), 1);
    }

    /** @param {string} notificationId */
    remove(notificationId) {
        this.#items = this.#items.filter(alert => alert.notification.notificationId !== notificationId);
    }

    /**
     * Removes and returns the next alert to display: the most important one, and
     * among equals the one that has been waiting the longest.
     *
     * @param {number} nowMs
     * @param {(alert: PendingAlert) => boolean} isReady
     * @returns {PendingAlert|null}
     */
    take(nowMs, isReady) {
        this.#items = this.#items.filter(({expiresAtMs}) => expiresAtMs === null || expiresAtMs > nowMs);

        const next = mostImportant(this.#items.filter(isReady));
        if (next)
            this.#items.splice(this.#items.indexOf(next), 1);
        return next;
    }

    /** The alerts stay, but will be displayed without their sound. */
    silence() {
        this.#items = this.#items.map(alert => ({...alert, announced: true}));
    }

    clear() {
        this.#items = [];
    }
}

function mostImportant(alerts) {
    return alerts.reduce((best, alert) =>
        best && alertPriority(best.rule) >= alertPriority(alert.rule) ? best : alert, null);
}

function leastImportant(alerts) {
    return alerts.reduce((worst, alert) =>
        alertPriority(worst.rule) <= alertPriority(alert.rule) ? worst : alert);
}
