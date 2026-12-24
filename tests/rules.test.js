import GLib from 'gi://GLib';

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
    parseRulesJson,
} from '../lib/helpers/alertRule.js';
import {
    parseRecentApps,
    recordRecentApp,
    serializeRecentApps,
} from '../lib/helpers/notificationHistory.js';
import {
    extractAndroidPackage,
    findMatchingRule,
    hasRuleFilter,
    isNewEvent,
    matchesAlertRule,
    normalizePhoneNotification,
} from '../lib/helpers/ruleMatcher.js';
import {containsKeyword} from '../lib/helpers/textMatcher.js';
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

test('recent apps are deduplicated, capped and never contain message text', () => {
    const whatsapp = {appId: 'com.whatsapp', appName: 'WhatsApp', title: 'Contact 1', body: 'secret'};
    const macrodroid = {appId: 'com.arlosoft.macrodroid', appName: 'MacroDroid', title: 'Alert', body: 'secret'};
    const telegram = {appId: 'org.telegram.messenger', appName: 'Telegram', title: 'News', body: 'secret'};

    let list = recordRecentApp(recordRecentApp([], whatsapp, 2), macrodroid, 2);
    assert(recordRecentApp(list, {...whatsapp, body: 'another'}, 2) === list,
        'a known app must not cause another settings write');

    list = recordRecentApp(list, telegram, 2);
    assertDeepEqual(list.map(app => app.appId), ['org.telegram.messenger', 'com.arlosoft.macrodroid']);
    assertEqual(serializeRecentApps(list).includes('secret'), false);

    // The cache of version 1.2 and older still has the text in it.
    const legacy = JSON.stringify([
        {appId: 'com.whatsapp', appName: 'WhatsApp', title: 'Contact 1', body: 'secret', seenAt: 1},
        {appId: 'com.whatsapp', appName: 'WhatsApp', title: 'Contact 2', body: 'secret', seenAt: 2},
    ]);
    assertDeepEqual(parseRecentApps(legacy), [{appId: 'com.whatsapp', appName: 'WhatsApp'}]);
    assertDeepEqual(parseRecentApps('{damaged'), []);
});

test('normalizePhoneNotification keeps SMS and missed calls as GSConnect sends them', () => {
    const sms = normalizePhoneNotification({
        packageName: 'com.samsung.android.messaging',
        title: 'Contact 1',
        body: 'Hello: how are you?',
    });
    assertEqual(sms.title, 'Contact 1');
    assertEqual(sms.body, 'Hello: how are you?');

    const missedCall = normalizePhoneNotification({
        packageName: 'com.android.server.telecom',
        notificationId: `${FAKE_DEV}|0|com.android.server.telecom|1|MissedCall|1000`,
        title: 'Contact 1',
        body: 'Missed call: 10:15',
    });
    assertEqual(missedCall.appName, 'Missed call');
    assertEqual(missedCall.title, 'Contact 1');
    assertEqual(missedCall.body, 'Missed call: 10:15');
});

