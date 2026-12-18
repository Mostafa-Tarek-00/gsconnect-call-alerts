import {RingMode, RouteKind} from '../lib/constants.js';
import {buildTopology, listExternalSinks} from '../lib/helpers/audioTopology.js';
import {parseDefaultSinkName, parseSinks} from '../lib/helpers/pactlParser.js';
import {PlanNotice, planRing, summarizePlan} from '../lib/helpers/ringPlanner.js';
import {SinkKind, classifySink} from '../lib/helpers/sinkClassifier.js';
import {effectiveVolume, maxSpeakerVolume} from '../lib/helpers/volumePolicy.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

const SAMPLE_PACTL = `Sink #61
\tState: SUSPENDED
\tName: alsa_output.pci-0000_00_1f.3.analog-stereo
\tDescription: Built-in Audio Analog Stereo
\tMute: no
\tVolume: front-left: 13107 /  20% / -41.94 dB,   front-right: 13107 /  20% / -41.94 dB
\t        balance 0.00
\tProperties:
\t\tdevice.bus = "pci"
\t\tdevice.description = "Built-in Audio"
\tPorts:
\t\tanalog-output-speaker: Speakers (type: Speaker, priority: 10000, availability group: Legacy 3, not available)
\t\tanalog-output-headphones: Headphones (type: Headphones, priority: 9900, availability group: Legacy 4, available)
\tActive Port: analog-output-headphones

Sink #63
\tState: SUSPENDED
\tName: alsa_output.pci-0000_01_00.1.hdmi-stereo
\tDescription: HDA NVidia Digital Stereo (HDMI)
\tMute: no
\tVolume: front-left: 26214 /  40% / -23.88 dB
\tProperties:
\t\tdevice.bus = "pci"
\tPorts:
\t\thdmi-output-0: HDMI / DisplayPort (type: HDMI, priority: 5900, not available)

Sink #88
\tState: RUNNING
\tName: bluez_output.AA_BB_CC_DD_EE_FF.1
\tDescription: Wireless Earbuds
\tMute: yes
\tVolume: front-left: 32768 /  50% / -18.06 dB
\tProperties:
\t\tdevice.bus = "bluetooth"

Sink #92
\tState: IDLE
\tName: alsa_output.usb-Generic_USB_Audio-00.analog-stereo
\tDescription: USB-C DAC
\tMute: no
\tVolume: front-left: 65536 / 100% / 0.00 dB
\tProperties:
\t\tdevice.bus = "usb"

Sink #99
\tState: SUSPENDED
\tName: alsa_output.platform-snd_aloop.0.analog-stereo
\tDescription: Loopback
\tMute: no
\tVolume: front-left: 65536 / 100% / 0.00 dB
\tProperties:
\t\tdevice.bus = "platform"
`;

const BASE_CONFIG = {
    speakerVolume: 25,
    externalVolume: 50,
    allowBoost: false,
    overrideMute: true,
    fallbackToSpeaker: true,
};

test('pactlParser parses sinks, volumes, mute, properties and ports', () => {
    const sinks = parseSinks(SAMPLE_PACTL);
    assertEqual(sinks.length, 5);

    const internal = sinks[0];
    assertEqual(internal.name, 'alsa_output.pci-0000_00_1f.3.analog-stereo');
    assertEqual(internal.volumePercent, 20);
    assertEqual(internal.muted, false);
    assertEqual(internal.activePort, 'analog-output-headphones');
    assertEqual(internal.ports.length, 2);
    assertEqual(internal.ports[0].type, 'Speaker');
    assertEqual(internal.ports[0].available, false);
    assertEqual(internal.ports[1].type, 'Headphones');
    assertEqual(internal.ports[1].available, true);

    assertEqual(sinks[2].muted, true);
    assertEqual(parseDefaultSinkName('  bluez_output.AA_BB_CC_DD_EE_FF.1 \n'), 'bluez_output.AA_BB_CC_DD_EE_FF.1');
    assertEqual(parseDefaultSinkName('   '), null);
});

