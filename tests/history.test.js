import GLib from 'gi://GLib';

import {CallDirection, CallOutcome, CallSource} from '../lib/constants.js';
import {CallHistoryRecorder} from '../lib/core/callHistoryRecorder.js';
import {
    appendHistoryEntry,
    applyHistoryRetention,
    computeHistoryStats,
    exportHistoryCsv,
    filterHistoryEntries,
    parseHistoryFile,
    removeHistoryEntry,
    serializeHistoryFile,
} from '../lib/helpers/callHistory.js';
import {parseTalkingNotification} from '../lib/helpers/callNotificationParser.js';
import {createCallRecord} from '../lib/helpers/callRecord.js';
import {CallHistoryStore} from '../lib/services/callHistoryStore.js';
import {withTempDir} from './fakes.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

function createFakeSettings({
    enabled = true,
    trackOutgoing = true,
    unlimited = false,
    limit = 200,
} = {}) {
    let touches = 0;
    return {
        get callHistoryEnabled() {
            return enabled;
        },
        set callHistoryEnabled(v) {
            enabled = v;
        },
        get callHistoryTrackOutgoing() {
            return trackOutgoing;
        },
        set callHistoryTrackOutgoing(v) {
            trackOutgoing = v;
        },
        getCallHistoryRetention() {
            return {unlimited, limit};
        },
        touchCallHistoryUpdated() {
            touches++;
        },
        get touches() {
            return touches;
        },
    };
}

function createMemoryStore() {
    let entries = [];
    return {
        get entries() {
            return entries;
        },
        async load() {
            return entries;
        },
        async append(entry, retention) {
            entries = appendHistoryEntry(entries, entry, retention);
            return entries;
        },
        async remove(id) {
            entries = removeHistoryEntry(entries, id);
            return entries;
        },
        async enforceRetention(retention) {
            const trimmed = applyHistoryRetention(entries, retention);
            const changed = trimmed.length !== entries.length;
            entries = trimmed;
            return {entries, changed};
        },
        async clear() {
            entries = [];
            return entries;
        },
    };
}

test('parseTalkingNotification extracts deviceId and caller for |talking| only', () => {
    const ok = parseTalkingNotification({
        id: 'device_demo_01|talking|Alex Rivera',
        title: 'Alex Rivera',
        body: 'Ongoing call',
    });
    assertEqual(ok?.deviceId, 'device_demo_01');
    assertEqual(ok?.caller, 'Alex Rivera');

    assertEqual(parseTalkingNotification({id: 'device_demo_01|ringing|Alex Rivera'}), null);
    assertEqual(parseTalkingNotification({id: 'device_demo_01|0|com.whatsapp|1'}), null);
});

test('callHistory retention caps entries when limited and keeps all when unlimited', () => {
    let list = [];
    for (let i = 1; i <= 15; i++) {
        list = appendHistoryEntry(
            list,
            {id: `c${i}`, caller: `Caller ${i}`, startedAtMs: 1_700_000_000_000 + i * 1000},
            {unlimited: false, limit: 10}
        );
    }
    assertEqual(list.length, 10);
    assertEqual(list[0].id, 'c15');
    assertEqual(list[9].id, 'c6');

    let unlimitedList = [];
    for (let i = 1; i <= 25; i++) {
        unlimitedList = appendHistoryEntry(
            unlimitedList,
            {id: `u${i}`, caller: `Caller ${i}`, startedAtMs: 1_700_000_000_000 + i * 1000},
            {unlimited: true, limit: 10}
        );
    }
    assertEqual(unlimitedList.length, 25);
});

