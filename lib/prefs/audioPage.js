import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {AUTO_SINK, MaxRing, RING_MODES, Volume} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {listExternalSinks} from '../helpers/audioTopology.js';
import {formatToolchainIssue, ringModeLabel} from '../helpers/ringStatusFormatter.js';
import {maxSpeakerVolume} from '../helpers/volumePolicy.js';
import {resolveRingtonePath} from '../services/audio/ringtoneLocator.js';
import {_, format} from '../utils/i18n.js';
import {buildQuietHoursGroup} from './quietHoursGroup.js';
import {
    createComboRow,
    createDropDownRow,
    createPlainRow,
    createSpinRow,
    createStatusRow,
    createSwitchRow,
    openFilePicker,
} from './rowFactory.js';

/**
 * Builds the "Audio" preferences page: routing mode, safe volume policy with
 * opt-in 200% speaker boost, external sink preference, when to stay silent, and
 * the ringtone picker.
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
    page.add(buildRingConditionsGroup({settingsStore}));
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

    const externalSinkRow = createDropDownRow({
        title: _('Preferred External Device'),
        tooltip_text: _('Used for Bluetooth, USB and Type-C modes when multiple external outputs are connected'),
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
        // xgettext:no-javascript-format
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

function buildRingConditionsGroup({settingsStore}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('When to Ring'),
    });
    group.add(createSwitchRow({
        settings,
        key: SettingKey.RING_WHEN_LOCKED,
        title: _('Ring While the Screen Is Locked'),
        subtitle: _('Only the sound is played. Callers and messages are displayed after unlocking'),
    }));
    group.add(createSwitchRow({
        settings,
        key: SettingKey.RESPECT_DO_NOT_DISTURB,
        title: _('Stay Silent in Do Not Disturb'),
        subtitle: _('Calls and alerts are still displayed. Rules that bypass Quiet Hours still play their sound'),
    }));
    group.add(createSpinRow({
        settings,
        key: SettingKey.MAX_RING_SECONDS,
        title: _('Stop Ringing After (seconds)'),
        subtitle: _('Safety limit in case the phone disconnects and the end of a call is never reported'),
        lower: MaxRing.MIN_SEC,
        upper: MaxRing.MAX_SEC,
        step: 10,
        page: 30,
    }));
    return group;
}

function buildRingtoneGroup({window, settingsStore, disposables, cancellable}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('Ringtone'),
    });

    const fileRow = createPlainRow(Adw.ActionRow, {title: _('Ringtone File')});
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
