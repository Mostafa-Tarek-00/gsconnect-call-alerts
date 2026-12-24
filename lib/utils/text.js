/**
 * Shortens `text` to `maxLength` characters, ending with an ellipsis. Never
 * splits an emoji or another character that needs two UTF-16 units.
 *
 * @param {string} text
 * @param {number} maxLength
 * @returns {string}
 */
export function truncateText(text, maxLength) {
    const characters = [...String(text ?? '')];
    return characters.length > maxLength
        ? `${characters.slice(0, maxLength - 1).join('').trimEnd()}…`
        : characters.join('');
}
