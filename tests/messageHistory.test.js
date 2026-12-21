import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {MessageHistoryMode} from '../lib/constants.js';
import {
    appendMessageEntry,
    computeMessageStats,
    exportMessageCsv,
    filterMessageEntries,
    listDistinctMessageApps,
    parseMessageFile,
    parseSelectedAppsJson,
    removeMessageEntry,
    serializeMessageFile,
    shouldRecordMessage,
} from '../lib/helpers/messageHistory.js';
import {MessageHistoryStore} from '../lib/services/messageHistoryStore.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

test('shouldRecordMessage enforces disabled, matched_rules, selected_apps, and all_phone modes', () => {
    const waMsg = {appId: 'com.whatsapp', appName: 'WhatsApp', title: 'Contact 1', body: 'Hello'};
    const macroMsg = {appId: 'com.arlosoft.macrodroid', appName: 'MacroDroid', title: 'Alert', body: 'Signal lost'};
    const fakeRule = {id: 'r1', name: 'Signal Alert'};

    assertEqual(shouldRecordMessage({enabled: false, mode: MessageHistoryMode.ALL_PHONE, selectedApps: []}, waMsg, fakeRule), false);

    // matched_rules
    const matchedCfg = {enabled: true, mode: MessageHistoryMode.MATCHED_RULES, selectedApps: []};
    assertEqual(shouldRecordMessage(matchedCfg, waMsg, null), false);
    assertEqual(shouldRecordMessage(matchedCfg, macroMsg, fakeRule), true);

    // selected_apps
    const appsCfg = {
        enabled: true,
        mode: MessageHistoryMode.SELECTED_APPS,
        selectedApps: ['com.whatsapp', 'com.arlosoft.macrodroid'],
    };
    assertEqual(shouldRecordMessage(appsCfg, waMsg, null), true);
    assertEqual(shouldRecordMessage(appsCfg, macroMsg, null), true);
    assertEqual(shouldRecordMessage(appsCfg, {appId: 'org.telegram.messenger', appName: 'Telegram'}, null), false);
    assertEqual(shouldRecordMessage({...appsCfg, selectedApps: []}, waMsg, fakeRule), false);

    // all_phone
    const allCfg = {enabled: true, mode: MessageHistoryMode.ALL_PHONE, selectedApps: []};
    assertEqual(shouldRecordMessage(allCfg, waMsg, null), true);

    assertDeepEqual(parseSelectedAppsJson('["COM.WhatsApp", "com.whatsapp", ""]'), ['com.whatsapp']);
});

test('messageHistory retention, filter, stats, JSON round-trip and RFC 4180 CSV handle Arabic & commas', () => {
    let list = [];
    list = appendMessageEntry(list, {
        id: 'm1',
        appId: 'com.whatsapp',
        appName: 'WhatsApp',
        title: 'سارة, الأسرة',
        body: 'وصلت البيت، كلمني',
        deviceName: 'Test Phone',
        receivedAtMs: 1_700_000_000_000,
    }, {unlimited: false, limit: 10});

    list = appendMessageEntry(list, {
        id: 'm2',
        appId: 'com.arlosoft.macrodroid',
        appName: 'MacroDroid',
        title: 'Network Alert',
        body: 'Cellular signal lost',
        matchedRuleName: 'Signal Lost',
        deviceName: 'Test Phone',
        receivedAtMs: 1_700_000_060_000,
    }, {unlimited: false, limit: 10});

    assertEqual(list.length, 2);
    assertEqual(list[0].id, 'm2');

    const apps = listDistinctMessageApps(list);
    assertEqual(apps.length, 2);
    assertEqual(apps[0].appId, 'com.arlosoft.macrodroid');

    const stats = computeMessageStats(list);
    assertEqual(stats.total, 2);
    assertEqual(stats.uniqueApps, 2);
    assertEqual(stats.ruleMatched, 1);

    assertEqual(filterMessageEntries(list, {appId: 'com.whatsapp'}).length, 1);
    assertEqual(filterMessageEntries(list, {query: 'سارة'}).length, 1);
    assertEqual(filterMessageEntries(list, {query: 'Signal Lost'}).length, 1);

    const parsed = parseMessageFile(serializeMessageFile(list));
    assertEqual(parsed.length, 2);
    assertEqual(parsed[0].matchedRuleName, 'Signal Lost');

    const csv = exportMessageCsv(list);
    assert(csv.startsWith('\uFEFFDateTime,App,PackageId,Title,Body,MatchedRule,Device'));
    assert(csv.includes('"سارة, الأسرة"'));

    const remaining = removeMessageEntry(list, 'm2');
    assertEqual(remaining.length, 1);
    assertEqual(remaining[0].id, 'm1');
});

test('MessageHistoryStore persists, trims with changed flag, and clears asynchronously on disk', async () => {
    const tmpDir = GLib.build_filenamev([
        GLib.get_tmp_dir(),
        `gco-msg-history-test-${Date.now()}-${Math.floor(Math.random() * 1e5)}`,
    ]);
    const filePath = GLib.build_filenamev([tmpDir, 'message-history.json']);
    const store = new MessageHistoryStore({filePath});

    try {
        assertEqual((await store.load()).length, 0);

        for (let i = 1; i <= 12; i++) {
            await store.append({
                id: `msg-${i}`,
                appId: 'com.whatsapp',
                appName: 'WhatsApp',
                title: `Contact ${i}`,
                body: `Message ${i}`,
                receivedAtMs: 1_700_000_000_000 + i * 1000,
            }, {unlimited: true, limit: 10});
        }
        assertEqual((await store.load()).length, 12);

        const trimmed = await store.enforceRetention({unlimited: false, limit: 10});
        assertEqual(trimmed.changed, true);
        assertEqual(trimmed.entries.length, 10);

        const noop = await store.enforceRetention({unlimited: false, limit: 10});
        assertEqual(noop.changed, false);

        await store.clear();
        assertEqual((await store.load()).length, 0);
    } finally {
        try {
            Gio.File.new_for_path(filePath).delete(null);
            Gio.File.new_for_path(tmpDir).delete(null);
        } catch {
            // Cleanup best-effort.
        }
    }
});
