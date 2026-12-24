const DEFAULT_MAX_RECENT = 25;

/**
 * Remembers which phone apps recently sent a notification so Preferences can
 * offer "Pick from Recent Phone Notifications". Only the identity of the app is
 * kept: titles and message text never reach GSettings.
 *
 * @typedef {object} RecentAppEntry
 * @property {string} appId
 * @property {string} appName
 */

/**
 * Adds the app of a notification. Returns the very same `list` when the app is
 * already known, so callers can skip the GSettings write.
 *
 * @param {RecentAppEntry[]} list
 * @param {Partial<RecentAppEntry>} app
 * @param {number} [maxEntries]
 * @returns {RecentAppEntry[]}
 */
export function recordRecentApp(list, app, maxEntries = DEFAULT_MAX_RECENT) {
    const entry = toRecentApp(app);
    if (!entry)
        return list;

    const isKnown = list.some(item =>
        item.appId.toLowerCase() === entry.appId.toLowerCase() && item.appName === entry.appName);
    if (isKnown)
        return list;

    const others = list.filter(item => item.appId.toLowerCase() !== entry.appId.toLowerCase());
    return [entry, ...others].slice(0, maxEntries);
}

/**
 * Reads the cache. Entries written by older versions (one per message, with
 * title and body) are reduced to one entry per app.
 *
 * @param {string} json
 * @returns {RecentAppEntry[]}
 */
export function parseRecentApps(json) {
    try {
        const parsed = JSON.parse(json || '[]');
        if (!Array.isArray(parsed))
            return [];

        const byId = new Map();
        for (const item of parsed) {
            const entry = item?.source === 'desktop' ? null : toRecentApp(item);
            if (entry && !byId.has(entry.appId.toLowerCase()))
                byId.set(entry.appId.toLowerCase(), entry);
        }
        return [...byId.values()].slice(0, DEFAULT_MAX_RECENT);
    } catch {
        return [];
    }
}

/** @param {RecentAppEntry[]} list */
export function serializeRecentApps(list) {
    return JSON.stringify(list.map(toRecentApp).filter(Boolean));
}

function toRecentApp(raw) {
    const appId = typeof raw?.appId === 'string' ? raw.appId.trim() : '';
    if (!appId)
        return null;
    return {appId, appName: typeof raw.appName === 'string' ? raw.appName.trim() : ''};
}
