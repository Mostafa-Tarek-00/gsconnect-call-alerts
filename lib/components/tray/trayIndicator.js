import GLib from 'gi://GLib';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {EXTENSION_NAME} from '../../constants.js';
import {QUIET_HOURS_SETTING_KEYS, SettingKey} from '../../core/settingsStore.js';
import {formatHistoryTimestamp} from '../../helpers/callHistory.js';
import {findActiveQuietRange, formatQuietHoursRange} from '../../helpers/quietHours.js';
import {formatToolchainIssue} from '../../helpers/ringStatusFormatter.js';
import {Disposables} from '../../utils/disposables.js';
import {_, format} from '../../utils/i18n.js';
import {truncateText} from '../../utils/text.js';
import {RingModeSubMenu} from './ringModeSubMenu.js';
import {VolumeSliderItem} from './volumeSliderItem.js';

const MAX_CALLER_LENGTH = 28;

/**
 * Top-bar indicator wrapping `PanelMenu.Button` via composition (avoids
 * GObject subclassing quirks across GNOME versions) and offering quick control
 * over call monitoring, ring mode, speaker ring volume, overlay testing,
 * stopping active calls/tests, and opening preferences.
 */
export class TrayIndicator {
    #settings;
    #button;
    #icon;
    #restoreItem;
    #stopCallItem;
    #activeSeparator;
    #monitoringSwitch;
    #quietHoursItem;
    #ringModeMenu;
    #volumeItem;
    #lastMissedItem;
    #historyItem;
    #testItem;
    #hasActiveCall = false;
    #isTestCall = false;
    #hasToolchainIssues = false;
    #lastMissedCall = null;
    #disposables = new Disposables();

