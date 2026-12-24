import {
    AlertBlocker,
    AlertDisplayStyle,
    AlertSoundMode,
    MAX_DEFERRED_ALERTS,
    MessageHistoryMode,
    RingState,
} from '../lib/constants.js';
import {AlertCoordinator} from '../lib/core/alertCoordinator.js';
import {AlertQueue} from '../lib/core/alertQueue.js';
import {createAlertRule} from '../lib/helpers/alertRule.js';
import {delay} from '../lib/utils/timers.js';
import {FakeAudioManager, FakeView, createFakeSettings} from './fakes.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

const MACRODROID = 'com.arlosoft.macrodroid';
const WHATSAPP = 'com.whatsapp';

function createHarness({rules = [], settings = {}, ...deps} = {}) {
    const harness = {
        audio: new FakeAudioManager(),
        banner: new FakeView(),
        overlayTitles: [],
        isOverlayOpen: false,
        blocker: null,
        silence: {},
        testCallsClosed: 0,
        clock: 1_700_000_000_000,
    };
    harness.coordinator = new AlertCoordinator({
        settings: createFakeSettings({customAlertRules: rules, ...settings}),
        audio: harness.audio,
        banner: harness.banner,
        now: () => harness.clock,
        getSilenceContext: () => harness.silence,
        getBlocker: () => harness.blocker,
        showOverlayAlert: record => {
            harness.isOverlayOpen = true;
            harness.overlayTitles.push(record.caller);
        },
        dismissOverlayAlert: () => {
            harness.isOverlayOpen = false;
        },
        closeTestCall: () => {
            harness.testCallsClosed++;
        },
        ...deps,
    });
    harness.notify = (appId, overrides = {}) => harness.coordinator.handleObservedNotification({
        deviceId: 'dev1',
        appId,
        appName: appId,
        title: 'Alert',
        body: 'Signal lost',
        notificationId: `dev1|0|${appId}|1`,
        receivedAtMs: harness.clock,
        isRepeat: false,
        ...overrides,
    });
    return harness;
}

function bannerRule(appId, overrides = {}) {
    return createAlertRule({
        id: `rule-${appId}`,
        name: appId,
        appId,
        displayStyle: AlertDisplayStyle.BANNER,
        soundMode: AlertSoundMode.LOOP,
        autoDismissSec: 0,
        cooldownSec: 5,
        ...overrides,
    });
}

test('AlertCoordinator stops looping test audio cleanly when auto-dismiss closes an overlay rule', async () => {
    const rule = bannerRule(MACRODROID, {displayStyle: AlertDisplayStyle.OVERLAY, autoDismissSec: 1});
    const h = createHarness({rules: [rule]});

    h.coordinator.testRule(rule.id);
    await delay(60);
    assertEqual(h.isOverlayOpen, true);
    assertEqual(h.audio.isRinging, true);

    await delay(1150);
    assertEqual(h.isOverlayOpen, false, 'Overlay must close when autoDismissSec expires');
    assertEqual(h.audio.isRinging, false, 'Looping audio MUST stop when autoDismissSec closes the alert');
    assertEqual(h.audio.stopCalls, 1);
    h.coordinator.destroy();
});

test('AlertCoordinator closes an alert when it is cleared on the phone', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID)]});

    h.notify(MACRODROID);
    await delay(40);
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.audio.isRinging, true);

    h.coordinator.handleObservedRemoved(`dev1|0|${MACRODROID}|1`);
    assertEqual(h.banner.isOpen, false);
    assertEqual(h.audio.isRinging, false);
    h.coordinator.destroy();
});

