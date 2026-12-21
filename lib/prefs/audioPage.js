import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {AUTO_SINK, RING_MODES, Volume} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {listExternalSinks} from '../helpers/audioTopology.js';
import {
    formatHourMinute,
    formatQuietHoursRange,
    isQuietHoursActive,
    splitTimeString,
} from '../helpers/quietHours.js';
import {formatToolchainIssue, ringModeLabel} from '../helpers/ringStatusFormatter.js';
import {maxSpeakerVolume} from '../helpers/volumePolicy.js';
import {resolveRingtonePath} from '../services/audio/ringtoneLocator.js';
import {_, format} from '../utils/i18n.js';
import {createComboRow, createSpinRow, createStatusRow, createSwitchRow, openFilePicker} from './rowFactory.js';

/**
 * Builds the "Audio" preferences page: routing mode, safe volume policy with
 * opt-in 200% speaker boost, external sink preference, and ringtone picker.
 *
 * @param {object} deps
 * @param {Adw.PreferencesWindow} deps.window
 * @param {import('../core/settingsStore.js').SettingsStore} deps.settingsStore
 * @param {import('../services/audio/toolchain.js').Toolchain} deps.toolchain
 * @param {import('../services/audio/pactlClient.js').PactlClient} deps.pactl
 * @param {import('../utils/disposables.js').Disposables} deps.disposables
 * @param {Gio.Cancellable} deps.cancellable
 * @returns {Adw.PreferencesPage}
 */
export function buildAudioPage({window, settingsStore, toolchain, pactl, disposables, cancellable}) {
    const page = new Adw.PreferencesPage({
        title: _('Audio'),
        icon_name: 'audio-speakers-symbolic',
    });

    if (toolchain.issues.length > 0)
        page.add(buildWarningGroup(toolchain.issues));

    page.add(buildRoutingGroup({settingsStore, pactl, disposables, cancellable}));
    page.add(buildVolumeGroup({settingsStore, disposables}));
    page.add(buildQuietHoursGroup({settingsStore, disposables}));
    page.add(buildRingtoneGroup({window, settingsStore, disposables, cancellable}));

    return page;
}

function buildWarningGroup(issues) {
    const group = new Adw.PreferencesGroup({
        title: _('Missing Audio Tools'),
        description: _('The overlay still works, but audio control is limited until these packages are installed.'),
    });
    for (const issue of issues) {
        group.add(createStatusRow({
            title: formatToolchainIssue(issue),
            subtitle: _('Install pipewire-bin (or pulseaudio-utils / libpulse) via your distribution package manager'),
            ok: false,
        }));
    }
    return group;
}

function buildRoutingGroup({settingsStore, pactl, disposables, cancellable}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('Routing and Behavior'),
        description: _('Audio sinks and headphone jacks are discovered dynamically via PipeWire / PulseAudio.'),
    });

    const refreshBtn = new Gtk.Button({
        icon_name: 'view-refresh-symbolic',
        tooltip_text: _('Refresh connected audio devices'),
        valign: Gtk.Align.CENTER,
    });
    refreshBtn.add_css_class('flat');
    group.set_header_suffix(refreshBtn);

    group.add(createComboRow({
        settings,
        key: SettingKey.RING_MODE,
        title: _('Ring Mode'),
        options: RING_MODES.map(value => ({value, label: ringModeLabel(value)})),
        disposables,
    }));

    group.add(createSwitchRow({
        settings,
        key: SettingKey.OVERRIDE_MUTE,
        title: _('Override Mute & Restore Original State'),
        subtitle: _('Temporarily unmute and apply ring volume, then restore original port, volume and mute state'),
    }));

    group.add(createSwitchRow({
        settings,
        key: SettingKey.FALLBACK_TO_SPEAKER,
        title: _('Fallback to Laptop Speakers'),
        subtitle: _('Ring on laptop speakers when the selected wired or external device is not connected'),
    }));

    const externalSinkRow = new Adw.ComboRow({
        title: _('Preferred External Device'),
        subtitle: _('Used for Bluetooth, USB and Type-C modes when multiple external outputs are connected'),
        use_markup: false,
    });
    group.add(externalSinkRow);

    let sinkEntries = [];
    let syncingSink = false;

    const populateExternalSinks = async () => {
        const sinks = await pactl.listSinks();
        if (cancellable.is_cancelled())
            return;

        const saved = settingsStore.preferredExternalSink;
        const connected = listExternalSinks(sinks);
        sinkEntries = [{value: AUTO_SINK, label: _('Auto (default connected Bluetooth / USB)')}];

        for (const sink of connected)
            sinkEntries.push({value: sink.name, label: sink.description || sink.name});

        if (saved !== AUTO_SINK && !connected.some(sink => sink.name === saved))
            sinkEntries.push({value: saved, label: format(_('%s (not connected)'), saved)});

        syncingSink = true;
        externalSinkRow.model = Gtk.StringList.new(sinkEntries.map(entry => entry.label));
        const selectedIndex = sinkEntries.findIndex(entry => entry.value === saved);
        externalSinkRow.selected = selectedIndex >= 0 ? selectedIndex : 0;
        syncingSink = false;
    };

    disposables.connect(externalSinkRow, 'notify::selected', () => {
        if (syncingSink)
            return;
        const entry = sinkEntries[externalSinkRow.selected];
        if (entry && settingsStore.preferredExternalSink !== entry.value)
            settingsStore.preferredExternalSink = entry.value;
    });
    disposables.connect(refreshBtn, 'clicked', () => {
        populateExternalSinks().catch(() => {});
    });

    populateExternalSinks().catch(() => {});
    return group;
}

