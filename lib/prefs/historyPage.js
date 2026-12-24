import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {CallHistoryDefaults, CallOutcome, HistoryStorage} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {
    computeHistoryStats,
    exportHistoryCsv,
    filterHistoryEntries,
    formatHistoryTimestamp,
    serializeHistoryFile,
} from '../helpers/callHistory.js';
import {formatClockDuration} from '../helpers/durationFormatter.js';
import {debounce} from '../utils/debounce.js';
import {_, format} from '../utils/i18n.js';
import {buildMessageHistorySection} from './messageHistorySection.js';
import {
    confirmDestructiveAction,
    createDropDownRow,
    createPlainRow,
    createSpinRow,
    createSwitchRow,
    showPrefsToast,
    wireAsyncExportButton,
} from './rowFactory.js';

const PAGE_SIZE = 100;
const SEARCH_DELAY_MS = 200;

const FILTER_OPTIONS = Object.freeze([
    {value: 'all', label: () => _('All calls')},
    {value: CallOutcome.ANSWERED, label: () => _('Answered')},
    {value: CallOutcome.MISSED, label: () => _('Missed / Unanswered')},
    {value: CallOutcome.OUTGOING, label: () => _('Outgoing')},
]);

/**
 * Builds the "History" preferences page containing a clean two-way view
 * switcher for **Call History** and **Phone Messages & Alerts History**.
 *
 * @param {object} deps
 * @param {Adw.PreferencesWindow} deps.window
 * @param {import('../core/settingsStore.js').SettingsStore} deps.settingsStore
 * @param {import('../services/callHistoryStore.js').CallHistoryStore} deps.historyStore
 * @param {import('../services/messageHistoryStore.js').MessageHistoryStore} deps.messageHistoryStore
 * @param {import('../utils/disposables.js').Disposables} deps.disposables
 * @param {Gio.Cancellable} deps.cancellable
 * @returns {Adw.PreferencesPage}
 */
export function buildHistoryPage({
    window,
    settingsStore,
    historyStore,
    messageHistoryStore,
    disposables,
    cancellable,
}) {
    const page = new Adw.PreferencesPage({
        title: _('History'),
        icon_name: 'document-open-recent-symbolic',
    });

    const callSection = buildCallHistorySection({
        window,
        settingsStore,
        historyStore,
        disposables,
        cancellable,
    });
    const messageSection = buildMessageHistorySection({
        window,
        settingsStore,
        messageHistoryStore,
        disposables,
        cancellable,
    });

    const switcherGroup = buildViewSwitcherGroup({
        disposables,
        onSelectView: view => {
            const showCalls = view === 'calls';
            callSection.setVisible(showCalls);
            messageSection.setVisible(!showCalls);
        },
    });
    page.add(switcherGroup);

    for (const group of callSection.groups)
        page.add(group);
    for (const group of messageSection.groups)
        page.add(group);

    callSection.setVisible(true);
    messageSection.setVisible(false);

    return page;
}

function buildViewSwitcherGroup({disposables, onSelectView}) {
    const group = new Adw.PreferencesGroup();
    const box = new Gtk.Box({
        halign: Gtk.Align.CENTER,
        homogeneous: true,
    });
    box.add_css_class('linked');

    const callsBtn = new Gtk.ToggleButton({
        label: _('Calls'),
        active: true,
        width_request: 180,
    });
    const messagesBtn = new Gtk.ToggleButton({
        label: _('Messages & Alerts'),
        group: callsBtn,
        width_request: 180,
    });

    disposables.connect(callsBtn, 'toggled', () => {
        if (callsBtn.active)
            onSelectView('calls');
    });
    disposables.connect(messagesBtn, 'toggled', () => {
        if (messagesBtn.active)
            onSelectView('messages');
    });

    box.append(callsBtn);
    box.append(messagesBtn);
    group.add(box);
    return group;
}