test('AlertCoordinator alerts again for an unchanged automation alert, but not for a chat', () => {
    const h = createHarness({rules: [
        bannerRule(MACRODROID, {soundMode: AlertSoundMode.SILENT, cooldownSec: 0}),
        bannerRule(WHATSAPP, {soundMode: AlertSoundMode.SILENT, cooldownSec: 0}),
    ]});

    h.notify(MACRODROID);
    h.coordinator.dismissActiveAlert();
    h.notify(MACRODROID, {isRepeat: true});
    assertEqual(h.banner.isOpen, true, 'the same MacroDroid text is a new event');

    h.coordinator.dismissActiveAlert();
    h.notify(WHATSAPP, {isRepeat: true});
    assertEqual(h.banner.isOpen, false, 'an unchanged chat is only being synchronised');
    h.coordinator.destroy();
});

test('AlertCoordinator updates an open alert silently during the cooldown', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID, {soundMode: AlertSoundMode.ONCE, cooldownSec: 60})]});
    h.notify(MACRODROID);
    await delay(40);
    h.clock += 30_000;
    h.notify(MACRODROID, {body: 'Signal back'});
    await delay(40);
    assertEqual(h.banner.shown.body, 'Signal back');
    assertEqual(h.audio.startCalls, 1);

    h.clock += 31_000;
    h.notify(MACRODROID, {body: 'Signal lost again'});
    await delay(40);
    assertEqual(h.audio.startCalls, 2);
    h.coordinator.destroy();
});

test('AlertCoordinator does not open a closed alert again before the cooldown is over', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID, {cooldownSec: 1})]});
    h.notify(MACRODROID);
    h.coordinator.dismissActiveAlert();
    for (const body of ['Signal 1', 'Signal 2'])
        h.notify(MACRODROID, {body});
    h.coordinator.presentDeferred();
    assertEqual(h.banner.isOpen, false);
    assertEqual(h.coordinator.pendingAlerts.length, 1);

    h.clock += 1_000;
    await delay(1_100);
    assertEqual(h.banner.isOpen, true, 'opens by itself when the cooldown is over');
    assertEqual(h.banner.shown.body, 'Signal 2');
    assertEqual(h.audio.isRinging, true);
    assertEqual(h.coordinator.pendingAlerts.length, 1, 'only the open one is left');
    h.coordinator.destroy();
});

test('AlertCoordinator does not let a less important alert cut off a ringing one', async () => {
    for (const soundMode of [AlertSoundMode.SILENT, AlertSoundMode.ONCE]) {
        const h = createHarness({rules: [bannerRule(MACRODROID), bannerRule(WHATSAPP, {soundMode})]});
        h.notify(MACRODROID, {title: 'Emergency'});
        await delay(40);
        h.notify(WHATSAPP, {title: 'Hello'});
        await delay(40);
        assertEqual(h.banner.shown.title, 'Emergency');
        assertEqual(h.audio.isRinging, true);

        h.coordinator.dismissActiveAlert();
        h.coordinator.presentDeferred();
        assertEqual(h.banner.shown.title, 'Hello', 'nothing gets lost');
        h.coordinator.destroy();
    }
});

test('AlertCoordinator shows a waiting alert as soon as the more important sound has ended', async () => {
    const h = createHarness({rules: [
        bannerRule(MACRODROID, {soundMode: AlertSoundMode.ONCE}),
        bannerRule(WHATSAPP, {soundMode: AlertSoundMode.SILENT}),
    ]});
    h.notify(MACRODROID, {title: 'First'});
    await delay(40);
    h.notify(WHATSAPP, {title: 'Second'});
    assertEqual(h.banner.shown.title, 'First');

    await h.audio.stopRing();
    assertEqual(h.banner.shown.title, 'Second');
    h.coordinator.dismissActiveAlert();
    h.coordinator.presentDeferred();
    assertEqual(h.banner.shown.title, 'First', 'it stays until the user closes it');
    assertEqual(h.audio.startCalls, 1);
    h.coordinator.destroy();
});