function buildVolumeGroup({settingsStore, disposables}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('Ring Volume'),
        description: _('Safe defaults: 25% on laptop speakers and 50% on headphones / external devices.'),
    });

    const speakerRow = createSpinRow({
        settings,
        key: SettingKey.SPEAKER_RING_VOLUME,
        title: _('Laptop Speaker Ring Volume (%)'),
        subtitle: _('Default is 25%. Ranges up to 100%, or 200% when boost is enabled below'),
        lower: Volume.MIN,
        upper: maxSpeakerVolume(settingsStore.allowVolumeBoost),
        step: Volume.STEP,
    });
    group.add(speakerRow);

    const boostRow = createSwitchRow({
        settings,
        key: SettingKey.ALLOW_VOLUME_BOOST,
        title: _('Allow Volume Boost up to 200%'),
        subtitle: _('Warning: boosting laptop speakers above 100% can cause distortion or hardware damage. Headphones and external devices remain capped at 100%.'),
    });
    group.add(boostRow);

    const syncSpeakerUpper = () => {
        const allowBoost = settingsStore.allowVolumeBoost;
        if (!allowBoost)
            settingsStore.clampSpeakerVolumeToPolicy();
        speakerRow.adjustment.upper = maxSpeakerVolume(allowBoost);
    };
    disposables.connect(settings, `changed::${SettingKey.ALLOW_VOLUME_BOOST}`, syncSpeakerUpper);

    const externalRow = createSpinRow({
        settings,
        key: SettingKey.EXTERNAL_RING_VOLUME,
        title: _('Headphones / External Ring Volume (%)'),
        subtitle: _('Applies to 3.5mm, Bluetooth, USB and Type-C outputs (always capped at 100%)'),
        lower: Volume.MIN,
        upper: Volume.MAX_STANDARD,
        step: Volume.STEP,
    });
    group.add(externalRow);

    return group;
}

function buildQuietHoursGroup({settingsStore, disposables}) {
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

    const startRow = buildTimePickerRow({
        title: _('Start Time'),
        subtitle: _('24-hour local time (supports overnight schedules like 23:00 to 07:00)'),
        getTime: () => settingsStore.quietHoursStart,
        setTime: hhmm => { settingsStore.quietHoursStart = hhmm; },
        settings,
        key: SettingKey.QUIET_HOURS_START,
        disposables,
    });

    const endRow = buildTimePickerRow({
        title: _('End Time'),
        subtitle: _('Ringtones resume automatically at this time'),
        getTime: () => settingsStore.quietHoursEnd,
        setTime: hhmm => { settingsStore.quietHoursEnd = hhmm; },
        settings,
        key: SettingKey.QUIET_HOURS_END,
        disposables,
    });

    const applyAlertsRow = createSwitchRow({
        settings,
        key: SettingKey.QUIET_HOURS_APPLY_ALERTS,
        title: _('Also Silence Custom App Alerts'),
        subtitle: _('Individual rules with "Bypass Quiet Hours" enabled will still play sound'),
    });

    const statusRow = new Adw.ActionRow({
        title: _('Quiet Hours Status'),
        use_markup: false,
    });
    const statusIcon = new Gtk.Image({icon_name: 'weather-clear-night-symbolic'});
    statusRow.add_prefix(statusIcon);

    const syncQuietState = () => {
        const cfg = settingsStore.getQuietHoursConfig();
        startRow.set_sensitive(cfg.enabled);
        endRow.set_sensitive(cfg.enabled);
        applyAlertsRow.set_sensitive(cfg.enabled);

        if (!cfg.enabled) {
            statusRow.set_subtitle(_('Disabled'));
        } else if (isQuietHoursActive(cfg)) {
            statusRow.set_subtitle(format(_('Active right now (%s) — ringtones muted'), formatQuietHoursRange(cfg)));
        } else {
            statusRow.set_subtitle(format(_('Scheduled for %s'), formatQuietHoursRange(cfg)));
        }
    };

    syncQuietState();
    for (const key of [SettingKey.QUIET_HOURS_ENABLED, SettingKey.QUIET_HOURS_START, SettingKey.QUIET_HOURS_END])
        disposables.connect(settings, `changed::${key}`, syncQuietState);

    group.add(enabledRow);
    group.add(startRow);
    group.add(endRow);
    group.add(applyAlertsRow);
    group.add(statusRow);
    return group;
}

