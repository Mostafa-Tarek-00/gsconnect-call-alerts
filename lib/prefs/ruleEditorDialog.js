import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {
    ALERT_DISPLAY_STYLES,
    ALERT_MATCH_FIELDS,
    ALERT_SOUND_MODES,
    AlertSoundMode,
    OverlayTheme,
    Volume,
} from '../constants.js';
import {
    alertDisplayStyleLabel,
    alertMatchFieldLabel,
    alertSoundModeLabel,
    createAlertRule,
    formatKeywordList,
    parseKeywordList,
} from '../helpers/alertRule.js';
import {hasRuleFilter} from '../helpers/ruleMatcher.js';
import {maxSpeakerVolume} from '../helpers/volumePolicy.js';
import {_, format} from '../utils/i18n.js';
import {openFilePicker, rgbaToHex} from './rowFactory.js';

export const QUICK_ANDROID_APPS = Object.freeze([
    {label: 'MacroDroid', appId: 'com.arlosoft.macrodroid'},
    {label: 'WhatsApp', appId: 'com.whatsapp'},
    {label: 'WhatsApp Business', appId: 'com.whatsapp.w4b'},
    {label: 'Telegram', appId: 'org.telegram.messenger'},
    {label: 'Signal', appId: 'org.thoughtcrime.securesms'},
    {label: 'Messenger', appId: 'com.facebook.orca'},
    {label: 'Instagram', appId: 'com.instagram.android'},
    {label: 'Gmail', appId: 'com.google.android.gm'},
    {label: 'Google Messages (SMS)', appId: 'com.google.android.apps.messaging'},
    {label: 'Truecaller', appId: 'com.truecaller'},
]);

/**
 * Modal GTK 4 / Libadwaita editor window for creating or editing a single
 * custom Phone (GSConnect) notification alert rule (GNOME 45–50 compatible).
 *
 * @param {object} options
 * @param {Gtk.Window} options.parentWindow
 * @param {import('../helpers/alertRule.js').AlertRule} options.initialRule
 * @param {import('../helpers/notificationHistory.js').RecentNotificationEntry[]} options.recentNotifications
 * @param {boolean} [options.allowVolumeBoost]
 * @param {Gio.Cancellable} options.cancellable
 * @param {(savedRule: import('../helpers/alertRule.js').AlertRule, testAfterSave: boolean) => void} options.onSave
 */
export function openRuleEditorDialog({
    parentWindow,
    initialRule,
    recentNotifications,
    allowVolumeBoost = false,
    cancellable,
    onSave,
}) {
    const draft = createAlertRule(initialRule);

    const dialog = new Adw.Window({
        title: draft.name ? format(_('Edit Rule: %s'), draft.name) : _('New Phone Alert Rule'),
        modal: true,
        transient_for: parentWindow,
        default_width: 580,
        default_height: 680,
    });

    const headerBar = new Adw.HeaderBar({show_end_title_buttons: false, show_start_title_buttons: false});
    const cancelBtn = new Gtk.Button({label: _('Cancel')});
    const saveTestBtn = new Gtk.Button({label: _('Save and Test')});
    const saveBtn = new Gtk.Button({label: _('Save')});
    saveBtn.add_css_class('suggested-action');

    const endBox = new Gtk.Box({spacing: 6});
    endBox.append(saveTestBtn);
    endBox.append(saveBtn);
    headerBar.pack_start(cancelBtn);
    headerBar.pack_end(endBox);

    const page = new Adw.PreferencesPage();
    const state = {
        iconPath: draft.iconPath,
        bgColor: draft.bgColor,
        accentColor: draft.accentColor,
        ringtoneFile: draft.ringtoneFile,
    };

    const matchControls = buildMatchGroup({page, draft, recentNotifications});
    const appearanceControls = buildAppearanceGroup({dialog, page, draft, state, cancellable});
    const soundControls = buildSoundGroup({dialog, page, draft, state, allowVolumeBoost, cancellable});

    const collectRule = () => createAlertRule({
        id: draft.id,
        enabled: draft.enabled,
        name: matchControls.nameRow.text,
        appId: matchControls.appIdRow.text,
        matchField: ALERT_MATCH_FIELDS[matchControls.matchFieldRow.selected] ?? draft.matchField,
        includeKeywords: parseKeywordList(matchControls.includeRow.text),
        excludeKeywords: parseKeywordList(matchControls.excludeRow.text),
        displayStyle: ALERT_DISPLAY_STYLES[appearanceControls.styleRow.selected] ?? draft.displayStyle,
        iconPath: state.iconPath,
        bgColor: state.bgColor,
        accentColor: state.accentColor,
        bgImage: draft.bgImage,
        soundMode: ALERT_SOUND_MODES[soundControls.soundModeRow.selected] ?? draft.soundMode,
        repeatCount: soundControls.repeatRow.value,
        ringtoneFile: state.ringtoneFile,
        volumePercent: soundControls.customVolRow.active ? soundControls.volumeRow.value : null,
        overrideQuietHours: soundControls.bypassQuietRow.active,
        autoDismissSec: soundControls.dismissRow.value,
        cooldownSec: soundControls.cooldownRow.value,
    });

    const syncValidity = () => {
        const valid = hasRuleFilter(collectRule());
        saveBtn.sensitive = valid;
        saveTestBtn.sensitive = valid;
        matchControls.validationRow.visible = !valid;
    };
    matchControls.appIdRow.connect('notify::text', syncValidity);
    matchControls.includeRow.connect('notify::text', syncValidity);
    syncValidity();

    cancelBtn.connect('clicked', () => dialog.close());
    saveBtn.connect('clicked', () => {
        onSave(collectRule(), false);
        dialog.close();
    });
    saveTestBtn.connect('clicked', () => {
        onSave(collectRule(), true);
        dialog.close();
    });

    const toolbarView = new Adw.ToolbarView();
    toolbarView.add_top_bar(headerBar);
    toolbarView.set_content(page);
    dialog.set_content(toolbarView);
    dialog.present();
}