test('AlertCoordinator brings back a replaced alert only for the rest of its time', async () => {
    const silent = {soundMode: AlertSoundMode.SILENT};
    const h = createHarness({rules: [
        bannerRule(MACRODROID, {...silent, autoDismissSec: 10}),
        bannerRule(WHATSAPP, {...silent, cooldownSec: 0}),
    ]});
    const replaceAndClose = seconds => {
        h.notify(WHATSAPP, {title: 'Newer'});
        assertEqual(h.banner.shown.title, 'Newer');
        h.clock += seconds * 1000;
        h.coordinator.dismissActiveAlert();
        h.coordinator.presentDeferred();
    };

    h.notify(MACRODROID, {title: 'Older'});
    replaceAndClose(4);
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.banner.shown.title, 'Older');
    replaceAndClose(6);
    assertEqual(h.banner.isOpen, false, 'it would have closed by itself by now');
    h.coordinator.destroy();
});

test('AlertCoordinator replaces an alert whose notification changed, even by a silent rule', async () => {
    const h = createHarness({rules: [
        bannerRule(MACRODROID, {id: 'lost', includeKeywords: ['lost']}),
        bannerRule(MACRODROID, {id: 'back', includeKeywords: ['back'], soundMode: AlertSoundMode.SILENT}),
    ]});
    h.notify(MACRODROID);
    await delay(40);
    h.notify(MACRODROID, {body: 'Signal back'});
    assertEqual(h.banner.shown.body, 'Signal back');
    assertEqual(h.audio.isRinging, false);
    assertEqual(h.coordinator.pendingAlerts.length, 1);
    h.coordinator.destroy();
});

test('AlertCoordinator goes quiet when Do Not Disturb starts, unless the sound was asked for', async () => {
    const h = createHarness({rules: [bannerRule(WHATSAPP), bannerRule(MACRODROID, {overrideQuietHours: true})]});
    h.notify(WHATSAPP);
    await delay(40);
    h.coordinator.refreshSilence();
    assertEqual(h.audio.isRinging, true, 'nothing has changed yet');

    h.silence = {doNotDisturb: true};
    h.coordinator.refreshSilence();
    assertEqual(h.audio.isRinging, false);
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.banner.audioStatus.code, RingState.DO_NOT_DISTURB);

    h.coordinator.toggleMute();
    await delay(40);
    h.coordinator.refreshSilence();
    assertEqual(h.audio.isRinging, true, 'the user switched it on again');

    h.notify(MACRODROID);
    await delay(40);
    h.coordinator.refreshSilence();
    assertEqual(h.audio.isRinging, true, 'emergency rules ignore Do Not Disturb');
    h.coordinator.destroy();
});

test('AlertQueue is full: the least important alert is dropped, not the oldest', () => {
    const queue = new AlertQueue();
    const add = (id, overrides) => queue.add({
        rule: bannerRule(WHATSAPP, {soundMode: AlertSoundMode.ONCE, ...overrides}),
        notification: {notificationId: id},
    });
    add('emergency', {overrideQuietHours: true});
    for (let i = 0; i < MAX_DEFERRED_ALERTS; i++)
        add(`chat-${i}`);
    assertDeepEqual(queue.items.map(alert => alert.notification.notificationId),
        ['emergency', 'chat-1', 'chat-2', 'chat-3', 'chat-4']);
    assertEqual(queue.take(0, () => true).notification.notificationId, 'emergency');
    assertEqual(queue.take(0, () => true).notification.notificationId, 'chat-1');
});

test('AlertCoordinator keeps alerts that arrive during a call and shows them afterwards', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID)]});
    h.blocker = AlertBlocker.CALL;
    h.notify(MACRODROID);
    h.coordinator.presentDeferred();
    assertEqual(h.banner.isOpen, false);
    assertEqual(h.audio.startCalls, 0);

    h.blocker = null;
    h.coordinator.presentDeferred();
    await delay(40);
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.audio.isRinging, true);
    h.coordinator.destroy();
});

