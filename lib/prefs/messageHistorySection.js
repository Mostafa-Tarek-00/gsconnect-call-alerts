import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {HistoryStorage, MessageHistoryDefaults, MessageHistoryMode} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {formatKeywordList, parseKeywordList} from '../helpers/alertRule.js';
import {formatHistoryTimestamp} from '../helpers/historyCommon.js';
import {
    computeMessageStats,
    exportMessageCsv,
    filterMessageEntries,
    listDistinctMessageApps,
    normalizeAppIdList,
    serializeMessageFile,
} from '../helpers/messageHistory.js';
import {debounce} from '../utils/debounce.js';
import {_, format} from '../utils/i18n.js';
import {
    confirmDestructiveAction,
    createComboRow,
    createDropDownRow,
    createPlainRow,
    createSpinRow,
    createSwitchRow,
    showPrefsToast,
    wireAsyncExportButton,
} from './rowFactory.js';
import {QUICK_ANDROID_APPS} from './ruleEditorDialog.js';

const PAGE_SIZE = 100;
const SEARCH_DELAY_MS = 200;

const MODE_OPTIONS = Object.freeze([
    {value: MessageHistoryMode.MATCHED_RULES, label: () => _('Matched Alert Rules only (e.g. MacroDroid / VIP rules)')},
    {value: MessageHistoryMode.SELECTED_APPS, label: () => _('Selected Android Apps (choose WhatsApp, MacroDroid, SMS, etc.)')},
    {value: MessageHistoryMode.ALL_PHONE, label: () => _('All Mirrored Phone Notifications')},
]);

/**
 * Builds the "Messages & Alerts" history view groups mounted inside the
 * shared `History` preferences page.
 *
 * @param {object} deps
 * @param {Adw.PreferencesWindow} deps.window
 * @param {import('../core/settingsStore.js').SettingsStore} deps.settingsStore
 * @param {import('../services/messageHistoryStore.js').MessageHistoryStore} deps.messageHistoryStore
 * @param {import('../utils/disposables.js').Disposables} deps.disposables
 * @param {Gio.Cancellable} deps.cancellable
 * @returns {{groups: Adw.PreferencesGroup[], setVisible: (visible: boolean) => void}}
 */
export function buildMessageHistorySection({
    window,
    settingsStore,
    messageHistoryStore,
    disposables,
    cancellable,
}) {
    const settings = settingsStore.raw;

    /** @type {import('../helpers/messageHistory.js').MessageHistoryEntry[]} */
    let allEntries = [];
    let visibleLimit = PAGE_SIZE;
    let searchQuery = '';
    let selectedAppFilter = 'all';

    const settingsGroup = buildSettingsGroup({settings, settingsStore, disposables});
    const logSection = buildLogSection({
        window,
        disposables,
        cancellable,
        getEntries: () => allEntries,
        onQueryChanged: query => {
            searchQuery = query;
            visibleLimit = PAGE_SIZE;
            renderLog();
        },
        onAppFilterChanged: appId => {
            selectedAppFilter = appId;
            visibleLimit = PAGE_SIZE;
            renderLog();
        },
        onLoadMore: () => {
            visibleLimit += PAGE_SIZE;
            renderLog();
        },
        onDeleteEntry: async id => {
            allEntries = await messageHistoryStore.remove(id);
            if (!cancellable.is_cancelled())
                renderLog();
        },
        onClearAll: async () => {
            allEntries = await messageHistoryStore.clear();
            if (!cancellable.is_cancelled()) {
                renderLog();
                showPrefsToast(window, _('Message history cleared'));
            }
        },
    });

    const renderLog = () => {
        const filtered = filterMessageEntries(allEntries, {
            query: searchQuery,
            appId: selectedAppFilter,
        });
        logSection.render({
            allEntries,
            filtered,
            visibleLimit,
            enabled: settingsStore.messageHistoryEnabled,
            selectedAppFilter,
        });
    };

    const reload = async () => {
        const loaded = await messageHistoryStore.load(cancellable);
        if (cancellable.is_cancelled())
            return;
        allEntries = loaded;
        renderLog();
    };

    const enforceAndReload = async () => {
        const {entries} = await messageHistoryStore.enforceRetention(settingsStore.getMessageHistoryRetention());
        if (cancellable.is_cancelled())
            return;
        allEntries = entries;
        renderLog();
    };

    disposables.connect(settings, `changed::${SettingKey.MESSAGE_HISTORY_UPDATED}`, () => {
        reload().catch(() => {});
    });
    disposables.connect(settings, `changed::${SettingKey.MESSAGE_HISTORY_ENABLED}`, renderLog);
    disposables.connect(settings, `changed::${SettingKey.MESSAGE_HISTORY_LIMIT}`, () => {
        enforceAndReload().catch(() => {});
    });
    disposables.connect(settings, `changed::${SettingKey.MESSAGE_HISTORY_UNLIMITED}`, () => {
        enforceAndReload().catch(() => {});
    });

    reload().catch(() => {});

    const groups = [settingsGroup, logSection.summaryGroup, logSection.listGroup];
    return {
        groups,
        setVisible: visible => {
            for (const group of groups)
                group.set_visible(Boolean(visible));
        },
    };
}

