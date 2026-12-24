import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {SettingKey} from '../core/settingsStore.js';
import {
    alertDisplayStyleLabel,
    alertSoundModeLabel,
    createAlertRule,
    exportRulesBundle,
    importRulesBundle,
} from '../helpers/alertRule.js';
import {hasRuleFilter} from '../helpers/ruleMatcher.js';
import {fileReadUtf8, fileWriteUtf8} from '../utils/gioAsync.js';
import {_, format} from '../utils/i18n.js';
import {createPlainRow, createSwitchRow, openFilePicker, openFileSaver, showPrefsToast} from './rowFactory.js';
import {openRuleEditorDialog} from './ruleEditorDialog.js';

/**
 * Builds the "Alerts" preferences page managing custom Phone (GSConnect) app
 * alert rules, with beginner-friendly generic examples, per-rule Test buttons,
 * and portable JSON Export / Import backup.
 *
 * @param {object} deps
 * @param {Adw.PreferencesWindow} deps.window
 * @param {import('../core/settingsStore.js').SettingsStore} deps.settingsStore
 * @param {import('../utils/disposables.js').Disposables} deps.disposables
 * @param {Gio.Cancellable} deps.cancellable
 * @returns {Adw.PreferencesPage}
 */
export function buildRulesPage({window, settingsStore, disposables, cancellable}) {
    const settings = settingsStore.raw;
    const page = new Adw.PreferencesPage({
        title: _('Alerts'),
        icon_name: 'alarm-symbolic',
    });

    page.add(buildMasterGroup({window, settings, settingsStore, disposables, cancellable}));
    page.add(buildExamplesGroup());

    const rulesSection = buildPhoneRulesGroup({window, settingsStore, disposables, cancellable});
    page.add(rulesSection.group);

    const renderAll = () => rulesSection.render(settingsStore.customAlertRules);
    disposables.connect(settings, `changed::${SettingKey.CUSTOM_ALERT_RULES}`, renderAll);
    renderAll();

    return page;
}

function buildMasterGroup({window, settings, settingsStore, disposables, cancellable}) {
    const group = new Adw.PreferencesGroup({
        title: _('Custom Phone App Alerts (GSConnect)'),
        description: _('Trigger a pinned banner or full overlay with sound for selected Android apps. Real phone calls always take priority.'),
    });

    const exportBtn = new Gtk.Button({label: _('Export JSON'), valign: Gtk.Align.CENTER});
    const importBtn = new Gtk.Button({label: _('Import JSON'), valign: Gtk.Align.CENTER});
    exportBtn.add_css_class('flat');
    importBtn.add_css_class('flat');

    const ioBox = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    ioBox.append(exportBtn);
    ioBox.append(importBtn);
    group.set_header_suffix(ioBox);

    disposables.connect(exportBtn, 'clicked', () => {
        openFileSaver({
            window,
            title: _('Export Custom Alert Rules'),
            initialName: 'gsconnect-call-overlay-rules.json',
            filterName: _('JSON files'),
            mimeType: 'application/json',
            cancellable,
            onSelected: async path => {
                try {
                    const data = exportRulesBundle(settingsStore.customAlertRules);
                    await fileWriteUtf8(Gio.File.new_for_path(path), data, {cancellable});
                    if (!cancellable.is_cancelled())
                        showPrefsToast(window, _('Exported rules successfully'));
                } catch (error) {
                    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        showPrefsToast(window, format(_('Export failed: %s'), error.message));
                }
            },
        });
    });

    disposables.connect(importBtn, 'clicked', () => {
        openFilePicker({
            window,
            title: _('Import Custom Alert Rules'),
            filterName: _('JSON files'),
            mimeType: 'application/json',
            cancellable,
            onSelected: async path => {
                try {
                    const text = await fileReadUtf8(Gio.File.new_for_path(path), cancellable);
                    if (cancellable.is_cancelled())
                        return;
                    const imported = importRulesBundle(text);
                    settingsStore.customAlertRules = imported;
                    showPrefsToast(window, format(_('Imported %s rule(s)'), imported.length));
                } catch (error) {
                    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        showPrefsToast(window, format(_('Import failed: %s'), error.message));
                }
            },
        });
    });

    group.add(createSwitchRow({
        settings,
        key: SettingKey.PHONE_RULES_ENABLED,
        title: _('Enable Custom Phone App Alerts'),
        subtitle: _('Watch mirrored Android app notifications received through GSConnect'),
    }));

    return group;
}