test('AlertCoordinator yields to a call without stopping its sound and returns silently', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID)]});
    h.notify(MACRODROID);
    await delay(40);

    h.blocker = AlertBlocker.CALL;
    h.coordinator.yieldToCall();
    assertEqual(h.banner.isOpen, false);
    assertEqual(h.audio.stopCalls, 0, 'the call takes over the audio');

    h.blocker = null;
    h.coordinator.presentDeferred();
    await delay(40);
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.audio.startCalls, 1, 'a sound that was already played is not repeated');
    h.coordinator.destroy();
});

test('AlertCoordinator plays only the sound while locked and shows the alert after unlocking', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID)]});
    h.blocker = AlertBlocker.LOCKED;
    h.notify(MACRODROID);
    await delay(40);
    assertEqual(h.audio.isRinging, true);
    assertEqual(h.banner.isOpen, false, 'nothing may be displayed on the lock screen');

    h.blocker = null;
    h.coordinator.setLocked(false);
    assertEqual(h.banner.isOpen, true);
    h.coordinator.destroy();
});

test('AlertCoordinator shows every alert missed while the screen was locked', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID), bannerRule(WHATSAPP)]});
    h.blocker = AlertBlocker.LOCKED;
    h.silence = {lockedSilently: true};
    h.notify(MACRODROID, {title: 'First'});
    h.notify(WHATSAPP, {title: 'Second'});
    assertEqual(h.audio.startCalls, 0);

    h.blocker = null;
    h.silence = {};
    const seen = [];
    for (let i = 0; i < 2; i++) {
        h.coordinator.presentDeferred();
        seen.push(h.banner.shown.title);
        h.coordinator.dismissActiveAlert();
    }
    assertDeepEqual(seen, ['First', 'Second']);
    assertEqual(h.coordinator.pendingAlerts.length, 0);
    h.coordinator.destroy();
});

test('AlertCoordinator hands over unseen alerts when it is replaced', () => {
    const h = createHarness({rules: [bannerRule(MACRODROID, {soundMode: AlertSoundMode.SILENT})]});
    h.notify(MACRODROID);
    const deferred = h.coordinator.pendingAlerts;
    h.coordinator.destroy();
    assertEqual(h.banner.isOpen, false);

    const next = createHarness({deferred});
    next.coordinator.presentDeferred();
    assertEqual(next.banner.isOpen, true);
    next.coordinator.destroy();
});

test('AlertCoordinator Stop button shows waiting alerts without their sound', async () => {
    const h = createHarness({rules: [bannerRule(MACRODROID), bannerRule(WHATSAPP)]});
    h.blocker = AlertBlocker.CALL;
    h.notify(MACRODROID);
    h.blocker = null;
    h.notify(WHATSAPP);
    await delay(40);
    assertEqual(h.audio.startCalls, 1);

    h.coordinator.dismissAndSilence();
    h.coordinator.presentDeferred();
    await delay(40);
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.audio.startCalls, 1);
    h.coordinator.destroy();
});

test('AlertCoordinator applies per-rule volume within the boost cap and the 100% external cap', async () => {
    let allowBoost = true;
    const once = {soundMode: AlertSoundMode.ONCE};
    const h = createHarness({
        rules: [
            bannerRule(MACRODROID, {...once, id: 'emergency', volumePercent: 140}),
            bannerRule(WHATSAPP, {...once, id: 'vip', volumePercent: 35}),
        ],
        settings: {getAudioConfig: () => ({ringMode: 'silent', speakerVolume: 25, externalVolume: 50, allowBoost})},
    });
    const volumesOf = async ruleId => {
        h.coordinator.testRule(ruleId);
        await delay(40);
        return [h.audio.lastConfig.speakerVolume, h.audio.lastConfig.externalVolume];
    };

    assertDeepEqual(await volumesOf('emergency'), [140, 100]);
    allowBoost = false;
    assertDeepEqual(await volumesOf('emergency'), [100, 100]);
    assertDeepEqual(await volumesOf('vip'), [35, 35]);
    assertEqual(h.audio.lastConfig.ringMode, 'alternate', 'the silent ring mode only concerns calls');
    h.coordinator.destroy();
});

