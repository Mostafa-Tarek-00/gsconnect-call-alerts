import GLib from 'gi://GLib';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {EXTENSION_NAME} from '../../constants.js';
import {SettingKey} from '../../core/settingsStore.js';
import {formatToolchainIssue} from '../../helpers/ringStatusFormatter.js';
import {Disposables} from '../../utils/disposables.js';
import {_} from '../../utils/i18n.js';
import {RingModeSubMenu} from './ringModeSubMenu.js';
import {VolumeSliderItem} from './volumeSliderItem.js';

/**
 * Top-bar indicator wrapping `PanelMenu.Button` via composition (avoids
 * GObject subclassing quirks across GNOME 45–50) and offering quick control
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
    #ringModeMenu;
    #volumeItem;
    #testItem;
    #hasActiveCall = false;
    #isTestCall = false;
    #hasToolchainIssues = false;
    #disposables = new Disposables();

    /**
     * @param {object} deps
     * @param {import('../../core/settingsStore.js').SettingsStore} deps.settings
     * @param {string[]} deps.toolchainIssues
     * @param {() => void} deps.onTestCall
     * @param {() => void} deps.onStopActiveCall
     * @param {() => void} deps.onOpenPreferences
     * @param {() => void} deps.onRestoreOverlay
     */
    constructor({settings, toolchainIssues, onTestCall, onStopActiveCall, onOpenPreferences, onRestoreOverlay}) {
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
        this.#buildActionSection(onTestCall, onStopActiveCall, onOpenPreferences);

        this.#disposables.connect(this.#settings, 'changed', key => {
            if (key === SettingKey.MONITORING_ENABLED)
                this.#syncMonitoringState();
        });
        this.#syncMonitoringState();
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
        this.#button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this.#ringModeMenu = new RingModeSubMenu(this.#settings);
        this.#button.menu.addMenuItem(this.#ringModeMenu.menuItem);

        this.#volumeItem = new VolumeSliderItem(this.#settings);
        this.#button.menu.addMenuItem(this.#volumeItem.menuItem);

        this.#button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    #buildActionSection(onTestCall, onStopActiveCall, onOpenPreferences) {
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
     * Closes the top-bar popup menu first and schedules `callback` on idle so
     * the popup menu grab is fully released before displaying the overlay.
     */
    #runAfterMenuClose(callback) {
        this.#button.menu.close(false);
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