function buildTimePickerRow({title, subtitle, getTime, setTime, settings, key, disposables}) {
    const row = new Adw.ActionRow({title, subtitle, use_markup: false});
    const initial = splitTimeString(getTime());

    const hourSpin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({lower: 0, upper: 23, step_increment: 1, page_increment: 3, value: initial.hours}),
        wrap: true,
        digits: 0,
        width_chars: 2,
        valign: Gtk.Align.CENTER,
    });
    const colon = new Gtk.Label({label: ':', valign: Gtk.Align.CENTER});
    const minuteSpin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({lower: 0, upper: 59, step_increment: 5, page_increment: 15, value: initial.minutes}),
        wrap: true,
        digits: 0,
        width_chars: 2,
        valign: Gtk.Align.CENTER,
    });

    const formatTwoDigits = spin => {
        spin.set_text(String(Math.round(spin.get_value())).padStart(2, '0'));
        return true;
    };
    disposables.connect(hourSpin, 'output', formatTwoDigits);
    disposables.connect(minuteSpin, 'output', formatTwoDigits);
    formatTwoDigits(hourSpin);
    formatTwoDigits(minuteSpin);

    let syncing = false;
    const pushValue = () => {
        if (syncing)
            return;
        setTime(formatHourMinute(hourSpin.get_value(), minuteSpin.get_value()));
    };
    const pullValue = () => {
        const parsed = splitTimeString(getTime());
        syncing = true;
        hourSpin.set_value(parsed.hours);
        minuteSpin.set_value(parsed.minutes);
        syncing = false;
    };

    disposables.connect(hourSpin, 'value-changed', pushValue);
    disposables.connect(minuteSpin, 'value-changed', pushValue);
    disposables.connect(settings, `changed::${key}`, pullValue);

    const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    box.append(hourSpin);
    box.append(colon);
    box.append(minuteSpin);
    row.add_suffix(box);
    return row;
}

function buildRingtoneGroup({window, settingsStore, disposables, cancellable}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('Ringtone'),
    });

    const fileRow = new Adw.ActionRow({title: _('Ringtone File'), use_markup: false});
    const chooseBtn = new Gtk.Button({label: _('Choose…'), valign: Gtk.Align.CENTER});
    const resetBtn = new Gtk.Button({
        icon_name: 'edit-clear-symbolic',
        tooltip_text: _('Reset to system default ringtone'),
        valign: Gtk.Align.CENTER,
    });
    resetBtn.add_css_class('flat');

    const buttonBox = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    buttonBox.append(chooseBtn);
    buttonBox.append(resetBtn);
    fileRow.add_suffix(buttonBox);

    const syncFileSubtitle = () => {
        const custom = settingsStore.ringtoneFile;
        const resolved = resolveRingtonePath(custom);
        resetBtn.sensitive = Boolean(custom);

        if (custom && resolved === custom)
            fileRow.subtitle = GLib.path_get_basename(custom);
        else if (resolved)
            fileRow.subtitle = format(_('System default (%s)'), GLib.path_get_basename(resolved));
        else
            fileRow.subtitle = _('No system ringtone found — please choose an audio file');
    };
    syncFileSubtitle();

    disposables.connect(chooseBtn, 'clicked', () => {
        openFilePicker({
            window,
            title: _('Choose Ringtone File'),
            filterName: _('Audio files'),
            mimeType: 'audio/*',
            cancellable,
            onSelected: path => { settingsStore.ringtoneFile = path; },
        });
    });
    disposables.connect(resetBtn, 'clicked', () => {
        settingsStore.ringtoneFile = '';
    });
    disposables.connect(settings, `changed::${SettingKey.RINGTONE_FILE}`, syncFileSubtitle);

    group.add(fileRow);
    group.add(createSpinRow({
        settings,
        key: SettingKey.RING_PAUSE_MS,
        title: _('Pause Between Rings (ms)'),
        subtitle: _('Silence duration between ringtone repetitions'),
        lower: 200,
        upper: 5000,
        step: 100,
        page: 250,
    }));

    return group;
}
