import {AlertDisplayStyle, CallSource, RingMode, RingState} from '../lib/constants.js';
import {CallCoordinator} from '../lib/core/callCoordinator.js';
import {createCallRecord} from '../lib/helpers/callRecord.js';
import {CallTracker} from '../lib/services/callTracker.js';
import {delay} from '../lib/utils/timers.js';
import {FakeAudioManager, FakeView, createFakeSettings, recordEvents} from './fakes.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

const SOUND_DELAY_MS = 40;

function createHarness({settings = {}, ...deps} = {}) {
    const h = {
        audio: new FakeAudioManager(),
        overlay: new FakeView(),
        banner: new FakeView(),
        tracker: new CallTracker(),
        settings: createFakeSettings(settings),
        silence: {},
        mutedPhones: 0,
    };
    h.coordinator = new CallCoordinator({
        settings: h.settings,
        tracker: h.tracker,
        audio: h.audio,
        gsconnect: {
            resolveDeviceName: async () => 'Test Phone',
            activateMuteCall: async () => {
                h.mutedPhones++;
            },
        },
        overlay: h.overlay,
        callBanner: h.banner,
        getSilenceContext: () => h.silence,
        ...deps,
    });
    h.events = recordEvents(h.coordinator, ['real-call-started', 'overlay-alert-closed', 'overlay-alert-mute-toggled']);
    h.destroy = () => {
        h.coordinator.destroy();
        h.tracker.destroy();
    };
    return h;
}

function call(caller = 'Contact 1', overrides = {}) {
    return createCallRecord({
        id: `dev_01|ringing|${caller}`,
        source: CallSource.GSCONNECT,
        deviceId: 'dev_01',
        caller,
        startedAtMs: Date.now(),
        ...overrides,
    });
}

function alertRecord() {
    return createCallRecord({id: 'alert:1', source: CallSource.ALERT, caller: 'Signal lost'});
}

test('CallCoordinator rings and shows a call until it is over', async () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call());
    await delay(SOUND_DELAY_MS);
    assertEqual(h.overlay.isOpen, true);
    assertEqual(h.audio.isRinging, true);
    assertEqual(h.audio.lastConfig.reassertVolume, true);
    assertEqual(h.tracker.activeCall.deviceName, 'Test Phone');

    h.coordinator.handleCallRemoved(call().id);
    assertEqual(h.overlay.isOpen, false);
    assertEqual(h.audio.isRinging, false);
    h.destroy();
});

test('CallCoordinator mute button silences the laptop and rings again', async () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call());
    await delay(SOUND_DELAY_MS);

    h.overlay.emit('toggle-ring-mute');
    assertEqual(h.audio.isRinging, false);
    assertEqual(h.audio.status.code, RingState.MUTED);
    assertEqual(h.overlay.ringMuted, true);

    h.overlay.emit('toggle-ring-mute');
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, true);
    assertEqual(h.overlay.ringMuted, false);
    h.destroy();
});

test('CallCoordinator mute button works while the ringtone is only just starting', async () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call());
    assertEqual(h.audio.isRinging, false);
    h.overlay.emit('toggle-ring-mute');
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, false);
    assertEqual(h.audio.startCalls, 1);
    assertEqual(h.overlay.ringMuted, true);
    h.destroy();
});

test('CallCoordinator follows Do Not Disturb while a phone rings', async () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call());
    await delay(SOUND_DELAY_MS);
    h.coordinator.refreshSilence();
    assertEqual(h.audio.startCalls, 1, 'nothing has changed yet');

    h.silence = {doNotDisturb: true};
    h.coordinator.refreshSilence();
    assertEqual(h.audio.isRinging, false);
    assertEqual(h.overlay.isOpen, true);
    assertEqual(h.overlay.audioStatus.code, RingState.DO_NOT_DISTURB);

    h.silence = {};
    h.coordinator.refreshSilence();
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, true, 'the phone is still ringing');

    h.overlay.emit('toggle-ring-mute');
    h.silence = {doNotDisturb: true};
    h.coordinator.refreshSilence();
    h.silence = {};
    h.coordinator.refreshSilence();
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, false, 'the user muted this call');
    h.destroy();
});