function buildCallHistorySection({window, settingsStore, historyStore, disposables, cancellable}) {
    const settings = settingsStore.raw;

    /** @type {import('../helpers/callHistory.js').CallHistoryEntry[]} */
    let allEntries = [];
    let visibleLimit = PAGE_SIZE;
    let searchQuery = '';
    let selectedOutcome = 'all';

    const settingsGroup = buildSettingsGroup({settings, disposables});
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
        onOutcomeChanged: outcome => {
            selectedOutcome = outcome;
            visibleLimit = PAGE_SIZE;
            renderLog();
        },
        onLoadMore: () => {
            visibleLimit += PAGE_SIZE;
            renderLog();
        },
        onDeleteEntry: async id => {
            allEntries = await historyStore.remove(id);
            if (!cancellable.is_cancelled())
                renderLog();
        },
        onClearAll: async () => {
            allEntries = await historyStore.clear();
            if (!cancellable.is_cancelled()) {
                renderLog();
                showPrefsToast(window, _('Call history cleared'));
            }
        },
    });

    const renderLog = () => {
        const filtered = filterHistoryEntries(allEntries, {
            query: searchQuery,
            outcome: selectedOutcome,
        });
        logSection.render({
            allEntries,
            filtered,
            visibleLimit,
            historyEnabled: settingsStore.callHistoryEnabled,
        });
    };

    const reload = async () => {
        const loaded = await historyStore.load(cancellable);
        if (cancellable.is_cancelled())
            return;
        allEntries = loaded;
        renderLog();
    };

    const enforceAndReload = async () => {
        const {entries} = await historyStore.enforceRetention(settingsStore.getCallHistoryRetention());
        if (cancellable.is_cancelled())
            return;
        allEntries = entries;
        renderLog();
    };

    disposables.connect(settings, `changed::${SettingKey.CALL_HISTORY_UPDATED}`, () => {
        reload().catch(() => {});
    });
    disposables.connect(settings, `changed::${SettingKey.CALL_HISTORY_ENABLED}`, renderLog);
    disposables.connect(settings, `changed::${SettingKey.CALL_HISTORY_LIMIT}`, () => {
        enforceAndReload().catch(() => {});
    });
    disposables.connect(settings, `changed::${SettingKey.CALL_HISTORY_UNLIMITED}`, () => {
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

function buildSettingsGroup({settings, disposables}) {
    const group = new Adw.PreferencesGroup({
        title: _('Call History Recording'),
        description: _('Disabled by default for privacy. Stored locally on your device only — test calls are never logged.'),
    });

    const enabledRow = createSwitchRow({
        settings,
        key: SettingKey.CALL_HISTORY_ENABLED,
        title: _('Save Call History'),
        subtitle: _('Record caller name, answered status, ring duration and talk duration'),
    });

    const outgoingRow = createSwitchRow({
        settings,
        key: SettingKey.CALL_HISTORY_TRACK_OUTGOING,
        title: _('Include Outgoing Calls'),
        subtitle: _('Also log calls placed from your phone when detected via GSConnect'),
    });

    const unlimitedRow = createSwitchRow({
        settings,
        key: SettingKey.CALL_HISTORY_UNLIMITED,
        title: _('Keep Unlimited History'),
        subtitle: format(_('Older entries are only removed beyond %s'), HistoryStorage.HARD_LIMIT.toLocaleString()),
    });

    const limitRow = createSpinRow({
        settings,
        key: SettingKey.CALL_HISTORY_LIMIT,
        title: _('Maximum Calls to Keep'),
        subtitle: _('Oldest calls are removed automatically once this limit is reached'),
        lower: CallHistoryDefaults.MIN_LIMIT,
        upper: CallHistoryDefaults.MAX_LIMIT,
        step: 10,
        page: 50,
    });

    const syncSensitivity = () => {
        const enabled = settings.get_boolean(SettingKey.CALL_HISTORY_ENABLED);
        const unlimited = settings.get_boolean(SettingKey.CALL_HISTORY_UNLIMITED);
        outgoingRow.set_sensitive(enabled);
        unlimitedRow.set_sensitive(enabled);
        limitRow.set_sensitive(enabled && !unlimited);
    };

    syncSensitivity();
    disposables.connect(settings, `changed::${SettingKey.CALL_HISTORY_ENABLED}`, syncSensitivity);
    disposables.connect(settings, `changed::${SettingKey.CALL_HISTORY_UNLIMITED}`, syncSensitivity);

    group.add(enabledRow);
    group.add(outgoingRow);
    group.add(unlimitedRow);
    group.add(limitRow);
    return group;
}

function buildLogSection({
    window,
    disposables,
    cancellable,
    getEntries,
    onQueryChanged,
    onOutcomeChanged,
    onLoadMore,
    onDeleteEntry,
    onClearAll,
}) {
    const summaryGroup = new Adw.PreferencesGroup({
        title: _('Recorded Calls'),
        description: _('Search, inspect or export your saved call log.'),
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
        subtitle: _('No calls recorded yet'),
    });
    statsRow.add_prefix(new Gtk.Image({icon_name: 'call-start-symbolic'}));
    summaryGroup.add(statsRow);

    const searchRow = createPlainRow(Adw.EntryRow, {
        title: _('Search caller, details or phone'),
    });
    summaryGroup.add(searchRow);

    const filterRow = createDropDownRow({
        title: _('Filter by Call Status'),
        labels: FILTER_OPTIONS.map(opt => opt.label()),
    });
    summaryGroup.add(filterRow);

    const search = debounce(() => onQueryChanged(searchRow.get_text()), SEARCH_DELAY_MS, disposables);
    disposables.connect(searchRow, 'changed', search);
    disposables.connect(filterRow, 'notify::selected', () => {
        const chosen = FILTER_OPTIONS[filterRow.selected] ?? FILTER_OPTIONS[0];
        onOutcomeChanged(chosen.value);
    });

    wireAsyncExportButton({
        button: exportCsvBtn,
        window,
        disposables,
        cancellable,
        title: _('Export Call History (CSV)'),
        initialName: 'gsconnect-call-history.csv',
        filterName: _('CSV spreadsheets'),
        mimeType: 'text/csv',
        successMessage: _('Exported call history successfully'),
        buildPayload: () => exportHistoryCsv(getEntries()),
    });

    wireAsyncExportButton({
        button: exportJsonBtn,
        window,
        disposables,
        cancellable,
        title: _('Export Call History (JSON)'),
        initialName: 'gsconnect-call-history.json',
        filterName: _('JSON files'),
        mimeType: 'application/json',
        successMessage: _('Exported call history successfully'),
        buildPayload: () => serializeHistoryFile(getEntries(), {pretty: true}),
    });

    disposables.connect(clearBtn, 'clicked', () => {
        if (getEntries().length === 0)
            return;
        confirmDestructiveAction({
            window,
            heading: _('Clear Call History?'),
            body: format(_('This will permanently delete all %s recorded call(s) from this device.'), getEntries().length),
            confirmLabel: _('Clear All'),
            onConfirmed: () => onClearAll().catch(() => {}),
        });
    });

    const listGroup = new Adw.PreferencesGroup();
    /** @type {Gtk.Widget[]} */
    let dynamicRows = [];

    const render = ({allEntries, filtered, visibleLimit, historyEnabled}) => {
        const stats = computeHistoryStats(allEntries);
        statsRow.set_subtitle(formatStatsSubtitle(stats));

        const hasData = allEntries.length > 0;
        exportCsvBtn.set_sensitive(hasData);
        exportJsonBtn.set_sensitive(hasData);
        clearBtn.set_sensitive(hasData);

        for (const row of dynamicRows)
            listGroup.remove(row);
        dynamicRows = [];

        if (filtered.length === 0) {
            const emptyRow = createPlainRow(Adw.ActionRow, {
                title: allEntries.length === 0
                    ? _('No calls recorded yet')
                    : _('No matching calls'),
                subtitle: allEntries.length === 0 && !historyEnabled
                    ? _('Enable "Save Call History" above to begin logging incoming and outgoing calls.')
                    : _('Calls detected via GSConnect will appear here with ring and talk durations.'),
            });
            emptyRow.set_sensitive(false);
            listGroup.add(emptyRow);
            dynamicRows.push(emptyRow);
            return;
        }

        const shown = filtered.slice(0, visibleLimit);
        for (const entry of shown) {
            const row = buildHistoryEntryRow(entry, () => {
                onDeleteEntry(entry.id).catch(() => {});
            });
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

function buildHistoryEntryRow(entry, onDelete) {
    const row = createPlainRow(Adw.ActionRow, {
        title: entry.caller,
        subtitle: formatEntrySubtitle(entry),
    });

    const {iconName, cssClass} = outcomeBadge(entry.outcome);
    const icon = new Gtk.Image({icon_name: iconName});
    icon.add_css_class(cssClass);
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

function outcomeBadge(outcome) {
    switch (outcome) {
    case CallOutcome.ANSWERED:
        return {iconName: 'call-incoming-symbolic', cssClass: 'success'};
    case CallOutcome.OUTGOING:
        return {iconName: 'call-outgoing-symbolic', cssClass: 'accent'};
    default:
        return {iconName: 'call-missed-symbolic', cssClass: 'error'};
    }
}

function formatEntrySubtitle(entry) {
    const parts = [
        outcomeLabel(entry.outcome),
        formatHistoryTimestamp(entry.startedAtMs),
    ];

    if (entry.deviceName)
        parts.push(entry.deviceName);

    if (entry.outcome === CallOutcome.ANSWERED) {
        parts.push(format(_('Rang %s'), formatClockDuration(entry.ringDurationSec)));
        parts.push(format(_('Talked %s'), formatClockDuration(entry.talkDurationSec)));
    } else if (entry.outcome === CallOutcome.OUTGOING) {
        parts.push(format(_('Talked %s'), formatClockDuration(entry.talkDurationSec)));
    } else {
        parts.push(format(_('Rang %s'), formatClockDuration(entry.ringDurationSec)));
        if (entry.mutedOnLaptop)
            parts.push(_('Muted on laptop'));
    }

    return parts.join('  •  ');
}

function outcomeLabel(outcome) {
    switch (outcome) {
    case CallOutcome.ANSWERED:
        return _('Answered');
    case CallOutcome.OUTGOING:
        return _('Outgoing');
    default:
        return _('Missed / Unanswered');
    }
}

function formatStatsSubtitle(stats) {
    if (stats.total === 0)
        return _('No calls recorded yet');

    const parts = [
        format(_('Total: %s'), stats.total),
        format(_('Answered: %s'), stats.answered),
        format(_('Missed: %s'), stats.missed),
    ];
    if (stats.outgoing > 0)
        parts.push(format(_('Outgoing: %s'), stats.outgoing));
    if (stats.totalTalkSec > 0)
        parts.push(format(_('Talk time: %s'), formatClockDuration(stats.totalTalkSec)));
    return parts.join('  •  ');
}
