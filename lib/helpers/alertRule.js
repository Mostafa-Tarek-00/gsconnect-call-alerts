import {
    ALERT_DISPLAY_STYLES,
    ALERT_MATCH_FIELDS,
    ALERT_SOUND_MODES,
    AlertDisplayStyle,
    AlertMatchField,
    AlertSoundMode,
    Volume,
} from '../constants.js';
import {_} from '../utils/i18n.js';
import {clamp} from '../utils/math.js';
import {isAutomationApp} from './ruleMatcher.js';
import {sanitizeHexColor} from './themeHelper.js';

export const RULES_BUNDLE_VERSION = 1;

/**
 * Pure schema, sanitization, keyword parsing, and JSON Export/Import helpers
 * for custom phone (GSConnect) notification alert rules.
 *
 * @typedef {object} AlertRule
 * @property {string} id
 * @property {boolean} enabled
 * @property {string} name
 * @property {string} appId            Android package name (e.g. com.whatsapp, com.arlosoft.macrodroid)
 * @property {string} matchField       {@link AlertMatchField}
 * @property {string[]} includeKeywords
 * @property {string[]} excludeKeywords
 * @property {boolean} wholeWords      keywords match complete words only ("Ali" but not "Khalid")
 * @property {string} displayStyle     {@link AlertDisplayStyle}
 * @property {string} iconPath         optional PNG/SVG logo path
 * @property {string} bgColor          optional `#rrggbb` override, or `""`
 * @property {string} accentColor      optional `#rrggbb` override, or `""`
 * @property {string} bgImage          optional background image path
 * @property {string} soundMode        {@link AlertSoundMode}
 * @property {number} repeatCount      1..10 (used when `soundMode === 'repeat'`)
 * @property {string} ringtoneFile     optional custom audio file path, or `""`
 * @property {number|null} volumePercent optional per-rule ring volume override (0..200), or `null` for global volume
 * @property {boolean} overrideQuietHours if `true`, still plays sound during Quiet Hours (emergency alerts)
 * @property {boolean} alertOnRepeat   also alert when the app sends the same text again
 * @property {number} autoDismissSec   0 = stay open until closed, 1..120 = auto-close seconds
 * @property {number} cooldownSec      0..300 anti-spam cooldown window
 */

/**
 * Splits a comma / Arabic-comma / newline-separated string into clean unique keywords.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function parseKeywordList(text) {
    if (typeof text !== 'string')
        return [];

    const seen = new Set();
    const result = [];
    for (const part of text.split(/[,،\n]+/)) {
        const cleaned = part.trim();
        if (!cleaned)
            continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key))
            continue;
        seen.add(key);
        result.push(cleaned);
    }
    return result;
}

/** @param {string[]} list */
export function formatKeywordList(list) {
    return Array.isArray(list) ? list.join(', ') : '';
}

/**
 * Creates a sanitized {@link AlertRule} with safe defaults.
 *
 * @param {Partial<AlertRule>} [input]
 * @returns {AlertRule}
 */