test('callHistory filter, stats, JSON round-trip and CSV export handle Arabic & commas', () => {
    const entries = [
        {
            id: 'a1',
            deviceName: 'My Phone',
            caller: 'أليكس, "VIP"',
            details: 'Mobile',
            direction: CallDirection.INCOMING,
            outcome: CallOutcome.ANSWERED,
            startedAtMs: 1_700_000_000_000,
            answeredAtMs: 1_700_000_012_000,
            endedAtMs: 1_700_000_132_000,
            ringDurationSec: 12,
            talkDurationSec: 120,
            mutedOnLaptop: false,
        },
        {
            id: 'm1',
            deviceName: 'My Phone',
            caller: 'Jordan Lee',
            details: 'Work',
            direction: CallDirection.INCOMING,
            outcome: CallOutcome.MISSED,
            startedAtMs: 1_700_000_500_000,
            answeredAtMs: null,
            endedAtMs: 1_700_000_520_000,
            ringDurationSec: 20,
            talkDurationSec: 0,
            mutedOnLaptop: true,
        },
        {
            id: 'o1',
            deviceName: 'My Phone',
            caller: 'Sam Chen',
            details: 'Ongoing call',
            direction: CallDirection.OUTGOING,
            outcome: CallOutcome.OUTGOING,
            startedAtMs: 1_700_000_900_000,
            answeredAtMs: 1_700_000_900_000,
            endedAtMs: 1_700_000_945_000,
            ringDurationSec: 0,
            talkDurationSec: 45,
            mutedOnLaptop: false,
        },
    ];

    const parsed = parseHistoryFile(serializeHistoryFile(entries));
    assertEqual(parsed.length, 3);
    assertEqual(parsed[0].caller, 'أليكس, "VIP"');
    assertEqual(parsed[1].mutedOnLaptop, true);

    const stats = computeHistoryStats(parsed);
    assertEqual(stats.total, 3);
    assertEqual(stats.answered, 1);
    assertEqual(stats.missed, 1);
    assertEqual(stats.outgoing, 1);
    assertEqual(stats.totalTalkSec, 165);

    assertEqual(filterHistoryEntries(parsed, {outcome: CallOutcome.MISSED}).length, 1);
    assertEqual(filterHistoryEntries(parsed, {query: 'jordan'}).length, 1);
    assertEqual(filterHistoryEntries(parsed, {query: 'أليكس'}).length, 1);

    const csv = exportHistoryCsv(parsed);
    assert(csv.startsWith('\uFEFFDateTime,Caller,'), 'CSV should start with UTF-8 BOM and header');
    assert(csv.includes('"أليكس, ""VIP"""'), 'CSV should RFC-4180 quote commas and double quotes');
    assert(csv.includes('02:00'), 'CSV should include formatted talk duration');
});

test('CallHistoryRecorder merges ringing->talking handoff into one ANSWERED entry', async () => {
    let clock = 1_700_000_000_000;
    const settings = createFakeSettings({enabled: true});
    const store = createMemoryStore();
    const recorder = new CallHistoryRecorder({
        settings,
        store,
        now: () => clock,
        answerGraceMs: 200,
    });

    const call = createCallRecord({
        id: 'dev_01|ringing|Alex Rivera',
        source: CallSource.GSCONNECT,
        deviceId: 'dev_01',
        deviceName: 'My Phone',
        caller: 'Alex Rivera',
        details: 'Incoming call',
        startedAtMs: clock,
    });

    recorder.handleRingingStarted(call);
    clock += 14_000;
    // GSConnect hides |ringing| BEFORE showing |talking| when answered:
    recorder.handleRingingEnded(call.id);
    clock += 50;
    recorder.handleTalkingStarted({
        id: 'dev_01|talking|Alex Rivera',
        deviceId: 'dev_01',
        caller: 'Alex Rivera',
        details: 'Ongoing call',
    });
    clock += 95_000;
    recorder.handleTalkingEnded('dev_01|talking|Alex Rivera');

    await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 260, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));

    assertEqual(store.entries.length, 1, 'Should record exactly ONE entry, not missed + outgoing');
    assertEqual(store.entries[0].outcome, CallOutcome.ANSWERED);
    assertEqual(store.entries[0].direction, CallDirection.INCOMING);
    assertEqual(store.entries[0].ringDurationSec, 14);
    assertEqual(store.entries[0].talkDurationSec, 95);
    assertEqual(store.entries[0].deviceName, 'My Phone');
    recorder.destroy();
});

