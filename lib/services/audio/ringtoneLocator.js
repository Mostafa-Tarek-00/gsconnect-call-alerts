import GLib from 'gi://GLib';

import {DEFAULT_RINGTONE_NAME} from '../../constants.js';

const SOUND_THEMES = Object.freeze(['freedesktop', 'ubuntu', 'Yaru', 'gnome']);
const SOUND_EXTENSIONS = Object.freeze(['oga', 'ogg', 'wav']);

/**
 * Locates the ringtone to play.
 *
 * @param {string} [customPath] user-selected file; ignored when it does not exist
 * @returns {string|null} absolute path, or `null` when nothing usable exists
 */
export function resolveRingtonePath(customPath = '') {
    if (customPath && isReadableFile(customPath))
        return customPath;
    return findSystemRingtone();
}

/**
 * Searches every XDG data directory for the standard "phone-incoming-call"
 * sound so no distro-specific path is hardcoded.
 */
export function findSystemRingtone() {
    const dataDirs = [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()];
    for (const dataDir of dataDirs) {
        for (const theme of SOUND_THEMES) {
            for (const extension of SOUND_EXTENSIONS) {
                const candidate = GLib.build_filenamev([
                    dataDir, 'sounds', theme, 'stereo', `${DEFAULT_RINGTONE_NAME}.${extension}`,
                ]);
                if (isReadableFile(candidate))
                    return candidate;
            }
        }
    }
    return null;
}

function isReadableFile(path) {
    return GLib.file_test(path, GLib.FileTest.IS_REGULAR);
}
