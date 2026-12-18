const DEFAULT_MAX_RECENT = 25;

/**
 * Pure ring-buffer helper for caching recent phone (GSConnect) notifications
 * so Preferences can offer a one-click "Pick from Recent Phone Notifications"
 * selector.
 *
 * @typedef {object} RecentNotificationEntry
 * @property {string} appId
 * @property {string} appName
 * @property {string} title
 * @property {string} body
 * @property {number} seenAt
 */

/**
 * Inserts `entry` at the front, deduplicating by `(appId, title)` and capping
 * total length to `maxEntries`.
 *
 * @param {RecentNotificationEntry[]} list
 * @param {Partial<RecentNotificationEntry>} entry
 * @param {number} [maxEntries]
 * @returns {RecentNotificationEntry[]}
 */
export function recordRecentNotification(list, entry, maxEntries = DEFAULT_MAX_RECENT) {
    if (!entry || !entry.appId)
        return list;

    const normalized = {
        appId: String(entry.appId).trim(),
        appName: String(entry.appName ?? '').trim(),
        title: String(entry.title ?? '').trim().slice(0, 120),
        body: String(entry.body ?? '').trim().slice(0, 160),
        seenAt: Number.isFinite(entry.seenAt) ? entry.seenAt : Date.now(),
    };

    const filtered = list.filter(item =>
        !(item.appId.toLowerCase() === normalized.appId.toLowerCase() &&
          item.title.toLowerCase() === normalized.title.toLowerCase()));

    return [normalized, ...filtered].slice(0, maxEntries);
}

/** @returns {RecentNotificationEntry[]} */
export function parseRecentNotifications(json) {
    if (typeof json !== 'string' || json.trim() === '')
        return [];

    try {
        const parsed = JSON.parse(json);
        if (!Array.isArray(parsed))
            return [];
        return parsed.filter(item =>
            item &&
            item.source !== 'desktop' &&
            typeof item.appId === 'string' &&
            item.appId.trim().length > 0);
    } catch {
        return [];
    }
}

/** @param {RecentNotificationEntry[]} list */
export function serializeRecentNotifications(list) {
    return JSON.stringify(list.slice(0, DEFAULT_MAX_RECENT));
}
