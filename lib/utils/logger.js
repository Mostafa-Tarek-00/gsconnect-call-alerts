import {EXTENSION_NAME} from '../constants.js';

let debugEnabled = false;

const format = (message, error) => {
    const suffix = error ? `: ${error.message ?? error}` : '';
    return `[${EXTENSION_NAME}] ${message}${suffix}`;
};

/** Thin wrapper over `console` that adds a prefix and a runtime debug switch. */
export const logger = Object.freeze({
    setDebug(enabled) {
        debugEnabled = Boolean(enabled);
    },
    debug(message) {
        if (debugEnabled)
            console.log(format(message));
    },
    info(message) {
        console.log(format(message));
    },
    warn(message, error = null) {
        console.warn(format(message, error));
    },
    error(message, error = null) {
        console.error(format(message, error));
        if (error?.stack)
            console.error(error.stack);
    },
});
