/**
 * Classifies PipeWire/PulseAudio sinks by what they physically are, using only
 * generic signals (name prefix, `device.bus`, `device.form_factor`, port types).
 * Supports classic HDA laptops, modern Intel/AMD SOF/UCM2 laptops, Intel Macs
 * running Linux, and Apple Silicon Macs running Asahi Linux (PipeWire DSP
 * speaker filter-chain). Never relies on hardcoded card numbers or models.
 */

export const SinkKind = Object.freeze({
    INTERNAL: 'internal',
    BLUETOOTH: 'bluetooth',
    USB: 'usb',
    DISPLAY: 'display',
    VIRTUAL: 'virtual',
    OTHER: 'other',
});

export const PortType = Object.freeze({
    SPEAKER: 'Speaker',
    HEADPHONES: 'Headphones',
    HEADSET: 'Headset',
    HDMI: 'HDMI',
    DISPLAY_PORT: 'DisplayPort',
});

const DISPLAY_NAME_MARKERS = ['hdmi', 'displayport', 'iec958', 'spdif'];
const VIRTUAL_NAME_MARKERS = ['null', 'dummy', 'loopback', 'aloop', 'easyeffects', 'virtual', 'combine'];
const INTERNAL_NAME_PREFIXES = ['alsa_output.pci-', 'alsa_output.platform-'];
const INTERNAL_BUSES = ['pci', 'platform', 'isa', 'soundwire'];
const EXTERNAL_BUSES = [SinkKind.BLUETOOTH, SinkKind.USB, 'thunderbolt'];

/**
 * @param {import('./pactlParser.js').Sink} sink
 * @returns {string} one of {@link SinkKind}
 */
export function classifySink(sink) {
    const name = sink.name.toLowerCase();
    const bus = (sink.properties['device.bus'] ?? '').toLowerCase();

    if (isDisplaySink(name, sink))
        return SinkKind.DISPLAY;
    if (name.startsWith('bluez_output.') || bus === SinkKind.BLUETOOTH)
        return SinkKind.BLUETOOTH;
    if (name.startsWith('alsa_output.usb-') || EXTERNAL_BUSES.includes(bus))
        return SinkKind.USB;
    if (isInternalDspSpeaker(name, sink))
        return SinkKind.INTERNAL;
    if (isVirtualSink(name, sink))
        return SinkKind.VIRTUAL;
    if (isInternalHardware(name, bus, sink))
        return SinkKind.INTERNAL;
    return SinkKind.OTHER;
}

/** Bluetooth and USB/Type-C/Thunderbolt outputs: devices the user plugs in. */
export function isExternalSink(sink) {
    const kind = classifySink(sink);
    return kind === SinkKind.BLUETOOTH || kind === SinkKind.USB;
}

export function isInternalSink(sink) {
    return classifySink(sink) === SinkKind.INTERNAL;
}

function isDisplaySink(name, sink) {
    return DISPLAY_NAME_MARKERS.some(marker => name.includes(marker)) ||
        sink.ports.some(port => port.type === PortType.HDMI || port.type === PortType.DISPLAY_PORT);
}

/**
 * Detects PipeWire DSP filter-chain speaker sinks (e.g. Apple Silicon MacBooks
 * on Asahi Linux via `speakersafetyd`, or laptop speaker EQ chains) before the
 * generic virtual-filter check excludes them.
 */
function isInternalDspSpeaker(name, sink) {
    if (VIRTUAL_NAME_MARKERS.some(marker => name.includes(marker)))
        return false;

    const formFactor = (sink.properties['device.form_factor'] ?? '').toLowerCase();
    const description = `${sink.description} ${sink.properties['device.description'] ?? ''}`.toLowerCase();
    const isEffectInput = name.startsWith('effect_input.');

    if (formFactor === 'internal')
        return true;
    return isEffectInput && (description.includes('speaker') || description.includes('built-in'));
}

function isInternalHardware(name, bus, sink) {
    const formFactor = (sink.properties['device.form_factor'] ?? '').toLowerCase();
    return formFactor === 'internal' ||
        INTERNAL_NAME_PREFIXES.some(prefix => name.startsWith(prefix)) ||
        INTERNAL_BUSES.includes(bus);
}

function isVirtualSink(name, sink) {
    return VIRTUAL_NAME_MARKERS.some(marker => name.includes(marker)) ||
        sink.properties['device.class'] === 'filter' ||
        (sink.properties['media.class'] ?? '').includes('Virtual');
}