export function createAlertRule(input = {}) {
    const raw = input && typeof input === 'object' ? input : {};
    const id = typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `rule-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

    const includeKeywords = Array.isArray(raw.includeKeywords)
        ? parseKeywordList(raw.includeKeywords.join('\n'))
        : parseKeywordList(raw.includeKeywords ?? '');
    const appId = typeof raw.appId === 'string' ? raw.appId.trim() : '';
    const excludeKeywords = Array.isArray(raw.excludeKeywords)
        ? parseKeywordList(raw.excludeKeywords.join('\n'))
        : parseKeywordList(raw.excludeKeywords ?? '');

    return {
        id,
        enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : true,
        name: typeof raw.name === 'string' ? raw.name.trim() : '',
        appId,
        matchField: ALERT_MATCH_FIELDS.includes(raw.matchField) ? raw.matchField : AlertMatchField.BOTH,
        includeKeywords,
        excludeKeywords,
        wholeWords: raw.wholeWords !== false,
        displayStyle: ALERT_DISPLAY_STYLES.includes(raw.displayStyle)
            ? raw.displayStyle
            : AlertDisplayStyle.BANNER,
        iconPath: typeof raw.iconPath === 'string' ? raw.iconPath.trim() : '',
        bgColor: raw.bgColor ? sanitizeOptionalHex(raw.bgColor) : '',
        accentColor: raw.accentColor ? sanitizeOptionalHex(raw.accentColor) : '',
        bgImage: typeof raw.bgImage === 'string' ? raw.bgImage.trim() : '',
        soundMode: ALERT_SOUND_MODES.includes(raw.soundMode) ? raw.soundMode : AlertSoundMode.ONCE,
        repeatCount: Math.round(clamp(Number(raw.repeatCount ?? 3), 1, 10)),
        ringtoneFile: typeof raw.ringtoneFile === 'string' ? raw.ringtoneFile.trim() : '',
        volumePercent: sanitizeOptionalVolume(raw.volumePercent),
        overrideQuietHours: Boolean(raw.overrideQuietHours),
        alertOnRepeat: typeof raw.alertOnRepeat === 'boolean' ? raw.alertOnRepeat : isAutomationApp(appId),
        autoDismissSec: Math.round(clamp(Number(raw.autoDismissSec ?? 12), 0, 120)),
        cooldownSec: Math.round(clamp(Number(raw.cooldownSec ?? 5), 0, 300)),
    };
}

/** @returns {AlertRule[]} */
export function parseRulesJson(json) {
    if (typeof json !== 'string' || json.trim() === '')
        return [];

    try {
        const parsed = JSON.parse(json);
        if (!Array.isArray(parsed))
            return [];
        return restoreRules(parsed);
    } catch {
        return [];
    }
}

/** @param {AlertRule[]} rules */
export function serializeRulesJson(rules) {
    return JSON.stringify(rules.map(rule => createAlertRule(rule)));
}

/**
 * Produces a portable JSON backup bundle for Export / Import across machines.
 *
 * @param {AlertRule[]} rules
 * @returns {string}
 */
export function exportRulesBundle(rules) {
    return JSON.stringify({
        version: RULES_BUNDLE_VERSION,
        exportedAt: new Date().toISOString(),
        rules: rules.map(rule => createAlertRule(rule)),
    }, null, 2);
}

/**
 * Parses an exported JSON bundle (or raw rules array). Throws on invalid JSON.
 *
 * @param {string} json
 * @returns {AlertRule[]}
 */
export function importRulesBundle(json) {
    const parsed = JSON.parse(json);
    const list = Array.isArray(parsed) ? parsed : parsed?.rules;
    if (!Array.isArray(list))
        throw new Error('File does not contain a valid rules list');

    return restoreRules(list);
}

export function alertDisplayStyleLabel(style) {
    return style === AlertDisplayStyle.OVERLAY
        ? _('Overlay Window (Windowed / Maximize / Full Screen)')
        : _('Pinned Floating Banner (stays until closed)');
}

export function alertMatchFieldLabel(field) {
    switch (field) {
    case AlertMatchField.TITLE:
        return _('Title / Sender only (e.g. WhatsApp contact or MacroDroid title)');
    case AlertMatchField.BODY:
        return _('Message body only');
    default:
        return _('Title and message body');
    }
}

export function alertSoundModeLabel(mode) {
    switch (mode) {
    case AlertSoundMode.ONCE:
        return _('Play sound once');
    case AlertSoundMode.REPEAT:
        return _('Repeat sound N times');
    case AlertSoundMode.LOOP:
        return _('Loop sound until dismissed');
    case AlertSoundMode.SILENT:
        return _('Silent (visual alert only)');
    default:
        return mode;
    }
}

/**
 * Rules saved before `wholeWords` existed keep finding parts of words, so that
 * no alert somebody relies on stops working after an update.
 */
function restoreRules(list) {
    return list
        .filter(item => item && item.source !== 'desktop')
        .map(item => createAlertRule({wholeWords: false, ...item}));
}

function sanitizeOptionalHex(value) {
    const sentinel = '#000001';
    const checked = sanitizeHexColor(value, sentinel);
    return checked === sentinel && String(value).trim().toLowerCase() !== sentinel ? '' : checked;
}

function sanitizeOptionalVolume(value) {
    if (value === null || value === undefined || value === '')
        return null;
    const numeric = Number(value);
    if (!Number.isFinite(numeric))
        return null;
    return Math.round(clamp(numeric, Volume.MIN, Volume.MAX_BOOST));
}