    /**
     * @param {object} deps
     * @param {import('../../core/settingsStore.js').SettingsStore} deps.settings
     * @param {string[]} deps.toolchainIssues
     * @param {() => void} deps.onTestCall
     * @param {() => void} deps.onStopActiveCall
     * @param {() => void} deps.onOpenPreferences
     * @param {() => void} [deps.onOpenHistory]
     * @param {() => void} deps.onRestoreOverlay
     */
    constructor({
        settings,
        toolchainIssues,
        onTestCall,
        onStopActiveCall,
        onOpenPreferences,
        onOpenHistory = onOpenPreferences,
        onRestoreOverlay,
    }) {
        this.#settings = settings;
        this.#hasToolchainIssues = toolchainIssues.length > 0;
        this.#button = new PanelMenu.Button(0.0, EXTENSION_NAME, false);

        this.#icon = new St.Icon({
            icon_name: 'call-start-symbolic',
            style_class: 'system-status-icon gco-tray-icon',
        });
        this.#button.add_child(this.#icon);

        this.#buildActiveCallSection(onRestoreOverlay, onStopActiveCall);
        this.#buildToolchainNotices(toolchainIssues);
        this.#buildControlSection();
        this.#buildActionSection(onTestCall, onStopActiveCall, onOpenHistory, onOpenPreferences);

        this.#disposables.connect(this.#settings, 'changed', key => {
            if (key === SettingKey.MONITORING_ENABLED)
                this.#syncMonitoringState();
            else if (QUIET_HOURS_SETTING_KEYS.includes(key))
                this.#syncQuietHoursIndicator();
            else if (key === SettingKey.CALL_HISTORY_ENABLED)
                this.#syncLastMissedItem();
        });
        this.#disposables.connect(this.#button.menu, 'open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this.#syncQuietHoursIndicator();
        });
        this.#syncMonitoringState();
        this.#syncQuietHoursIndicator();
        this.#syncLastMissedItem();
    }

    /** @returns {PanelMenu.Button} */
    get button() {
        return this.#button;
    }

    setCallState({hasActiveCall, isMinimized, isTestCall = false}) {
        this.#hasActiveCall = Boolean(hasActiveCall);
        this.#isTestCall = Boolean(isTestCall);

        this.#restoreItem.visible = Boolean(isMinimized);
        this.#stopCallItem.visible = this.#hasActiveCall;
        this.#activeSeparator.visible = this.#hasActiveCall || Boolean(isMinimized);

        this.#testItem.label.text = this.#isTestCall
            ? _('Stop Test Ring')
            : _('Test Ring Overlay');
        this.#testItem.setIcon(this.#isTestCall
            ? 'media-playback-stop-symbolic'
            : 'media-playback-start-symbolic');

        this.#syncIconClasses();
    }

    /** Hidden on the lock screen, where the menu would reveal the last missed caller. */
    setVisible(visible) {
        this.#button.visible = visible;
        if (!visible)
            this.#closeMenu();
    }

    /** Updates the latest missed-call preview shown in the tray menu. */
    setLastMissedCall(entry) {
        this.#lastMissedCall = entry ?? null;
        this.#syncLastMissedItem();
    }

    destroy() {
        this.#disposables.dispose();
        this.#ringModeMenu?.destroy();
        this.#volumeItem?.destroy();
        this.#ringModeMenu = null;
        this.#volumeItem = null;
        this.#button?.destroy();
        this.#button = null;
    }

    #buildActiveCallSection(onRestoreOverlay, onStopActiveCall) {
        this.#restoreItem = new PopupMenu.PopupImageMenuItem(
            _('Show Incoming Call Overlay'),
            'call-start-symbolic'
        );
        this.#restoreItem.add_style_class_name('gco-tray-restore-item');
        this.#restoreItem.visible = false;
        this.#disposables.connect(this.#restoreItem, 'activate', () => {
            this.#runAfterMenuClose(onRestoreOverlay);
        });

        this.#stopCallItem = new PopupMenu.PopupImageMenuItem(
            _('Stop Ringing / Close Overlay'),
            'media-playback-stop-symbolic'
        );
        this.#stopCallItem.add_style_class_name('gco-tray-stop-item');
        this.#stopCallItem.visible = false;
        this.#disposables.connect(this.#stopCallItem, 'activate', () => onStopActiveCall());

        this.#activeSeparator = new PopupMenu.PopupSeparatorMenuItem();
        this.#activeSeparator.visible = false;

        this.#button.menu.addMenuItem(this.#restoreItem);
        this.#button.menu.addMenuItem(this.#stopCallItem);
        this.#button.menu.addMenuItem(this.#activeSeparator);
    }

    #buildToolchainNotices(issues) {
        if (issues.length === 0)
            return;

        for (const issue of issues) {
            const notice = new PopupMenu.PopupImageMenuItem(
                formatToolchainIssue(issue),
                'dialog-warning-symbolic',
                {reactive: false, can_focus: false}
            );
            notice.add_style_class_name('gco-tray-warning-item');
            this.#button.menu.addMenuItem(notice);
        }
        this.#button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    #buildControlSection() {
        this.#monitoringSwitch = new PopupMenu.PopupSwitchMenuItem(
            _('Monitor Incoming Calls'),
            this.#settings.monitoringEnabled
        );
        this.#disposables.connect(this.#monitoringSwitch, 'toggled', (_item, state) => {
            this.#settings.monitoringEnabled = state;
        });
        this.#button.menu.addMenuItem(this.#monitoringSwitch);

        this.#quietHoursItem = new PopupMenu.PopupImageMenuItem(
            '',
            'weather-clear-night-symbolic',
            {reactive: false, can_focus: false}
        );
        this.#quietHoursItem.add_style_class_name('gco-tray-quiet-item');
        this.#quietHoursItem.visible = false;
        this.#button.menu.addMenuItem(this.#quietHoursItem);

        this.#button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this.#ringModeMenu = new RingModeSubMenu(this.#settings);
        this.#button.menu.addMenuItem(this.#ringModeMenu.menuItem);

        this.#volumeItem = new VolumeSliderItem(this.#settings);
        this.#button.menu.addMenuItem(this.#volumeItem.menuItem);

        this.#button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    #buildActionSection(onTestCall, onStopActiveCall, onOpenHistory, onOpenPreferences) {
        this.#lastMissedItem = new PopupMenu.PopupImageMenuItem(
            '',
            'call-missed-symbolic'
        );
        this.#lastMissedItem.add_style_class_name('gco-tray-missed-item');
        this.#lastMissedItem.visible = false;
        this.#disposables.connect(this.#lastMissedItem, 'activate', () => onOpenHistory());
        this.#button.menu.addMenuItem(this.#lastMissedItem);

        this.#historyItem = new PopupMenu.PopupImageMenuItem(
            _('Call History'),
            'document-open-recent-symbolic'
        );
        this.#disposables.connect(this.#historyItem, 'activate', () => onOpenHistory());
        this.#button.menu.addMenuItem(this.#historyItem);

        this.#testItem = new PopupMenu.PopupImageMenuItem(
            _('Test Ring Overlay'),
            'media-playback-start-symbolic'
        );
        this.#disposables.connect(this.#testItem, 'activate', () => {
            if (this.#isTestCall)
                onStopActiveCall();
            else
                this.#runAfterMenuClose(onTestCall);
        });
        this.#button.menu.addMenuItem(this.#testItem);

        const prefsItem = new PopupMenu.PopupImageMenuItem(
            _('Preferences'),
            'preferences-system-symbolic'
        );
        this.#disposables.connect(prefsItem, 'activate', () => onOpenPreferences());
        this.#button.menu.addMenuItem(prefsItem);
    }

    /**
     * GNOME 51 takes `{animate}`. Older versions take animation flags, for which
     * an object counts as "none", so this closes at once everywhere.
     */
    #closeMenu() {
        this.#button.menu.close({animate: false});
    }

    /**
     * Closes the top-bar popup menu first and schedules `callback` on idle so
     * the popup menu grab is fully released before displaying the overlay.
     */
    #runAfterMenuClose(callback) {
        this.#closeMenu();
        const owner = {};
        let sourceId = 0;
        sourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            sourceId = 0;
            this.#disposables.disposeOwner(owner);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this.#disposables.add(() => {
            if (sourceId) {
                GLib.source_remove(sourceId);
                sourceId = 0;
            }
        }, owner);
    }

    #syncMonitoringState() {
        const enabled = this.#settings.monitoringEnabled;
        if (this.#monitoringSwitch.state !== enabled)
            this.#monitoringSwitch.setToggleState(enabled);
        this.#syncIconClasses();
    }

    #syncQuietHoursIndicator() {
        const range = findActiveQuietRange(this.#settings.getQuietHoursConfig());
        this.#quietHoursItem.visible = range !== null;
        if (range) {
            this.#quietHoursItem.label.text = format(
                _('Quiet Hours active (%s)'),
                formatQuietHoursRange(range)
            );
        }
    }

    #syncLastMissedItem() {
        const show = this.#settings.callHistoryEnabled && this.#lastMissedCall !== null;
        this.#lastMissedItem.visible = show;
        if (!show)
            return;

        const fullTs = formatHistoryTimestamp(this.#lastMissedCall.startedAtMs);
        const todayPrefix = formatHistoryTimestamp(Date.now()).slice(0, 10);
        const when = fullTs.startsWith(todayPrefix) ? fullTs.slice(11) : fullTs.slice(5);
        this.#lastMissedItem.label.text = format(
            _('Last missed: %s (%s)'),
            truncateText(this.#lastMissedCall.caller || _('Unknown Caller'), MAX_CALLER_LENGTH),
            when
        );
    }

    #syncIconClasses() {
        const monitoring = this.#settings.monitoringEnabled;

        this.#toggleClass('gco-tray-icon-paused', !monitoring && !this.#hasActiveCall);
        this.#toggleClass('gco-tray-icon-ringing', this.#hasActiveCall);
        this.#toggleClass('gco-tray-icon-warning', this.#hasToolchainIssues && !this.#hasActiveCall);
    }

    #toggleClass(className, enabled) {
        if (enabled)
            this.#icon.add_style_class_name(className);
        else
            this.#icon.remove_style_class_name(className);
    }
}
