import {RingMode, RingState} from '../../constants.js';
import {buildTopology, listExternalSinks} from '../../helpers/audioTopology.js';
import {PlanNotice, planRing, summarizePlan} from '../../helpers/ringPlanner.js';
import {EventEmitter} from '../../utils/eventEmitter.js';
import {logger} from '../../utils/logger.js';
import {SerialQueue} from '../../utils/serialQueue.js';
import {PactlClient} from './pactlClient.js';
import {RingSession} from './ringSession.js';
import {resolveRingtonePath} from './ringtoneLocator.js';
import {RingtonePlayer} from './ringtonePlayer.js';
import {SinkStateGuard} from './sinkStateGuard.js';
import {detectToolchain} from './toolchain.js';

/**
 * Facade for all audio operations: hardware discovery, safe ring playback,
 * mute/unmute, audio-state restoration and crash recovery.
 *
 * Emits `'status-changed'` with `{code, routes, notice}` whenever the audible
 * state changes.
 */
export class AudioManager extends EventEmitter {
    #toolchain;
    #pactl;
    #player;
    #guard;
    #onSnapshotChange;
    #queue = new SerialQueue();
    #session = null;
    #lastConfig = null;
    #retriedAfterFailure = false;
    #generation = 0;
    #status = {code: RingState.IDLE, routes: [], notice: PlanNotice.NONE};

