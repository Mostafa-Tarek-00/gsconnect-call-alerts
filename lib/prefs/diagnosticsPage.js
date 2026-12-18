import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {buildTopology, listExternalSinks} from '../helpers/audioTopology.js';
import {resolveRingtonePath} from '../services/audio/ringtoneLocator.js';
import {_, format} from '../utils/i18n.js';
import {createStatusRow} from './rowFactory.js';

/**
 * Builds the "Diagnostics" preferences page showing live tool availability,
 * dynamically discovered audio outputs, and reachable GSConnect phones.
 *
 * @param {object} deps
 * @param {import('../core/settingsStore.js').SettingsStore} deps.settingsStore
 * @param {import('../services/audio/toolchain.js').Toolchain} deps.toolchain
 * @param {import('../services/audio/pactlClient.js').PactlClient} deps.pactl
 * @param {import('../services/gsconnectClient.js').GSConnectClient} deps.gsconnect
 * @param {import('../utils/disposables.js').Disposables} deps.disposables
 * @param {Gio.Cancellable} deps.cancellable
 * @returns {Adw.PreferencesPage}
 */
export function buildDiagnosticsPage({settingsStore, toolchain, pactl, gsconnect, disposables, cancellable}) {
    const page = new Adw.PreferencesPage({
        title: _('Diagnostics'),
        icon_name: 'dialog-information-symbolic',
    });

    const toolsGroup = new Adw.PreferencesGroup({
        title: _('System Audio Tools'),
        description: _('Binaries checked dynamically at runtime.'),
    });
    toolsGroup.add(createStatusRow({
        title: 'pactl',
        subtitle: toolchain.pactl ?? _('Not found (install pulseaudio-utils or libpulse)'),
        ok: Boolean(toolchain.pactl),
    }));
    toolsGroup.add(createStatusRow({
        title: _('Audio Player (pw-play / paplay)'),
        subtitle: toolchain.player
            ? `${toolchain.player.kind} — ${toolchain.player.path}`
            : _('Not found (install pipewire-bin or pulseaudio-utils)'),
        ok: Boolean(toolchain.player),
    }));

    const ringtonePath = resolveRingtonePath(settingsStore.ringtoneFile);
    toolsGroup.add(createStatusRow({
        title: _('Resolved Ringtone'),
        subtitle: ringtonePath ?? _('None found — select a custom ringtone in the Audio tab'),
        ok: Boolean(ringtonePath),
    }));
    page.add(toolsGroup);

    const outputsGroup = new Adw.PreferencesGroup({
        title: _('Detected Audio Outputs'),
        description: _('Discovered live via LC_ALL=C pactl list sinks.'),
    });
    const refreshBtn = new Gtk.Button({
        icon_name: 'view-refresh-symbolic',
        tooltip_text: _('Refresh diagnostics'),
        valign: Gtk.Align.CENTER,
    });
    refreshBtn.add_css_class('flat');
    outputsGroup.set_header_suffix(refreshBtn);
    page.add(outputsGroup);

    const devicesGroup = new Adw.PreferencesGroup({
        title: _('GSConnect Phones'),
        description: _('Queried dynamically over session D-Bus.'),
    });
    page.add(devicesGroup);

    let outputRows = [];
    let deviceRows = [];

    const replaceRows = (group, oldRows, nextRows) => {
        for (const row of oldRows)
            group.remove(row);
        for (const row of nextRows)
            group.add(row);
        return nextRows;
    };

    const refresh = async () => {
        const [sinks, defaultSinkName, devices] = await Promise.all([
            pactl.listSinks(),
            pactl.getDefaultSinkName(),
            gsconnect.listDevices(cancellable),
        ]);
        if (cancellable.is_cancelled())
            return;

        outputRows = replaceRows(
            outputsGroup,
            outputRows,
            buildOutputRows(sinks, defaultSinkName, settingsStore.preferredExternalSink)
        );
        deviceRows = replaceRows(devicesGroup, deviceRows, buildDeviceRows(devices));
    };

    disposables.connect(refreshBtn, 'clicked', () => {
        refresh().catch(() => {});
    });

    refresh().catch(() => {});
    return page;
}

function buildOutputRows(sinks, defaultSinkName, preferredExternalSink) {
    if (sinks.length === 0) {
        return [createStatusRow({
            title: _('No PipeWire / PulseAudio sinks detected'),
            subtitle: _('Check that pactl is installed and the user audio server is running'),
            ok: false,
        })];
    }

    const topology = buildTopology({sinks, defaultSinkName, preferredExternalSink});
    const externals = listExternalSinks(sinks);
    const rows = [
        createStatusRow({
            title: _('Laptop Speaker'),
            subtitle: topology.speaker
                ? `${topology.speaker.deviceLabel} (${topology.speaker.portName ?? _('default port')})`
                : _('Not detected'),
            ok: Boolean(topology.speaker),
        }),
        createStatusRow({
            title: _('3.5mm Wired Headphones'),
            subtitle: topology.wired
                ? format(_('Connected (%s)'), topology.wired.portName)
                : _('Not plugged in'),
            ok: topology.wired ? true : null,
        }),
    ];

    if (externals.length === 0) {
        rows.push(createStatusRow({
            title: _('External Devices (Bluetooth / USB / Type-C)'),
            subtitle: _('None currently connected'),
            ok: null,
        }));
    } else {
        for (const ext of externals) {
            rows.push(createStatusRow({
                title: ext.description || ext.name,
                subtitle: ext.name,
                ok: true,
            }));
        }
    }

    return rows;
}

function buildDeviceRows(devices) {
    if (devices.length === 0) {
        return [createStatusRow({
            title: _('No GSConnect devices found'),
            subtitle: _('Ensure the GSConnect extension is enabled and at least one phone is paired'),
            ok: false,
        })];
    }

    return devices.map(device => createStatusRow({
        title: device.name,
        subtitle: device.connected
            ? format(_('Connected • ID: %s'), device.id)
            : format(_('Disconnected • ID: %s'), device.id),
        ok: device.connected,
    }));
}