function buildSettingsGroup({settings, settingsStore, disposables}) {
    const group = new Adw.PreferencesGroup({
        title: _('Phone Messages and Alerts History'),
        description: _('Disabled by default for privacy. Choose whether to save notifications from matched alert rules, specific apps (e.g. WhatsApp, MacroDroid), or all phone apps.'),
    });

    const enabledRow = createSwitchRow({
        settings,
        key: SettingKey.MESSAGE_HISTORY_ENABLED,
        title: _('Save Phone Message & Alert History'),
        subtitle: _('Store mirrored Android notifications locally on your device'),
    });

    const modeRow = createComboRow({
        settings,
        key: SettingKey.MESSAGE_HISTORY_MODE,
        title: _('Notifications to Record'),
        options: MODE_OPTIONS.map(opt => ({value: opt.value, label: opt.label()})),
        disposables,
    });

    const appsExpander = buildSelectedAppsExpander({settings, settingsStore, disposables});

    const unlimitedRow = createSwitchRow({
        settings,
        key: SettingKey.MESSAGE_HISTORY_UNLIMITED,
        title: _('Keep Unlimited Message History'),
        subtitle: format(_('Older entries are only removed beyond %s'), HistoryStorage.HARD_LIMIT.toLocaleString()),
    });

    const limitRow = createSpinRow({
        settings,
        key: SettingKey.MESSAGE_HISTORY_LIMIT,
        title: _('Maximum Messages to Keep'),
        subtitle: _('Oldest messages are removed automatically once this limit is reached'),
        lower: MessageHistoryDefaults.MIN_LIMIT,
        upper: MessageHistoryDefaults.MAX_LIMIT,
        step: 10,
        page: 50,
    });

    const syncSensitivity = () => {
        const enabled = settingsStore.messageHistoryEnabled;
        const mode = settingsStore.messageHistoryMode;
        const unlimited = settingsStore.messageHistoryUnlimited;

        modeRow.set_sensitive(enabled);
        appsExpander.set_visible(mode === MessageHistoryMode.SELECTED_APPS);
        appsExpander.set_sensitive(enabled);
        unlimitedRow.set_sensitive(enabled);
        limitRow.set_sensitive(enabled && !unlimited);
    };

    syncSensitivity();
    for (const key of [
        SettingKey.MESSAGE_HISTORY_ENABLED,
        SettingKey.MESSAGE_HISTORY_MODE,
        SettingKey.MESSAGE_HISTORY_UNLIMITED,
    ]) {
        disposables.connect(settings, `changed::${key}`, syncSensitivity);
    }

    group.add(enabledRow);
    group.add(modeRow);
    group.add(appsExpander);
    group.add(unlimitedRow);
    group.add(limitRow);
    return group;
}

function buildSelectedAppsExpander({settings, settingsStore, disposables}) {
    const expander = createPlainRow(Adw.ExpanderRow, {
        title: _('Selected Android Apps'),
        subtitle: _('Pick apps like WhatsApp or MacroDroid, or type extra package IDs below'),
    });

    let syncing = false;
    const presetSwitches = [];

    for (const preset of QUICK_ANDROID_APPS) {
        const row = createPlainRow(Adw.SwitchRow, {
            title: preset.label,
            subtitle: preset.appId,
        });
        disposables.connect(row, 'notify::active', () => {
            if (syncing)
                return;
            const current = new Set(settingsStore.messageHistoryApps);
            const id = preset.appId.toLowerCase();
            if (row.active)
                current.add(id);
            else
                current.delete(id);
            settingsStore.messageHistoryApps = [...current];
        });
        expander.add_row(row);
        presetSwitches.push({appId: preset.appId.toLowerCase(), row});
    }

    const customEntry = createPlainRow(Adw.EntryRow, {
        title: _('Extra Package IDs (comma-separated)'),
    });
    const presetIds = new Set(QUICK_ANDROID_APPS.map(p => p.appId.toLowerCase()));

    let editingCustom = false;
    disposables.connect(customEntry, 'changed', () => {
        if (syncing)
            return;
        const checkedPresets = presetSwitches
            .filter(item => item.row.active)
            .map(item => item.appId);
        const extras = normalizeAppIdList(parseKeywordList(customEntry.get_text()));
        editingCustom = true;
        settingsStore.messageHistoryApps = [...checkedPresets, ...extras];
        editingCustom = false;
    });
    expander.add_row(customEntry);

    const syncFromSettings = () => {
        const saved = settingsStore.messageHistoryApps;
        const savedSet = new Set(saved);
        const extras = saved.filter(id => !presetIds.has(id));

        syncing = true;
        for (const item of presetSwitches) {
            const active = savedSet.has(item.appId);
            if (item.row.active !== active)
                item.row.active = active;
        }
        if (!editingCustom) {
            const extraText = formatKeywordList(extras);
            if (customEntry.get_text() !== extraText)
                customEntry.set_text(extraText);
        }
        expander.set_subtitle(saved.length > 0
            ? format(_('%s app(s) selected'), saved.length)
            : _('No apps selected yet — expand to pick WhatsApp, MacroDroid, SMS, etc.'));
        syncing = false;
    };

    syncFromSettings();
    disposables.connect(settings, `changed::${SettingKey.MESSAGE_HISTORY_APPS}`, syncFromSettings);
    return expander;
}

