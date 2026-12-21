import {
    AlertDisplayStyle,
    AlertMatchField,
    AlertSoundMode,
} from '../lib/constants.js';
import {
    createAlertRule,
    exportRulesBundle,
    importRulesBundle,
    parseKeywordList,
} from '../lib/helpers/alertRule.js';
import {
    parseRecentNotifications,
    recordRecentNotification,
    serializeRecentNotifications,
} from '../lib/helpers/notificationHistory.js';
import {
    extractAndroidPackage,
    findMatchingRule,
    hasRuleFilter,
    matchesAlertRule,
    normalizePhoneNotification,
} from '../lib/helpers/ruleMatcher.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

const FAKE_DEV = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';

test('parseKeywordList handles English commas, Arabic commas, newlines and duplicates', () => {
    const parsed = parseKeywordList('Contact 1، أحمد, سارة\nأحمد,  ');
    assertDeepEqual(parsed, ['Contact 1', 'أحمد', 'سارة']);
});

test('exportRulesBundle and importRulesBundle round-trip cleanly and ignore legacy desktop entries', () => {
    const rules = [
        createAlertRule({
            id: 'r1',
            name: 'VIP WhatsApp',
            appId: 'com.whatsapp',
            matchField: AlertMatchField.TITLE,
            includeKeywords: ['Contact 1', 'Contact 2', 'Family Group'],
            displayStyle: AlertDisplayStyle.OVERLAY,
            soundMode: AlertSoundMode.REPEAT,
            repeatCount: 3,
        }),
    ];

    const json = exportRulesBundle(rules);
    const imported = importRulesBundle(json);
    assertEqual(imported.length, 1);
    assertEqual(imported[0].id, 'r1');
    assertEqual(imported[0].appId, 'com.whatsapp');
    assertDeepEqual(imported[0].includeKeywords, ['Contact 1', 'Contact 2', 'Family Group']);
    assertEqual(imported[0].repeatCount, 3);

    const legacy = importRulesBundle(JSON.stringify([
        {id: 'old-desk', source: 'desktop', appId: 'org.gnome.Nautilus'},
        {id: 'phone-1', source: 'phone', appId: 'com.whatsapp'},
    ]));
    assertEqual(legacy.length, 1);
    assertEqual(legacy[0].id, 'phone-1');
});

test('extractAndroidPackage parses mirrored apps and rejects call/battery/incallui notifications', () => {
    const macro = extractAndroidPackage(`${FAKE_DEV}|0|com.arlosoft.macrodroid|42|null|1001`);
    assertEqual(macro.deviceId, FAKE_DEV);
    assertEqual(macro.packageName, 'com.arlosoft.macrodroid');

    const wa = extractAndroidPackage(`${FAKE_DEV}|0|com.whatsapp|5|null|10`);
    assertEqual(wa.packageName, 'com.whatsapp');

    assertEqual(extractAndroidPackage(`${FAKE_DEV}|ringing|Contact 1`), null);
    assertEqual(extractAndroidPackage(`${FAKE_DEV}|talking|Contact 1`), null);
    assertEqual(extractAndroidPackage(`${FAKE_DEV}|battery|low`), null);
    assertEqual(extractAndroidPackage(`${FAKE_DEV}|0|com.android.incallui|2|null|1001`), null);
});

test('normalizePhoneNotification splits WhatsApp/MacroDroid body while preserving SMS sender', () => {
    const wa = normalizePhoneNotification({
        packageName: 'com.whatsapp',
        title: 'WhatsApp',
        body: 'Contact 1: Hello there',
    });
    assertEqual(wa.appName, 'WhatsApp');
    assertEqual(wa.title, 'Contact 1');
    assertEqual(wa.body, 'Hello there');

    const macro = normalizePhoneNotification({
        packageName: 'com.arlosoft.macrodroid',
        title: 'MacroDroid',
        body: 'Network Alert: Signal lost',
    });
    assertEqual(macro.appName, 'MacroDroid');
    assertEqual(macro.title, 'Network Alert');
    assertEqual(macro.body, 'Signal lost');

    const sms = normalizePhoneNotification({
        packageName: 'com.google.android.apps.messaging',
        title: 'CarrierName',
        body: 'Balance update',
    });
    assertEqual(sms.appName, 'Messages');
    assertEqual(sms.title, 'CarrierName');
    assertEqual(sms.body, 'Balance update');
});

