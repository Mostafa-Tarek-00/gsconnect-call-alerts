import {AlertMatchField, CallState, NOTIFICATION_ID_SEPARATOR} from '../constants.js';

/**
 * Pure matching engine for custom Phone (GSConnect) notification alert rules.
 *
 * Normalizes GSConnect's `"AppName"` / `"Sender: Message"` split so contact &
 * MacroDroid titles match accurately, and never intercepts active phone-call
 * notifications (`|ringing|` / `|talking|` / `com.android.incallui`).
 *
 * @typedef {object} ObservedPhoneNotification
 * @property {string|null} deviceId     GSConnect device id
 * @property {string} appId             Android package name (e.g. com.whatsapp)
 * @property {string} appName           human-readable Android app name
 * @property {string} title             sender / contact / notification heading
 * @property {string} body              message content
 * @property {string} notificationId
 */

const IGNORED_GSCONNECT_CATEGORIES = new Set([
    CallState.RINGING,
    'talking',
    'battery',
    'ping',
    'findmyphone',
]);

/** Internal call-UI packages mirrored by Android that should never trigger custom rules. */
const IGNORED_ANDROID_PACKAGES = new Set([
    'com.android.incallui',
    'com.samsung.android.incallui',
    'com.google.android.dialer',
]);

/** SMS packages for which GSConnect already puts sender in `title` and text in `body`. */
const SMS_PACKAGES = new Set([
    'com.google.android.apps.messaging',
    'com.android.messaging',
    'com.android.mms',
    'com.samsung.android.messaging',
    'com.textra',
    'org.thoughtcrime.securesms',
]);

/**
 * Extracts the Android package name from a GSConnect mirrored notification id:
 *   `<device_id>|<android_user_id>|<package_name>|<notif_id>|...`
 *
 * @param {unknown} notificationId
 * @returns {{deviceId: string, packageName: string}|null}
 */
export function extractAndroidPackage(notificationId) {
    if (typeof notificationId !== 'string')
        return null;

    const parts = notificationId.split(NOTIFICATION_ID_SEPARATOR);
    if (parts.length < 3)
        return null;

    const [deviceId, second, third] = parts;
    if (!deviceId || IGNORED_GSCONNECT_CATEGORIES.has(second.toLowerCase()))
        return null;

    let packageName = null;
    if (/^\d+$/.test(second) && third && third.includes('.'))
        packageName = third;
    else if (second.includes('.'))
        packageName = second;

    if (!packageName || IGNORED_ANDROID_PACKAGES.has(packageName.toLowerCase()))
        return null;

    return {deviceId, packageName};
}

/**
 * Normalizes a GSConnect mirrored Android notification into `{appName, title, body}`.
 *
 * For standard Android apps (WhatsApp, MacroDroid, Email, Telegram, ...),
 * GSConnect sets GTK `title = appName` and `body = "<AndroidTitle>: <AndroidText>"`.
 * Splitting the first `": "` restores the real contact/heading into `title`.
 * For SMS apps, GSConnect already puts sender in `title` and message in `body`.
 *
 * @param {{packageName: string, title?: string, body?: string}} input
 * @returns {{appName: string, title: string, body: string}}
 */
export function normalizePhoneNotification({packageName, title = '', body = ''}) {
    const rawTitle = String(title ?? '').trim();
    const rawBody = String(body ?? '').trim();
    const pkg = String(packageName ?? '').toLowerCase();

    if (SMS_PACKAGES.has(pkg) || pkg.includes('sms')) {
        return {
            appName: 'Messages',
            title: rawTitle,
            body: rawBody,
        };
    }

    const separatorIndex = rawBody.indexOf(': ');
    if (separatorIndex > 0) {
        const heading = rawBody.slice(0, separatorIndex).trim();
        const message = rawBody.slice(separatorIndex + 2).trim();
        return {
            appName: rawTitle || packageName,
            title: heading || rawTitle,
            body: message,
        };
    }

    return {
        appName: rawTitle || packageName,
        title: rawTitle,
        body: rawBody,
    };
}

/**
 * Returns `true` when `rule` has at least an `appId` or one `includeKeyword`.
 * Prevents accidental wildcard rules that would fire on every phone notification.
 *
 * @param {import('./alertRule.js').AlertRule} rule
 * @returns {boolean}
 */
export function hasRuleFilter(rule) {
    return Boolean(rule?.appId?.trim()) ||
        (Array.isArray(rule?.includeKeywords) && rule.includeKeywords.length > 0);
}

/**
 * Evaluates whether `notification` satisfies `rule`.
 *
 * @param {import('./alertRule.js').AlertRule} rule
 * @param {ObservedPhoneNotification} notification
 * @returns {boolean}
 */
export function matchesAlertRule(rule, notification) {
    if (!rule?.enabled || !notification || !hasRuleFilter(rule))
        return false;

    if (!matchesApp(rule.appId, notification))
        return false;

    const fullText = `${notification.title ?? ''} ${notification.body ?? ''}`.toLowerCase();
    if (rule.excludeKeywords.some(keyword => fullText.includes(keyword.toLowerCase())))
        return false;

    if (rule.includeKeywords.length === 0)
        return true;

    const searchHaystack = selectSearchText(rule.matchField, notification).toLowerCase();
    return rule.includeKeywords.some(keyword => searchHaystack.includes(keyword.toLowerCase()));
}

/**
 * Returns the first enabled rule matching `notification`, or `null`.
 *
 * @param {import('./alertRule.js').AlertRule[]} rules
 * @param {ObservedPhoneNotification} notification
 * @returns {import('./alertRule.js').AlertRule|null}
 */
export function findMatchingRule(rules, notification) {
    for (const rule of rules) {
        if (matchesAlertRule(rule, notification))
            return rule;
    }
    return null;
}

function matchesApp(ruleAppId, notification) {
    const filter = (ruleAppId ?? '').trim().toLowerCase();
    if (!filter)
        return true;

    const appId = (notification.appId ?? '').toLowerCase();
    const appName = (notification.appName ?? '').toLowerCase();
    return appId === filter ||
        appId.includes(filter) ||
        appName === filter ||
        appName.includes(filter);
}

function selectSearchText(matchField, notification) {
    switch (matchField) {
    case AlertMatchField.TITLE:
        return notification.title ?? '';
    case AlertMatchField.BODY:
        return notification.body ?? '';
    default:
        return `${notification.title ?? ''} ${notification.body ?? ''}`;
    }
}