test('AlertCoordinator follows Quiet Hours, honours the bypass and keeps manual tests audible', async () => {
    const h = createHarness({rules: [
        bannerRule(WHATSAPP, {id: 'normal'}),
        bannerRule(MACRODROID, {id: 'emergency', overrideQuietHours: true}),
    ]});
    h.silence = {
        quietHours: {enabled: true, start: '23:00', end: '07:00', applyToAlerts: true},
        nowDate: new Date(2026, 5, 15, 2, 30),
    };

    h.notify(WHATSAPP);
    await delay(40);
    assertEqual(h.banner.isOpen, true);
    assertEqual(h.banner.audioStatus.code, RingState.QUIET_HOURS);
    assertEqual(h.audio.isRinging, false, 'Normal alert must stay silent during Quiet Hours');

    h.notify(MACRODROID);
    await delay(40);
    assertEqual(h.audio.isRinging, true, 'Emergency rule must bypass Quiet Hours');

    await h.audio.stopRing();
    h.coordinator.testRule('normal');
    await delay(40);
    assertEqual(h.audio.isRinging, true, 'Manual testRule must remain audible during Quiet Hours');
    h.coordinator.destroy();
});

test('AlertCoordinator previews a sound once with the volume of the rule', async () => {
    const h = createHarness();
    h.coordinator.previewSound({ringtoneFile: '/tone.oga', volumePercent: 60});
    await delay(40);
    assertEqual(h.audio.lastConfig.ringtoneFile, '/tone.oga');
    assertEqual(h.audio.lastConfig.speakerVolume, 60);
    assertEqual(h.audio.lastConfig.maxCycles, 1);

    h.blocker = AlertBlocker.CALL;
    h.coordinator.previewSound({ringtoneFile: '', volumePercent: null});
    assertEqual(h.audio.startCalls, 1, 'a preview must not interrupt a call');
    h.coordinator.destroy();
});

test('AlertCoordinator records real notifications in the history and ignores testRule()', async () => {
    const saved = [];
    let touches = 0;
    const h = createHarness({
        rules: [bannerRule(WHATSAPP, {soundMode: AlertSoundMode.SILENT})],
        settings: {
            phoneRulesEnabled: false,
            getMessageHistoryConfig: () => ({
                enabled: true,
                mode: MessageHistoryMode.SELECTED_APPS,
                selectedApps: [WHATSAPP],
            }),
            touchMessageHistoryUpdated: () => {
                touches++;
            },
        },
        messageStore: {
            async append(entry) {
                saved.push(entry);
            },
        },
        resolveDeviceName: async () => 'Test Phone',
    });

    h.notify(WHATSAPP, {title: 'Contact 1'});
    h.notify('org.telegram.messenger');
    h.notify(WHATSAPP, {title: 'Contact 1', isRepeat: true});
    h.coordinator.testRule(`rule-${WHATSAPP}`);
    await delay(40);

    assertEqual(saved.length, 1);
    assertEqual(saved[0].title, 'Contact 1');
    assertEqual(saved[0].deviceName, 'Test Phone');
    assertEqual(touches, 1);
    h.coordinator.destroy();
});

test('AlertCoordinator does not touch the settings when a message is saved after disable()', async () => {
    let touches = 0;
    let finishAppend = null;
    const h = createHarness({
        settings: {
            getMessageHistoryConfig: () => ({enabled: true, mode: MessageHistoryMode.ALL_PHONE, selectedApps: []}),
            touchMessageHistoryUpdated: () => {
                touches++;
            },
        },
        messageStore: {append: () => new Promise(resolve => {
            finishAppend = resolve;
        })},
    });
    h.notify(WHATSAPP);
    await delay(5);
    h.coordinator.destroy();
    assert(finishAppend, 'the message must reach the store');
    finishAppend();
    await delay(5);
    assertEqual(touches, 0);
});
