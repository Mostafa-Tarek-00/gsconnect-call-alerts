import GLib from 'gi://GLib';

/** Standard locations checked first so a user-modified `PATH` cannot hijack audio tools. */
const TRUSTED_DIRECTORIES = Object.freeze(['/usr/bin', '/bin', '/usr/local/bin']);

/**
 * Finds an executable by name.
 *
 * @param {string} name - e.g. `pactl`
 * @returns {string|null} absolute path, or `null` when not installed
 */
export function locateBinary(name) {
    for (const directory of TRUSTED_DIRECTORIES) {
        const candidate = GLib.build_filenamev([directory, name]);
        if (GLib.file_test(candidate, GLib.FileTest.IS_EXECUTABLE))
            return candidate;
    }
    return GLib.find_program_in_path(name);
}
