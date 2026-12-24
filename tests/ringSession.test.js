import {RouteKind} from '../lib/constants.js';
import {RingSession} from '../lib/services/audio/ringSession.js';
import {assertEqual, test} from './harness.js';

const SPEAKER = {route: {kind: RouteKind.SPEAKER, sinkName: 'internal', portName: null}, volume: 25};
const HEADSET = {route: {kind: RouteKind.EXTERNAL, sinkName: 'bt', portName: null}, volume: 50};

/** Runs a session to its natural end. */
function run({stops, maxCycles = null, plays = () => true, routes = () => true}) {
    const played = [];
    const guard = {apply: async route => routes(route.sinkName), reassert: async () => {}};
    const player = {
        async playOnce({sinkName}) {
            played.push(sinkName);
            return plays(played.length, sinkName);
        },
        killAll() {},
    };
    return new Promise(resolve => {
        new RingSession({guard, player}).start({
            plan: {lanes: [{stops}]},
            file: '/tone.oga',
            pauseMs: 1,
            maxCycles,
            onAllLanesFailed: () => resolve({result: 'failed', played}),
            onCompleted: () => resolve({result: 'completed', played}),
        });
    });
}

test('RingSession counts only sounds that were really played', async () => {
    const {result, played} = await run({stops: [SPEAKER], maxCycles: 2, plays: attempt => attempt !== 1});
    assertEqual(result, 'completed');
    assertEqual(played.length, 3);
});

test('RingSession fails when its output disappears, instead of playing into nothing', async () => {
    const {result, played} = await run({stops: [HEADSET], routes: () => false});
    assertEqual(result, 'failed');
    assertEqual(played.length, 0);
});

test('RingSession continues with the other output of an alternating lane', async () => {
    const {result, played} = await run({
        stops: [HEADSET, SPEAKER],
        maxCycles: 3,
        routes: sinkName => sinkName !== 'bt',
    });
    assertEqual(result, 'completed');
    assertEqual(played.every(sinkName => sinkName === 'internal'), true);
});
