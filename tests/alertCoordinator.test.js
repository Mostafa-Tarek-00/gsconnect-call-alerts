import {
    AlertDisplayStyle,
    AlertSoundMode,
    RingMode,
    RingState,
} from '../lib/constants.js';
import {AlertCoordinator} from '../lib/core/alertCoordinator.js';
import {createAlertRule} from '../lib/helpers/alertRule.js';
import {EventEmitter} from '../lib/utils/eventEmitter.js';
import {delay} from '../lib/utils/timers.js';
import {assertEqual, test} from './harness.js';

/** Fake AudioManager reproducing the exact IDLE-before-RINGING status sequence. */
class FakeAudioManager extends EventEmitter {
    constructor() {
        super();
        this.isRinging = false;
        this.stopCalls = 0;
        this.lastConfig = null;
    }

    async startRing(config) {
        this.lastConfig = config;
        this.isRinging = false;
        this.emit('status-changed', {code: RingState.IDLE, routes: []});
        await delay(20);
        this.isRinging = true;
        const status = {code: RingState.RINGING, routes: []};
        this.emit('status-changed', status);
        return status;
    }

    async stopRing() {
        this.stopCalls++;
        this.isRinging = false;
        this.emit('status-changed', {code: RingState.IDLE, routes: []});
    }
}

class FakeBanner extends EventEmitter {
    constructor() {
        super();
        this.isOpen = false;
        this.soundButtonVisible = false;
    }
    show({showMuteButton}) {
        this.isOpen = true;
        this.soundButtonVisible = Boolean(showMuteButton);
    }
    setSoundButtonVisible(visible) {
        this.soundButtonVisible = Boolean(visible);
    }
    close() {
        this.isOpen = false;
    }
}

test('AlertCoordinator stops looping test audio cleanly when auto-dismiss closes an overlay rule', async () => {
    const rule = createAlertRule({
        id: 'macro-loop',
        name: 'MacroDroid',
        appId: 'com.arlosoft.macrodroid',
        displayStyle: AlertDisplayStyle.OVERLAY,
        soundMode: AlertSoundMode.LOOP,
        autoDismissSec: 1,
        cooldownSec: 5,
    });

    const settings = {
        phoneRulesEnabled: true,
        customAlertRules: [rule],
        recentNotifications: [],
        getThemeConfig: () => ({bgColor: '#18090c', accentColor: '#ff6b7c', bgImage: '', dimOpacity: 55, bgSize: 'cover'}),
        getAudioConfig: () => ({ringMode: RingMode.ALTERNATE, ringtoneFile: '', ringPauseMs: 800}),
    };

    const audio = new FakeAudioManager();
    const banner = new FakeBanner();
    let overlayOpen = false;

    const coordinator = new AlertCoordinator({
        settings,
        audio,
        banner,
        hasActiveCall: () => false,
        showOverlayAlert: () => { overlayOpen = true; },
        dismissOverlayAlert: () => { overlayOpen = false; },
    });

    coordinator.testRule(rule.id);
    await delay(60);
    assertEqual(overlayOpen, true);
    assertEqual(audio.isRinging, true);

    await delay(1150);
    assertEqual(overlayOpen, false, 'Overlay must close when autoDismissSec expires');
    assertEqual(audio.isRinging, false, 'Looping audio MUST stop when autoDismissSec closes the alert');
    assertEqual(audio.stopCalls, 1);

    coordinator.destroy();
});

test('AlertCoordinator auto-closes alert when cleared on the phone and deduplicates icon updates', async () => {
    const rule = createAlertRule({
        id: 'macro-clear',
        name: 'MacroDroid',
        appId: 'com.arlosoft.macrodroid',
        displayStyle: AlertDisplayStyle.BANNER,
        soundMode: AlertSoundMode.LOOP,
        autoDismissSec: 0,
        cooldownSec: 5,
    });

    const settings = {
        phoneRulesEnabled: true,
        customAlertRules: [rule],
        recentNotifications: [],
        getThemeConfig: () => ({bgColor: '#18090c', accentColor: '#ff6b7c', bgImage: '', dimOpacity: 55, bgSize: 'cover'}),
        getAudioConfig: () => ({ringMode: RingMode.ALTERNATE, ringtoneFile: '', ringPauseMs: 800}),
    };

    const audio = new FakeAudioManager();
    const banner = new FakeBanner();
    const coordinator = new AlertCoordinator({
        settings,
        audio,
        banner,
        hasActiveCall: () => false,
        showOverlayAlert: () => {},
        dismissOverlayAlert: () => {},
    });

    const notif = {
        appId: 'com.arlosoft.macrodroid',
        appName: 'MacroDroid',
        title: 'Network Alert',
        body: 'Signal lost',
        notificationId: 'dev|0|com.arlosoft.macrodroid|21000099',
    };
    coordinator.handleObservedNotification(notif);
    coordinator.handleObservedNotification(notif);
    await delay(50);
    assertEqual(banner.isOpen, true);
    assertEqual(audio.isRinging, true);

    coordinator.handleObservedRemoved(notif.notificationId);
    assertEqual(banner.isOpen, false);
    assertEqual(audio.isRinging, false);

    coordinator.destroy();
});
