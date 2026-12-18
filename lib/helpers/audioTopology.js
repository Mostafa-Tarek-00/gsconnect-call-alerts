import {AUTO_SINK, RouteKind} from '../constants.js';
import {PortType, isExternalSink, isInternalSink} from './sinkClassifier.js';

/**
 * A route is one concrete place the ringtone can be played.
 *
 * @typedef {object} Route
 * @property {string} kind          one of {@link RouteKind}
 * @property {string|null} sinkName target sink (`null` = server default)
 * @property {string|null} portName port to activate, `null` = leave as is
 * @property {string} deviceLabel   human-readable device description
 *
 * @typedef {object} Topology
 * @property {Route|null} speaker   internal laptop speaker
 * @property {Route|null} wired     3.5mm headphones that are plugged in
 * @property {Route|null} external  Bluetooth / USB / Type-C output
 * @property {Route} defaultOutput  last-resort route on the default sink
 */

const WIRED_PORT_TYPES = [PortType.HEADPHONES, PortType.HEADSET];
const HEADPHONE_MARKERS = ['headphone', 'headset'];
const SPEAKER_MARKERS = ['speaker', 'internal'];

/**
 * Builds the set of available routes from a sink inventory.
 *
 * @param {object} input
 * @param {import('./pactlParser.js').Sink[]} input.sinks
 * @param {string|null} input.defaultSinkName
 * @param {string} [input.preferredExternalSink] sink name or {@link AUTO_SINK}
 * @returns {Topology}
 */
export function buildTopology({sinks, defaultSinkName, preferredExternalSink = AUTO_SINK}) {
    const internal = sinks.filter(isInternalSink);
    return {
        speaker: findSpeakerRoute(internal),
        wired: findWiredRoute(internal),
        external: findExternalRoute(sinks, defaultSinkName, preferredExternalSink),
        defaultOutput: createRoute(RouteKind.DEFAULT, {name: defaultSinkName, description: ''}, null),
    };
}

/**
 * Lists the external sinks the user could pick as the preferred device.
 *
 * @param {import('./pactlParser.js').Sink[]} sinks
 * @returns {{name: string, description: string}[]}
 */
export function listExternalSinks(sinks) {
    return sinks.filter(isExternalSink).map(({name, description}) => ({name, description}));
}

function createRoute(kind, sink, portName) {
    return {
        kind,
        sinkName: sink.name ?? null,
        portName,
        deviceLabel: sink.description || sink.name || '',
    };
}

/**
 * Finds the laptop's internal speaker across HDA (multi-port sink), SOF/UCM2
 * (separate speaker sink), and PipeWire DSP filter-chain sinks (e.g. Asahi Linux).
 * Availability is intentionally ignored for speaker ports because drivers mark
 * them "not available" while 3.5mm headphones are plugged in.
 */
function findSpeakerRoute(internalSinks) {
    for (const sink of internalSinks) {
        const port = sink.ports.find(isSpeakerPort);
        if (port)
            return createRoute(RouteKind.SPEAKER, sink, port.name);
    }

    const namedSpeakerSink = internalSinks.find(sink =>
        matchesAny(`${sink.name} ${sink.description}`, SPEAKER_MARKERS) &&
        !matchesAny(`${sink.name} ${sink.description}`, HEADPHONE_MARKERS));
    if (namedSpeakerSink)
        return createRoute(RouteKind.SPEAKER, namedSpeakerSink, namedSpeakerSink.activePort);

    const portless = internalSinks.find(sink =>
        sink.ports.length === 0 && !matchesAny(`${sink.name} ${sink.description}`, HEADPHONE_MARKERS));
    return portless ? createRoute(RouteKind.SPEAKER, portless, null) : null;
}

/**
 * Finds plugged-in 3.5mm wired headphones across multi-port HDA sinks and
 * dedicated SOF/UCM2/Asahi headphone sinks.
 */
function findWiredRoute(internalSinks) {
    for (const sink of internalSinks) {
        const port = sink.ports.find(candidate =>
            isWiredPort(candidate) &&
            (candidate.available === true || sink.activePort === candidate.name));
        if (port)
            return createRoute(RouteKind.WIRED, sink, port.name);
    }

    const dedicatedSink = internalSinks.find(sink =>
        sink.ports.length === 0 && matchesAny(`${sink.name} ${sink.description}`, HEADPHONE_MARKERS));
    return dedicatedSink ? createRoute(RouteKind.WIRED, dedicatedSink, null) : null;
}

function findExternalRoute(sinks, defaultSinkName, preferredName) {
    const externals = sinks.filter(isExternalSink);
    const chosen =
        externals.find(sink => preferredName !== AUTO_SINK && sink.name === preferredName) ??
        externals.find(sink => sink.name === defaultSinkName) ??
        externals[0];
    return chosen ? createRoute(RouteKind.EXTERNAL, chosen, null) : null;
}

function isSpeakerPort(port) {
    if (port.type === PortType.SPEAKER)
        return true;
    const text = `${port.name} ${port.description}`;
    return matchesAny(text, SPEAKER_MARKERS) && !matchesAny(text, HEADPHONE_MARKERS);
}

function isWiredPort(port) {
    if (WIRED_PORT_TYPES.includes(port.type))
        return true;
    return matchesAny(`${port.name} ${port.description}`, HEADPHONE_MARKERS);
}

function matchesAny(text, markers) {
    const lower = text.toLowerCase();
    return markers.some(marker => lower.includes(marker));
}
