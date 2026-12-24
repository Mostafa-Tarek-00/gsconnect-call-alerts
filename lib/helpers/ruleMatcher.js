import {AlertMatchField, AUTOMATION_APP_IDS, CallState, NOTIFICATION_ID_SEPARATOR} from '../constants.js';
import {_} from '../utils/i18n.js';
import {extractReplyContent} from './replyContent.js';
import {containsKeyword, normalizeForMatching} from './textMatcher.js';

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
 * @property {string} notificationId    stable id, equal for every update of the same notification
 * @property {number} receivedAtMs
 * @property {boolean} isRepeat         same text as before, sent again by the app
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

/**
 * Apps GSConnect treats as SMS: it puts the sender in `title` and the text in
 * `body` instead of sending `"<title>: <text>"`. Mirrors GSConnect's own list,
 * including its substring matching on the whole notification id. The value is
 * the name to display, because GSConnect drops the app name for these.
 */
const SMS_STYLE_APPS = Object.freeze({
    'com.android.messaging': null,
    'com.google.android.apps.messaging': null,
    'com.textra': 'Textra',
    'xyz.klinker.messenger': 'Pulse SMS',
    'com.calea.echo': 'Mood Messenger',
    'com.moez.QKSMS': 'QKSMS',
    'rpkandrodev.yaata': 'YAATA',
    'com.tencent.mm': 'WeChat',
    'com.viber.voip': 'Viber',
    'com.kakao.talk': 'KakaoTalk',
    'com.concentriclivers.mms.com.android.mms': null,
    'fr.slvn.mms': null,
    'com.promessage.message': null,
    'com.htc.sense.mms': null,
    'org.thoughtcrime.securesms': 'Signal',
    'com.samsung.android.messaging': null,
});
const SMS_ID_MARKER = 'sms';
const MISSED_CALL_ID_MARKER = 'MissedCall';
/** GSConnect joins the title and the text of a notification with this. */
const TITLE_SEPARATOR = ': ';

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
 * Chat apps also carry the two parts separately ({@link extractReplyContent});
 * for the rest, splitting at the first `": "` restores them in nearly all cases.
 * SMS and missed-call notifications already arrive with separate fields.
 *
 * @param {object} input
 * @param {string} input.packageName
 * @param {string} [input.notificationId]
 * @param {string} [input.title]
 * @param {string} [input.body]
 * @param {import('gi://GLib').default.Variant|null} [input.serialized]
 * @returns {{appName: string, title: string, body: string}}
 */
export function normalizePhoneNotification({
    packageName,
    notificationId = packageName,
    title = '',
    body = '',
    serialized = null,
}) {
    const rawTitle = String(title ?? '').trim();
    const rawBody = String(body ?? '').trim();
    const id = String(notificationId ?? '');

    if (id.includes(MISSED_CALL_ID_MARKER))
        return {appName: _('Missed call'), title: rawTitle, body: rawBody};

    const smsApp = Object.keys(SMS_STYLE_APPS).find(appId => id.includes(appId));
    if (smsApp || id.includes(SMS_ID_MARKER))
        return {appName: SMS_STYLE_APPS[smsApp] ?? _('Messages'), title: rawTitle, body: rawBody};

    const original = extractReplyContent(serialized);
    if (original) {
        return {
            appName: rawTitle || packageName,
            title: original.title.trim(),
            body: original.text.trim(),
        };
    }

    const separatorIndex = rawBody.indexOf(TITLE_SEPARATOR);
    if (separatorIndex > 0) {
        return {
            appName: rawTitle || packageName,
            title: rawBody.slice(0, separatorIndex).trim() || rawTitle,
            body: rawBody.slice(separatorIndex + TITLE_SEPARATOR.length).trim(),
        };
    }

    return {appName: rawTitle || packageName, title: rawTitle, body: rawBody};
}

/**
 * Automation apps repeat the same text for every new event, unlike chat apps,
 * which re-post unchanged conversations while syncing.
 *
 * @param {string} appId package name, or part of one
 * @returns {boolean}
 */
export function isAutomationApp(appId) {
    const filter = String(appId ?? '').trim().toLowerCase();
    return Boolean(filter) && AUTOMATION_APP_IDS.some(id => id.includes(filter) || filter.includes(id));
}

/**
 * Decides whether an unchanged notification that was sent again is a new event.
 *
 * @param {ObservedPhoneNotification} notification
 * @param {import('./alertRule.js').AlertRule|null} matchedRule
 * @returns {boolean}
 */
export function isNewEvent(notification, matchedRule) {
    if (!notification.isRepeat)
        return true;
    return matchedRule ? matchedRule.alertOnRepeat : isAutomationApp(notification.appId);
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

    const {wholeWords} = rule;
    const everything = selectSearchText(AlertMatchField.BOTH, notification);
    if (rule.excludeKeywords.some(keyword => containsKeyword(everything, keyword, {wholeWords})))
        return false;

    if (rule.includeKeywords.length === 0)
        return true;

    const searchText = selectSearchText(rule.matchField, notification);
    return rule.includeKeywords.some(keyword =>
        containsKeyword(searchText, keyword, {wholeWords}) ||
        (rule.matchField === AlertMatchField.TITLE && isTitleThatWasSplit(notification, keyword)));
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

/**
 * Compares what the user entered for an app with the app of a notification.
 *
 * A package name has to be complete, apart from a missing `com.` or similar at
 * the start: `com.whatsapp` must not include `com.whatsapp.w4b` (WhatsApp
 * Business). Without a dot the text is taken as part of the app's name.
 *
 * @param {string} filter
 * @param {{appId?: string, appName?: string}} notification
 * @returns {boolean}
 */
export function matchesAppFilter(filter, {appId = '', appName = ''}) {
    const wanted = String(filter ?? '').trim().toLowerCase();
    if (!wanted)
        return false;

    const id = String(appId ?? '').toLowerCase();
    const name = String(appName ?? '').toLowerCase();
    if (wanted.includes('.'))
        return id === wanted || id.endsWith(`.${wanted}`) || name === wanted;
    return id.includes(wanted) || name.includes(wanted);
}

/** An empty filter stands for every app. */
function matchesApp(ruleAppId, notification) {
    return !ruleAppId?.trim() || matchesAppFilter(ruleAppId, notification);
}

/** Finds `"Work: Team A"` in a notification that was split after `"Work"`. */
function isTitleThatWasSplit({title, body}, keyword) {
    const wanted = normalizeForMatching(keyword);
    return wanted.includes(TITLE_SEPARATOR) &&
        normalizeForMatching(`${title}${TITLE_SEPARATOR}${body}`).startsWith(`${wanted}${TITLE_SEPARATOR}`);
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