test('sinkClassifier categorizes internal, display, bluetooth, usb and virtual sinks', () => {
    const sinks = parseSinks(SAMPLE_PACTL);
    assertEqual(classifySink(sinks[0]), SinkKind.INTERNAL);
    assertEqual(classifySink(sinks[1]), SinkKind.DISPLAY);
    assertEqual(classifySink(sinks[2]), SinkKind.BLUETOOTH);
    assertEqual(classifySink(sinks[3]), SinkKind.USB);
    assertEqual(classifySink(sinks[4]), SinkKind.VIRTUAL);
});

test('audioTopology discovers speaker even when marked unavailable while headphones plugged in', () => {
    const sinks = parseSinks(SAMPLE_PACTL);
    const topology = buildTopology({
        sinks,
        defaultSinkName: 'alsa_output.usb-Generic_USB_Audio-00.analog-stereo',
        preferredExternalSink: 'auto',
    });

    assert(topology.speaker !== null, 'speaker route must exist');
    assertEqual(topology.speaker.portName, 'analog-output-speaker');
    assert(topology.wired !== null, 'wired route must exist');
    assertEqual(topology.wired.portName, 'analog-output-headphones');
    assertEqual(topology.external.sinkName, 'alsa_output.usb-Generic_USB_Audio-00.analog-stereo');
    assertEqual(listExternalSinks(sinks).length, 2);
});

test('audioTopology respects preferred external sink over default sink', () => {
    const sinks = parseSinks(SAMPLE_PACTL);
    const topology = buildTopology({
        sinks,
        defaultSinkName: 'alsa_output.usb-Generic_USB_Audio-00.analog-stereo',
        preferredExternalSink: 'bluez_output.AA_BB_CC_DD_EE_FF.1',
    });
    assertEqual(topology.external.sinkName, 'bluez_output.AA_BB_CC_DD_EE_FF.1');
});

test('volumePolicy enforces 100% cap unless boost is enabled, and always caps external at 100%', () => {
    assertEqual(maxSpeakerVolume(false), 100);
    assertEqual(maxSpeakerVolume(true), 200);

    assertEqual(effectiveVolume(RouteKind.SPEAKER, {speakerVolume: 25, externalVolume: 50, allowBoost: false}), 25);
    assertEqual(effectiveVolume(RouteKind.SPEAKER, {speakerVolume: 180, externalVolume: 50, allowBoost: false}), 100);
    assertEqual(effectiveVolume(RouteKind.SPEAKER, {speakerVolume: 180, externalVolume: 50, allowBoost: true}), 180);
    assertEqual(effectiveVolume(RouteKind.SPEAKER, {speakerVolume: 250, externalVolume: 50, allowBoost: true}), 200);
    assertEqual(effectiveVolume(RouteKind.WIRED, {speakerVolume: 200, externalVolume: 150, allowBoost: true}), 100);
    assertEqual(effectiveVolume(RouteKind.EXTERNAL, {speakerVolume: 200, externalVolume: 150, allowBoost: true}), 100);
});

test('ringPlanner plans alternate mode with speaker+wired lane and concurrent external lane', () => {
    const sinks = parseSinks(SAMPLE_PACTL);
    const topology = buildTopology({sinks, defaultSinkName: null});
    const plan = planRing(RingMode.ALTERNATE, topology, BASE_CONFIG);

    assertEqual(plan.notice, PlanNotice.NONE);
    assertEqual(plan.lanes.length, 2);
    assertEqual(plan.lanes[0].stops.length, 2);
    assertEqual(plan.lanes[0].stops[0].route.kind, RouteKind.SPEAKER);
    assertEqual(plan.lanes[0].stops[0].volume, 25);
    assertEqual(plan.lanes[0].stops[1].route.kind, RouteKind.WIRED);
    assertEqual(plan.lanes[0].stops[1].volume, 50);
    assertEqual(plan.lanes[1].stops.length, 1);
    assertEqual(plan.lanes[1].stops[0].route.kind, RouteKind.EXTERNAL);
    assertEqual(summarizePlan(plan).length, 3);
});