    /**
     * @param {object} [options]
     * @param {import('./toolchain.js').Toolchain} [options.toolchain]
     * @param {(snapshot: string|null) => void} [options.onSnapshotChange]
     * @param {string|null} [options.pendingRestore] snapshot left by a crashed session
     * @param {Promise<void>|null} [options.startAfter] audio work to wait for, such as the
     *     restore still running after the previous `destroy()`
     */
    constructor({
        toolchain = detectToolchain(),
        onSnapshotChange = null,
        pendingRestore = null,
        startAfter = null,
    } = {}) {
        super();
        this.#toolchain = toolchain;
        this.#onSnapshotChange = onSnapshotChange;
        this.#pactl = new PactlClient(toolchain.pactl);
        this.#player = new RingtonePlayer(toolchain.player);
        this.#guard = new SinkStateGuard(this.#pactl, {
            onChange: snapshot => this.#onSnapshotChange?.(snapshot),
            serialized: pendingRestore,
        });
        if (startAfter)
            this.#queue.run(() => startAfter).catch(() => {});
    }

    get toolchain() {
        return this.#toolchain;
    }

    get status() {
        return this.#status;
    }

    get isRinging() {
        return this.#session !== null;
    }

    /** Restores audio left behind by a previous crashed Shell process, if any. */
    recoverPendingRestore() {
        if (!this.#guard.isDirty)
            return Promise.resolve();

        logger.info('Restoring audio state left over from a previous session');
        return this.#queue.run(() => this.#guard.restore());
    }

    /**
     * Starts ringing according to `config`. Stops any active ring first.
     *
     * @param {object} config
     * @param {string} config.ringMode
     * @param {number} config.speakerVolume
     * @param {number} config.externalVolume
     * @param {boolean} config.allowBoost
     * @param {boolean} config.overrideMute
     * @param {boolean} config.fallbackToSpeaker
     * @param {string} config.preferredExternalSink
     * @param {string} config.ringtoneFile
     * @param {number} config.ringPauseMs
     * @param {number|null} [config.maxCycles]
     * @param {boolean} [config.reassertVolume]
     * @returns {Promise<{code: string, routes: object[], notice: string}>}
     */
    startRing(config) {
        this.#lastConfig = {...config};
        this.#retriedAfterFailure = false;
        const generation = ++this.#generation;
        return this.#queue.run(() => this.#startRing(config, generation));
    }

    /**
     * Stops ringing and restores original audio state.
     *
     * @param {object} [options]
     * @param {string} [options.nextCode] status code after stopping (IDLE or MUTED)
     */
    stopRing({nextCode = RingState.IDLE} = {}) {
        this.#generation++;
        this.#lastConfig = null;
        this.#retriedAfterFailure = false;
        this.#player.killAll();
        return this.#queue.run(() => this.#stopRing(nextCode));
    }

    /** Returns currently connected external sinks (Bluetooth / USB / Type-C). */
    async getExternalSinks() {
        const sinks = await this.#pactl.listSinks();
        return listExternalSinks(sinks);
    }

    /** Returns the resolved ringtone path for diagnostics / UI checks. */
    resolveRingtone(customPath = '') {
        return resolveRingtonePath(customPath);
    }

    /**
     * Cleanup for `Extension.disable()`. Kills running players immediately,
     * detaches callbacks so no extension/GSettings reference is retained, and
     * restores modified sinks asynchronously.
     *
     * @returns {Promise<void>} settles once the original audio state is back
     */
    async destroy() {
        this.#generation++;
        this.#onSnapshotChange = null;
        this.clearHandlers();

        const stopped = this.#session?.stop();
        this.#session = null;
        this.#lastConfig = null;
        this.#player.killAll();

        await this.#queue.run(async () => {
            await stopped;
            if (this.#guard.isDirty)
                await this.#guard.restore();
        });
    }

    async #startRing(config, generation) {
        await this.#stopRing(RingState.IDLE);
        if (generation !== this.#generation)
            return this.#status;

        if (config.ringMode === RingMode.SILENT)
            return this.#setStatus(RingState.SILENT_MODE);
        if (!this.#toolchain.player)
            return this.#setStatus(RingState.NO_PLAYER);

        const file = resolveRingtonePath(config.ringtoneFile);
        if (!file)
            return this.#setStatus(RingState.NO_RINGTONE);

        const plan = await this.#buildPlan(config);
        if (generation !== this.#generation)
            return this.#status;
        if (plan.lanes.length === 0)
            return this.#setStatus(RingState.NO_ROUTE, [], plan.notice);

        const session = new RingSession({guard: this.#guard, player: this.#player});
        this.#session = session;
        session.start({
            plan,
            file,
            pauseMs: config.ringPauseMs,
            maxCycles: config.maxCycles ?? null,
            reassertVolume: Boolean(config.reassertVolume),
            onAllLanesFailed: () => this.#handleSessionFailure(session),
            onCompleted: () => this.#handleSessionCompleted(session),
        });

        return this.#setStatus(RingState.RINGING, summarizePlan(plan), plan.notice);
    }

    async #stopRing(nextCode) {
        const session = this.#session;
        this.#session = null;
        if (session)
            await session.stop();
        if (this.#guard.isDirty)
            await this.#guard.restore();

        return this.#setStatus(nextCode);
    }

    async #buildPlan(config) {
        const [sinks, defaultSinkName] = await Promise.all([
            this.#pactl.listSinks(),
            this.#pactl.getDefaultSinkName(),
        ]);
        const topology = buildTopology({
            sinks,
            defaultSinkName,
            preferredExternalSink: config.preferredExternalSink,
        });
        return planRing(config.ringMode, topology, config);
    }

    #handleSessionFailure(failedSession) {
        if (this.#session !== failedSession)
            return;

        // If an output disconnected mid-ring (e.g. Bluetooth/USB unplugged),
        // re-plan once against fresh sinks so fallback-to-speaker kicks in.
        if (this.#lastConfig && !this.#retriedAfterFailure) {
            this.#retriedAfterFailure = true;
            const retryConfig = this.#lastConfig;
            const generation = ++this.#generation;
            logger.warn('Active ring output failed mid-ring; re-evaluating available audio routes');
            this.#queue.run(() => this.#startRing(retryConfig, generation)).catch(error => {
                logger.warn('Fallback re-plan after audio failure failed', error);
            });
            return;
        }

        this.stopRing({nextCode: RingState.FAILED}).catch(error => {
            logger.warn('Failed to clean up after playback failure', error);
        });
    }

    #handleSessionCompleted(finishedSession) {
        if (this.#session !== finishedSession)
            return;
        this.stopRing({nextCode: RingState.IDLE}).catch(error => {
            logger.warn('Failed to restore audio after finite alert sound', error);
        });
    }

    #setStatus(code, routes = [], notice = PlanNotice.NONE) {
        if (this.#status.code === code &&
            this.#status.notice === notice &&
            this.#status.routes.length === 0 &&
            routes.length === 0) {
            return this.#status;
        }
        this.#status = {code, routes, notice};
        this.emit('status-changed', this.#status);
        return this.#status;
    }
}