test('CallHistoryRecorder logs MISSED with ring duration and ignores Test/Preview/disabled', async () => {
    let clock = 1_700_000_100_000;
    const settings = createFakeSettings({enabled: true, trackOutgoing: false});
    const store = createMemoryStore();
    const recorder = new CallHistoryRecorder({
        settings,
        store,
        now: () => clock,
        answerGraceMs: 0,
    });

    // Test & Preview calls must NEVER be logged.
    const testCall = createCallRecord({
        id: '__test__|ringing|demo',
        source: CallSource.TEST,
        caller: 'Incoming Test Call',
        startedAtMs: clock,
    });
    recorder.handleRingingStarted(testCall);
    clock += 5_000;
    recorder.handleRingingEnded(testCall.id);

    // Outgoing call ignored when trackOutgoing is false.
    recorder.handleTalkingStarted({id: 'dev_01|talking|Sam', deviceId: 'dev_01', caller: 'Sam'});
    clock += 10_000;
    recorder.handleTalkingEnded('dev_01|talking|Sam');

    // Real missed incoming call with Mute Phone clicked.
    const missedCall = createCallRecord({
        id: 'dev_01|ringing|Taylor',
        source: CallSource.GSCONNECT,
        deviceId: 'dev_01',
        caller: 'Taylor',
        startedAtMs: clock,
    });
    recorder.handleRingingStarted(missedCall);
    recorder.handleMutedOnLaptop(missedCall);
    clock += 18_000;
    recorder.handleRingingEnded(missedCall.id);

    // When disabled, new real calls are ignored.
    settings.callHistoryEnabled = false;
    const ignoredCall = createCallRecord({
        id: 'dev_01|ringing|Morgan',
        source: CallSource.GSCONNECT,
        deviceId: 'dev_01',
        caller: 'Morgan',
        startedAtMs: clock,
    });
    recorder.handleRingingStarted(ignoredCall);
    clock += 6_000;
    recorder.handleRingingEnded(ignoredCall.id);

    await new Promise(resolve => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));

    assertEqual(store.entries.length, 1);
    assertEqual(store.entries[0].caller, 'Taylor');
    assertEqual(store.entries[0].outcome, CallOutcome.MISSED);
    assertEqual(store.entries[0].ringDurationSec, 18);
    assertEqual(store.entries[0].talkDurationSec, 0);
    assertEqual(store.entries[0].mutedOnLaptop, true);
    recorder.destroy();
});

test('CallHistoryStore persists, removes, trims, and clears async on disk', () => withTempDir(async directory => {
    const store = new CallHistoryStore({filePath: `${directory}/data/call-history.json`, writeDelayMs: 0});

    assertEqual((await store.load()).length, 0);
    await store.append({id: 'h1', caller: 'One', outcome: CallOutcome.ANSWERED, ringDurationSec: 5, talkDurationSec: 30});
    await store.append({id: 'h2', caller: 'Two', outcome: CallOutcome.MISSED, ringDurationSec: 12, talkDurationSec: 0});
    const loaded = await store.load();
    assertEqual(loaded.length, 2);
    assertEqual(loaded[0].id, 'h2');

    await store.remove('h2');
    assertEqual((await store.load()).length, 1);

    const noTrim = await store.enforceRetention({unlimited: false, limit: 10});
    assertEqual(noTrim.changed, false);

    await store.clear();
    assertEqual((await store.load()).length, 0);
}));

test('CallHistoryRecorder flushes earlier missed ring if same caller calls again inside grace window', async () => {
    let clock = 1_700_000_200_000;
    const settings = createFakeSettings({enabled: true});
    const store = createMemoryStore();
    const recorder = new CallHistoryRecorder({
        settings,
        store,
        now: () => clock,
        answerGraceMs: 2000,
    });

    // Call 1 rings 10s then ends (missed) -> enters 2s grace window
    const call1 = createCallRecord({
        id: 'dev_01|ringing|Alex Rivera',
        source: CallSource.GSCONNECT,
        deviceId: 'dev_01',
        caller: 'Alex Rivera',
        startedAtMs: clock,
    });
    recorder.handleRingingStarted(call1);
    clock += 10_000;
    recorder.handleRingingEnded(call1.id);

    // 1 second later (still inside grace window!), Call 2 from SAME caller rings 6s and is answered
    clock += 1_000;
    const call2 = createCallRecord({
        id: 'dev_01|ringing|Alex Rivera',
        source: CallSource.GSCONNECT,
        deviceId: 'dev_01',
        caller: 'Alex Rivera',
        startedAtMs: clock,
    });
    recorder.handleRingingStarted(call2);
    clock += 6_000;
    recorder.handleRingingEnded(call2.id);
    clock += 50;
    recorder.handleTalkingStarted({
        id: 'dev_01|talking|Alex Rivera',
        deviceId: 'dev_01',
        caller: 'Alex Rivera',
    });
    clock += 42_000;
    recorder.handleTalkingEnded('dev_01|talking|Alex Rivera');

    await new Promise(resolve => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));

    assertEqual(store.entries.length, 2, 'Should log Call 1 as MISSED and Call 2 as ANSWERED');
    assertEqual(store.entries[0].outcome, CallOutcome.ANSWERED);
    assertEqual(store.entries[0].ringDurationSec, 6);
    assertEqual(store.entries[0].talkDurationSec, 42);
    assertEqual(store.entries[1].outcome, CallOutcome.MISSED);
    assertEqual(store.entries[1].ringDurationSec, 10);
    assertEqual(store.entries[1].talkDurationSec, 0);
    recorder.destroy();
});

