import GLib from 'gi://GLib';

import {BackgroundSize, OverlayTheme} from '../constants.js';
import {N_} from '../utils/i18n.js';
import {clamp} from '../utils/math.js';

/**
 * Pure appearance/theme helpers for the call overlay.
 * Validates hex colors, computes WCAG contrast so light custom themes stay
 * readable, and safely encodes custom background image paths to `file://` URIs.
 */

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export const THEME_PRESETS = Object.freeze([
    Object.freeze({id: 'crimson', label: N_('Crimson Night'), bgColor: '#18090c', accentColor: '#ff6b7c'}),
    Object.freeze({id: 'midnight', label: N_('Midnight Blue'), bgColor: '#0b1324', accentColor: '#64b5f6'}),
    Object.freeze({id: 'emerald', label: N_('Emerald Slate'), bgColor: '#091a14', accentColor: '#4dd0a1'}),
    Object.freeze({id: 'obsidian', label: N_('Obsidian Purple'), bgColor: '#140d21', accentColor: '#b388ff'}),
    Object.freeze({id: 'charcoal', label: N_('Pure Charcoal'), bgColor: '#121316', accentColor: '#f5c211'}),
]);

/**
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string} normalized lowercase `#rrggbb`
 */
export function sanitizeHexColor(value, fallback) {
    if (typeof value === 'string' && HEX_COLOR_PATTERN.test(value.trim()))
        return value.trim().toLowerCase();
    return fallback.toLowerCase();
}

/**
 * @param {string} hex - `#rrggbb`
 * @returns {{r: number, g: number, b: number}}
 */
export function parseHexColor(hex) {
    const clean = sanitizeHexColor(hex, OverlayTheme.DEFAULT_BG_COLOR);
    return {
        r: Number.parseInt(clean.slice(1, 3), 16),
        g: Number.parseInt(clean.slice(3, 5), 16),
        b: Number.parseInt(clean.slice(5, 7), 16),
    };
}

/**
 * @param {string} hex
 * @param {number} alpha - 0..1
 * @returns {string} CSS `rgba(r, g, b, a)`
 */
export function hexToRgba(hex, alpha) {
    const {r, g, b} = parseHexColor(hex);
    const a = Number(clamp(alpha, 0, 1).toFixed(2));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Returns `true` when `hex` is bright enough to need dark text for contrast.
 *
 * @param {string} hex
 * @returns {boolean}
 */
export function isLightColor(hex) {
    const {r, g, b} = parseHexColor(hex);
    // W3C perceived brightness formula (0..255).
    const brightness = (r * 299 + g * 587 + b * 114) / 1000;
    return brightness >= 155;
}

/**
 * Finds the preset matching `(bgColor, accentColor)`, or `null` if custom.
 *
 * @param {string} bgColor
 * @param {string} accentColor
 * @returns {string|null}
 */
export function matchPresetId(bgColor, accentColor) {
    const bg = sanitizeHexColor(bgColor, OverlayTheme.DEFAULT_BG_COLOR);
    const accent = sanitizeHexColor(accentColor, OverlayTheme.DEFAULT_ACCENT_COLOR);
    const match = THEME_PRESETS.find(preset => preset.bgColor === bg && preset.accentColor === accent);
    return match ? match.id : null;
}

/**
 * Converts a local image path into a safe `file://` URI if it exists on disk.
 *
 * @param {string} imagePath
 * @param {(path: string) => boolean} [existsFn]
 * @returns {string|null}
 */
export function resolveBackgroundImageUri(
    imagePath,
    existsFn = path => GLib.file_test(path, GLib.FileTest.IS_REGULAR)
) {
    if (typeof imagePath !== 'string' || imagePath.trim() === '')
        return null;

    const trimmed = imagePath.trim();
    if (!GLib.path_is_absolute(trimmed) || !existsFn(trimmed))
        return null;

    try {
        return GLib.filename_to_uri(trimmed, null);
    } catch {
        return null;
    }
}

/**
 * Generates safe inline St CSS strings for the call overlay from theme config.
 *
 * @param {object} theme
 * @param {string} theme.bgColor
 * @param {string} theme.accentColor
 * @param {string} theme.bgImage
 * @param {number} theme.dimOpacity   0..95
 * @param {string} theme.bgSize       `cover` | `contain`
 * @param {(path: string) => boolean} [existsFn]
 * @returns {{
 *   cardStyle: string,
 *   scrimStyle: string,
 *   badgeStyle: string,
 *   badgeIconStyle: string,
 *   deviceTitleStyle: string,
 *   callerStyle: string,
 *   detailsStyle: string,
 *   hintStyle: string,
 *   hasImage: boolean,
 *   lightSurface: boolean,
 * }}
 */
export function buildOverlayStyles(theme, existsFn) {
    const bgColor = sanitizeHexColor(theme.bgColor, OverlayTheme.DEFAULT_BG_COLOR);
    const accentColor = sanitizeHexColor(theme.accentColor, OverlayTheme.DEFAULT_ACCENT_COLOR);
    const dimPercent = clamp(theme.dimOpacity, OverlayTheme.MIN_DIM_OPACITY, OverlayTheme.MAX_DIM_OPACITY);
    const bgSize = theme.bgSize === BackgroundSize.CONTAIN ? BackgroundSize.CONTAIN : BackgroundSize.COVER;
    const imageUri = resolveBackgroundImageUri(theme.bgImage, existsFn);
    const hasImage = imageUri !== null;

    // A dimmed photo always uses high-contrast light text; solid colors adapt automatically.
    const lightSurface = !hasImage && isLightColor(bgColor);

    const cardParts = [`background-color: ${bgColor};`];
    if (hasImage) {
        cardParts.push(
            `background-image: url("${imageUri}");`,
            `background-size: ${bgSize};`,
            'background-position: center;',
            'background-repeat: no-repeat;'
        );
    }
    cardParts.push(`border-color: ${hexToRgba(accentColor, 0.42)};`);

    const scrimAlpha = hasImage ? dimPercent / 100 : 0;
    const scrimStyle = hasImage
        ? `background-color: rgba(0, 0, 0, ${scrimAlpha.toFixed(2)});`
        : 'background-color: transparent;';

    return {
        cardStyle: cardParts.join(' '),
        scrimStyle,
        badgeStyle: `background-color: ${hexToRgba(accentColor, 0.2)}; border-color: ${hexToRgba(accentColor, 0.72)};`,
        badgeIconStyle: `color: ${accentColor};`,
        deviceTitleStyle: `color: ${accentColor};`,
        callerStyle: `color: ${lightSurface ? '#111111' : '#ffffff'};`,
        detailsStyle: `color: ${lightSurface ? '#3d3d3d' : '#e2dcde'};`,
        hintStyle: `color: ${lightSurface ? 'rgba(0, 0, 0, 0.7)' : 'rgba(255, 255, 255, 0.7)'};`,
        hasImage,
        lightSurface,
    };
}
