import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';

import {_} from '../utils/i18n.js';
import {createPlainRow} from './rowFactory.js';

const MODIFIER_KEYS = new Set([
    'Shift_L', 'Shift_R', 'Control_L', 'Control_R', 'Alt_L', 'Alt_R', 'Meta_L', 'Meta_R',
    'Super_L', 'Super_R', 'Hyper_L', 'Hyper_R', 'Caps_Lock', 'Num_Lock', 'ISO_Level3_Shift', 'ISO_Next_Group',
]);
const STANDALONE_KEY = /^(F\d+|Pause|Scroll_Lock|XF86.+)$/;

/**
 * Creates a row that shows a global shortcut and lets the user press a new one.
 *
 * @param {object} options
 * @param {Gtk.Window} options.window
 * @param {Gio.Settings} options.settings
 * @param {string} options.key GSettings key of type `as`; an empty list means no shortcut
 * @param {string} options.title
 * @param {string} [options.subtitle]
 * @param {import('../utils/disposables.js').Disposables} options.disposables
 * @returns {Adw.ActionRow}
 */
export function createShortcutRow({window, settings, key, title, subtitle = '', disposables}) {
    const row = createPlainRow(Adw.ActionRow, {title, subtitle});
    const changeBtn = new Gtk.Button({valign: Gtk.Align.CENTER});
    const clearBtn = new Gtk.Button({
        icon_name: 'edit-clear-symbolic',
        tooltip_text: _('Remove shortcut'),
        valign: Gtk.Align.CENTER,
    });
    clearBtn.add_css_class('flat');

    const sync = () => {
        const [accelerator = ''] = settings.get_strv(key);
        changeBtn.label = accelerator ? describeAccelerator(accelerator) : _('Set…');
        clearBtn.sensitive = accelerator !== '';
    };
    sync();
    disposables.connect(settings, `changed::${key}`, sync);
    disposables.connect(clearBtn, 'clicked', () => settings.set_strv(key, []));
    disposables.connect(changeBtn, 'clicked', () => openCaptureDialog({
        window,
        title,
        onCaptured: accelerator => settings.set_strv(key, [accelerator]),
    }));

    const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    box.append(changeBtn);
    box.append(clearBtn);
    row.add_suffix(box);
    row.activatable_widget = changeBtn;
    return row;
}

/**
 * Turns a key press into an accelerator string.
 *
 * @param {number} keyval already independent of the keyboard layout
 * @param {Gdk.ModifierType} state
 * @returns {string|null} `null` for keys that must not be taken away from other applications
 */
export function toAccelerator(keyval, state) {
    const modifiers = state & Gtk.accelerator_get_default_mod_mask();
    const isStandalone = STANDALONE_KEY.test(Gdk.keyval_name(keyval) ?? '');
    const hasRealModifier = (modifiers & ~Gdk.ModifierType.SHIFT_MASK) !== 0;
    if (!hasRealModifier && !isStandalone)
        return null;
    return Gtk.accelerator_valid(keyval, modifiers)
        ? Gtk.accelerator_name(Gdk.keyval_to_lower(keyval), modifiers)
        : null;
}

function describeAccelerator(accelerator) {
    const [ok, keyval, modifiers] = Gtk.accelerator_parse(accelerator);
    return ok ? Gtk.accelerator_get_label(keyval, modifiers) : accelerator;
}

function openCaptureDialog({window, title, onCaptured}) {
    const status = new Adw.StatusPage({
        icon_name: 'input-keyboard-symbolic',
        title: _('Press a Shortcut'),
        description: _('Use a function key, or a combination with Ctrl, Alt or Super. Press Esc to cancel.'),
    });
    const toolbarView = new Adw.ToolbarView();
    toolbarView.add_top_bar(new Adw.HeaderBar());
    toolbarView.set_content(status);
    const dialog = new Adw.Window({
        title,
        modal: true,
        transient_for: window,
        default_width: 420,
        default_height: 320,
        content: toolbarView,
    });

    const controller = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
    controller.connect('key-pressed', (_controller, pressedKeyval, keycode, state) => {
        const keyval = toLatinKeyval(dialog.get_display(), pressedKeyval, keycode);
        if (MODIFIER_KEYS.has(Gdk.keyval_name(keyval)))
            return Gdk.EVENT_PROPAGATE;
        if (keyval === Gdk.KEY_Escape) {
            dialog.close();
            return Gdk.EVENT_STOP;
        }

        const accelerator = toAccelerator(keyval, state);
        if (accelerator) {
            onCaptured(accelerator);
            dialog.close();
        } else {
            status.title = _('This key needs Ctrl, Alt or Super');
        }
        return Gdk.EVENT_STOP;
    });
    dialog.add_controller(controller);
    dialog.present();
}

/** With an Arabic or other non-Latin layout active, returns the Latin letter of the same key. */
function toLatinKeyval(display, keyval, keycode) {
    if (Gdk.keyval_to_unicode(keyval) <= 0x7f)
        return keyval;
    const [ok, , keyvals] = display.map_keycode(keycode);
    const latin = ok ? keyvals.find(candidate => candidate > 0x20 && candidate < 0x7f) : undefined;
    return latin ?? keyval;
}
