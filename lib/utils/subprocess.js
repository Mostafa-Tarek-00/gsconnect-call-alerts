import Gio from 'gi://Gio';

import {subprocessCommunicateUtf8} from './gioAsync.js';
import {logger} from './logger.js';

/**
 * Runs a command to completion without blocking the main loop.
 * Never throws: spawn failures and cancellation are reported in the result.
 *
 * `LC_ALL=C` is forced so tool output is locale-independent and parseable.
 *
 * @param {string[]} argv
 * @param {object} [options]
 * @param {Gio.Cancellable|null} [options.cancellable]
 * @returns {Promise<{ok: boolean, stdout: string, stderr: string}>}
 */
export async function runCommand(argv, {cancellable = null} = {}) {
    let process = null;
    try {
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
        });
        launcher.setenv('LC_ALL', 'C', true);
        process = launcher.spawnv(argv);

        const [stdout, stderr] = await subprocessCommunicateUtf8(process, null, cancellable);
        return {ok: process.get_successful(), stdout: stdout ?? '', stderr: stderr ?? ''};
    } catch (error) {
        process?.force_exit();
        if (!cancellable?.is_cancelled())
            logger.debug(`Command failed (${argv[0]}): ${error.message}`);
        return {ok: false, stdout: '', stderr: ''};
    }
}
