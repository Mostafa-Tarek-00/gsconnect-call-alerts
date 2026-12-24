import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {BackgroundSize, OverlayTheme} from '../constants.js';
import {SettingKey} from '../core/settingsStore.js';
import {THEME_PRESETS, matchPresetId, resolveBackgroundImageUri} from '../helpers/themeHelper.js';
import {_, format} from '../utils/i18n.js';
import {
    createColorRow,
    createComboRow,
    createDropDownRow,
    createPlainRow,
    createSpinRow,
    openFilePicker,
} from './rowFactory.js';
import {ThemePreviewCard} from './themePreviewCard.js';

/**
 * Builds the "Appearance" preferences page allowing custom background color,
 * accent color, curated presets, and a custom background image with adjustable
 * dimming and scaling.
 *
 * @param {object} deps
 * @param {Adw.PreferencesWindow} deps.window
 * @param {import('../core/settingsStore.js').SettingsStore} deps.settingsStore
 * @param {import('../utils/disposables.js').Disposables} deps.disposables
 * @param {Gio.Cancellable} deps.cancellable
 * @returns {Adw.PreferencesPage}
 */
export function buildAppearancePage({window, settingsStore, disposables, cancellable}) {
    const page = new Adw.PreferencesPage({
        title: _('Appearance'),
        icon_name: 'applications-graphics-symbolic',
    });

    page.add(buildPreviewGroup({window, settingsStore, disposables}));
    page.add(buildColorsGroup({settingsStore, disposables}));
    page.add(buildBackgroundImageGroup({window, settingsStore, disposables, cancellable}));

    return page;
}

function buildPreviewGroup({window, settingsStore, disposables}) {
    const group = new Adw.PreferencesGroup({
        title: _('Live Preview'),
        description: _('Updates instantly as you change colors, background image or dimming.'),
    });

    const previewBtn = new Gtk.Button({
        label: _('Preview Full Overlay'),
        valign: Gtk.Align.CENTER,
    });
    previewBtn.add_css_class('suggested-action');
    disposables.connect(previewBtn, 'clicked', () => {
        settingsStore.requestLivePreview();
        window.add_toast?.(new Adw.Toast({
            title: _('Opening silent overlay preview (press Esc to close)'),
            timeout: 3,
        }));
    });
    group.set_header_suffix(previewBtn);

    const previewCard = new ThemePreviewCard({settingsStore, disposables});
    group.add(previewCard.widget);

    return group;
}

function buildColorsGroup({settingsStore, disposables}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('Overlay Colors'),
        description: _('Pick a preset or choose any custom background and accent color. Text contrast adjusts automatically.'),
    });

    const resetBtn = new Gtk.Button({
        label: _('Reset Theme'),
        valign: Gtk.Align.CENTER,
    });
    resetBtn.add_css_class('flat');
    disposables.connect(resetBtn, 'clicked', () => settingsStore.resetTheme());
    group.set_header_suffix(resetBtn);

    const presetOptions = [
        ...THEME_PRESETS.map(preset => ({id: preset.id, label: _(preset.label)})),
        {id: 'custom', label: _('Custom')},
    ];
    const presetRow = createDropDownRow({
        title: _('Color Preset'),
        labels: presetOptions.map(option => option.label),
    });

    let syncingPreset = false;
    const syncPresetSelection = () => {
        const matched = matchPresetId(settingsStore.overlayBgColor, settingsStore.overlayAccentColor);
        const index = matched
            ? presetOptions.findIndex(option => option.id === matched)
            : presetOptions.length - 1;
        syncingPreset = true;
        presetRow.selected = index >= 0 ? index : 0;
        syncingPreset = false;
    };
    syncPresetSelection();

    disposables.connect(presetRow, 'notify::selected', () => {
        if (syncingPreset)
            return;
        const chosen = THEME_PRESETS[presetRow.selected];
        if (!chosen)
            return;
        settingsStore.overlayBgColor = chosen.bgColor;
        settingsStore.overlayAccentColor = chosen.accentColor;
    });
    disposables.connect(settings, `changed::${SettingKey.OVERLAY_BG_COLOR}`, syncPresetSelection);
    disposables.connect(settings, `changed::${SettingKey.OVERLAY_ACCENT_COLOR}`, syncPresetSelection);

    group.add(presetRow);
    group.add(createColorRow({
        settings,
        key: SettingKey.OVERLAY_BG_COLOR,
        title: _('Background Color'),
        subtitle: _('Base surface color of the incoming call screen'),
        getHex: () => settingsStore.overlayBgColor,
        setHex: hex => { settingsStore.overlayBgColor = hex; },
        disposables,
    }));
    group.add(createColorRow({
        settings,
        key: SettingKey.OVERLAY_ACCENT_COLOR,
        title: _('Accent Color'),
        subtitle: _('Used for the call badge, device heading and windowed card border'),
        getHex: () => settingsStore.overlayAccentColor,
        setHex: hex => { settingsStore.overlayAccentColor = hex; },
        disposables,
    }));

    return group;
}

