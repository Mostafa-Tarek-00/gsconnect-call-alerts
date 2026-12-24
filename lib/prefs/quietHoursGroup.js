import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {QUIET_HOURS_SETTING_KEYS, SettingKey} from '../core/settingsStore.js';
import {DAYS_PER_WEEK, findActiveQuietRange, formatQuietHoursRange} from '../helpers/quietHours.js';
import {_, format} from '../utils/i18n.js';
import {createPlainRow, createSwitchRow} from './rowFactory.js';
import {createTimePickerRow} from './timePickerRow.js';

/**
 * Builds the "Quiet Hours" group: one range for every day, or one per weekday.
 *
 * @param {{settingsStore: import('../core/settingsStore.js').SettingsStore,
 *          disposables: import('../utils/disposables.js').Disposables}} deps
 * @returns {Adw.PreferencesGroup}
 */
export function buildQuietHoursGroup({settingsStore, disposables}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('Quiet Hours'),
        description: _('Show visual overlays and banners silently during your scheduled quiet window. Emergency rules can bypass Quiet Hours.'),
    });

    const enabledRow = createSwitchRow({
        settings,
        key: SettingKey.QUIET_HOURS_ENABLED,
        title: _('Enable Quiet Hours'),
        subtitle: _('Suppress laptop ringtones automatically during the scheduled time window'),
    });
    const perDayRow = createSwitchRow({
        settings,
        key: SettingKey.QUIET_HOURS_PER_DAY,
        title: _('Different Times for Each Day'),
        subtitle: _('A night counts for the day it starts on'),
    });
    const start = createTimePickerRow({
        title: _('Start Time'),
        subtitle: _('24-hour local time (supports overnight schedules like 23:00 to 07:00)'),
        getTime: () => settingsStore.quietHoursStart,
        setTime: hhmm => {
            settingsStore.quietHoursStart = hhmm;
        },
        disposables,
    });
    const end = createTimePickerRow({
        title: _('End Time'),
        subtitle: _('Ringtones resume automatically at this time'),
        getTime: () => settingsStore.quietHoursEnd,
        setTime: hhmm => {
            settingsStore.quietHoursEnd = hhmm;
        },
        disposables,
    });
    const days = Array.from({length: DAYS_PER_WEEK}, (_unused, weekday) =>
        createDayRow({weekday, settingsStore, disposables}));
    const applyAlertsRow = createSwitchRow({
        settings,
        key: SettingKey.QUIET_HOURS_APPLY_ALERTS,
        title: _('Also Silence Custom App Alerts'),
        subtitle: _('Individual rules with "Bypass Quiet Hours" enabled will still play sound'),
    });
    const statusRow = createPlainRow(Adw.ActionRow, {title: _('Quiet Hours Status')});
    statusRow.add_prefix(new Gtk.Image({icon_name: 'weather-clear-night-symbolic'}));

    const sync = () => {
        const config = settingsStore.getQuietHoursConfig();
        for (const {row, refresh} of [start, end]) {
            row.visible = !config.perDay;
            row.sensitive = config.enabled;
            refresh();
        }
        for (const {row, refresh} of days) {
            row.visible = config.perDay;
            row.sensitive = config.enabled;
            refresh();
        }
        perDayRow.sensitive = config.enabled;
        applyAlertsRow.sensitive = config.enabled;
        statusRow.set_subtitle(describeStatus(config));
    };
    sync();
    for (const key of QUIET_HOURS_SETTING_KEYS)
        disposables.connect(settings, `changed::${key}`, sync);

    const rows = [enabledRow, perDayRow, start.row, end.row, ...days.map(day => day.row), applyAlertsRow, statusRow];
    for (const row of rows)
        group.add(row);
    return group;
}

function describeStatus(config) {
    if (!config.enabled)
        return _('Disabled');

    const range = findActiveQuietRange(config);
    if (range)
        return format(_('Active right now (%s) — ringtones muted'), formatQuietHoursRange(range));
    return config.perDay
        ? _('Scheduled separately for each day')
        : format(_('Scheduled for %s'), formatQuietHoursRange(config));
}

function createDayRow({weekday, settingsStore, disposables}) {
    const readDay = () => settingsStore.quietHoursSchedule[weekday];
    const updateDay = change => {
        const schedule = settingsStore.quietHoursSchedule;
        schedule[weekday] = {...schedule[weekday], ...change};
        settingsStore.quietHoursSchedule = schedule;
    };

    const row = createPlainRow(Adw.ExpanderRow, {title: weekdayName(weekday), show_enable_switch: true});
    const start = createTimePickerRow({
        title: _('Start Time'),
        getTime: () => readDay().start,
        setTime: hhmm => updateDay({start: hhmm}),
        disposables,
    });
    const end = createTimePickerRow({
        title: _('End Time'),
        getTime: () => readDay().end,
        setTime: hhmm => updateDay({end: hhmm}),
        disposables,
    });
    row.add_row(start.row);
    row.add_row(end.row);

    let syncing = false;
    disposables.connect(row, 'notify::enable-expansion', () => {
        if (!syncing)
            updateDay({enabled: row.enable_expansion});
    });

    const refresh = () => {
        const day = readDay();
        syncing = true;
        row.enable_expansion = day.enabled;
        syncing = false;
        row.set_subtitle(day.enabled ? formatQuietHoursRange(day) : _('No Quiet Hours'));
        start.refresh();
        end.refresh();
    };
    return {row, refresh};
}

/** @param {number} weekday 0 is Sunday */
function weekdayName(weekday) {
    // 4 January 1970 was a Sunday.
    return GLib.DateTime.new_utc(1970, 1, 4 + weekday, 0, 0, 0).format('%A');
}