function buildLogSection({
    window,
    disposables,
    cancellable,
    getEntries,
    onQueryChanged,
    onAppFilterChanged,
    onLoadMore,
    onDeleteEntry,
    onClearAll,
}) {
    const summaryGroup = new Adw.PreferencesGroup({
        title: _('Recorded Messages and Alerts'),
        description: _('Search, filter by app, or export saved notifications.'),
    });

    const exportCsvBtn = new Gtk.Button({label: _('Export CSV'), valign: Gtk.Align.CENTER});
    const exportJsonBtn = new Gtk.Button({label: _('Export JSON'), valign: Gtk.Align.CENTER});
    const clearBtn = new Gtk.Button({label: _('Clear All'), valign: Gtk.Align.CENTER});
    exportCsvBtn.add_css_class('flat');
    exportJsonBtn.add_css_class('flat');
    clearBtn.add_css_class('flat');
    clearBtn.add_css_class('destructive-action');

    const headerBox = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    headerBox.append(exportCsvBtn);
    headerBox.append(exportJsonBtn);
    headerBox.append(clearBtn);
    summaryGroup.set_header_suffix(headerBox);

    const statsRow = createPlainRow(Adw.ActionRow, {
        title: _('Summary'),
        subtitle: _('No messages recorded yet'),
    });
    statsRow.add_prefix(new Gtk.Image({icon_name: 'mail-unread-symbolic'}));
    summaryGroup.add(statsRow);

    const searchRow = createPlainRow(Adw.EntryRow, {
        title: _('Search sender, app, rule or text'),
    });
    summaryGroup.add(searchRow);

    let appOptions = [{value: 'all', label: _('All apps')}];
    let syncingFilter = false;
    const appFilterRow = createDropDownRow({title: _('Filter by App'), labels: [_('All apps')]});
    summaryGroup.add(appFilterRow);

    const search = debounce(() => onQueryChanged(searchRow.get_text()), SEARCH_DELAY_MS, disposables);
    disposables.connect(searchRow, 'changed', search);
    disposables.connect(appFilterRow, 'notify::selected', () => {
        if (syncingFilter)
            return;
        const chosen = appOptions[appFilterRow.selected] ?? appOptions[0];
        onAppFilterChanged(chosen.value);
    });

    wireAsyncExportButton({
        button: exportCsvBtn,
        window,
        disposables,
        cancellable,
        title: _('Export Message History (CSV)'),
        initialName: 'gsconnect-message-history.csv',
        filterName: _('CSV spreadsheets'),
        mimeType: 'text/csv',
        successMessage: _('Exported message history successfully'),
        buildPayload: () => exportMessageCsv(getEntries()),
    });

    wireAsyncExportButton({
        button: exportJsonBtn,
        window,
        disposables,
        cancellable,
        title: _('Export Message History (JSON)'),
        initialName: 'gsconnect-message-history.json',
        filterName: _('JSON files'),
        mimeType: 'application/json',
        successMessage: _('Exported message history successfully'),
        buildPayload: () => serializeMessageFile(getEntries(), {pretty: true}),
    });

    disposables.connect(clearBtn, 'clicked', () => {
        if (getEntries().length === 0)
            return;
        confirmDestructiveAction({
            window,
            heading: _('Clear Message History?'),
            body: format(_('This will permanently delete all %s recorded message(s) from this device.'), getEntries().length),
            confirmLabel: _('Clear All'),
            onConfirmed: () => onClearAll().catch(() => {}),
        });
    });

    const listGroup = new Adw.PreferencesGroup();
    /** @type {Gtk.Widget[]} */
    let dynamicRows = [];

    const render = ({allEntries, filtered, visibleLimit, enabled, selectedAppFilter}) => {
        const stats = computeMessageStats(allEntries);
        statsRow.set_subtitle(formatMessageStats(stats));

        const hasData = allEntries.length > 0;
        exportCsvBtn.set_sensitive(hasData);
        exportJsonBtn.set_sensitive(hasData);
        clearBtn.set_sensitive(hasData);

        const nextOptions = [
            {value: 'all', label: _('All apps')},
            ...listDistinctMessageApps(allEntries).map(app => ({
                value: app.appId,
                label: app.appName === app.appId ? app.appName : `${app.appName} (${app.appId})`,
            })),
        ];
        syncingFilter = true;
        appOptions = nextOptions;
        appFilterRow.model = Gtk.StringList.new(appOptions.map(o => o.label));
        const idx = appOptions.findIndex(o => o.value === selectedAppFilter);
        appFilterRow.selected = idx >= 0 ? idx : 0;
        syncingFilter = false;

        for (const row of dynamicRows)
            listGroup.remove(row);
        dynamicRows = [];

        if (filtered.length === 0) {
            const emptyRow = createPlainRow(Adw.ActionRow, {
                title: allEntries.length === 0 ? _('No messages recorded yet') : _('No matching messages'),
                subtitle: allEntries.length === 0 && !enabled
                    ? _('Enable "Save Phone Message & Alert History" above to start logging selected Android apps.')
                    : _('Matching Android notifications received through GSConnect will appear here.'),
            });
            emptyRow.set_sensitive(false);
            listGroup.add(emptyRow);
            dynamicRows.push(emptyRow);
            return;
        }

        const shown = filtered.slice(0, visibleLimit);
        for (const entry of shown) {
            const row = buildMessageRow(entry, () => onDeleteEntry(entry.id).catch(() => {}));
            listGroup.add(row);
            dynamicRows.push(row);
        }

        if (filtered.length > shown.length) {
            const remaining = filtered.length - shown.length;
            const moreRow = createPlainRow(Adw.ActionRow, {
                title: format(_('Show more (%s remaining)'), remaining),
                activatable: true,
            });
            const moreBtn = new Gtk.Button({label: _('Load More'), valign: Gtk.Align.CENTER});
            moreBtn.add_css_class('flat');
            moreBtn.connect('clicked', () => onLoadMore());
            moreRow.connect('activated', () => onLoadMore());
            moreRow.add_suffix(moreBtn);
            listGroup.add(moreRow);
            dynamicRows.push(moreRow);
        }
    };

    return {summaryGroup, listGroup, render};
}

