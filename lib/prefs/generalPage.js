import Adw from 'gi://Adw';

import {ALERT_DISPLAY_STYLES, MONITOR_MODES} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {alertDisplayStyleLabel} from '../helpers/alertRule.js';
import {monitorModeLabel} from '../helpers/monitorPolicy.js';
import {_} from '../utils/i18n.js';
import {createComboRow, createSwitchRow} from './rowFactory.js';

/**
 * Builds the "General" preferences page covering call monitoring, overlay
 * behavior, multi-monitor placement, and debug logging.
 *
 * @param {{settingsStore: import('../core/settingsStore.js').SettingsStore,
 *          disposables: import('../utils/disposables.js').Disposables}} deps
 * @returns {Adw.PreferencesPage}
 */
export function buildGeneralPage({settingsStore, disposables}) {
    const settings = settingsStore.raw;
    const page = new Adw.PreferencesPage({
        title: _('General'),
        icon_name: 'preferences-system-symbolic',
    });

    const monitoringGroup = new Adw.PreferencesGroup({
        title: _('Call Monitoring'),
        description: _('Controls whether incoming GSConnect calls open the overlay.'),
    });
    monitoringGroup.add(createSwitchRow({
        settings,
        key: SettingKey.MONITORING_ENABLED,
        title: _('Monitor Incoming Calls'),
        subtitle: _('Persists across logins and reboots; can also be toggled from the top bar'),
    }));
    monitoringGroup.add(createSwitchRow({
        settings,
        key: SettingKey.FDO_FALLBACK_ENABLED,
        title: _('Fallback to Freedesktop Notifications'),
        subtitle: _('Also detect incoming calls sent over org.freedesktop.Notifications'),
    }));
    page.add(monitoringGroup);

    const overlayGroup = new Adw.PreferencesGroup({
        title: _('Call Overlay Window'),
        description: _('Display and interaction defaults when a phone rings.'),
    });
    overlayGroup.add(createComboRow({
        settings,
        key: SettingKey.CALL_DISPLAY_STYLE,
        title: _('Incoming Call Display Style'),
        subtitle: _('Show calls in a centered Overlay Window or a Pinned Floating Banner that stays visible until closed'),
        options: ALERT_DISPLAY_STYLES.map(value => ({value, label: alertDisplayStyleLabel(value)})),
        disposables,
    }));
    overlayGroup.add(createSwitchRow({
        settings,
        key: SettingKey.START_FULLSCREEN,
        title: _('Open Full-Screen'),
        subtitle: _('Off by default (opens centered Windowed). Press F11 anytime to toggle full-screen'),
    }));
    overlayGroup.add(createComboRow({
        settings,
        key: SettingKey.MONITOR_MODE,
        title: _('Display Monitor'),
        subtitle: _('Choose whether the overlay appears on the active monitor, primary monitor, or all screens'),
        options: MONITOR_MODES.map(value => ({value, label: monitorModeLabel(value)})),
        disposables,
    }));
    overlayGroup.add(createSwitchRow({
        settings,
        key: SettingKey.AUTO_CLOSE_ON_REMOVE,
        title: _('Auto-Close When Call Ends'),
        subtitle: _('Close the overlay automatically when GSConnect removes the ringing notification'),
    }));
    overlayGroup.add(createSwitchRow({
        settings,
        key: SettingKey.SHOW_MUTE_PHONE_BUTTON,
        title: _('Show "Mute Phone + Laptop" Button'),
        subtitle: _('Displayed only when GSConnect provides the muteCall action for that call'),
    }));
    page.add(overlayGroup);

    const debugGroup = new Adw.PreferencesGroup({
        title: _('Troubleshooting'),
    });
    debugGroup.add(createSwitchRow({
        settings,
        key: SettingKey.DEBUG_LOGGING,
        title: _('Verbose Debug Logging'),
        subtitle: _('Log notification parsing and audio routing details to the GNOME Shell journal'),
    }));
    page.add(debugGroup);

    return page;
}
