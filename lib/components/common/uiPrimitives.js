import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

/**
 * Shared GNOME Shell UI primitives (`St` / `Clutter`) compatible across
 * GNOME Shell 45 through 50+.
 */

/**
 * Creates an `St.BoxLayout` without relying on the `vertical` property
 * deprecated in GNOME 48+.
 *
 * @param {object} [params]
 * @param {boolean} [params.vertical]
 * @returns {St.BoxLayout}
 */
export function createBox({vertical = false, ...params} = {}) {
    const box = new St.BoxLayout(params);
    if (vertical)
        box.layout_manager.orientation = Clutter.Orientation.VERTICAL;
    return box;
}

/**
 * Creates a wrapped, centered `St.Label` that renders both LTR and RTL scripts
 * cleanly via Pango's bidirectional layout.
 *
 * @param {{text?: string, styleClass?: string}} [options]
 * @returns {St.Label}
 */
export function createCenteredLabel({text = '', styleClass = ''} = {}) {
    const label = new St.Label({
        text,
        style_class: styleClass,
        x_align: Clutter.ActorAlign.CENTER,
    });
    const clutterText = label.clutter_text;
    clutterText.line_wrap = true;
    clutterText.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    clutterText.ellipsize = Pango.EllipsizeMode.NONE;
    clutterText.line_alignment = Pango.Alignment.CENTER;
    return label;
}

/**
 * Reusable icon + label `St.Button` with accessible name and simple state updates.
 */
export class ActionButton {
    #button;
    #icon;
    #label;
    #styleClasses = new Set();

    /**
     * @param {object} options
     * @param {string} [options.label]
     * @param {string|null} [options.iconName]
     * @param {string[]} [options.styleClasses]
     * @param {string} [options.accessibleName]
     * @param {() => void} options.onClick
     */
    constructor({label = '', iconName = null, styleClasses = [], accessibleName = '', onClick}) {
        const content = createBox({
            style_class: 'gco-button-content',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.#icon = new St.Icon({
            icon_name: iconName ?? '',
            style_class: 'gco-button-icon',
            visible: Boolean(iconName),
        });
        this.#label = new St.Label({
            text: label,
            y_align: Clutter.ActorAlign.CENTER,
            visible: Boolean(label),
        });

        content.add_child(this.#icon);
        content.add_child(this.#label);

        this.#button = new St.Button({
            child: content,
            reactive: true,
            can_focus: true,
            track_hover: true,
            accessible_name: accessibleName || label,
        });
        this.setStyleClasses(styleClasses);
        this.#button.connect('clicked', () => onClick());
    }

    get actor() {
        return this.#button;
    }

    setLabel(text) {
        this.#label.text = text;
        this.#label.visible = Boolean(text);
        this.#button.accessible_name = text;
    }

    setIcon(iconName) {
        this.#icon.icon_name = iconName ?? '';
        this.#icon.visible = Boolean(iconName);
    }

    setStyleClasses(classes) {
        for (const existing of this.#styleClasses)
            this.#button.remove_style_class_name(existing);
        this.#styleClasses.clear();

        for (const cls of classes) {
            this.#button.add_style_class_name(cls);
            this.#styleClasses.add(cls);
        }
    }

    setSensitive(sensitive) {
        this.#button.reactive = sensitive;
        this.#button.can_focus = sensitive;
        if (sensitive)
            this.#button.remove_style_pseudo_class('insensitive');
        else
            this.#button.add_style_pseudo_class('insensitive');
    }

    setVisible(visible) {
        this.#button.visible = visible;
    }
}
