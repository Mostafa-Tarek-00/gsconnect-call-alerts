import {MessageHistoryDefaults, MessageHistoryMode} from '../constants.js';
import {
    applyRetentionLimit,
    buildUtf8Csv,
    cleanText,
    formatHistoryTimestamp,
    toEpochMs,
} from './historyCommon.js';

/**
 * Pure phone message / notification history data model, capture filter,
 * retention, search, statistics, JSON persistence, and RFC 4180 CSV export.
 *
 * @typedef {object} MessageHistoryEntry
 * @property {string} id
 * @property {string|null} deviceId
 * @property {string} deviceName
 * @property {string} appId          Android package name (e.g. com.whatsapp)
 * @property {string} appName        human-readable Android app name
 * @property {string} title          sender / contact / heading
 * @property {string} body           message content
 * @property {string|null} matchedRuleName name of matched custom alert rule, if any
 * @property {number} receivedAtMs   epoch ms when received via GSConnect
 */

/**
 * Normalizes raw input into a frozen {@link MessageHistoryEntry}.
 *
 * @param {Partial<MessageHistoryEntry>} raw
 * @returns {MessageHistoryEntry}
 */
export function createMessageEntry(raw = {}) {
    const receivedAtMs = toEpochMs(raw.receivedAtMs, Date.now());
    const appId = cleanText(raw.appId) || 'unknown';
    return Object.freeze({
        id: cleanText(raw.id) || `msg-${receivedAtMs}-${Math.floor(Math.random() * 1e6)}`,
        deviceId: cleanText(raw.deviceId) || null,
        deviceName: cleanText(raw.deviceName),
        appId,
        appName: cleanText(raw.appName) || appId,
        title: cleanText(raw.title),
        body: cleanText(raw.body),
        matchedRuleName: cleanText(raw.matchedRuleName) || null,
        receivedAtMs,
    });
}

/**
 * Parses the GSettings JSON array of selected Android package IDs for
 * `message-history-mode === "selected_apps"`.
 *
 * @param {string} json
 * @returns {string[]}
 */
export function parseSelectedAppsJson(json) {
    if (!json || !json.trim())
        return [];
    try {
        const parsed = JSON.parse(json);
        if (!Array.isArray(parsed))
            return [];
        return normalizeAppIdList(parsed);
    } catch {
        return [];
    }
}

/**
 * Deduplicates and normalizes a list of Android package IDs.
 *
 * @param {string[]} list
 * @returns {string[]}
 */
export function normalizeAppIdList(list) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
        const clean = cleanText(raw).toLowerCase();
        if (!clean || seen.has(clean))
            continue;
        seen.add(clean);
        out.push(clean);
    }
    return out;
}

/**
 * Determines whether an observed phone notification should be saved to message
 * history under the user's capture settings.
 *
 * @param {object} config
 * @param {boolean} config.enabled
 * @param {string} config.mode           one of {@link MessageHistoryMode}
 * @param {string[]} config.selectedApps normalized Android package IDs
 * @param {{appId?: string, appName?: string}} notification
 * @param {object|null} matchedRule
 * @returns {boolean}
 */
export function shouldRecordMessage(config, notification, matchedRule = null) {
    if (!config?.enabled || !notification)
        return false;

    switch (config.mode) {
    case MessageHistoryMode.ALL_PHONE:
        return true;
    case MessageHistoryMode.SELECTED_APPS: {
        const apps = normalizeAppIdList(config.selectedApps);
        if (apps.length === 0)
            return false;
        const appId = cleanText(notification.appId).toLowerCase();
        const appName = cleanText(notification.appName).toLowerCase();
        return apps.some(filter => appId === filter || appId.includes(filter) || appName === filter);
    }
    case MessageHistoryMode.MATCHED_RULES:
    default:
        return matchedRule !== null && matchedRule !== undefined;
    }
}

