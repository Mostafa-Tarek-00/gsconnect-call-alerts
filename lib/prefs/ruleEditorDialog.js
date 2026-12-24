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
import {hasRuleFilter, isAutomationApp} from '../helpers/ruleMatcher.js';
import {maxSpeakerVolume} from '../helpers/volumePolicy.js';
import {_, format} from '../utils/i18n.js';
import {createDropDownRow, createPlainRow, openFilePicker, rgbaToHex} from './rowFactory.js';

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
 * custom Phone (GSConnect) notification alert rule (GNOME 46–51 compatible).
 *
 * @param {object} options
 * @param {Gtk.Window} options.parentWindow
 * @param {import('../helpers/alertRule.js').AlertRule} options.initialRule
 * @param {import('../helpers/notificationHistory.js').RecentAppEntry[]} options.recentApps
 * @param {boolean} [options.allowVolumeBoost]
 * @param {Gio.Cancellable} options.cancellable
 * @param {(sound: {ringtoneFile: string, volumePercent: number|null}) => void} options.onPreviewSound
 * @param {(savedRule: import('../helpers/alertRule.js').AlertRule, testAfterSave: boolean) => void} options.onSave
 */
export function openRuleEditorDialog({
    parentWindow,
    initialRule,
    recentApps,
    allowVolumeBoost = false,
    cancellable,
    onPreviewSound,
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

    const matchControls = buildMatchGroup({page, draft, recentApps});
    const appearanceControls = buildAppearanceGroup({dialog, page, draft, state, cancellable});
    const soundControls = buildSoundGroup({
        dialog, page, draft, state, allowVolumeBoost, cancellable, onPreviewSound,
    });

    const collectRule = () => createAlertRule({
        id: draft.id,
        enabled: draft.enabled,
        name: matchControls.nameRow.text,
        appId: matchControls.appIdRow.text,
        matchField: ALERT_MATCH_FIELDS[matchControls.matchFieldRow.selected] ?? draft.matchField,
        includeKeywords: parseKeywordList(matchControls.includeRow.text),
        excludeKeywords: parseKeywordList(matchControls.excludeRow.text),
        wholeWords: matchControls.wholeWordsRow.active,
        alertOnRepeat: matchControls.repeatRow.active,
        displayStyle: ALERT_DISPLAY_STYLES[appearanceControls.styleRow.selected] ?? draft.displayStyle,
        iconPath: state.iconPath,
        bgColor: state.bgColor,
        accentColor: state.accentColor,
        bgImage: draft.bgImage,
        soundMode: ALERT_SOUND_MODES[soundControls.soundModeRow.selected] ?? draft.soundMode,
        repeatCount: soundControls.repeatRow.value,
        ringtoneFile: state.ringtoneFile,
        volumePercent: soundControls.getVolumePercent(),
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

function buildMatchGroup({page, draft, recentApps}) {
    const group = new Adw.PreferencesGroup({
        title: _('Android App and Matching'),
        description: _('Pick a common app or select from recent phone notifications. Separate multiple contacts or keywords with commas.'),
    });

    const nameRow = createPlainRow(Adw.EntryRow, {
        title: _('Rule Name (e.g. Network Alert, VIP WhatsApp)'),
        text: draft.name,
    });

    const quickAppRow = createDropDownRow({
        title: _('Quick App Preset'),
        labels: [
            _('— Choose a common Android app —'),
            ...QUICK_ANDROID_APPS.map(item => `${item.label} (${item.appId})`),
        ],
    });

    const appIdRow = createPlainRow(Adw.EntryRow, {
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
        recentApps.length > 0
            ? _('— Select a recent phone app —')
            : _('— No phone notifications received yet —'),
        ...recentApps.map(app => `${app.appName} (${app.appId})`),
    ];
    const recentRow = createDropDownRow({
        title: _('Pick from Recent Phone Notifications'),
        labels: recentLabels,
        sensitive: recentApps.length > 0,
    });
    recentRow.connect('notify::selected', () => {
        if (recentRow.selected <= 0)
            return;
        const chosen = recentApps[recentRow.selected - 1];
        if (!chosen)
            return;
        appIdRow.text = chosen.appId;
        if (!nameRow.text.trim())
            nameRow.text = chosen.appName || chosen.appId;
    });

    const matchFieldRow = createStaticCombo(_('Search Keywords In'), ALERT_MATCH_FIELDS, alertMatchFieldLabel, draft.matchField);
    const includeRow = createPlainRow(Adw.EntryRow, {
        title: _('Include Contacts / Keywords (e.g. Contact 1, Network Lost — empty = all from app)'),
        text: formatKeywordList(draft.includeKeywords),
    });
    const excludeRow = createPlainRow(Adw.EntryRow, {
        title: _('Exclude Keywords (always ignored, e.g. Airplane Mode)'),
        text: formatKeywordList(draft.excludeKeywords),
    });

    const wholeWordsRow = createPlainRow(Adw.SwitchRow, {
        title: _('Match Whole Words Only'),
        subtitle: _('"Ali" does not match "Khalid". Turn off to find parts of words too'),
        active: draft.wholeWords,
    });

    const repeatRow = createPlainRow(Adw.SwitchRow, {
        title: _('Alert Again for the Same Text'),
        subtitle: _('For apps that send identical text for every new event, like MacroDroid'),
        active: draft.alertOnRepeat,
    });
    // Follows the chosen app until the user decides differently.
    let followsApp = !draft.appId;
    let syncingRepeat = false;
    repeatRow.connect('notify::active', () => {
        followsApp &&= syncingRepeat;
    });
    appIdRow.connect('notify::text', () => {
        if (!followsApp)
            return;
        syncingRepeat = true;
        repeatRow.active = isAutomationApp(appIdRow.text);
        syncingRepeat = false;
    });

    const validationRow = createPlainRow(Adw.ActionRow, {
        title: _('Add an Android App Package ID or Include Keywords to save'),
        subtitle: _('Prevents this rule from matching every notification on your phone'),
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
    group.add(wholeWordsRow);
    group.add(repeatRow);
    group.add(validationRow);
    page.add(group);

    return {nameRow, appIdRow, matchFieldRow, includeRow, excludeRow, wholeWordsRow, repeatRow, validationRow};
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

function buildSoundGroup({dialog, page, draft, state, allowVolumeBoost, cancellable, onPreviewSound}) {
    const group = new Adw.PreferencesGroup({
        title: _('Sound and Timing'),
    });

    const soundModeRow = createStaticCombo(_('Sound Mode'), ALERT_SOUND_MODES, alertSoundModeLabel, draft.soundMode);
    const repeatRow = createPlainRow(Adw.SpinRow, {
        title: _('Repeat Count'),
        subtitle: _('Used when Sound Mode is "Repeat sound N times"'),
        adjustment: new Gtk.Adjustment({lower: 1, upper: 10, step_increment: 1, value: draft.repeatCount}),
    });

    const maxVol = maxSpeakerVolume(allowVolumeBoost);
    const hasCustomVolume = draft.volumePercent !== null;
    const customVolRow = createPlainRow(Adw.SwitchRow, {
        title: _('Use Custom Volume for This Rule'),
        // xgettext:no-javascript-format
        subtitle: _('Override the global ring volume (e.g. 120% for emergency alerts or 35% for VIP chats)'),
        active: hasCustomVolume,
    });
    const volumeRow = createPlainRow(Adw.SpinRow, {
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
    });

    const bypassQuietRow = createPlainRow(Adw.SwitchRow, {
        title: _('Bypass Quiet Hours (Emergency)'),
        subtitle: _('Still play alert sound for this rule during Quiet Hours and Do Not Disturb'),
        active: draft.overrideQuietHours,
    });

    const getVolumePercent = () => customVolRow.active ? volumeRow.value : null;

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
    const previewBtn = new Gtk.Button({
        icon_name: 'media-playback-start-symbolic',
        tooltip_text: _('Play once with the volume of this rule'),
        valign: Gtk.Align.CENTER,
    });
    previewBtn.add_css_class('flat');
    previewBtn.connect('clicked', () => onPreviewSound({
        ringtoneFile: state.ringtoneFile,
        volumePercent: getVolumePercent(),
    }));
    soundFileRow.add_suffix(previewBtn);

    const syncSoundSensitivity = () => {
        const mode = ALERT_SOUND_MODES[soundModeRow.selected];
        const audible = mode !== AlertSoundMode.SILENT;
        repeatRow.sensitive = mode === AlertSoundMode.REPEAT;
        customVolRow.sensitive = audible;
        volumeRow.sensitive = audible && customVolRow.active;
        bypassQuietRow.sensitive = audible;
        previewBtn.sensitive = audible;
    };
    soundModeRow.connect('notify::selected', syncSoundSensitivity);
    customVolRow.connect('notify::active', syncSoundSensitivity);
    syncSoundSensitivity();

    const dismissRow = createPlainRow(Adw.SpinRow, {
        title: _('Auto-Dismiss After (seconds)'),
        subtitle: _('0 = stay pinned until manually closed'),
        adjustment: new Gtk.Adjustment({lower: 0, upper: 120, step_increment: 1, page_increment: 5, value: draft.autoDismissSec}),
    });

    const cooldownRow = createPlainRow(Adw.SpinRow, {
        title: _('Anti-Spam Cooldown (seconds)'),
        subtitle: _('After an alert, the next one of this rule waits this long and then shows the latest text'),
        adjustment: new Gtk.Adjustment({lower: 0, upper: 300, step_increment: 1, page_increment: 5, value: draft.cooldownSec}),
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

    return {soundModeRow, repeatRow, getVolumePercent, bypassQuietRow, dismissRow, cooldownRow};
}

function createStaticCombo(title, values, labelFn, initialValue) {
    const row = createDropDownRow({title, labels: values.map(labelFn)});
    const index = values.indexOf(initialValue);
    row.selected = index >= 0 ? index : 0;
    return row;
}

function buildFilePickerRow({window, title, emptySubtitle, dialogTitle, filterName, mimeType, cancellable, getPath, setPath}) {
    const row = createPlainRow(Adw.ActionRow, {title});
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
    const row = createPlainRow(Adw.ActionRow, {title});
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