test('CallCoordinator keeps ringing during Quiet Hours if the user switched the sound on', async () => {
    const h = createHarness();
    h.silence = {doNotDisturb: true};
    h.coordinator.handleIncomingCall(call());
    h.overlay.emit('toggle-ring-mute');
    await delay(SOUND_DELAY_MS);
    h.coordinator.refreshSilence();
    assertEqual(h.audio.isRinging, true);
    h.destroy();
});

test('CallCoordinator says where to answer the call', () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call());
    assertEqual(h.overlay.shownCall.details, 'Answer on your phone');
    h.coordinator.handleCallRemoved(call().id);
    h.coordinator.startPreviewCall();
    assertEqual(h.overlay.shownCall.details, 'Silent live preview');
    h.destroy();
});

test('CallCoordinator can unmute a call that Quiet Hours or the silent mode kept quiet', async () => {
    const h = createHarness({settings: {ringMode: RingMode.SILENT}});
    h.coordinator.handleIncomingCall(call());
    assertEqual(h.audio.startCalls, 0);
    assertEqual(h.overlay.audioStatus.code, RingState.SILENT_MODE);
    assertEqual(h.overlay.ringMuted, true);

    h.overlay.emit('toggle-ring-mute');
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, true);
    assertEqual(h.audio.lastConfig.ringMode, RingMode.ALTERNATE);
    h.destroy();
});

test('CallCoordinator says why the laptop stays quiet', () => {
    const h = createHarness({settings: {callDisplayStyle: AlertDisplayStyle.BANNER}});
    h.silence = {
        quietHours: {enabled: true, start: '23:00', end: '07:00'},
        nowDate: new Date(2026, 5, 15, 2, 30),
    };
    h.coordinator.handleIncomingCall(call());
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.banner.audioStatus.code, RingState.QUIET_HOURS);
    assertEqual(h.audio.startCalls, 0);
    h.destroy();
});

test('CallCoordinator stops when the GNOME notification is closed and stays quiet on updates', async () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call());
    await delay(SOUND_DELAY_MS);

    h.coordinator.handleCallDismissed(call().id);
    assertEqual(h.overlay.isOpen, false);
    assertEqual(h.audio.isRinging, false);

    h.coordinator.handleIncomingCall(call('Contact 1', {details: 'updated'}));
    await delay(SOUND_DELAY_MS);
    assertEqual(h.overlay.isOpen, false);
    assertEqual(h.audio.startCalls, 1);

    // The next call of the same person is a different matter.
    h.coordinator.handleCallRemoved(call().id);
    h.coordinator.handleIncomingCall(call());
    assertEqual(h.overlay.isOpen, true);
    h.destroy();
});

test('CallCoordinator lets a real call replace a test, and a test never replaces a call', async () => {
    const h = createHarness();
    h.coordinator.startTestCall();
    await delay(SOUND_DELAY_MS);
    assertEqual(h.coordinator.isTestCallActive, true);

    h.coordinator.handleIncomingCall(call());
    assertEqual(h.coordinator.isTestCallActive, false);
    assertEqual(h.overlay.shownCall.caller, 'Contact 1');

    h.coordinator.startTestCall();
    h.coordinator.startPreviewCall();
    assertEqual(h.overlay.shownCall.caller, 'Contact 1');
    assertEqual(h.tracker.activeCount, 1);
    h.destroy();
});

test('CallCoordinator silences a running alert sound when a call must stay quiet', async () => {
    const h = createHarness({settings: {ringMode: RingMode.SILENT}});
    await h.audio.startRing({});
    h.coordinator.handleIncomingCall(call());
    assertEqual(h.audio.isRinging, false);
    h.destroy();
});

test('CallCoordinator brings the overlay back for a second call while minimized', async () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call('Contact 1'));
    await delay(SOUND_DELAY_MS);
    h.overlay.emit('minimize-requested');
    assertEqual(h.coordinator.isMinimized, true);

    h.coordinator.handleIncomingCall(call('Contact 2'));
    assertEqual(h.coordinator.isMinimized, false);
    assertEqual(h.overlay.isOpen, true);
    assertEqual(h.overlay.shown.activeCount, 2);
    assertEqual(h.audio.startCalls, 1, 'the ringtone must not restart');

    h.coordinator.handleCallRemoved(call('Contact 1').id);
    assertEqual(h.overlay.shownCall.caller, 'Contact 2');
    assertEqual(h.audio.isRinging, true);
    h.destroy();
});

