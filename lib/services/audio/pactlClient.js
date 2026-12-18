import {parseDefaultSinkName, parseSinks} from '../../helpers/pactlParser.js';
import {runCommand} from '../../utils/subprocess.js';

/**
 * Async facade over the `pactl` binary. Every method resolves (never rejects);
 * failures show up as empty results or `false`.
 */
export class PactlClient {
    #binaryPath;

    /** @param {string|null} binaryPath - `null` makes every call a harmless no-op */
    constructor(binaryPath) {
        this.#binaryPath = binaryPath;
    }

    get isAvailable() {
        return this.#binaryPath !== null;
    }

    /** @returns {Promise<import('../../helpers/pactlParser.js').Sink[]>} */
    async listSinks() {
        const result = await this.#run(['list', 'sinks']);
        return result.ok ? parseSinks(result.stdout) : [];
    }

    /** @returns {Promise<string|null>} */
    async getDefaultSinkName() {
        const result = await this.#run(['get-default-sink']);
        return result.ok ? parseDefaultSinkName(result.stdout) : null;
    }

    /** @returns {Promise<import('../../helpers/pactlParser.js').Sink|null>} */
    async findSink(sinkName) {
        const sinks = await this.listSinks();
        return sinks.find(sink => sink.name === sinkName) ?? null;
    }

    setSinkVolume(sinkName, percent) {
        return this.#succeeded(['set-sink-volume', sinkName, `${Math.round(percent)}%`]);
    }

    setSinkMute(sinkName, muted) {
        return this.#succeeded(['set-sink-mute', sinkName, muted ? '1' : '0']);
    }

    setSinkPort(sinkName, portName) {
        return this.#succeeded(['set-sink-port', sinkName, portName]);
    }

    async #succeeded(args) {
        return (await this.#run(args)).ok;
    }

    async #run(args) {
        if (!this.#binaryPath)
            return {ok: false, stdout: '', stderr: ''};
        return runCommand([this.#binaryPath, ...args]);
    }
}
