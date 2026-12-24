import Gio from 'gi://Gio';

import {Timing} from '../../constants.js';
import {logger} from '../../utils/logger.js';
import {delay} from '../../utils/timers.js';

const MAX_CONSECUTIVE_FAILURES = 3;
const ALTERNATE_MAX_PAUSE_MS = 600;

/**
 * Executes a single {@link import('../../helpers/ringPlanner.js').RingPlan}
 * across one or more concurrent lanes until cancelled, `maxCycles` finishes,
 * or every lane fails.
 */
export class RingSession {
    #guard;
    #player;
    #cancellable = new Gio.Cancellable();
    #completion = null;

    /**
     * @param {{guard: import('./sinkStateGuard.js').SinkStateGuard,
     *          player: import('./ringtonePlayer.js').RingtonePlayer}} deps
     */
    constructor({guard, player}) {
        this.#guard = guard;
        this.#player = player;
    }

    /**
     * Starts every lane in `plan`.
     *
     * @param {object} options
     * @param {import('../../helpers/ringPlanner.js').RingPlan} options.plan
     * @param {string} options.file
     * @param {number} options.pauseMs
     * @param {number|null} [options.maxCycles] `null` = infinite loop; `>= 1` = finite plays
     * @param {boolean} [options.reassertVolume] apply the ring volume a second time shortly after the start
     * @param {() => void} [options.onAllLanesFailed]
     * @param {() => void} [options.onCompleted] called when finite `maxCycles` finishes naturally
     */
    start({
        plan,
        file,
        pauseMs,
        maxCycles = null,
        reassertVolume = false,
        onAllLanesFailed = null,
        onCompleted = null,
    }) {
        const laneRuns = plan.lanes.map(lane => this.#runLane(lane, file, pauseMs, maxCycles));
        if (reassertVolume)
            this.#reassertVolumeOnce();
        this.#completion = Promise.all(laneRuns).then(outcomes => {
            if (this.#cancellable.is_cancelled())
                return;
            const anySucceeded = outcomes.some(Boolean);
            if (!anySucceeded)
                onAllLanesFailed?.();
            else if (maxCycles !== null)
                onCompleted?.();
        }).catch(error => {
            logger.error('Unexpected error in ring session', error);
        });
    }

    /**
     * Signals every lane to stop, kills active players immediately, and waits
     * for the async loops to unwind.
     */
    async stop() {
        if (!this.#cancellable.is_cancelled())
            this.#cancellable.cancel();
        this.#player.killAll();
        await this.#completion;
    }

    /** @returns {Promise<boolean>} `false` if the lane gave up due to repeated failures */
    async #runLane(lane, file, pauseMs, maxCycles) {
        let step = 0;
        let played = 0;
        let failures = 0;
        const lanePauseMs = lane.stops.length > 1
            ? Math.min(pauseMs, ALTERNATE_MAX_PAUSE_MS)
            : pauseMs;

        while (!this.#cancellable.is_cancelled()) {
            const stop = lane.stops[step % lane.stops.length];
            step++;

            const ok = await this.#playStop(stop, file);
            if (this.#cancellable.is_cancelled())
                return true;

            if (ok) {
                failures = 0;
                played++;
            } else if (++failures >= MAX_CONSECUTIVE_FAILURES) {
                return false;
            }

            if (maxCycles !== null && played >= maxCycles)
                return true;

            if (!await delay(lanePauseMs, this.#cancellable))
                return true;
        }
        return true;
    }

    /**
     * GSConnect lowers the output when the phone rings, right after this session
     * set its own volume. One correction is enough, and a single one never
     * fights the user's volume keys.
     */
    async #reassertVolumeOnce() {
        if (await delay(Timing.VOLUME_REASSERT_MS, this.#cancellable))
            await this.#guard.reassert();
    }

    async #playStop(stop, file) {
        const routed = await this.#guard.apply(stop.route, stop.volume);
        if (this.#cancellable.is_cancelled() || !routed)
            return false;

        return this.#player.playOnce({sinkName: stop.route.sinkName, file});
    }
}