test('isNewEvent repeats an unchanged alert only for automation apps or rules that ask for it', () => {
    const repeat = {appId: 'com.arlosoft.macrodroid', isRepeat: true};
    const macrodroid = createAlertRule({id: 'a', appId: 'com.arlosoft.macrodroid'});
    const whatsapp = createAlertRule({id: 'b', appId: 'com.whatsapp'});

    assertEqual(macrodroid.alertOnRepeat, true);
    assertEqual(whatsapp.alertOnRepeat, false);
    assertEqual(isNewEvent(repeat, macrodroid), true);
    assertEqual(isNewEvent({appId: 'com.whatsapp', isRepeat: true}, whatsapp), false);
    assertEqual(isNewEvent({appId: 'com.whatsapp', isRepeat: true}, {...whatsapp, alertOnRepeat: true}), true);
    assertEqual(isNewEvent({appId: 'com.whatsapp', isRepeat: false}, whatsapp), true);

    const switchedOff = createAlertRule({...macrodroid, alertOnRepeat: false});
    assertEqual(importRulesBundle(exportRulesBundle([switchedOff]))[0].alertOnRepeat, false);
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

test('containsKeyword finds whole words in Latin and Arabic text', () => {
    const cases = [
        ['Ali: hello', 'ali', true],
        ['Khalid', 'Ali', false],
        ['Signal', 'sign', false],
        ['José called', 'jose', true],
        ['\u200fSara\u200f', 'Sara', true],
        ['C++ meeting', 'C++', true],
        ['السلام عليكم', 'علي', false],
        ['علي محمد', 'علي', true],
        ['احمد', 'أحمد', true],
        ['أَحْمَد', 'احمد', true],
        ['مصطفي', 'مصطفى', true],
        ['الشبكة مقطوعة', 'شبكه', true],
        ['وبالشبكة عطل', 'شبكة', true],
        ['معالي الوزير', 'علي', false],
        ['رقم ٠١٠', '010', true],
        ['有电话来了', '电话', true],
    ];
    for (const [text, keyword, expected] of cases)
        assertEqual(containsKeyword(text, keyword), expected, `"${keyword}" in "${text}"`);

    assertEqual(containsKeyword('Khalid', 'Ali', {wholeWords: false}), true);
    assertEqual(containsKeyword('anything', ' '), false);
});

test('rules saved by an older version keep finding parts of words', () => {
    const stored = {id: 'r1', appId: 'com.example', includeKeywords: ['disconnect']};
    const notification = {appId: 'com.example', title: 'Phone', body: 'Disconnected'};
    assertEqual(createAlertRule(stored).wholeWords, true);

    for (const [old] of [parseRulesJson(JSON.stringify([stored])), importRulesBundle(JSON.stringify([stored]))]) {
        assertEqual(old.wholeWords, false);
        assertEqual(matchesAlertRule(old, notification), true);
        assertEqual(parseRulesJson(JSON.stringify([{...old, wholeWords: true}]))[0].wholeWords, true);
    }
});

test('ruleMatcher tells apps with similar package names apart', () => {
    const matches = (appId, notification) => matchesAlertRule(createAlertRule({appId}), notification);
    const whatsapp = {appId: 'com.whatsapp', appName: 'WhatsApp'};
    const business = {appId: 'com.whatsapp.w4b', appName: 'WhatsApp Business'};
    assertDeepEqual([matches('com.whatsapp', whatsapp), matches('com.whatsapp', business)], [true, false]);
    assertDeepEqual([matches('com.whatsapp.w4b', whatsapp), matches('com.whatsapp.w4b', business)], [false, true]);
    assertEqual(matches('arlosoft.macrodroid', {appId: 'com.arlosoft.macrodroid'}), true);
    assertEqual(matches('whatsapp', business), true, 'a plain name is not that strict');
});

test('normalizePhoneNotification takes titles containing ": " from the reply action', () => {
    const reply = new GLib.Variant('(ssa{ss})', ['uuid', '', {
        appName: 'WhatsApp',
        title: 'Work: Team A',
        text: 'Contact 1: Hello',
    }]);
    const notification = {
        packageName: 'com.whatsapp',
        title: 'WhatsApp',
        body: 'Work: Team A: Contact 1: Hello',
    };
    const serialized = new GLib.Variant('a{sv}', {
        'default-action-target': new GLib.Variant('(ssbv)', [FAKE_DEV, 'replyNotification', true, reply]),
    });
    const exact = normalizePhoneNotification({...notification, serialized});
    assertDeepEqual([exact.appName, exact.title, exact.body], ['WhatsApp', 'Work: Team A', 'Contact 1: Hello']);

    const otherAction = new GLib.Variant('a{sv}', {
        'default-action-target': new GLib.Variant('(ssbv)', [FAKE_DEV, 'replySms', true, new GLib.Variant('s', 'x')]),
    });
    const guessed = normalizePhoneNotification({...notification, serialized: otherAction});
    assertEqual(guessed.title, 'Work');

    // Even then a rule for the whole title still finds it.
    const rule = createAlertRule({
        appId: 'com.whatsapp',
        matchField: AlertMatchField.TITLE,
        includeKeywords: ['Work: Team A'],
    });
    assertEqual(matchesAlertRule(rule, {appId: 'com.whatsapp', ...guessed}), true);
    assertEqual(matchesAlertRule(rule, {appId: 'com.whatsapp', title: 'Work', body: 'Team B: Hello'}), false);
});
