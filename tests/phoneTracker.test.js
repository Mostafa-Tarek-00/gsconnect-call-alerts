import {NotificationTiming} from '../lib/constants.js';
import {PhoneNotificationTracker} from '../lib/services/phoneNotificationTracker.js';
import {delay} from '../lib/utils/timers.js';
import {recordEvents} from './fakes.js';
import {assertDeepEqual, assertEqual, test} from './harness.js';

const DEVICE = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
const RINGING = `${DEVICE}|ringing|Contact 1`;
const TALKING = `${DEVICE}|talking|Contact 1`;
const MACRODROID = `${DEVICE}|0|com.arlosoft.macrodroid|42|null|1001`;
const REPLY_UUIDS = ['0f8fad5b-d9cb-469f-a165-70867728950e', '7c9e6679-7425-40de-944b-e07fc1f90ae7'];
const EVENTS = [
    'call-added', 'call-dismissed', 'call-removed',
    'talking-started', 'talking-ended',
    'notification-observed', 'observed-removed',
];

function createTracker({maxRingMs = 120_000} = {}) {
    const clock = {ms: 1_700_000_000_000};
    const tracker = new PhoneNotificationTracker({getMaxRingMs: () => maxRingMs, now: () => clock.ms});
    const events = recordEvents(tracker, EVENTS);
    return {tracker, clock, events, names: () => events.map(([name]) => name)};
}

function alert(overrides = {}) {
    return {id: MACRODROID, title: 'MacroDroid', body: 'Network: Signal lost', ...overrides};
}

test('PhoneNotificationTracker reports an update of a visible notification as a new event', () => {
    const {tracker, clock, events} = createTracker();
    tracker.post(alert());
    clock.ms += 60_000;
    tracker.post(alert({body: 'Network: Signal is back'}));
    assertDeepEqual(events.map(([, n]) => [n.body, n.isRepeat]), [['Signal lost', false], ['Signal is back', false]]);
    tracker.destroy();
});

test('PhoneNotificationTracker reports the same text again as a repeat', () => {
    const {tracker, clock, events} = createTracker();
    tracker.post(alert());
    clock.ms += NotificationTiming.ICON_REFRESH_MS - 1;
    tracker.post(alert());
    assertEqual(events.length, 1, 'GSConnect posts twice when the app icon arrives');

    clock.ms += 60_000;
    tracker.post(alert());
    assertEqual(events.length, 2);
    assertEqual(events[1][1].isRepeat, true);
    tracker.destroy();
});

test('PhoneNotificationTracker ignores what the phone sends again after reconnecting', () => {
    const {tracker, clock, events} = createTracker();
    tracker.post(alert());
    clock.ms += 600_000;
    tracker.handleDeviceConnected(DEVICE);
    clock.ms += 2_000;
    tracker.post(alert());
    assertEqual(events.length, 1, 'unchanged notifications are only being synchronised');

    tracker.post(alert({body: 'Network: Wi-Fi off'}));
    assertEqual(events.length, 2, 'a change that happened while disconnected is new');
    tracker.destroy();
});

test('PhoneNotificationTracker reports the same text again soon after reconnecting', () => {
    const {tracker, clock, events} = createTracker();
    const chat = {id: `${DEVICE}|0|com.whatsapp|5|null|10`, title: 'WhatsApp', body: 'Contact 1: Hello'};
    tracker.post(alert());
    tracker.post(chat);
    clock.ms += 600_000;

    const count = events.length;
    tracker.handleDeviceConnected(DEVICE);
    for (const notification of [alert(), chat]) {
        clock.ms += 3_000;
        tracker.post(notification);
    }
    assertEqual(events.length, count, 'sent again, one after the other');

    clock.ms += NotificationTiming.ICON_REFRESH_MS;
    tracker.post(alert());
    assertEqual(events.length, count + 1, 'the phone sends each only once, so this one is new');
    tracker.destroy();
});

test('PhoneNotificationTracker stops expecting old notifications after a pause', () => {
    const {tracker, clock, events} = createTracker();
    tracker.post(alert());
    clock.ms += 600_000;
    tracker.handleDeviceConnected(DEVICE);
    clock.ms += NotificationTiming.RECONNECT_REPLAY_START_MS + 1;
    tracker.post(alert());
    assertEqual(events.length, 2);
    tracker.destroy();
});