function buildMatchGroup({page, draft, recentNotifications}) {
    const group = new Adw.PreferencesGroup({
        title: _('Android App and Matching'),
        description: _('Pick a common app or select from recent phone notifications. Separate multiple contacts or keywords with commas.'),
    });

    const nameRow = new Adw.EntryRow({
        title: _('Rule Name (e.g. Network Alert, VIP WhatsApp)'),
        text: draft.name,
    });

    const quickAppRow = new Adw.ComboRow({
        title: _('Quick App Preset'),
        subtitle: _('One-click fill for popular Android apps (or type any package ID below)'),
        model: Gtk.StringList.new([
            _('— Choose a common Android app —'),
            ...QUICK_ANDROID_APPS.map(item => `${item.label} (${item.appId})`),
        ]),
        use_markup: false,
    });

    const appIdRow = new Adw.EntryRow({
        title: _('Android App Package ID (e.g. com.arlosoft.macrodroid, com.whatsapp)'),
        text: draft.appId,
    });

    quickAppRow.connect('notify::selected', () => {
        if (quickAppRow.selected <= 0)
            return;
        const chosen = QUICK_ANDROID_APPS[quickAppRow.selected - 1];
        if (!chosen)
            return;
        appIdRow.text = chosen.appId;
        if (!nameRow.text.trim())
            nameRow.text = chosen.label;
    });

    const recentLabels = [
        recentNotifications.length > 0
            ? _('— Select a recent phone notification —')
            : _('— No recent phone notifications recorded yet —'),
        ...recentNotifications.map(item =>
            item.title ? `${item.appId} — ${item.title}` : item.appId),
    ];
    const recentRow = new Adw.ComboRow({
        title: _('Pick from Recent Phone Notifications'),
        subtitle: _('Auto-fills App Package ID from recent GSConnect notifications'),
        model: Gtk.StringList.new(recentLabels),
        sensitive: recentNotifications.length > 0,
        use_markup: false,
    });
    recentRow.connect('notify::selected', () => {
        if (recentRow.selected <= 0)
            return;
        const chosen = recentNotifications[recentRow.selected - 1];
        if (!chosen)
            return;
        appIdRow.text = chosen.appId;
        if (!nameRow.text.trim())
            nameRow.text = chosen.appName || chosen.appId;
    });

    const matchFieldRow = createStaticCombo(_('Search Keywords In'), ALERT_MATCH_FIELDS, alertMatchFieldLabel, draft.matchField);
    const includeRow = new Adw.EntryRow({
        title: _('Include Contacts / Keywords (e.g. Contact 1, Network Lost — empty = all from app)'),
        text: formatKeywordList(draft.includeKeywords),
    });
    const excludeRow = new Adw.EntryRow({
        title: _('Exclude Keywords (always ignored, e.g. Airplane Mode)'),
        text: formatKeywordList(draft.excludeKeywords),
    });

    const validationRow = new Adw.ActionRow({
        title: _('Add an Android App Package ID or Include Keywords to save'),
        subtitle: _('Prevents this rule from matching every notification on your phone'),
        use_markup: false,
    });
    const warnIcon = new Gtk.Image({icon_name: 'dialog-warning-symbolic'});
    warnIcon.add_css_class('warning');
    validationRow.add_prefix(warnIcon);

    group.add(nameRow);
    group.add(quickAppRow);
    group.add(recentRow);
    group.add(appIdRow);
    group.add(matchFieldRow);
    group.add(includeRow);
    group.add(excludeRow);
    group.add(validationRow);
    page.add(group);

    return {nameRow, appIdRow, matchFieldRow, includeRow, excludeRow, validationRow};
}