test('ringPlanner falls back to speaker when external is missing and fallbackToSpeaker is true', () => {
    const sinks = parseSinks(SAMPLE_PACTL).slice(0, 1);
    const topology = buildTopology({sinks, defaultSinkName: null});

    const withFallback = planRing(RingMode.EXTERNAL_ONLY, topology, {...BASE_CONFIG, fallbackToSpeaker: true});
    assertEqual(withFallback.notice, PlanNotice.FALLBACK_TO_SPEAKER);
    assertEqual(withFallback.lanes.length, 1);
    assertEqual(withFallback.lanes[0].stops[0].route.kind, RouteKind.SPEAKER);

    const withoutFallback = planRing(RingMode.EXTERNAL_ONLY, topology, {...BASE_CONFIG, fallbackToSpeaker: false});
    assertEqual(withoutFallback.notice, PlanNotice.UNAVAILABLE);
    assertEqual(withoutFallback.lanes.length, 0);
});

test('ringPlanner degrades cleanly to default output when pactl finds no sinks', () => {
    const topology = buildTopology({sinks: [], defaultSinkName: null});
    const plan = planRing(RingMode.ALTERNATE, topology, BASE_CONFIG);
    assertEqual(plan.notice, PlanNotice.DEFAULT_OUTPUT);
    assertEqual(plan.lanes.length, 1);
    assertEqual(plan.lanes[0].stops[0].route.kind, RouteKind.DEFAULT);
    assertEqual(plan.lanes[0].stops[0].volume, null);
});

test('ringPlanner produces empty lanes in silent mode and respects overrideMute=false', () => {
    const sinks = parseSinks(SAMPLE_PACTL);
    const topology = buildTopology({sinks, defaultSinkName: null});

    const silent = planRing(RingMode.SILENT, topology, BASE_CONFIG);
    assertDeepEqual(silent, {lanes: [], notice: PlanNotice.NONE});

    const noOverride = planRing(RingMode.SPEAKER_ONLY, topology, {...BASE_CONFIG, overrideMute: false});
    assertEqual(noOverride.lanes[0].stops[0].volume, null);
});

test('sinkClassifier and audioTopology support Apple Silicon Asahi DSP speakers and SOF split sinks', () => {
    const asahiOutput = `Sink #40
\tName: effect_input.j314-speakers
\tDescription: MacBook Pro J314 Speakers
\tMute: no
\tVolume: front-left: 32768 /  50% / -18.00 dB
\tProperties:
\t\tdevice.class = "filter"
\t\tdevice.form_factor = "internal"
\t\tmedia.class = "Audio/Sink"

Sink #41
\tName: alsa_output.platform-sound.HiFi__Headphones__sink
\tDescription: Built-in Audio Headphones
\tMute: no
\tVolume: front-left: 32768 /  50% / -18.00 dB
\tProperties:
\t\tdevice.bus = "platform"
\tPorts:
\t\t[Out] Headphones: Headphones (type: Unknown, priority: 200, available)
\tActive Port: [Out] Headphones
`;
    const sinks = parseSinks(asahiOutput);
    assertEqual(classifySink(sinks[0]), SinkKind.INTERNAL);
    assertEqual(classifySink(sinks[1]), SinkKind.INTERNAL);

    const topology = buildTopology({sinks, defaultSinkName: sinks[0].name});
    assertEqual(topology.speaker.sinkName, 'effect_input.j314-speakers');
    assertEqual(topology.wired.sinkName, 'alsa_output.platform-sound.HiFi__Headphones__sink');
    assertEqual(topology.wired.portName, '[Out] Headphones');
});