test('CallCoordinator displays nothing while locked and shows the call after unlocking', async () => {
    const h = createHarness({isLocked: true});
    h.coordinator.handleIncomingCall(call());
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, true);
    assertEqual(h.overlay.isOpen, false);

    h.coordinator.setLocked(false);
    assertEqual(h.overlay.isOpen, true);
    assertEqual(h.audio.startCalls, 1);

    h.coordinator.setLocked(true);
    assertEqual(h.overlay.isOpen, false);
    assertEqual(h.audio.isRinging, true);
    h.destroy();
});

test('CallCoordinator starts ringing on unlock if ringing while locked is off', async () => {
    const h = createHarness({isLocked: true});
    h.silence = {lockedSilently: true};
    h.coordinator.handleIncomingCall(call());
    assertEqual(h.audio.startCalls, 0);

    h.silence = {lockedSilently: false};
    h.coordinator.setLocked(false);
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, true);
    h.destroy();
});

test('CallCoordinator keeps closed and muted calls as they were after a pause', async () => {
    const before = createHarness();
    before.coordinator.handleIncomingCall(call('Contact 1'));
    before.coordinator.handleIncomingCall(call('Contact 2'));
    await delay(SOUND_DELAY_MS);
    before.overlay.emit('close-requested');
    before.overlay.emit('toggle-ring-mute');
    const previousState = before.coordinator.pauseState;
    assertDeepEqual(previousState, {dismissedCallIds: [call('Contact 1').id], isRingMuted: true});
    before.destroy();

    const h = createHarness({previousState});
    h.coordinator.handleIncomingCall(call('Contact 1'));
    assertEqual(h.overlay.isOpen, false);
    h.coordinator.handleIncomingCall(call('Contact 2'));
    assertEqual(h.overlay.shownCall.caller, 'Contact 2');
    assertEqual(h.audio.startCalls, 0);

    h.coordinator.finishResume();
    h.coordinator.handleCallRemoved(call('Contact 1').id);
    h.coordinator.handleIncomingCall(call('Contact 1'));
    assertEqual(h.tracker.activeCount, 2, 'a later call is not affected by the old state');
    h.destroy();
});

test('CallCoordinator reports closed overlay alerts once and forwards their mute button', () => {
    const h = createHarness();
    h.coordinator.showOverlayAlert(alertRecord(), {});
    h.overlay.emit('toggle-ring-mute');
    h.overlay.emit('close-requested');
    assertEqual(h.overlay.isOpen, false);
    assertDeepEqual(h.events, [['overlay-alert-mute-toggled'], ['overlay-alert-closed']]);

    h.coordinator.handleIncomingCall(call());
    h.coordinator.stopAllCalls();
    assertDeepEqual(h.events.slice(2), [['real-call-started']], 'no alert was open this time');
    h.destroy();
});

test('CallCoordinator keeps "call ended" on screen when configured, and alerts wait for it', () => {
    const h = createHarness({settings: {autoCloseOnRemove: false}});
    h.coordinator.handleIncomingCall(call());
    h.coordinator.handleCallRemoved(call().id);
    assertEqual(h.overlay.endedCall.caller, 'Contact 1');
    assertEqual(h.coordinator.hasRealActiveCall, false);
    assertEqual(h.coordinator.isBusyWithCall, true);

    h.overlay.emit('close-requested');
    assertEqual(h.overlay.isOpen, false);
    assertEqual(h.coordinator.isBusyWithCall, false);
    h.destroy();
});

test('CallCoordinator Mute Phone closes the overlay and tells the phone', async () => {
    const h = createHarness();
    h.coordinator.handleIncomingCall(call('Contact 1', {muteAction: {actionName: 'device', target: null}}));
    h.overlay.emit('mute-phone-requested');
    await delay(SOUND_DELAY_MS);
    assertEqual(h.mutedPhones, 1);
    assertEqual(h.overlay.isOpen, false);
    assertEqual(h.audio.isRinging, false);
    h.destroy();
});

test('CallCoordinator stops the sound if the overlay cannot be displayed', async () => {
    const h = createHarness();
    h.overlay.showCall = () => {
        throw new Error('expected by this test');
    };
    h.coordinator.handleIncomingCall(call());
    await delay(SOUND_DELAY_MS);
    assertEqual(h.audio.isRinging, false);
    assert(h.coordinator.activeCall === null);
    h.destroy();
});
