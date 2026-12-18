import {RingMode} from '../constants.js';
import {effectiveVolume} from './volumePolicy.js';

/**
 * Pure function turning (mode, available routes, user config) into a ring plan.
 *
 * A plan is a list of **lanes** that ring concurrently. A lane is a list of
 * **stops** played in rotation (one per ringtone repetition). A one-stop lane
 * is a plain repeat; a two-stop lane alternates, e.g. laptop speaker ↔ 3.5mm.
 *
 * @typedef {{route: import('./audioTopology.js').Route, volume: number|null}} Stop
 *   `volume === null` means "do not touch volume / mute".
 * @typedef {{stops: Stop[]}} Lane
 * @typedef {{lanes: Lane[], notice: string}} RingPlan
 */

export const PlanNotice = Object.freeze({
    NONE: 'none',
    FALLBACK_TO_SPEAKER: 'fallback-to-speaker',
    DEFAULT_OUTPUT: 'default-output',
    UNAVAILABLE: 'unavailable',
});

const PLANNERS = Object.freeze({
    [RingMode.SILENT]: () => [],
    [RingMode.SPEAKER_ONLY]: ({lane, topology}) => [lane(topology.speaker)],
    [RingMode.WIRED_ONLY]: ({lane, topology}) => [lane(topology.wired)],
    [RingMode.EXTERNAL_ONLY]: ({lane, topology}) => [lane(topology.external)],
    [RingMode.EXTERNAL_AND_SPEAKER]: ({lane, topology}) => [lane(topology.external), lane(topology.speaker)],
    [RingMode.ALTERNATE]: ({lane, topology}) => [lane(topology.speaker, topology.wired), lane(topology.external)],
});

/**
 * @param {string} mode - a {@link RingMode}
 * @param {import('./audioTopology.js').Topology} topology
 * @param {{speakerVolume: number, externalVolume: number, allowBoost: boolean,
 *          overrideMute: boolean, fallbackToSpeaker: boolean}} config
 * @returns {RingPlan}
 */
export function planRing(mode, topology, config) {
    const context = createContext(topology, config);
    const lanes = (PLANNERS[mode] ?? PLANNERS[RingMode.ALTERNATE])(context).filter(Boolean);

    if (mode === RingMode.SILENT || lanes.length > 0)
        return {lanes, notice: PlanNotice.NONE};
    return planFallback(context);
}

/**
 * Returns the distinct outputs a plan will use, for status display.
 *
 * @param {RingPlan} plan
 * @returns {{kind: string, deviceLabel: string, volume: number|null}[]}
 */
export function summarizePlan(plan) {
    const seen = new Set();
    const summary = [];
    for (const {route, volume} of plan.lanes.flatMap(lane => lane.stops)) {
        const key = `${route.kind}|${route.sinkName}|${route.portName}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        summary.push({kind: route.kind, deviceLabel: route.deviceLabel, volume});
    }
    return summary;
}

function createContext(topology, config) {
    const toStop = route => {
        if (!route)
            return null;
        const volume = config.overrideMute ? effectiveVolume(route.kind, config) : null;
        return volume === 0 ? null : {route, volume};
    };
    const lane = (...routes) => {
        const stops = routes.map(toStop).filter(Boolean);
        return stops.length > 0 ? {stops} : null;
    };
    return {topology, config, lane};
}

function planFallback({topology, config, lane}) {
    const hasAnyRoute = Boolean(topology.speaker || topology.wired || topology.external);
    if (!hasAnyRoute) {
        // Unknown hardware layout (or no pactl): ring on whatever the server plays on.
        return {
            lanes: [{stops: [{route: topology.defaultOutput, volume: null}]}],
            notice: PlanNotice.DEFAULT_OUTPUT,
        };
    }

    const speakerLane = config.fallbackToSpeaker ? lane(topology.speaker) : null;
    return speakerLane
        ? {lanes: [speakerLane], notice: PlanNotice.FALLBACK_TO_SPEAKER}
        : {lanes: [], notice: PlanNotice.UNAVAILABLE};
}