test('ruleMatcher matches ONLY 3 VIP WhatsApp contacts and ignores everyone else', () => {
    const vipRule = createAlertRule({
        name: 'VIP WhatsApp',
        appId: 'com.whatsapp',
        matchField: AlertMatchField.TITLE,
        includeKeywords: ['Contact 1', 'Contact 2', 'Contact 3'],
    });

    assert(matchesAlertRule(vipRule, {
        appId: 'com.whatsapp',
        appName: 'WhatsApp',
        title: 'Contact 1',
        body: 'Are you home?',
    }));

    assert(!matchesAlertRule(vipRule, {
        appId: 'com.whatsapp',
        appName: 'WhatsApp',
        title: 'Other Person',
        body: 'Say hi to Contact 2',
    }));
});

test('ruleMatcher handles MacroDroid network/Wi-Fi inclusion and Airplane Mode exclusion', () => {
    const netRule = createAlertRule({
        id: 'macro-net',
        name: 'Network & Wi-Fi',
        appId: 'com.arlosoft.macrodroid',
        matchField: AlertMatchField.BOTH,
        includeKeywords: ['Network Lost', 'Wi-Fi Off'],
        excludeKeywords: ['Airplane Mode'],
    });

    assertEqual(findMatchingRule([netRule], {
        appId: 'com.arlosoft.macrodroid',
        appName: 'MacroDroid',
        title: 'Alert',
        body: 'Network Lost detected',
    })?.id, 'macro-net');

    assertEqual(findMatchingRule([netRule], {
        appId: 'com.arlosoft.macrodroid',
        appName: 'MacroDroid',
        title: 'Network Lost',
        body: 'Triggered by Airplane Mode',
    }), null);
});

test('notificationHistory deduplicates and caps recent phone notifications cleanly', () => {
    let list = [];
    list = recordRecentNotification(list, {appId: 'com.whatsapp', title: 'Contact 1', body: 'hi', seenAt: 1}, 3);
    list = recordRecentNotification(list, {appId: 'com.arlosoft.macrodroid', title: 'Alert', body: 'test', seenAt: 2}, 3);
    list = recordRecentNotification(list, {appId: 'com.whatsapp', title: 'Contact 1', body: 'hi2', seenAt: 3}, 3);

    assertEqual(list.length, 2);
    assertEqual(list[0].body, 'hi2');

    const roundTripped = parseRecentNotifications(serializeRecentNotifications(list));
    assertEqual(roundTripped.length, 2);
});

test('ruleMatcher rejects empty wildcard rules with neither appId nor includeKeywords', () => {
    const emptyWildcard = createAlertRule({
        name: 'MacroDroid',
        appId: '',
        includeKeywords: [],
    });

    assertEqual(hasRuleFilter(emptyWildcard), false);
    assertEqual(matchesAlertRule(emptyWildcard, {
        appId: 'com.whatsapp',
        appName: 'WhatsApp',
        title: 'Hello',
        body: 'World',
    }), false);
});

test('createAlertRule and export/import preserve per-rule volumePercent and overrideQuietHours', () => {
    const emergency = createAlertRule({
        id: 'emerg-1',
        name: 'Emergency Network',
        appId: 'com.arlosoft.macrodroid',
        volumePercent: 145,
        overrideQuietHours: true,
    });
    assertEqual(emergency.volumePercent, 145);
    assertEqual(emergency.overrideQuietHours, true);

    const clamped = createAlertRule({
        id: 'clamp-1',
        appId: 'com.whatsapp',
        volumePercent: 999,
    });
    assertEqual(clamped.volumePercent, 200);
    assertEqual(clamped.overrideQuietHours, false);

    const inherited = createAlertRule({id: 'inh-1', appId: 'com.whatsapp'});
    assertEqual(inherited.volumePercent, null);

    const imported = importRulesBundle(exportRulesBundle([emergency, inherited]));
    assertEqual(imported[0].volumePercent, 145);
    assertEqual(imported[0].overrideQuietHours, true);
    assertEqual(imported[1].volumePercent, null);
    assertEqual(imported[1].overrideQuietHours, false);
});