/** Beginner-friendly generic examples showing how Android package IDs and filters work. */
function buildExamplesGroup() {
    const group = new Adw.PreferencesGroup();
    const expander = createPlainRow(Adw.ExpanderRow, {
        title: _('How to Add an Android App (Quick Examples)'),
        subtitle: _('Tap to see examples for MacroDroid, WhatsApp VIP contacts, and finding any App ID'),
    });
    expander.add_prefix(new Gtk.Image({icon_name: 'dialog-information-symbolic'}));

    const examples = [
        {
            title: _('Example 1: MacroDroid (Network / Wi-Fi only, ignore Airplane Mode)'),
            subtitle: _('Quick App Preset: MacroDroid (com.arlosoft.macrodroid)  •  Include: Network Lost, Wi-Fi Off  •  Exclude: Airplane Mode'),
        },
        {
            title: _('Example 2: WhatsApp (Selected VIP contacts only)'),
            subtitle: _('Quick App Preset: WhatsApp (com.whatsapp)  •  Search In: Title / Sender only  •  Include: Contact 1, Contact 2, Family Group'),
        },
        {
            title: _('Example 3: SMS from a specific sender (e.g. Carrier or Bank)'),
            subtitle: _('Quick App Preset: Google Messages (com.google.android.apps.messaging)  •  Search In: Title / Sender only  •  Include: CarrierName'),
        },
        {
            title: _('How to find any other Android App ID'),
            subtitle: _('Easiest: receive one notification from the app while GSConnect is connected, then use "Pick from Recent Phone Notifications" inside Add Rule. Or copy the part after "?id=" in its Google Play Store link.'),
        },
        {
            title: _('Tip for MacroDroid and automation apps'),
            subtitle: _('KDE Connect on Android ignores ongoing (non-clearable) notifications. Make sure "Prevent notification from being cleared" is unchecked in your Display Notification action, and enable the app in KDE Connect Notification Sync.'),
        },
    ];

    for (const item of examples) {
        expander.add_row(createPlainRow(Adw.ActionRow, {
            title: item.title,
            subtitle: item.subtitle,
        }));
    }

    group.add(expander);
    return group;
}

function buildPhoneRulesGroup({window, settingsStore, disposables, cancellable}) {
    const group = new Adw.PreferencesGroup({
        title: _('Phone App Rules'),
        description: _('Each rule can display either a Pinned Floating Banner or a Full Overlay Window.'),
    });
    const addBtn = new Gtk.Button({label: _('Add Rule'), valign: Gtk.Align.CENTER});
    addBtn.add_css_class('suggested-action');
    group.set_header_suffix(addBtn);

    const saveRule = (savedRule, testAfterSave) => {
        const current = settingsStore.customAlertRules;
        const index = current.findIndex(item => item.id === savedRule.id);
        const next = index >= 0
            ? current.map((item, i) => (i === index ? savedRule : item))
            : [...current, savedRule];
        settingsStore.customAlertRules = next;

        if (testAfterSave) {
            settingsStore.requestRuleTest(savedRule.id);
            showPrefsToast(window, _('Running live rule test…'));
        }
    };

    disposables.connect(addBtn, 'clicked', () => {
        openRuleEditorDialog({
            parentWindow: window,
            initialRule: createAlertRule(),
            recentApps: settingsStore.recentApps,
            allowVolumeBoost: settingsStore.allowVolumeBoost,
            onPreviewSound: sound => settingsStore.requestSoundPreview(sound),
            cancellable,
            onSave: saveRule,
        });
    });

    let renderedRows = [];

    const render = rules => {
        for (const row of renderedRows)
            group.remove(row);
        renderedRows = [];

        if (rules.length === 0) {
            const emptyRow = createPlainRow(Adw.ActionRow, {
                title: _('No phone alert rules yet'),
                subtitle: _('Click "Add Rule" to create a rule for MacroDroid, WhatsApp, SMS, or any Android app'),
            });
            group.add(emptyRow);
            renderedRows.push(emptyRow);
            return;
        }

        for (const rule of rules) {
            const row = buildRuleRow({rule, window, settingsStore, cancellable, onSave: saveRule});
            group.add(row);
            renderedRows.push(row);
        }
    };

    return {group, render};
}

