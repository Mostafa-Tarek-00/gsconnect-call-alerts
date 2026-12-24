import {_, format} from '../utils/i18n.js';

/** Keeps a key combination readable inside right-to-left text. */
const LEFT_TO_RIGHT_ISOLATE = '\u2066';
const END_OF_ISOLATE = '\u2069';

/**
 * Turns a GSettings accelerator into the text on the keys: `<Super><Alt>c`
 * becomes `Super+Alt+C`.
 *
 * @param {string} accelerator
 * @returns {string} empty when no shortcut is set
 */
export function formatAccelerator(accelerator) {
    if (!accelerator)
        return '';
    const modifiers = [...accelerator.matchAll(/<([^>]+)>/g)].map(([, name]) =>
        name === 'Control' || name === 'Primary' ? 'Ctrl' : name);
    const key = accelerator.replace(/<[^>]+>/g, '');
    return [...modifiers, key.length === 1 ? key.toUpperCase() : key].join('+');
}

/**
 * Tells how to use the call window without a mouse.
 *
 * @param {{close?: string, mute?: string}} accelerators
 * @returns {string}
 */
export function formatShortcutHint({close = '', mute = ''}) {
    const parts = [];
    if (close) {
        // Translators: %s is a key combination. Put it last in right-to-left
        // languages, because the first word sets the direction of the line.
        parts.push(format(_('%s: close'), isolate(formatAccelerator(close))));
    }
    if (mute)
        parts.push(format(_('%s: mute or unmute'), isolate(formatAccelerator(mute))));
    return parts.length > 0
        ? parts.join('   •   ')
        : _('After clicking this window: Esc closes it, F11 toggles full screen');
}

function isolate(text) {
    return `${LEFT_TO_RIGHT_ISOLATE}${text}${END_OF_ISOLATE}`;
}