function answeredCallSetup(options = {}) {
    const clock = {ms: 1_700_000_000_000};
    const store = createMemoryStore();
    const createRecorder = previousSessions => new CallHistoryRecorder({
        settings: createFakeSettings(options),
        store,
        now: () => clock.ms,
        previousSessions,
    });
    const call = createCallRecord({
        id: 'dev_01|ringing|Alex Rivera',
        source: CallSource.GSCONNECT,
        deviceId: 'dev_01',
        caller: 'Alex Rivera',
        startedAtMs: clock.ms,
    });
    const talking = {id: 'dev_01|talking|Alex Rivera', deviceId: 'dev_01', caller: 'Alex Rivera'};
    return {clock, store, createRecorder, call, talking};
}

test('CallHistoryRecorder saves an open call when the extension is disabled', () => {
    const {clock, store, createRecorder, call} = answeredCallSetup();
    const recorder = createRecorder();
    recorder.handleRingingStarted(call);
    clock.ms += 8_000;
    recorder.destroy();
    assertEqual(store.entries.length, 1);
    assertEqual(store.entries[0].outcome, CallOutcome.MISSED);
    assertEqual(store.entries[0].ringDurationSec, 8);
});

test('CallHistoryRecorder keeps one entry for a call that continues after a pause', () => {
    const {clock, store, createRecorder, call, talking} = answeredCallSetup();
    const first = createRecorder();
    first.handleRingingStarted(call);
    clock.ms += 8_000;
    const sessions = first.destroy();

    // The call was answered while the extension was paused.
    clock.ms += 1_000;
    const second = createRecorder(sessions);
    second.handleTalkingStarted({...talking, startedAtMs: clock.ms});
    second.finishResume();
    clock.ms += 30_000;
    const talkingSessions = second.destroy();
    assertEqual(store.entries.length, 1);
    assertEqual(store.entries[0].outcome, CallOutcome.ANSWERED);

    const third = createRecorder(talkingSessions);
    third.handleTalkingStarted({...talking, startedAtMs: clock.ms});
    third.finishResume();
    clock.ms += 60_000;
    third.handleTalkingEnded(talking.id);
    assertEqual(store.entries.length, 1);
    assertEqual(store.entries[0].ringDurationSec, 9);
    assertEqual(store.entries[0].talkDurationSec, 90);
    third.destroy();
});

test('CallHistoryRecorder closes calls that ended during a pause', () => {
    const {clock, store, createRecorder, call} = answeredCallSetup();
    const first = createRecorder();
    first.handleRingingStarted(call);
    clock.ms += 5_000;
    const sessions = first.destroy();

    clock.ms += 600_000;
    const second = createRecorder(sessions);
    second.finishResume();
    assertEqual(store.entries.length, 1);
    assertEqual(store.entries[0].ringDurationSec, 5, 'the pause does not count as ringing');
    second.destroy();
});

test('CSV export neutralises formulas but keeps phone numbers', () => {
    const base = {outcome: CallOutcome.MISSED, startedAtMs: 1_700_000_000_000};
    const csv = exportHistoryCsv(parseHistoryFile(serializeHistoryFile([
        {...base, id: 'c1', caller: '=HYPERLINK("http://example.com")'},
        {...base, id: 'c2', caller: '@SUM(A1)'},
        {...base, id: 'c3', caller: '+20 100 000 0000'},
    ])));
    const callers = csv.split('\r\n').slice(1).filter(Boolean).map(line => line.split(',')[1]);
    assertDeepEqual(callers.sort(), [
        '"\'=HYPERLINK(""http://example.com"")"',
        "'@SUM(A1)",
        '+20 100 000 0000',
    ].sort());
});