function buildAppearanceGroup({dialog, page, draft, state, cancellable}) {
    const group = new Adw.PreferencesGroup({
        title: _('Display Style and Visuals'),
    });

    const styleRow = createStaticCombo(_('Display Style'), ALERT_DISPLAY_STYLES, alertDisplayStyleLabel, draft.displayStyle);
    group.add(styleRow);

    group.add(buildFilePickerRow({
        window: dialog,
        title: _('Custom Logo / Icon'),
        emptySubtitle: _('Default icon'),
        dialogTitle: _('Choose Alert Logo'),
        filterName: _('Image files'),
        mimeType: 'image/*',
        cancellable,
        getPath: () => state.iconPath,
        setPath: path => { state.iconPath = path; },
    }));

    group.add(buildOptionalColorRow({
        title: _('Custom Background Color'),
        fallbackHex: OverlayTheme.DEFAULT_BG_COLOR,
        getHex: () => state.bgColor,
        setHex: hex => { state.bgColor = hex; },
    }));

    group.add(buildOptionalColorRow({
        title: _('Custom Accent Color'),
        fallbackHex: OverlayTheme.DEFAULT_ACCENT_COLOR,
        getHex: () => state.accentColor,
        setHex: hex => { state.accentColor = hex; },
    }));

    page.add(group);
    return {styleRow};
}

function buildSoundGroup({dialog, page, draft, state, allowVolumeBoost, cancellable}) {
    const group = new Adw.PreferencesGroup({
        title: _('Sound and Timing'),
    });

    const soundModeRow = createStaticCombo(_('Sound Mode'), ALERT_SOUND_MODES, alertSoundModeLabel, draft.soundMode);
    const repeatRow = new Adw.SpinRow({
        title: _('Repeat Count'),
        subtitle: _('Used when Sound Mode is "Repeat sound N times"'),
        adjustment: new Gtk.Adjustment({lower: 1, upper: 10, step_increment: 1, value: draft.repeatCount}),
        use_markup: false,
    });

    const maxVol = maxSpeakerVolume(allowVolumeBoost);
    const hasCustomVolume = draft.volumePercent !== null;
    const customVolRow = new Adw.SwitchRow({
        title: _('Use Custom Volume for This Rule'),
        subtitle: _('Override the global ring volume (e.g. 120% for emergency alerts or 35% for VIP chats)'),
        active: hasCustomVolume,
        use_markup: false,
    });
    const volumeRow = new Adw.SpinRow({
        title: _('Rule Ring Volume (%)'),
        subtitle: allowVolumeBoost
            ? _('Up to 200% on laptop speakers (external headphones remain capped at 100%)')
            : _('Up to 100% (enable Volume Boost in Audio settings to allow up to 200%)'),
        adjustment: new Gtk.Adjustment({
            lower: Volume.MIN,
            upper: maxVol,
            step_increment: Volume.STEP,
            page_increment: 10,
            value: Math.min(maxVol, hasCustomVolume ? draft.volumePercent : 35),
        }),
        use_markup: false,
    });

    const bypassQuietRow = new Adw.SwitchRow({
        title: _('Bypass Quiet Hours (Emergency)'),
        subtitle: _('Still play alert sound for this rule even during scheduled Quiet Hours'),
        active: draft.overrideQuietHours,
        use_markup: false,
    });

    const syncSoundSensitivity = () => {
        const mode = ALERT_SOUND_MODES[soundModeRow.selected];
        const audible = mode !== AlertSoundMode.SILENT;
        repeatRow.sensitive = mode === AlertSoundMode.REPEAT;
        customVolRow.sensitive = audible;
        volumeRow.sensitive = audible && customVolRow.active;
        bypassQuietRow.sensitive = audible;
    };
    soundModeRow.connect('notify::selected', syncSoundSensitivity);
    customVolRow.connect('notify::active', syncSoundSensitivity);
    syncSoundSensitivity();

    const soundFileRow = buildFilePickerRow({
        window: dialog,
        title: _('Custom Sound File'),
        emptySubtitle: _('Use default ringtone from Audio settings'),
        dialogTitle: _('Choose Alert Sound'),
        filterName: _('Audio files'),
        mimeType: 'audio/*',
        cancellable,
        getPath: () => state.ringtoneFile,
        setPath: path => { state.ringtoneFile = path; },
    });

    const dismissRow = new Adw.SpinRow({
        title: _('Auto-Dismiss After (seconds)'),
        subtitle: _('0 = stay pinned until manually closed'),
        adjustment: new Gtk.Adjustment({lower: 0, upper: 120, step_increment: 1, page_increment: 5, value: draft.autoDismissSec}),
        use_markup: false,
    });

    const cooldownRow = new Adw.SpinRow({
        title: _('Anti-Spam Cooldown (seconds)'),
        subtitle: _('Prevents repeated alert sounds when an app sends rapid bursts (e.g. MacroDroid)'),
        adjustment: new Gtk.Adjustment({lower: 0, upper: 300, step_increment: 1, page_increment: 5, value: draft.cooldownSec}),
        use_markup: false,
    });

    group.add(soundModeRow);
    group.add(repeatRow);
    group.add(customVolRow);
    group.add(volumeRow);
    group.add(bypassQuietRow);
    group.add(soundFileRow);
    group.add(dismissRow);
    group.add(cooldownRow);
    page.add(group);

    return {soundModeRow, repeatRow, customVolRow, volumeRow, bypassQuietRow, dismissRow, cooldownRow};
}

