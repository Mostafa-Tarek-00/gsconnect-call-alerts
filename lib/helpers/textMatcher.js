/**
 * Compares keywords with notification texts the way a person would: letter
 * case, accents, Arabic vowel marks and spelling variants do not matter.
 */

/** Latin accents, Hebrew points, Arabic vowel marks and the hamza of أ إ آ ؤ ئ. */
const DIACRITICS = /[\u0300-\u036f\u0591-\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/g;
/** Tatweel, zero-width characters and the direction marks many apps put around names. */
const INVISIBLE = /[\u0640\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const LETTER_VARIANTS = Object.freeze({
    'ٱ': 'ا', 'ى': 'ي', 'ی': 'ي', 'ة': 'ه', 'ک': 'ك',
});
const LETTER_VARIANT = new RegExp(`[${Object.keys(LETTER_VARIANTS).join('')}]`, 'g');
const EASTERN_DIGIT = /[\u0660-\u0669\u06f0-\u06f9]/g;

const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;
/** Scripts written without spaces, where the end of a word cannot be recognised. */
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const ARABIC_LETTER = /\p{Script=Arabic}/u;
/** "and / so", "with / like / to" and "the" are written attached to the next word. */
const ARABIC_PREFIX = /(?<![\p{L}\p{M}\p{N}])[وف]?(?:[بك]?ال|لل|[بكل])?$/u;

/**
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeForMatching(text) {
    return String(text ?? '')
        .normalize('NFKD')
        .replace(DIACRITICS, '')
        .replace(INVISIBLE, '')
        .replace(LETTER_VARIANT, letter => LETTER_VARIANTS[letter])
        .replace(EASTERN_DIGIT, digit => String(digit.charCodeAt(0) & 0xf))
        .normalize('NFC')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * @param {string} text
 * @param {string} keyword
 * @param {{wholeWords?: boolean}} [options] `wholeWords`: "Ali" does not match "Khalid"
 * @returns {boolean}
 */
export function containsKeyword(text, keyword, {wholeWords = true} = {}) {
    const haystack = normalizeForMatching(text);
    const needle = normalizeForMatching(keyword);
    if (!needle)
        return false;
    if (!wholeWords)
        return haystack.includes(needle);

    for (let start = haystack.indexOf(needle); start >= 0; start = haystack.indexOf(needle, start + 1)) {
        if (startsWord(haystack, start) && endsWord(haystack, start + needle.length))
            return true;
    }
    return false;
}

function startsWord(text, index) {
    if (!isInsideWord(text, index))
        return true;
    return ARABIC_LETTER.test(text[index]) && ARABIC_PREFIX.test(text.slice(0, index));
}

function endsWord(text, index) {
    return !isInsideWord(text, index);
}

/** `true` when the characters on both sides of `index` belong to the same word. */
function isInsideWord(text, index) {
    return isWordCharacter(text[index - 1]) && isWordCharacter(text[index]);
}

function isWordCharacter(character) {
    return character !== undefined && WORD_CHARACTER.test(character) && !UNSPACED_SCRIPT.test(character);
}
