import Gio from 'gi://Gio';

import {PlayerKind} from '../../constants.js';
import {subprocessWait} from '../../utils/gioAsync.js';
import {logger} from '../../utils/logger.js';

/** Makes `pw-play` stop when its output disappears instead of moving elsewhere. */
const PIPEWIRE_STREAM_PROPS = '{ node.dont-reconnect = true, node.dont-fallback = true }';
const SILENT_FLAGS = Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;

/**
 * Plays the ringtone once through `pw-play` (preferred) or `paplay`, targeting
 * a specific sink. Tracks child processes so they can all be killed instantly.
 */
export class RingtonePlayer {
    #player;
    #running = new Set();

    /** @param {{kind: string, path: string}|null} player */
    constructor(player) {
        this.#player = player;
    }

    /**
     * @param {object} options
     * @param {string|null} options.sinkName `null` plays on the server default
     * @param {string} options.file
     * @returns {Promise<boolean>} `true` when the sound played to the end
     */
    async playOnce({sinkName, file}) {
        if (!this.#player)
            return false;

        let process;
        try {
            process = this.#spawn(sinkName, file);
        } catch (error) {
            logger.warn('Could not start the ringtone player', error);
            return false;
        }

        this.#running.add(process);
        try {
            await subprocessWait(process);
            return process.get_if_exited() && process.get_exit_status() === 0;
        } catch (error) {
            logger.debug(`Waiting for player failed: ${error.message}`);
            return false;
        } finally {
            this.#running.delete(process);
        }
    }

    /** Terminates every running player immediately (used on stop and disable). */
    killAll() {
        this.#running.forEach(process => process.force_exit());
    }

    #spawn(sinkName, file) {
        const launcher = new Gio.SubprocessLauncher({flags: SILENT_FLAGS});
        if (sinkName && this.#player.kind === PlayerKind.PW_PLAY)
            launcher.setenv('PIPEWIRE_PROPS', PIPEWIRE_STREAM_PROPS, true);
        return launcher.spawnv(this.#buildArgv(sinkName, file));
    }

    #buildArgv(sinkName, file) {
        const {kind, path} = this.#player;
        const targetFlag = kind === PlayerKind.PW_PLAY ? '--target' : '--device';
        return [path, ...(sinkName ? [`${targetFlag}=${sinkName}`] : []), file];
    }
}
