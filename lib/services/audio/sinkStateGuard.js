import {NO_PORT, RESTORE_SNAPSHOT_VERSION, Timing} from '../../constants.js';
import {logger} from '../../utils/logger.js';
import {SerialQueue} from '../../utils/serialQueue.js';
import {delay} from '../../utils/timers.js';

/**
 * Remembers the original state of every sink/port the ringing touches and puts
 * it back afterwards. Volume and mute are tracked **per port**, because
 * PipeWire stores them per port (speaker and headphones differ).
 *
 * All operations are serialised so concurrent ring lanes cannot interleave
 * `pactl` calls. The snapshot can be serialised for crash recovery.
 *
 * @typedef {object} PortSnapshot
 * @property {number|null} volume   volume before ringing touched it
 * @property {boolean} muted
 * @property {boolean} dirty        ringing changed volume/mute, so it must be restored
 * @property {number|null} appliedVolume  last ring volume applied (not persisted)
 *
 * @typedef {object} SinkEntry
 * @property {string} originalPort  active port before ringing
 * @property {string} currentPort   active port right now
 * @property {Map<string, PortSnapshot>} ports
 */
export class SinkStateGuard {
    #pactl;
    #onChange;
    #queue = new SerialQueue();
    /** @type {Map<string, SinkEntry>} */
    #sinks = new Map();

    /**
     * @param {import('./pactlClient.js').PactlClient} pactl
     * @param {object} [options]
     * @param {(snapshot: string|null) => void} [options.onChange] called whenever the persisted snapshot changes
     * @param {string|null} [options.serialized] snapshot from a previous run to restore
     */
    constructor(pactl, {onChange = null, serialized = null} = {}) {
        this.#pactl = pactl;
        this.#onChange = onChange;
        if (serialized)
            this.#load(serialized);
    }

    get isDirty() {
        return this.#sinks.size > 0;
    }

    /**
     * Routes audio to `route` and (when `volume` is not null) unmutes and sets the volume.
     *
     * @param {import('../../helpers/audioTopology.js').Route} route
     * @param {number|null} volume
     * @returns {Promise<boolean>} `false` when the sink could not be controlled
     */
    apply(route, volume) {
        return this.#queue.run(() => this.#apply(route, volume));
    }

    /** Applies the current ring volumes again where something else changed them. */
    reassert() {
        return this.#queue.run(() => this.#reassert());
    }

    /** Restores every modified sink/port to its original state. */
    restore() {
        return this.#queue.run(() => this.#restore());
    }

    async #apply({sinkName, portName}, volume) {
        if (!sinkName)
            return true;

        // The players exit successfully even when their target is gone, so this
        // check is what notices headphones being unplugged while ringing.
        const sink = await this.#pactl.findSink(sinkName);
        if (!sink)
            return false;
        if (!portName && volume === null && !this.#sinks.has(sinkName))
            return true;

        const entry = this.#sinks.get(sinkName) ?? this.#register(sink);
        const switched = Boolean(portName) && entry.currentPort !== portName;
        if (switched && !await this.#switchPort(sinkName, entry, portName))
            return false;

        const snapshot = await this.#ensureSnapshot(entry, switched ? null : sink, sinkName);
        if (!snapshot)
            return false;

        if (volume !== null && (switched || snapshot.appliedVolume !== volume))
            await this.#applyVolume(sinkName, snapshot, volume);
        return true;
    }

    #register(sink) {
        const activePort = sink.activePort ?? NO_PORT;
        const entry = {originalPort: activePort, currentPort: activePort, ports: new Map()};
        this.#sinks.set(sink.name, entry);
        this.#persist();
        return entry;
    }

    /** @param {object|null} knownSink state of the sink on its current port, if already read */
    async #ensureSnapshot(entry, knownSink, sinkName) {
        const existing = entry.ports.get(entry.currentPort);
        if (existing)
            return existing;

        const sink = knownSink ?? await this.#pactl.findSink(sinkName);
        if (!sink)
            return null;

