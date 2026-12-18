import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

/**
 * Reusable Libadwaita preference-row builders and GTK 4 pickers bound cleanly
 * to `Gio.Settings`. Eliminates repeated widget-wiring code across pages.
 */

/**
 * Creates an `Adw.SwitchRow` bound bi-directionally to a boolean GSettings key.
 *
 * @param {object} options
 * @param {Gio.Settings} options.settings
 * @param {string} options.key
 * @param {string} options.title
 * @param {string} [options.subtitle]
 * @returns {Adw.SwitchRow}
 */
export function createSwitchRow({settings, key, title, subtitle = ''}) {
    const row = new Adw.SwitchRow({title, subtitle, use_markup: false});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/**
 * Creates an `Adw.SpinRow` bound bi-directionally to an integer GSettings key.
 *
 * @param {object} options
 * @param {Gio.Settings} options.settings
 * @param {string} options.key
 * @param {string} options.title
 * @param {string} [options.subtitle]
 * @param {number} options.lower
 * @param {number} options.upper
 * @param {number} [options.step]
 * @param {number} [options.page]
 * @returns {Adw.SpinRow}
 */
export function createSpinRow({
    settings,
    key,
    title,
    subtitle = '',
    lower,
    upper,
    step = 5,
    page = 10,
}) {
    const adjustment = new Gtk.Adjustment({
        lower,
        upper,
        step_increment: step,
        page_increment: page,
        value: settings.get_int(key),
    });
    const row = new Adw.SpinRow({title, subtitle, adjustment, use_markup: false});
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/**
 * Creates an `Adw.ComboRow` bound bi-directionally to a string-enum GSettings key.
 *
 * @param {object} options
 * @param {Gio.Settings} options.settings
 * @param {string} options.key
 * @param {string} options.title
 * @param {string} [options.subtitle]
 * @param {{value: string, label: string}[]} options.options
 * @param {import('../utils/disposables.js').Disposables} options.disposables
 * @returns {Adw.ComboRow}
 */
export function createComboRow({settings, key, title, subtitle = '', options, disposables}) {
    const model = Gtk.StringList.new(options.map(option => option.label));
    const row = new Adw.ComboRow({title, subtitle, model, use_markup: false});

    let syncing = false;
    const syncFromSettings = () => {
        const current = settings.get_string(key);
        const index = options.findIndex(option => option.value === current);
        syncing = true;
        row.selected = index >= 0 ? index : 0;
        syncing = false;
    };

    syncFromSettings();

    disposables.connect(row, 'notify::selected', () => {
        if (syncing)
            return;
        const chosen = options[row.selected];
        if (chosen && settings.get_string(key) !== chosen.value)
            settings.set_string(key, chosen.value);
    });

    disposables.connect(settings, `changed::${key}`, syncFromSettings);
    return row;
}

/**
 * Creates an `Adw.ActionRow` with a native GTK 4 `Gtk.ColorDialogButton` synced
 * bi-directionally with a hex color GSettings key (`#rrggbb`).
 *
 * @param {object} options
 * @param {Gio.Settings} options.settings
 * @param {string} options.key
 * @param {string} options.title
 * @param {string} [options.subtitle]
 * @param {() => string} options.getHex
 * @param {(hex: string) => void} options.setHex
 * @param {import('../utils/disposables.js').Disposables} options.disposables
 * @returns {Adw.ActionRow}
 */
export function createColorRow({settings, key, title, subtitle = '', getHex, setHex, disposables}) {
    const row = new Adw.ActionRow({title, subtitle, use_markup: false});
    const dialog = new Gtk.ColorDialog({title, with_alpha: false});
    const button = new Gtk.ColorDialogButton({dialog, valign: Gtk.Align.CENTER});
    row.add_suffix(button);
    row.activatable_widget = button;

    let syncing = false;
    const syncFromSettings = () => {
        const rgba = new Gdk.RGBA();
        if (!rgba.parse(getHex()))
            return;
        syncing = true;
        button.set_rgba(rgba);
        syncing = false;
    };

    syncFromSettings();

    disposables.connect(button, 'notify::rgba', () => {
        if (syncing)
            return;
        const hex = rgbaToHex(button.get_rgba());
        if (hex !== getHex())
            setHex(hex);
    });
    disposables.connect(settings, `changed::${key}`, syncFromSettings);

    return row;
}

/**
 * Opens a GTK 4 `Gtk.FileDialog` filtered by MIME type and calls `onSelected`
 * with the chosen local filesystem path.
 *
 * @param {object} options
 * @param {Gtk.Window} options.window
 * @param {string} options.title
 * @param {string} options.filterName
 * @param {string} options.mimeType
 * @param {Gio.Cancellable} options.cancellable
 * @param {(path: string) => void} options.onSelected
 */
export function openFilePicker({window, title, filterName, mimeType, cancellable, onSelected}) {
    const filter = new Gtk.FileFilter();
    filter.set_name(filterName);
    filter.add_mime_type(mimeType);

    const filters = Gio.ListStore.new(Gtk.FileFilter.$gtype);
    filters.append(filter);

    const dialog = new Gtk.FileDialog({
        title,
        filters,
        default_filter: filter,
    });

    dialog.open(window, cancellable, (source, result) => {
        try {
            const file = source.open_finish(result);
            const path = file?.get_path();
            if (path)
                onSelected(path);
        } catch {
            // User dismissed the file dialog.
        }
    });
}

/**
 * Opens a GTK 4 `Gtk.FileDialog` save picker for exporting files (e.g. JSON rules).
 *
 * @param {object} options
 * @param {Gtk.Window} options.window
 * @param {string} options.title
 * @param {string} options.initialName
 * @param {string} options.filterName
 * @param {string} options.mimeType
 * @param {Gio.Cancellable} options.cancellable
 * @param {(path: string) => void} options.onSelected
 */
export function openFileSaver({window, title, initialName, filterName, mimeType, cancellable, onSelected}) {
    const filter = new Gtk.FileFilter();
    filter.set_name(filterName);
    filter.add_mime_type(mimeType);

    const filters = Gio.ListStore.new(Gtk.FileFilter.$gtype);
    filters.append(filter);

    const dialog = new Gtk.FileDialog({
        title,
        initial_name: initialName,
        filters,
        default_filter: filter,
    });

    dialog.save(window, cancellable, (source, result) => {
        try {
            const file = source.save_finish(result);
            const path = file?.get_path();
            if (path)
                onSelected(path);
        } catch {
            // User dismissed the save dialog.
        }
    });
}

/**
 * Converts a `Gdk.RGBA` to lowercase `#rrggbb`.
 *
 * @param {Gdk.RGBA} rgba
 * @returns {string}
 */
export function rgbaToHex(rgba) {
    const toByte = channel => Math.round(Math.max(0, Math.min(1, channel)) * 255)
        .toString(16)
        .padStart(2, '0');
    return `#${toByte(rgba.red)}${toByte(rgba.green)}${toByte(rgba.blue)}`;
}

/**
 * Creates a read-only diagnostic `Adw.ActionRow` with a leading status icon.
 *
 * @param {{title: string, subtitle: string, ok?: boolean|null}} options
 * @returns {Adw.ActionRow}
 */
export function createStatusRow({title, subtitle, ok = null}) {
    const row = new Adw.ActionRow({title, subtitle, use_markup: false});
    if (ok !== null) {
        const icon = new Gtk.Image({
            icon_name: ok ? 'emblem-ok-symbolic' : 'dialog-warning-symbolic',
        });
        icon.add_css_class(ok ? 'success' : 'warning');
        row.add_prefix(icon);
    }
    return row;
}
