/**
 * Parser for `LC_ALL=C pactl list sinks`. Pure string processing.
 *
 * @typedef {object} SinkPort
 * @property {string} name
 * @property {string} description
 * @property {string} type          e.g. "Speaker", "Headphones", "HDMI"
 * @property {boolean|null} available  `null` when the driver does not report availability
 *
 * @typedef {object} Sink
 * @property {number} index
 * @property {string} name
 * @property {string} description
 * @property {boolean} muted
 * @property {number|null} volumePercent
 * @property {string|null} activePort
 * @property {SinkPort[]} ports
 * @property {Object<string,string>} properties
 */

const SINK_HEADER = /^Sink #(\d+)/;
const PROPERTY_LINE = /^([\w.:-]+)\s*=\s*"(.*)"$/;
const PORT_LINE = /^([^:]+?):\s*(.+)$/;
const PERCENT = /(\d+)%/;

const Section = Object.freeze({PROPERTIES: 'properties', PORTS: 'ports'});

/**
 * @param {string} output - stdout of `pactl list sinks`
 * @returns {Sink[]}
 */
export function parseSinks(output) {
    const sinks = [];
    let sink = null;
    let section = null;

    for (const rawLine of output.split('\n')) {
        const header = SINK_HEADER.exec(rawLine);
        if (header) {
            sink = createSink(Number(header[1]));
            sinks.push(sink);
            section = null;
            continue;
        }
        if (!sink || rawLine.trim() === '')
            continue;

        const line = rawLine.trim();
        if (indentDepth(rawLine) === 1)
            section = parseTopLevelLine(sink, line);
        else
            parseNestedLine(sink, section, line);
    }

    return sinks.filter(candidate => candidate.name);
}

/**
 * @param {string} output - stdout of `pactl get-default-sink`
 * @returns {string|null}
 */
export function parseDefaultSinkName(output) {
    const name = output.trim();
    return name === '' ? null : name;
}

function createSink(index) {
    return {
        index,
        name: '',
        description: '',
        muted: false,
        volumePercent: null,
        activePort: null,
        ports: [],
        properties: {},
    };
}

/** pactl indents nested data with tabs; a continuation line is `\t` followed by spaces. */
function indentDepth(rawLine) {
    let depth = 0;
    while (rawLine[depth] === '\t')
        depth++;
    return depth;
}

/** @returns {string|null} the section opened by this line, if any */
function parseTopLevelLine(sink, line) {
    if (line === 'Properties:')
        return Section.PROPERTIES;
    if (line === 'Ports:')
        return Section.PORTS;

    const separator = line.indexOf(':');
    if (separator < 0)
        return null;
    const key = line.slice(0, separator);
    const value = line.slice(separator + 1).trim();

    switch (key) {
    case 'Name':
        sink.name = value;
        break;
    case 'Description':
        sink.description = value;
        break;
    case 'Mute':
        sink.muted = value.toLowerCase() === 'yes';
        break;
    case 'Volume':
        sink.volumePercent = parsePercent(value);
        break;
    case 'Active Port':
        sink.activePort = value || null;
        break;
    }
    return null;
}

function parseNestedLine(sink, section, line) {
    if (section === Section.PROPERTIES) {
        const match = PROPERTY_LINE.exec(line);
        if (match)
            sink.properties[match[1]] = match[2];
    } else if (section === Section.PORTS) {
        const port = parsePort(line);
        if (port)
            sink.ports.push(port);
    }
}

/**
 * Port format: `name: Description (type: T, priority: N[, availability group: G][, [not ]available])`
 *
 * @returns {SinkPort|null}
 */
function parsePort(line) {
    const match = PORT_LINE.exec(line);
    if (!match)
        return null;

    const [, name, rest] = match;
    const metaStart = rest.lastIndexOf('(');
    const description = (metaStart >= 0 ? rest.slice(0, metaStart) : rest).trim();
    const meta = metaStart >= 0 ? rest.slice(metaStart) : '';

    return {
        name,
        description,
        type: /type:\s*([^,)]+)/.exec(meta)?.[1].trim() ?? '',
        available: parseAvailability(meta),
    };
}

function parseAvailability(meta) {
    if (/not available/.test(meta))
        return false;
    if (/\bavailable\b/.test(meta))
        return true;
    return null;
}

/** @returns {number|null} the first percentage found, e.g. `front-left: 13107 /  20% / -41 dB` → 20 */
function parsePercent(text) {
    const match = PERCENT.exec(text);
    return match ? Number(match[1]) : null;
}
