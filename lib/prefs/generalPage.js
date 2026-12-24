import Adw from 'gi://Adw';

import {ALERT_DISPLAY_STYLES, MONITOR_MODES} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {alertDisplayStyleLabel} from '../helpers/alertRule.js';
import {monitorModeLabel} from '../helpers/monitorPolicy.js';
import {_} from '../utils/i18n.js';
import {createComboRow, createSwitchRow} from './rowFactory.js';
import {createShortcutRow} from './shortcutRow.js';

/**
 * Builds the "General" preferences page covering call monitoring, overlay
 * behavior, multi-monitor placement, global shortcuts, and debug logging.
 *
 * @param {{window: Adw.PreferencesWindow,
 *          settingsStore: import('../core/settingsStore.js').SettingsStore,
 *          disposables: import('../utils/disposables.js').Disposables}} deps
 * @returns {Adw.PreferencesPage}
 */
export function buildGeneralPage({window, settingsStore, disposables}) {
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
        options: ALERT_DISPLAY_STYLES.map(value => ({value, label: alertDisplayStyleLabel(value)})),
        disposables,
    }));
    overlayGroup.add(createSwitchRow({
        settings,
        key: SettingKey.START_FULLSCREEN,
        title: _('Open Full-Screen'),
        subtitle: _('Off by default (opens centered Windowed). Click the overlay and press F11 to toggle full-screen'),
    }));
    overlayGroup.add(createComboRow({
        settings,
        key: SettingKey.MONITOR_MODE,
        title: _('Display Monitor'),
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

    const shortcutsGroup = new Adw.PreferencesGroup({
        title: _('Global Shortcuts'),
        description: _('Work in every application, but only while something is ringing or displayed. The rest of the time the keys keep their usual function.'),
    });
    shortcutsGroup.add(createShortcutRow({
        window,
        settings,
        key: SettingKey.SHORTCUT_STOP_RINGING,
        title: _('Close and Stop Ringing'),
        disposables,
    }));
    shortcutsGroup.add(createShortcutRow({
        window,
        settings,
        key: SettingKey.SHORTCUT_TOGGLE_MUTE,
        title: _('Mute or Unmute the Laptop Ring'),
        disposables,
    }));
    page.add(shortcutsGroup);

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