function buildMessageRow(entry, onDelete) {
    const title = entry.title
        ? `${entry.appName} — ${entry.title}`
        : entry.appName;

    const meta = [formatHistoryTimestamp(entry.receivedAtMs)];
    if (entry.matchedRuleName)
        meta.push(format(_('Rule: %s'), entry.matchedRuleName));
    if (entry.deviceName)
        meta.push(entry.deviceName);
    const bodyPreview = entry.body
        ? entry.body.replace(/\s+/g, ' ').slice(0, 140)
        : '';
    const subtitle = bodyPreview
        ? `${bodyPreview}\n${meta.join('  •  ')}`
        : meta.join('  •  ');

    const row = createPlainRow(Adw.ActionRow, {
        title,
        subtitle,
    });
    const icon = new Gtk.Image({
        icon_name: entry.matchedRuleName ? 'alarm-symbolic' : 'phone-symbolic',
    });
    if (entry.matchedRuleName)
        icon.add_css_class('accent');
    row.add_prefix(icon);

    const deleteBtn = new Gtk.Button({
        icon_name: 'user-trash-symbolic',
        valign: Gtk.Align.CENTER,
        tooltip_text: _('Remove this entry'),
    });
    deleteBtn.add_css_class('flat');
    deleteBtn.connect('clicked', onDelete);
    row.add_suffix(deleteBtn);
    return row;
}

function formatMessageStats(stats) {
    if (stats.total === 0)
        return _('No messages recorded yet');
    const parts = [
        format(_('Total: %s'), stats.total),
        format(_('Apps: %s'), stats.uniqueApps),
    ];
    if (stats.ruleMatched > 0)
        parts.push(format(_('Rule alerts: %s'), stats.ruleMatched));
    return parts.join('  •  ');
}