function buildBackgroundImageGroup({window, settingsStore, disposables, cancellable}) {
    const settings = settingsStore.raw;
    const group = new Adw.PreferencesGroup({
        title: _('Custom Background Image'),
        description: _('Optionally display a custom wallpaper behind the call overlay.'),
    });

    const imageRow = createPlainRow(Adw.ActionRow, {title: _('Background Image')});
    const chooseBtn = new Gtk.Button({label: _('Choose Image…'), valign: Gtk.Align.CENTER});
    const clearBtn = new Gtk.Button({
        icon_name: 'edit-clear-symbolic',
        tooltip_text: _('Remove background image'),
        valign: Gtk.Align.CENTER,
    });
    clearBtn.add_css_class('flat');

    const controls = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    controls.append(chooseBtn);
    controls.append(clearBtn);
    imageRow.add_suffix(controls);

    const fitRow = createComboRow({
        settings,
        key: SettingKey.OVERLAY_BG_SIZE,
        title: _('Image Scaling'),
        options: [
            {value: BackgroundSize.COVER, label: _('Fill (Cover)')},
            {value: BackgroundSize.CONTAIN, label: _('Fit Entire Image (Contain)')},
        ],
        disposables,
    });

    const dimRow = createSpinRow({
        settings,
        key: SettingKey.OVERLAY_BG_DIM_OPACITY,
        title: _('Background Dimming (%)'),
        subtitle: _('Dark overlay placed over the image so caller text remains easy to read'),
        lower: OverlayTheme.MIN_DIM_OPACITY,
        upper: OverlayTheme.MAX_DIM_OPACITY,
        step: 5,
    });

    const syncImageState = () => {
        const path = settingsStore.overlayBgImage;
        const valid = resolveBackgroundImageUri(path) !== null;
        clearBtn.sensitive = Boolean(path);
        fitRow.sensitive = valid;
        dimRow.sensitive = valid;

        if (!path)
            imageRow.subtitle = _('None (using solid background color)');
        else if (valid)
            imageRow.subtitle = GLib.path_get_basename(path);
        else
            imageRow.subtitle = format(_('File not found: %s'), GLib.path_get_basename(path));
    };
    syncImageState();

    disposables.connect(chooseBtn, 'clicked', () => {
        openFilePicker({
            window,
            title: _('Choose Background Image'),
            filterName: _('Image files'),
            mimeType: 'image/*',
            cancellable,
            onSelected: path => { settingsStore.overlayBgImage = path; },
        });
    });
    disposables.connect(clearBtn, 'clicked', () => {
        settingsStore.overlayBgImage = '';
    });
    disposables.connect(settings, `changed::${SettingKey.OVERLAY_BG_IMAGE}`, syncImageState);

    group.add(imageRow);
    group.add(fitRow);
    group.add(dimRow);

    return group;
}