function createStaticCombo(title, values, labelFn, initialValue) {
    const row = new Adw.ComboRow({
        title,
        model: Gtk.StringList.new(values.map(labelFn)),
        use_markup: false,
    });
    const index = values.indexOf(initialValue);
    row.selected = index >= 0 ? index : 0;
    return row;
}

function buildFilePickerRow({window, title, emptySubtitle, dialogTitle, filterName, mimeType, cancellable, getPath, setPath}) {
    const row = new Adw.ActionRow({title, use_markup: false});
    const chooseBtn = new Gtk.Button({label: _('Choose…'), valign: Gtk.Align.CENTER});
    const clearBtn = new Gtk.Button({icon_name: 'edit-clear-symbolic', valign: Gtk.Align.CENTER});
    clearBtn.add_css_class('flat');

    const sync = () => {
        const path = getPath();
        row.subtitle = path ? GLib.path_get_basename(path) : emptySubtitle;
        clearBtn.sensitive = Boolean(path);
    };
    sync();

    chooseBtn.connect('clicked', () => {
        openFilePicker({
            window,
            title: dialogTitle,
            filterName,
            mimeType,
            cancellable,
            onSelected: path => {
                setPath(path);
                sync();
            },
        });
    });
    clearBtn.connect('clicked', () => {
        setPath('');
        sync();
    });

    const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    box.append(chooseBtn);
    box.append(clearBtn);
    row.add_suffix(box);
    return row;
}

function buildOptionalColorRow({title, fallbackHex, getHex, setHex}) {
    const row = new Adw.ActionRow({title, use_markup: false});
    const colorDialog = new Gtk.ColorDialog({title, with_alpha: false});
    const colorBtn = new Gtk.ColorDialogButton({dialog: colorDialog, valign: Gtk.Align.CENTER});
    const clearBtn = new Gtk.Button({
        icon_name: 'edit-clear-symbolic',
        tooltip_text: _('Inherit global Appearance color'),
        valign: Gtk.Align.CENTER,
    });
    clearBtn.add_css_class('flat');

    let syncing = false;
    const sync = () => {
        const hex = getHex();
        row.subtitle = hex ? hex : _('Inherited from Appearance theme');
        clearBtn.sensitive = Boolean(hex);

        const rgba = new Gdk.RGBA();
        if (rgba.parse(hex || fallbackHex)) {
            syncing = true;
            colorBtn.set_rgba(rgba);
            syncing = false;
        }
    };
    sync();

    colorBtn.connect('notify::rgba', () => {
        if (syncing)
            return;
        setHex(rgbaToHex(colorBtn.get_rgba()));
        sync();
    });
    clearBtn.connect('clicked', () => {
        setHex('');
        sync();
    });

    const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    box.append(colorBtn);
    box.append(clearBtn);
    row.add_suffix(box);
    return row;
}
