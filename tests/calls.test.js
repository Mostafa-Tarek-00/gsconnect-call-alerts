import GLib from 'gi://GLib';

import {CallSource, GSConnect} from '../lib/constants.js';
import {
    createFallbackCall,
    createGsconnectCall,
    extractMuteAction,
    parseGsconnectNotificationId,
} from '../lib/helpers/callNotificationParser.js';
import {CallTracker} from '../lib/services/callTracker.js';
import {parseManagedDevices} from '../lib/services/gsconnectClient.js';
import {assert, assertEqual, test} from './harness.js';

const FAKE_DEVICE_ID = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';

function makeRingingVariant(deviceId, includeMute = true) {
    const dict = {
        title: new GLib.Variant('s', 'أحمد'),
        body: new GLib.Variant('s', 'Incoming call'),
    };
    if (includeMute) {
        const target = new GLib.Variant('(ssbv)', [deviceId, 'muteCall', false, new GLib.Variant('s', '')]);
        dict.buttons = new GLib.Variant('aa{sv}', [{
            label: new GLib.Variant('s', 'Mute'),
            action: new GLib.Variant('s', 'app.device'),
            target,
        }]);
    }
    return new GLib.Variant('a{sv}', dict);
}

test('parseGsconnectNotificationId handles Arabic caller names and pipe chars', () => {
    const parsed = parseGsconnectNotificationId(`${FAKE_DEVICE_ID}|ringing|أحمد`);
    assertEqual(parsed.deviceId, FAKE_DEVICE_ID);
    assertEqual(parsed.state, 'ringing');
    assertEqual(parsed.caller, 'أحمد');

    assertEqual(parseGsconnectNotificationId('not-a-valid-id'), null);
    assertEqual(parseGsconnectNotificationId(null), null);
});

test('createGsconnectCall accepts only |ringing| and extracts muteCall dynamically', () => {
    const call = createGsconnectCall({
        id: `${FAKE_DEVICE_ID}|ringing|أحمد`,
        title: 'أحمد',
        body: 'Incoming call',
        serialized: makeRingingVariant(FAKE_DEVICE_ID, true),
    });

    assert(call !== null, 'ringing notification must produce a CallRecord');
    assertEqual(call.source, CallSource.GSCONNECT);
    assertEqual(call.deviceId, FAKE_DEVICE_ID);
    assertEqual(call.caller, 'أحمد');
    assert(call.muteAction !== null, 'muteAction should be extracted');
    assertEqual(call.muteAction.actionName, 'device');

    const activateParams = new GLib.Variant('(sava{sv})', [
        call.muteAction.actionName,
        [call.muteAction.target],
        {},
    ]);
    assert(activateParams.print(true).includes('muteCall'));

    const withoutMute = createGsconnectCall({
        id: `${FAKE_DEVICE_ID}|ringing|Alice`,
        title: 'Alice',
        body: 'Incoming call',
        serialized: makeRingingVariant(FAKE_DEVICE_ID, false),
    });
    assertEqual(withoutMute.muteAction, null);
    assertEqual(extractMuteAction(null), null);
});

test('createGsconnectCall ignores talking, incallui, battery and missed notifications', () => {
    const ignoredIds = [
        `${FAKE_DEVICE_ID}|talking|Contact B`,
        `${FAKE_DEVICE_ID}|0|com.android.incallui|2|null|1001`,
        `${FAKE_DEVICE_ID}|battery|low`,
        `${FAKE_DEVICE_ID}|missed|Bob`,
        `${FAKE_DEVICE_ID}|outgoing|Bob`,
        `${FAKE_DEVICE_ID}|ended|Bob`,
    ];
    for (const id of ignoredIds)
        assertEqual(createGsconnectCall({id, title: 'X', body: 'Y'}), null, `Must ignore ${id}`);
});

test('createFallbackCall matches incoming keywords and ignores ended/missed/outgoing', () => {
    const incomingEn = createFallbackCall({summary: 'Alice', body: 'Incoming call from +123'});
    assert(incomingEn !== null);
    assertEqual(incomingEn.source, CallSource.FDO_FALLBACK);

    const incomingAr = createFallbackCall({summary: 'أحمد', body: 'مكالمة واردة'});
    assert(incomingAr !== null);

    assertEqual(createFallbackCall({summary: 'Alice', body: 'Missed incoming call'}), null);
    assertEqual(createFallbackCall({summary: 'Alice', body: 'Ongoing call'}), null);
    assertEqual(createFallbackCall({summary: 'Alice', body: 'مكالمة فائتة'}), null);
    assertEqual(createFallbackCall({summary: 'Battery', body: 'Full'}), null);
});

test('CallTracker handles multiple connected phones, dismissal and device name resolution', () => {
    const tracker = new CallTracker();
    const callA = createGsconnectCall({id: 'devAAAA|ringing|Alice', title: 'Alice', body: 'Incoming'});
    const callB = createGsconnectCall({id: 'devBBBB|ringing|Bob', title: 'Bob', body: 'Incoming'});

    tracker.upsert(callA);
    tracker.upsert(callB);
    assertEqual(tracker.activeCount, 2);
    assertEqual(tracker.activeCall.id, callA.id);

    tracker.setDeviceName('devAAAA', 'Phone One');
    assertEqual(tracker.activeCall.deviceName, 'Phone One');

    tracker.dismiss(callA.id);
    assertEqual(tracker.activeCount, 1);
    assertEqual(tracker.activeCall.id, callB.id);

    tracker.upsert(callA);
    assertEqual(tracker.activeCall.id, callB.id, 'Upsert must preserve dismissed=true');

    tracker.remove(callB.id);
    assertEqual(tracker.activeCall, null);
    tracker.destroy();
});

test('parseManagedDevices parses GSConnect GetManagedObjects variant', () => {
    const reply = new GLib.Variant('(a{oa{sa{sv}}})', [{
        '/org/gnome/Shell/Extensions/GSConnect/Device/abc12345': {
            [GSConnect.DEVICE_INTERFACE]: {
                Id: new GLib.Variant('s', 'abc12345'),
                Name: new GLib.Variant('s', 'My Phone'),
                Connected: new GLib.Variant('b', true),
                Paired: new GLib.Variant('b', true),
                Type: new GLib.Variant('s', 'phone'),
            },
        },
    }]);

    const devices = parseManagedDevices(reply);
    assertEqual(devices.length, 1);
    assertEqual(devices[0].id, 'abc12345');
    assertEqual(devices[0].name, 'My Phone');
    assertEqual(devices[0].connected, true);
});