        const snapshot = {volume: sink.volumePercent, muted: sink.muted, dirty: false, appliedVolume: null};
        entry.ports.set(entry.currentPort, snapshot);
        return snapshot;
    }

    async #reassert() {
        for (const [sinkName, entry] of this.#sinks) {
            const applied = entry.ports.get(entry.currentPort)?.appliedVolume ?? null;
            if (applied === null)
                continue;

            const sink = await this.#pactl.findSink(sinkName);
            if (!sink)
                continue;
            if (sink.muted)
                await this.#pactl.setSinkMute(sinkName, false);
            if (sink.volumePercent !== applied)
                await this.#pactl.setSinkVolume(sinkName, applied);
        }
    }

    async #applyVolume(sinkName, snapshot, volume) {
        // Persist *before* touching the system so a crash can always be repaired.
        snapshot.dirty = true;
        this.#persist();
        await this.#pactl.setSinkMute(sinkName, false);
        await this.#pactl.setSinkVolume(sinkName, volume);
        snapshot.appliedVolume = volume;
    }

    async #switchPort(sinkName, entry, portName) {
        if (!await this.#pactl.setSinkPort(sinkName, portName))
            return false;

        entry.currentPort = portName;
        this.#persist();
        await delay(Timing.PORT_SETTLE_MS);
        return true;
    }

    async #restore() {
        for (const [sinkName, entry] of this.#sinks) {
            if (!await this.#pactl.findSink(sinkName))
                continue;

            const ports = [...entry.ports].sort(([a], [b]) =>
                Number(a === entry.originalPort) - Number(b === entry.originalPort));

            for (const [portName, snapshot] of ports) {
                if (snapshot.dirty)
                    await this.#restorePort(sinkName, entry, portName, snapshot);
            }
            if (entry.currentPort !== entry.originalPort && entry.originalPort !== NO_PORT)
                await this.#switchPort(sinkName, entry, entry.originalPort);
        }

        this.#sinks.clear();
        this.#persist();
    }

    async #restorePort(sinkName, entry, portName, snapshot) {
        if (portName !== NO_PORT && entry.currentPort !== portName)
            await this.#switchPort(sinkName, entry, portName);
        if (snapshot.volume !== null)
            await this.#pactl.setSinkVolume(sinkName, snapshot.volume);

        // Ringing always unmutes. If the port is muted by now, somebody else did
        // it on purpose: GSConnect mutes the laptop when the call is answered.
        const mutedMeanwhile = snapshot.appliedVolume !== null &&
            (await this.#pactl.findSink(sinkName))?.muted;
        if (!mutedMeanwhile)
            await this.#pactl.setSinkMute(sinkName, snapshot.muted);
    }

    #persist() {
        this.#onChange?.(this.#serialize());
    }

    /** @returns {string|null} JSON snapshot, or `null` when nothing is modified */
    #serialize() {
        if (this.#sinks.size === 0)
            return null;

        const sinks = [...this.#sinks].map(([name, entry]) => ({
            name,
            originalPort: entry.originalPort,
            currentPort: entry.currentPort,
            ports: [...entry.ports].map(([port, {volume, muted, dirty}]) => ({port, volume, muted, dirty})),
        }));
        return JSON.stringify({version: RESTORE_SNAPSHOT_VERSION, sinks});
    }

    #load(serialized) {
        try {
            const data = JSON.parse(serialized);
            if (data.version !== RESTORE_SNAPSHOT_VERSION)
                return;
            for (const sink of data.sinks) {
                const ports = sink.ports.map(({port, volume, muted, dirty}) =>
                    [port, {volume, muted, dirty, appliedVolume: null}]);
                this.#sinks.set(sink.name, {
                    originalPort: sink.originalPort,
                    currentPort: sink.currentPort,
                    ports: new Map(ports),
                });
            }
        } catch (error) {
            logger.warn('Ignoring unreadable audio restore snapshot', error);
            this.#sinks.clear();
        }
    }
}