function buildRuleRow({rule, window, settingsStore, cancellable, onSave}) {
    const row = createPlainRow(Adw.ActionRow, {
        title: rule.name || rule.appId || _('Unnamed Rule'),
        subtitle: summarizeRule(rule),
    });

    const toggle = new Gtk.Switch({active: rule.enabled, valign: Gtk.Align.CENTER});
    toggle.connect('notify::active', () => {
        if (toggle.active === rule.enabled)
            return;
        onSave({...rule, enabled: toggle.active}, false);
    });

    const testBtn = new Gtk.Button({
        icon_name: 'media-playback-start-symbolic',
        tooltip_text: _('Test this rule now'),
        valign: Gtk.Align.CENTER,
    });
    testBtn.add_css_class('flat');
    testBtn.connect('clicked', () => {
        settingsStore.requestRuleTest(rule.id);
        showPrefsToast(window, format(_('Testing "%s"…'), rule.name || rule.appId || _('Rule')));
    });

    const editBtn = new Gtk.Button({
        icon_name: 'document-edit-symbolic',
        tooltip_text: _('Edit rule'),
        valign: Gtk.Align.CENTER,
    });
    editBtn.add_css_class('flat');
    editBtn.connect('clicked', () => {
        openRuleEditorDialog({
            parentWindow: window,
            initialRule: rule,
            recentApps: settingsStore.recentApps,
            allowVolumeBoost: settingsStore.allowVolumeBoost,
            onPreviewSound: sound => settingsStore.requestSoundPreview(sound),
            cancellable,
            onSave,
        });
    });

    const deleteBtn = new Gtk.Button({
        icon_name: 'user-trash-symbolic',
        tooltip_text: _('Delete rule'),
        valign: Gtk.Align.CENTER,
    });
    deleteBtn.add_css_class('flat');
    deleteBtn.connect('clicked', () => {
        settingsStore.customAlertRules = settingsStore.customAlertRules.filter(item => item.id !== rule.id);
    });

    const box = new Gtk.Box({spacing: 4, valign: Gtk.Align.CENTER});
    box.append(toggle);
    box.append(testBtn);
    box.append(editBtn);
    box.append(deleteBtn);
    row.add_suffix(box);

    return row;
}

function summarizeRule(rule) {
    const parts = [];
    if (!hasRuleFilter(rule))
        parts.push(_('Incomplete: set App ID or Include Keywords'));
    // A translated text comes first: it decides the direction of the whole line.
    parts.push(alertDisplayStyleLabel(rule.displayStyle));
    if (rule.appId)
        parts.push(rule.appId);
    if (rule.includeKeywords.length > 0)
        parts.push(`${_('Include')}: ${rule.includeKeywords.slice(0, 3).join(', ')}`);
    if (rule.excludeKeywords.length > 0)
        parts.push(`${_('Exclude')}: ${rule.excludeKeywords.slice(0, 2).join(', ')}`);
    parts.push(alertSoundModeLabel(rule.soundMode));
    if (Number.isFinite(rule.volumePercent))
        parts.push(format(_('Volume: %s%%'), rule.volumePercent));
    if (rule.overrideQuietHours)
        parts.push(_('Bypasses Quiet Hours'));
    return parts.join(' • ');
}
