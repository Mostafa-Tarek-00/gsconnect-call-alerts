import {RouteKind} from '../lib/constants.js';
import {SinkStateGuard} from '../lib/services/audio/sinkStateGuard.js';
import {assert, assertEqual, test} from './harness.js';

/** In-memory fake mimicking PipeWire's per-port volume/mute storage. */
class FakePactlClient {
    constructor(initialSinks) {
        this.sinks = new Map();
        for (const sink of initialSinks) {
            this.sinks.set(sink.name, {
                name: sink.name,
                activePort: sink.activePort,
                portState: new Map(Object.entries(sink.portState)),
            });
        }
        this.calls = [];
    }

    async findSink(name) {
        const sink = this.sinks.get(name);
        if (!sink)
            return null;
        const state = sink.portState.get(sink.activePort) ?? {volume: 50, muted: false};
        return {
            name: sink.name,
            activePort: sink.activePort,
            volumePercent: state.volume,
            muted: state.muted,
        };
    }

    async setSinkPort(name, port) {
        this.calls.push(['port', name, port]);
        this.sinks.get(name).activePort = port;
        return true;
    }

    async setSinkVolume(name, percent) {
        this.calls.push(['volume', name, percent]);
        const sink = this.sinks.get(name);
        sink.portState.get(sink.activePort).volume = percent;
        return true;
    }

    async setSinkMute(name, muted) {
        this.calls.push(['mute', name, muted]);
        const sink = this.sinks.get(name);
        sink.portState.get(sink.activePort).muted = muted;
        return true;
    }
}

test('SinkStateGuard saves and restores per-port volume, mute, and original active port', async () => {
    const pactl = new FakePactlClient([{
        name: 'internal',
        activePort: 'analog-output-headphones',
        portState: {
            'analog-output-headphones': {volume: 20, muted: false},
            'analog-output-speaker': {volume: 65, muted: true},
        },
    }]);

    let latestSnapshot = null;
    const guard = new SinkStateGuard(pactl, {onChange: s => { latestSnapshot = s; }});

    const speakerRoute = {kind: RouteKind.SPEAKER, sinkName: 'internal', portName: 'analog-output-speaker'};
    const wiredRoute = {kind: RouteKind.WIRED, sinkName: 'internal', portName: 'analog-output-headphones'};

    assert(await guard.apply(speakerRoute, 25));
    assertEqual(pactl.sinks.get('internal').activePort, 'analog-output-speaker');
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-speaker').volume, 25);
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-speaker').muted, false);
    assert(latestSnapshot !== null, 'snapshot should be persisted before touching system audio');

    assert(await guard.apply(wiredRoute, 50));
    assertEqual(pactl.sinks.get('internal').activePort, 'analog-output-headphones');
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-headphones').volume, 50);

    await guard.restore();
    assertEqual(guard.isDirty, false);
    assertEqual(latestSnapshot, null);
    assertEqual(pactl.sinks.get('internal').activePort, 'analog-output-headphones');
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-headphones').volume, 20);
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-headphones').muted, false);
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-speaker').volume, 65);
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-speaker').muted, true);
});

test('SinkStateGuard crash-recovery restores state from serialized JSON snapshot', async () => {
    const pactl = new FakePactlClient([{
        name: 'internal',
        activePort: 'analog-output-headphones',
        portState: {
            'analog-output-headphones': {volume: 30, muted: true},
            'analog-output-speaker': {volume: 10, muted: false},
        },
    }]);

    let persisted = null;
    const crashedGuard = new SinkStateGuard(pactl, {onChange: s => { persisted = s; }});
    await crashedGuard.apply(
        {kind: RouteKind.SPEAKER, sinkName: 'internal', portName: 'analog-output-speaker'},
        25
    );
    assert(persisted !== null);

    // Simulate a fresh GNOME Shell process booting with only the persisted snapshot
    const recoveredGuard = new SinkStateGuard(pactl, {serialized: persisted});
    assertEqual(recoveredGuard.isDirty, true);
    await recoveredGuard.restore();

    assertEqual(pactl.sinks.get('internal').activePort, 'analog-output-headphones');
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-speaker').volume, 10);
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-headphones').volume, 30);
    assertEqual(pactl.sinks.get('internal').portState.get('analog-output-headphones').muted, true);
});

test('SinkStateGuard does not dirty state when overrideMute is off and no port change is needed', async () => {
    const pactl = new FakePactlClient([{
        name: 'bt',
        activePort: '',
        portState: {'': {volume: 45, muted: false}},
    }]);

    const guard = new SinkStateGuard(pactl);
    await guard.apply({kind: RouteKind.EXTERNAL, sinkName: 'bt', portName: null}, null);
    assertEqual(guard.isDirty, false);
    assertEqual(pactl.calls.length, 0);
});
