import {
    AlertDisplayStyle,
    AlertSoundMode,
    MessageHistoryMode,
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

test('AlertCoordinator applies per-rule custom volume respecting global boost cap and 100% external cap', async () => {
    const emergencyRule = createAlertRule({
        id: 'emerg-vol',
        name: 'Emergency',
        appId: 'com.arlosoft.macrodroid',
        displayStyle: AlertDisplayStyle.BANNER,
        soundMode: AlertSoundMode.ONCE,
        volumePercent: 140,
    });
    const vipRule = createAlertRule({
        id: 'vip-vol',
        name: 'VIP Chat',
        appId: 'com.whatsapp',
        displayStyle: AlertDisplayStyle.BANNER,
        soundMode: AlertSoundMode.ONCE,
        volumePercent: 35,
    });

    let allowBoost = true;
    const settings = {
        phoneRulesEnabled: true,
        customAlertRules: [emergencyRule, vipRule],
        recentNotifications: [],
        getThemeConfig: () => ({bgColor: '#18090c', accentColor: '#ff6b7c', bgImage: '', dimOpacity: 55, bgSize: 'cover'}),
        getAudioConfig: () => ({
            ringMode: RingMode.ALTERNATE,
            speakerVolume: 25,
            externalVolume: 50,
            allowBoost,
            ringtoneFile: '',
            ringPauseMs: 800,
        }),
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

    // With boost enabled: speaker gets 140%, external stays capped at 100%.
    coordinator.testRule('emerg-vol');
    await delay(40);
    assertEqual(audio.lastConfig.speakerVolume, 140);
    assertEqual(audio.lastConfig.externalVolume, 100);

    // With boost disabled: speaker is clamped back to 100%.
    allowBoost = false;
    coordinator.testRule('emerg-vol');
    await delay(40);
    assertEqual(audio.lastConfig.speakerVolume, 100);
    assertEqual(audio.lastConfig.externalVolume, 100);

    // VIP rule at 35% applies to both speaker and external.
    coordinator.testRule('vip-vol');
    await delay(40);
    assertEqual(audio.lastConfig.speakerVolume, 35);
    assertEqual(audio.lastConfig.externalVolume, 35);

    coordinator.destroy();
});

test('AlertCoordinator enforces Quiet Hours, allows emergency bypass, and keeps testRule audible', async () => {
    const normalRule = createAlertRule({
        id: 'quiet-normal',
        name: 'WhatsApp VIP',
        appId: 'com.whatsapp',
        displayStyle: AlertDisplayStyle.BANNER,
        soundMode: AlertSoundMode.ONCE,
        overrideQuietHours: false,
    });
    const emergencyRule = createAlertRule({
        id: 'quiet-emerg',
        name: 'Signal Lost',
        appId: 'com.arlosoft.macrodroid',
        displayStyle: AlertDisplayStyle.BANNER,
        soundMode: AlertSoundMode.ONCE,
        overrideQuietHours: true,
    });

    const settings = {
        phoneRulesEnabled: true,
        customAlertRules: [normalRule, emergencyRule],
        recentNotifications: [],
        getQuietHoursConfig: () => ({enabled: true, start: '23:00', end: '07:00', applyToAlerts: true}),
        getThemeConfig: () => ({bgColor: '#18090c', accentColor: '#ff6b7c', bgImage: '', dimOpacity: 55, bgSize: 'cover'}),
        getAudioConfig: () => ({ringMode: RingMode.ALTERNATE, speakerVolume: 25, externalVolume: 50, allowBoost: false, ringtoneFile: '', ringPauseMs: 800}),
    };

    const audio = new FakeAudioManager();
    const banner = new FakeBanner();
    const coordinator = new AlertCoordinator({
        settings,
        audio,
        banner,
        nowDate: () => new Date(2026, 5, 15, 2, 30, 0, 0),
        hasActiveCall: () => false,
        showOverlayAlert: () => {},
        dismissOverlayAlert: () => {},
    });

    // Normal rule at 02:30 shows banner silently.
    coordinator.handleObservedNotification({
        appId: 'com.whatsapp',
        appName: 'WhatsApp',
        title: 'Contact 1',
        body: 'Late message',
        notificationId: 'dev|0|com.whatsapp|1',
    });
    await delay(40);
    assertEqual(banner.isOpen, true);
    assertEqual(audio.isRinging, false, 'Normal alert must stay silent during Quiet Hours');

    // Emergency rule with overrideQuietHours rings during Quiet Hours.
    coordinator.handleObservedNotification({
        appId: 'com.arlosoft.macrodroid',
        appName: 'MacroDroid',
        title: 'Network Alert',
        body: 'Signal lost',
        notificationId: 'dev|0|com.arlosoft.macrodroid|2',
    });
    await delay(40);
    assertEqual(audio.isRinging, true, 'Emergency rule must bypass Quiet Hours');

    // Manual testRule() always plays sound even during Quiet Hours.
    await audio.stopRing();
    coordinator.testRule('quiet-normal');
    await delay(40);
    assertEqual(audio.isRinging, true, 'Manual testRule must remain audible during Quiet Hours');

    coordinator.destroy();
});

test('AlertCoordinator records real notifications to MessageHistoryStore and ignores testRule()', async () => {
    const saved = [];
    let touches = 0;
    const fakeStore = {
        async append(entry) {
            saved.push(entry);
            return saved;
        },
    };
    const rule = createAlertRule({
        id: 'wa-rule',
        name: 'WhatsApp VIP',
        appId: 'com.whatsapp',
        displayStyle: AlertDisplayStyle.BANNER,
        soundMode: AlertSoundMode.SILENT,
    });
    const settings = {
        phoneRulesEnabled: false,
        customAlertRules: [rule],
        recentNotifications: [],
        getMessageHistoryConfig: () => ({
            enabled: true,
            mode: MessageHistoryMode.SELECTED_APPS,
            selectedApps: ['com.whatsapp'],
        }),
        getMessageHistoryRetention: () => ({unlimited: false, limit: 200}),
        touchMessageHistoryUpdated: () => { touches++; },
        getThemeConfig: () => ({bgColor: '#18090c', accentColor: '#ff6b7c', bgImage: '', dimOpacity: 55, bgSize: 'cover'}),
        getAudioConfig: () => ({ringMode: RingMode.ALTERNATE, speakerVolume: 25, externalVolume: 50, allowBoost: false, ringtoneFile: '', ringPauseMs: 800}),
    };

    const audio = new FakeAudioManager();
    const banner = new FakeBanner();
    const coordinator = new AlertCoordinator({
        settings,
        audio,
        banner,
        messageStore: fakeStore,
        resolveDeviceName: async () => 'Test Phone',
        hasActiveCall: () => false,
        showOverlayAlert: () => {},
        dismissOverlayAlert: () => {},
    });

    // Even when phoneRulesEnabled is false, selected_apps history still records WhatsApp.
    coordinator.handleObservedNotification({
        deviceId: 'dev1',
        appId: 'com.whatsapp',
        appName: 'WhatsApp',
        title: 'Contact 1',
        body: 'See you soon',
        notificationId: 'dev1|0|com.whatsapp|55',
    });
    // Non-selected app must NOT be recorded.
    coordinator.handleObservedNotification({
        deviceId: 'dev1',
        appId: 'org.telegram.messenger',
        appName: 'Telegram',
        title: 'News',
        body: 'Digest',
        notificationId: 'dev1|0|org.telegram.messenger|56',
    });
    // Manual testRule must NEVER be recorded.
    coordinator.testRule('wa-rule');

    await delay(40);
    assertEqual(saved.length, 1);
    assertEqual(saved[0].appId, 'com.whatsapp');
    assertEqual(saved[0].deviceName, 'Test Phone');
    assertEqual(touches, 1);

    coordinator.destroy();
});