/**
 * Prepends a new message entry (newest first) and applies retention trimming.
 *
 * @param {MessageHistoryEntry[]} entries
 * @param {Partial<MessageHistoryEntry>} rawEntry
 * @param {{unlimited?: boolean, limit?: number}} [policy]
 * @returns {MessageHistoryEntry[]}
 */
export function appendMessageEntry(entries, rawEntry, policy = {}) {
    const entry = createMessageEntry(rawEntry);
    const list = Array.isArray(entries) ? entries.filter(item => item.id !== entry.id) : [];
    return applyRetentionLimit([entry, ...list], policy);
}

export function applyMessageRetention(entries, policy = {}) {
    return applyRetentionLimit(entries, policy);
}

export function removeMessageEntry(entries, id) {
    if (!Array.isArray(entries))
        return [];
    return entries.filter(entry => entry.id !== id);
}

/**
 * Filters saved messages by app package (`'all'` or package id) and free-text query.
 *
 * @param {MessageHistoryEntry[]} entries
 * @param {{query?: string, appId?: string}} [filters]
 * @returns {MessageHistoryEntry[]}
 */
export function filterMessageEntries(entries, {query = '', appId = 'all'} = {}) {
    if (!Array.isArray(entries))
        return [];

    const needle = cleanText(query).toLowerCase();
    const wantApp = appId && appId !== 'all' ? appId.toLowerCase() : null;

    return entries.filter(entry => {
        if (wantApp && entry.appId.toLowerCase() !== wantApp)
            return false;
        if (!needle)
            return true;
        const haystack = `${entry.appName} ${entry.appId} ${entry.title} ${entry.body} ${entry.matchedRuleName ?? ''}`
            .toLowerCase();
        return haystack.includes(needle);
    });
}

/**
 * Returns distinct `{appId, appName}` options present in `entries` for filter dropdowns.
 *
 * @param {MessageHistoryEntry[]} entries
 * @returns {{appId: string, appName: string}[]}
 */
export function listDistinctMessageApps(entries) {
    const seen = new Map();
    for (const entry of Array.isArray(entries) ? entries : []) {
        const key = entry.appId.toLowerCase();
        if (!seen.has(key))
            seen.set(key, {appId: entry.appId, appName: entry.appName || entry.appId});
    }
    return [...seen.values()].sort((a, b) => a.appName.localeCompare(b.appName));
}

/**
 * Computes summary counters for the message history header.
 *
 * @param {MessageHistoryEntry[]} entries
 * @returns {{total: number, uniqueApps: number, ruleMatched: number}}
 */
export function computeMessageStats(entries) {
    const apps = new Set();
    let ruleMatched = 0;
    const list = Array.isArray(entries) ? entries : [];
    for (const entry of list) {
        apps.add(entry.appId.toLowerCase());
        if (entry.matchedRuleName)
            ruleMatched++;
    }
    return {total: list.length, uniqueApps: apps.size, ruleMatched};
}

export function serializeMessageFile(entries) {
    return JSON.stringify({
        version: MessageHistoryDefaults.VERSION,
        exportedAt: new Date().toISOString(),
        entries: Array.isArray(entries) ? entries : [],
    }, null, 2);
}

export function parseMessageFile(text) {
    if (!text || !text.trim())
        return [];
    try {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : parsed?.entries;
        if (!Array.isArray(list))
            return [];
        return list.map(createMessageEntry);
    } catch {
        return [];
    }
}

export function exportMessageCsv(entries) {
    const headers = ['DateTime', 'App', 'PackageId', 'Title', 'Body', 'MatchedRule', 'Device'];
    const rows = (Array.isArray(entries) ? entries : []).map(entry => [
        formatHistoryTimestamp(entry.receivedAtMs),
        entry.appName,
        entry.appId,
        entry.title,
        entry.body,
        entry.matchedRuleName ?? '',
        entry.deviceName,
    ]);
    return buildUtf8Csv(headers, rows);
}
