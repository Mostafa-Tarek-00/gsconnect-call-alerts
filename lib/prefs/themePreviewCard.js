import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';

import {THEME_SETTING_KEYS} from '../core/settingsStore.js';
import {buildOverlayStyles} from '../helpers/themeHelper.js';
import {_} from '../utils/i18n.js';

/**
 * Real-time miniature GTK 4 preview of the incoming-call overlay displayed
 * inside `Preferences → Appearance`. Reuses `buildOverlayStyles()` so its
 * colors, contrast, background image, and dimming match the live Shell overlay.
 */
export class ThemePreviewCard {
    #widget;
    #settingsStore;
    #cssProvider;

    /**
     * @param {{settingsStore: import('../core/settingsStore.js').SettingsStore,
     *          disposables: import('../utils/disposables.js').Disposables}} deps
     */
    constructor({settingsStore, disposables}) {
        this.#settingsStore = settingsStore;
        this.#cssProvider = new Gtk.CssProvider();

        const display = Gdk.Display.get_default();
        if (display) {
            Gtk.StyleContext.add_provider_for_display(
                display,
                this.#cssProvider,
                Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
            );
            disposables.add(() => {
                Gtk.StyleContext.remove_provider_for_display(display, this.#cssProvider);
            });
        }

        this.#widget = this.#buildWidget();

        disposables.connect(settingsStore, 'changed', key => {
            if (THEME_SETTING_KEYS.includes(key))
                this.#refreshStyles();
        });
        this.#refreshStyles();
    }

    get widget() {
        return this.#widget;
    }

    #buildWidget() {
        const card = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            css_classes: ['gco-pref-preview-card'],
            overflow: Gtk.Overflow.HIDDEN,
            // Keeps the expanding scrim from stretching the card in a tall window.
            vexpand: false,
        });

        const scrim = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 8,
            halign: Gtk.Align.FILL,
            valign: Gtk.Align.FILL,
            hexpand: true,
            vexpand: true,
            css_classes: ['gco-pref-preview-scrim'],
        });

        const badge = new Gtk.Box({
            halign: Gtk.Align.CENTER,
            valign: Gtk.Align.CENTER,
            css_classes: ['gco-pref-preview-badge'],
        });
        badge.append(new Gtk.Image({
            icon_name: 'call-start-symbolic',
            pixel_size: 22,
            hexpand: true,
            halign: Gtk.Align.CENTER,
            css_classes: ['gco-pref-preview-badge-icon'],
        }));

        const device = new Gtk.Label({
            label: _('Incoming call on My Phone'),
            css_classes: ['gco-pref-preview-device'],
        });
        const caller = new Gtk.Label({
            label: _('Caller Name — اسم المتصل'),
            css_classes: ['gco-pref-preview-caller'],
        });
        const timer = new Gtk.Label({
            label: _('Ringing • 00:12'),
            halign: Gtk.Align.CENTER,
            css_classes: ['gco-pref-preview-timer'],
        });

        const buttons = new Gtk.Box({
            spacing: 8,
            halign: Gtk.Align.CENTER,
            margin_top: 6,
        });
        buttons.append(new Gtk.Label({
            label: _('Close'),
            css_classes: ['gco-pref-preview-pill', 'gco-pref-preview-pill-close'],
        }));
        buttons.append(new Gtk.Label({
            label: _('Mute Ring'),
            css_classes: ['gco-pref-preview-pill', 'gco-pref-preview-pill-mute'],
        }));

        scrim.append(badge);
        scrim.append(device);
        scrim.append(caller);
        scrim.append(timer);
        scrim.append(buttons);
        card.append(scrim);
        return card;
    }

    #refreshStyles() {
        const styles = buildOverlayStyles(this.#settingsStore.getThemeConfig());
        const timerBg = styles.lightSurface ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.14)';
        const timerFg = styles.lightSurface ? '#141414' : '#ffffff';

        const css = `
            .gco-pref-preview-card {
                border-radius: 14px;
                border-width: 1px;
                border-style: solid;
                min-height: 170px;
                ${styles.cardStyle}
            }
            .gco-pref-preview-scrim {
                padding: 18px 20px;
                ${styles.scrimStyle}
            }
            .gco-pref-preview-badge {
                min-width: 44px;
                min-height: 44px;
                border-radius: 999px;
                border-width: 2px;
                border-style: solid;
                ${styles.badgeStyle}
            }
            .gco-pref-preview-badge-icon {
                ${styles.badgeIconStyle}
            }
            .gco-pref-preview-device {
                font-size: 13px;
                font-weight: 700;
                ${styles.deviceTitleStyle}
            }
            .gco-pref-preview-caller {
                font-size: 20px;
                font-weight: 800;
                ${styles.callerStyle}
            }
            .gco-pref-preview-timer {
                font-size: 11px;
                font-weight: 700;
                padding: 3px 10px;
                border-radius: 999px;
                background-color: ${timerBg};
                color: ${timerFg};
            }
            .gco-pref-preview-pill {
                font-size: 11px;
                font-weight: 700;
                color: #ffffff;
                padding: 5px 12px;
                border-radius: 8px;
            }
            .gco-pref-preview-pill-close {
                background-color: #455a64;
            }
            .gco-pref-preview-pill-mute {
                background-color: #b84300;
            }
        `;

        if (typeof this.#cssProvider.load_from_string === 'function')
            this.#cssProvider.load_from_string(css);
        else
            this.#cssProvider.load_from_data(css, -1);
    }
}
