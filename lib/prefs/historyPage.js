import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {CallHistoryDefaults, CallOutcome} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {
    computeHistoryStats,
    exportHistoryCsv,
    filterHistoryEntries,
    formatHistoryTimestamp,
    serializeHistoryFile,
} from '../helpers/callHistory.js';
import {formatClockDuration} from '../helpers/durationFormatter.js';
import {fileWriteUtf8} from '../utils/gioAsync.js';
import {_, format} from '../utils/i18n.js';
import {createSpinRow, createSwitchRow, openFileSaver} from './rowFactory.js';

const PAGE_SIZE = 100;

const FILTER_OPTIONS = Object.freeze([
    {value: 'all', label: () => _('All calls')},
    {value: CallOutcome.ANSWERED, label: () => _('Answered')},
    {value: CallOutcome.MISSED, label: () => _('Missed / Unanswered')},
    {value: CallOutcome.OUTGOING, label: () => _('Outgoing')},
]);

/**
 * Builds the "History" preferences page: opt-in recording settings (with
 * configurable limit or Unlimited retention), live search/filter, stats
 * summary, CSV/JSON export, per-entry delete, and Clear All confirmation.
 *
 * @param {object} deps
 * @param {Adw.PreferencesWindow} deps.window
 * @param {import('../core/settingsStore.js').SettingsStore} deps.settingsStore
 * @param {import('../services/callHistoryStore.js').CallHistoryStore} deps.historyStore
 * @param {import('../utils/disposables.js').Disposables} deps.disposables
 * @param {Gio.Cancellable} deps.cancellable
 * @returns {Adw.PreferencesPage}
 */
export function buildHistoryPage({window, settingsStore, historyStore, disposables, cancellable}) {
    const settings = settingsStore.raw;
    const page = new Adw.PreferencesPage({
        title: _('History'),
        icon_name: 'document-open-recent-symbolic',
    });

    /** @type {import('../helpers/callHistory.js').CallHistoryEntry[]} */
    let allEntries = [];
    let visibleLimit = PAGE_SIZE;
    let searchQuery = '';
    let selectedOutcome = 'all';

    const settingsGroup = buildSettingsGroup({settings, disposables});
    page.add(settingsGroup);

    const logSection = buildLogSection({
        window,
        historyStore,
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
                showToast(window, _('Call history cleared'));
            }
        },
    });
    page.add(logSection.summaryGroup);
    page.add(logSection.listGroup);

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
    return page;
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
        subtitle: _('Store every recorded call without pruning older entries'),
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

    const statsRow = new Adw.ActionRow({
        title: _('Summary'),
        subtitle: _('No calls recorded yet'),
        use_markup: false,
    });
    statsRow.add_prefix(new Gtk.Image({icon_name: 'call-start-symbolic'}));
    summaryGroup.add(statsRow);

    const searchRow = new Adw.EntryRow({
        title: _('Search caller, details or phone'),
        use_markup: false,
    });
    summaryGroup.add(searchRow);

    const filterLabels = FILTER_OPTIONS.map(opt => opt.label());
    const filterRow = new Adw.ComboRow({
        title: _('Filter by Call Status'),
        model: Gtk.StringList.new(filterLabels),
        use_markup: false,
    });
    summaryGroup.add(filterRow);

    disposables.connect(searchRow, 'changed', () => onQueryChanged(searchRow.get_text()));
    disposables.connect(filterRow, 'notify::selected', () => {
        const chosen = FILTER_OPTIONS[filterRow.selected] ?? FILTER_OPTIONS[0];
        onOutcomeChanged(chosen.value);
    });

    wireExportButton({
        button: exportCsvBtn,
        window,
        disposables,
        cancellable,
        title: _('Export Call History (CSV)'),
        initialName: 'gsconnect-call-history.csv',
        filterName: _('CSV spreadsheets'),
        mimeType: 'text/csv',
        buildPayload: () => exportHistoryCsv(getEntries()),
    });

    wireExportButton({
        button: exportJsonBtn,
        window,
        disposables,
        cancellable,
        title: _('Export Call History (JSON)'),
        initialName: 'gsconnect-call-history.json',
        filterName: _('JSON files'),
        mimeType: 'application/json',
        buildPayload: () => serializeHistoryFile(getEntries()),
    });

    disposables.connect(clearBtn, 'clicked', () => {
        if (getEntries().length === 0)
            return;
        confirmClearAll(window, getEntries().length, () => {
            onClearAll().catch(() => {});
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
            const emptyRow = new Adw.ActionRow({
                title: allEntries.length === 0
                    ? _('No calls recorded yet')
                    : _('No matching calls'),
                subtitle: allEntries.length === 0 && !historyEnabled
                    ? _('Enable "Save Call History" above to begin logging incoming and outgoing calls.')
                    : _('Calls detected via GSConnect will appear here with ring and talk durations.'),
                use_markup: false,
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
            const moreRow = new Adw.ActionRow({
                title: format(_('Show more (%s remaining)'), remaining),
                activatable: true,
                use_markup: false,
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
    const row = new Adw.ActionRow({
        title: entry.caller,
        subtitle: formatEntrySubtitle(entry),
        use_markup: false,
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

function wireExportButton({
    button,
    window,
    disposables,
    cancellable,
    title,
    initialName,
    filterName,
    mimeType,
    buildPayload,
}) {
    disposables.connect(button, 'clicked', () => {
        openFileSaver({
            window,
            title,
            initialName,
            filterName,
            mimeType,
            cancellable,
            onSelected: async path => {
                try {
                    await fileWriteUtf8(Gio.File.new_for_path(path), buildPayload(), cancellable);
                    if (!cancellable.is_cancelled())
                        showToast(window, _('Exported call history successfully'));
                } catch (error) {
                    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        showToast(window, format(_('Export failed: %s'), error.message));
                }
            },
        });
    });
}

function confirmClearAll(window, count, onConfirmed) {
    const dialog = new Adw.MessageDialog({
        transient_for: window,
        modal: true,
        heading: _('Clear Call History?'),
        body: format(_('This will permanently delete all %s recorded call(s) from this device.'), count),
    });
    dialog.add_response('cancel', _('Cancel'));
    dialog.add_response('clear', _('Clear All'));
    dialog.set_response_appearance('clear', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_default_response('cancel');
    dialog.set_close_response('cancel');
    dialog.connect('response', (_dlg, response) => {
        if (response === 'clear')
            onConfirmed();
        dialog.destroy();
    });
    dialog.present();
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

function showToast(window, message) {
    if (typeof window?.add_toast === 'function')
        window.add_toast(new Adw.Toast({title: message, timeout: 3}));
}