test('PhoneNotificationTracker recognises a chat although its reply id changes', () => {
    const {tracker, clock, events} = createTracker();
    const chat = `${DEVICE}|0|com.whatsapp|5|null|10`;
    for (const uuid of REPLY_UUIDS) {
        tracker.post({id: `${chat}|${uuid}`, title: 'WhatsApp', body: 'Contact 1: Hello'});
        clock.ms += 60_000;
    }
    assertDeepEqual(events.map(([, n]) => n.isRepeat), [false, true]);

    // GSConnect withdraws it without the reply id.
    tracker.withdraw(chat);
    assertDeepEqual(events.at(-1), ['observed-removed', chat]);
    tracker.destroy();
});

test('PhoneNotificationTracker ends a call even if the user closed its notification before', () => {
    const {tracker, names} = createTracker();
    tracker.post({id: RINGING, title: 'Contact 1'});
    tracker.dismiss(RINGING);
    tracker.withdraw(RINGING);
    assertDeepEqual(names(), ['call-added', 'call-dismissed', 'call-removed']);
    tracker.destroy();
});

test('PhoneNotificationTracker reports a second call although the first one never ended', () => {
    const {tracker, clock, names, events} = createTracker();
    tracker.post({id: RINGING, title: 'Contact 1'});
    clock.ms += 2_000;
    tracker.post({id: RINGING, title: 'Contact 1', body: 'Incoming call'});
    assertDeepEqual(names(), ['call-added', 'call-added']);
    assertEqual(events[1][1].startedAtMs, events[0][1].startedAtMs, 'an update keeps the start time');

    clock.ms += 90_000;
    tracker.post({id: RINGING, title: 'Contact 1'});
    assertDeepEqual(names().slice(2), ['call-removed', 'call-added']);
    assertEqual(events.at(-1)[1].startedAtMs, clock.ms);
    tracker.destroy();
});

test('PhoneNotificationTracker gives up on a call whose end is never reported', async () => {
    const {tracker, names} = createTracker({maxRingMs: 30});
    tracker.post({id: RINGING, title: 'Contact 1'});
    await delay(80);
    assertDeepEqual(names(), ['call-added', 'call-removed']);
    tracker.withdraw(RINGING);
    assertEqual(names().filter(name => name === 'call-removed').length, 1);
    tracker.destroy();
});

test('PhoneNotificationTracker ignores leftovers of old calls and alerts on the first start', () => {
    const {tracker, clock, names} = createTracker();
    tracker.resume([
        {id: RINGING, title: 'Contact 1', postedAtMs: clock.ms - 3 * 86_400_000},
        {id: TALKING, title: 'Contact 1', postedAtMs: clock.ms - 5_000},
        alert({postedAtMs: clock.ms - 60_000}),
    ]);
    assertDeepEqual(names(), []);

    // The leftover must not hide the next call of the same person.
    tracker.post({id: RINGING, title: 'Contact 1'});
    assertDeepEqual(names(), ['call-added']);
    tracker.destroy();
});

test('PhoneNotificationTracker continues after a pause and reports only what is new', () => {
    const first = createTracker();
    const startedAtMs = first.clock.ms;
    first.tracker.post({id: RINGING, title: 'Contact 1'});
    first.tracker.post(alert());
    const state = first.tracker.state;
    first.tracker.destroy();

    const {tracker, clock, events} = createTracker();
    clock.ms = startedAtMs + 10_000;
    tracker.resume([
        {id: RINGING, title: 'Contact 1', postedAtMs: startedAtMs},
        alert({postedAtMs: startedAtMs}),
        alert({id: `${DEVICE}|0|com.whatsapp|5|null|10`, body: 'Contact 1: Hi', postedAtMs: startedAtMs + 5_000}),
    ], state);
    assertDeepEqual(events.map(([name, value]) => [name, value.id ?? value.appId]), [
        ['call-added', RINGING],
        ['notification-observed', 'com.whatsapp'],
    ]);
    assertEqual(events[0][1].startedAtMs, startedAtMs);
    tracker.destroy();
});

test('PhoneNotificationTracker reports answered calls and freedesktop fallback calls', () => {
    const {tracker, names} = createTracker();
    tracker.post({id: TALKING, title: 'Contact 1'});
    tracker.withdraw(TALKING);
    assertDeepEqual(names(), ['talking-started', 'talking-ended']);

    const id = tracker.postFallback({title: 'Contact 1', body: 'Incoming call'});
    tracker.withdraw(id);
    assertDeepEqual(names().slice(2), ['call-added', 'call-removed']);
    assertEqual(tracker.postFallback({title: 'Battery', body: 'Low'}), null);
    tracker.destroy();
});
