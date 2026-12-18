let translate = text => text;

/**
 * Injects the gettext function of the running extension/prefs instance so that
 * shared modules (which cannot import Shell- or prefs-specific gettext) can
 * translate strings. Call with no argument to reset.
 *
 * @param {(text: string) => string} [gettextFn]
 */
export function setTranslator(gettextFn = text => text) {
    translate = gettextFn;
}

/** Translates `text` with the injected gettext function. */
export const _ = text => translate(text);

/**
 * Minimal `%s` formatter for translatable templates.
 *
 * @param {string} template - e.g. "Ring mode: %s"
 * @param {...(string|number)} values
 * @returns {string}
 */
export function format(template, ...values) {
    let index = 0;
    return template.replace(/%s/g, () => String(values[index++] ?? ''));
}
