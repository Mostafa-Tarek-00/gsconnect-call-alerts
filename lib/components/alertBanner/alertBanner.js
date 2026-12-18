import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Timing} from '../../constants.js';
import {elapsedSecondsSince, formatRingTimerLabel} from '../../helpers/durationFormatter.js';
import {buildOverlayStyles} from '../../helpers/themeHelper.js';
import {Disposables} from '../../utils/disposables.js';
import {EventEmitter} from '../../utils/eventEmitter.js';
import {_} from '../../utils/i18n.js';
import {ActionButton, createBox} from '../common/uiPrimitives.js';

const BANNER_MAX_WIDTH = 600;
const BANNER_TOP_OFFSET = 14;
const BANNER_SIDE_MARGIN = 24;

/**
 * Pinned, non-blocking floating top banner used for:
 *  1. Incoming phone calls when `call-display-style === "banner"`
 *  2. Custom phone app alert rules when `displayStyle === "banner"`
 *
 * Stays visibly pinned above all Wayland windows without stealing keyboard or
 * pointer focus and NEVER dismisses on hover/mouse-leave — only closes when
 * explicitly dismissed, ended, or (for custom rules) auto-dismiss expires.
 *
 * Events:
 *  - `'close-requested'`
 *  - `'toggle-ring-mute'`
 *  - `'mute-phone-requested'`
 *  - `'expand-requested'`
 */
export class AlertBanner extends EventEmitter {
    #card = null;
    #scrim = null;
    #iconBin = null;
    #icon = null;
    #badgeLabel = null;
    #timerLabel = null;
    #titleLabel = null;
    #bodyLabel = null;
    #muteBtn = null;
    #mutePhoneBtn = null;
    #expandBtn = null;
    #closeBtn = null;
    #isOpen = false;
    #lightSurface = false;
    #timerSourceId = 0;
    #timerStartedAtMs = 0;
    #disposables = new Disposables();

    get isOpen() {
        return this.#isOpen;
    }

    /**
     * Shows or updates the pinned floating banner.
     *
     * @param {object} options
     * @param {string} options.heading          device heading or rule name
     * @param {string} options.title            caller name or notification title
     * @param {string} options.body             details or message text
     * @param {string} [options.iconPath]       optional custom PNG/SVG logo path
     * @param {string} [options.fallbackIcon]   symbolic icon name when `iconPath` is empty
     * @param {object} options.theme            resolved theme config
     * @param {boolean} [options.showMuteButton]
     * @param {boolean} [options.ringMuted]
     * @param {boolean} [options.showMutePhone]
     * @param {boolean} [options.showExpand]
     * @param {number|null} [options.timerStartedAtMs] if set, ticks a live ring timer
     * @param {boolean} [options.ended]
     */
    show({
        heading,
        title,
        body,
        iconPath = '',
        fallbackIcon = 'smartphone-symbolic',
        theme,
        showMuteButton = false,
        ringMuted = false,
        showMutePhone = false,
        showExpand = false,
        timerStartedAtMs = null,
        ended = false,
    }) {
        const opening = !this.#isOpen;
        this.#ensureBuilt();

        this.#applyIcon(iconPath, ended ? 'call-stop-symbolic' : fallbackIcon);
        this.#badgeLabel.text = heading || _('Phone Alert');
        this.#titleLabel.text = title || heading || _('Alert');
        this.#bodyLabel.text = body || '';
        this.#bodyLabel.visible = Boolean(body);

        this.#muteBtn.setVisible(Boolean(showMuteButton) && !ended);
        this.#mutePhoneBtn.setVisible(Boolean(showMutePhone) && !ended);
        this.#expandBtn.setVisible(Boolean(showExpand) && !ended);

        this.#applyTheme(theme);
        this.setRingMuted(ringMuted);
        this.#syncTimer(timerStartedAtMs, ended);
        this.#applyGeometry();

        if (opening) {
            this.#isOpen = true;
            this.#card.opacity = 0;
            this.#card.show();
            this.#card.ease({
                opacity: 255,
                duration: Timing.OVERLAY_FADE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    /** Updates live theme when Appearance settings change while banner is visible. */
    applyTheme(theme) {
        if (!this.#card || !theme)
            return;
        this.#applyTheme(theme);
    }

    setSoundButtonVisible(visible) {
        this.#muteBtn?.setVisible(Boolean(visible));
    }

    setRingMuted(muted) {
        if (!this.#muteBtn)
            return;
        this.#muteBtn.setIcon(muted ? 'audio-volume-high-symbolic' : 'audio-volume-muted-symbolic');
        this.#muteBtn.setLabel('');
        this.#muteBtn.actor.accessible_name = muted ? _('Unmute laptop ring') : _('Mute laptop ring');
    }

    close() {
        this.#stopTimer();
        if (!this.#isOpen)
            return;

        this.#isOpen = false;
        if (this.#card) {
            this.#card.remove_all_transitions();
            this.#card.hide();
        }
    }

    destroy() {
        this.close();
        this.#disposables.dispose();
        if (this.#card) {
            Main.layoutManager.removeChrome(this.#card);
            this.#card.destroy();
            this.#card = null;
        }
        this.#scrim = null;
        this.#iconBin = null;
        this.#icon = null;
        this.#badgeLabel = null;
        this.#timerLabel = null;
        this.#titleLabel = null;
        this.#bodyLabel = null;
        this.#muteBtn = null;
        this.#mutePhoneBtn = null;
        this.#expandBtn = null;
        this.#closeBtn = null;
        this.clearHandlers();
    }

    #ensureBuilt() {
        if (this.#card)
            return;

        const card = new St.Bin({
            style_class: 'gco-banner-card',
            reactive: true,
            visible: false,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
        });

        const scrim = createBox({
            style_class: 'gco-banner-scrim',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.#icon = new St.Icon({
            icon_name: 'smartphone-symbolic',
            style_class: 'gco-banner-icon',
        });
        this.#iconBin = new St.Bin({
            style_class: 'gco-banner-icon-bin',
            child: this.#icon,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const textCol = createBox({
            vertical: true,
            style_class: 'gco-banner-text',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const metaRow = createBox({
            style_class: 'gco-banner-meta',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#badgeLabel = new St.Label({style_class: 'gco-banner-rule', y_align: Clutter.ActorAlign.CENTER});
        this.#timerLabel = new St.Label({
            style_class: 'gco-banner-timer',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        metaRow.add_child(this.#badgeLabel);
        metaRow.add_child(this.#timerLabel);

        this.#titleLabel = createWrappedLabel('gco-banner-title');
        this.#bodyLabel = createWrappedLabel('gco-banner-body');

        textCol.add_child(metaRow);
        textCol.add_child(this.#titleLabel);
        textCol.add_child(this.#bodyLabel);

        const actions = createBox({
            style_class: 'gco-banner-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.#muteBtn = new ActionButton({
            iconName: 'audio-volume-muted-symbolic',
            accessibleName: _('Mute laptop ring'),
            styleClasses: ['gco-btn', 'gco-banner-btn'],
            onClick: () => this.emit('toggle-ring-mute'),
        });
        this.#mutePhoneBtn = new ActionButton({
            iconName: 'call-stop-symbolic',
            accessibleName: _('Mute phone and laptop'),
            styleClasses: ['gco-btn', 'gco-banner-btn-danger'],
            onClick: () => this.emit('mute-phone-requested'),
        });
        this.#mutePhoneBtn.setVisible(false);

        this.#expandBtn = new ActionButton({
            iconName: 'view-fullscreen-symbolic',
            accessibleName: _('Expand to overlay window'),
            styleClasses: ['gco-btn', 'gco-banner-btn'],
            onClick: () => this.emit('expand-requested'),
        });
        this.#expandBtn.setVisible(false);

        this.#closeBtn = new ActionButton({
            iconName: 'window-close-symbolic',
            accessibleName: _('Close'),
            styleClasses: ['gco-btn', 'gco-banner-btn'],
            onClick: () => this.emit('close-requested'),
        });

        actions.add_child(this.#muteBtn.actor);
        actions.add_child(this.#mutePhoneBtn.actor);
        actions.add_child(this.#expandBtn.actor);
        actions.add_child(this.#closeBtn.actor);

        scrim.add_child(this.#iconBin);
        scrim.add_child(textCol);
        scrim.add_child(actions);
        card.set_child(scrim);

        Main.layoutManager.addTopChrome(card, {trackFullscreen: false});
        this.#card = card;
        this.#scrim = scrim;

        this.#disposables.connect(Main.layoutManager, 'monitors-changed', () => {
            if (this.#isOpen)
                this.#applyGeometry();
        });
    }

    #applyIcon(iconPath, fallbackIcon) {
        if (iconPath && GLib.file_test(iconPath, GLib.FileTest.IS_REGULAR)) {
            this.#icon.gicon = Gio.FileIcon.new(Gio.File.new_for_path(iconPath));
            return;
        }
        this.#icon.gicon = null;
        this.#icon.icon_name = fallbackIcon;
    }

    #applyTheme(theme) {
        const styles = buildOverlayStyles(theme);
        this.#lightSurface = styles.lightSurface;
        this.#card.set_style(styles.cardStyle);
        this.#scrim.set_style(styles.scrimStyle);
        this.#iconBin.set_style(styles.badgeStyle);
        this.#icon.set_style(styles.badgeIconStyle);
        this.#badgeLabel.set_style(styles.deviceTitleStyle);
        this.#titleLabel.set_style(styles.callerStyle);
        this.#bodyLabel.set_style(styles.detailsStyle);

        const btnClasses = this.#lightSurface
            ? ['gco-btn', 'gco-banner-btn', 'gco-btn-subtle-light']
            : ['gco-btn', 'gco-banner-btn'];
        this.#muteBtn.setStyleClasses(btnClasses);
        this.#expandBtn.setStyleClasses(btnClasses);
        this.#closeBtn.setStyleClasses(btnClasses);

        if (this.#lightSurface)
            this.#timerLabel.add_style_class_name('gco-ring-timer-light');
        else
            this.#timerLabel.remove_style_class_name('gco-ring-timer-light');
    }

    #syncTimer(startedAtMs, ended) {
        this.#stopTimer();
        if (!Number.isFinite(startedAtMs)) {
            this.#timerLabel.visible = false;
            return;
        }

        this.#timerStartedAtMs = startedAtMs;
        this.#timerLabel.visible = true;
        this.#timerLabel.text = formatRingTimerLabel(elapsedSecondsSince(startedAtMs), ended);

        if (ended)
            return;

        this.#timerSourceId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (!this.#isOpen) {
                this.#timerSourceId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this.#timerLabel.text = formatRingTimerLabel(elapsedSecondsSince(this.#timerStartedAtMs), false);
            return GLib.SOURCE_CONTINUE;
        });
    }

    #stopTimer() {
        if (!this.#timerSourceId)
            return;
        GLib.source_remove(this.#timerSourceId);
        this.#timerSourceId = 0;
    }

    #applyGeometry() {
        const monitor = Main.layoutManager.currentMonitor ?? Main.layoutManager.primaryMonitor;
        if (!monitor || !this.#card)
            return;

        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index) ?? monitor;
        const width = Math.min(BANNER_MAX_WIDTH, Math.max(340, workArea.width - BANNER_SIDE_MARGIN * 2));
        this.#card.set_width(width);
        this.#card.set_position(
            workArea.x + Math.floor((workArea.width - width) / 2),
            workArea.y + BANNER_TOP_OFFSET
        );
    }
}

function createWrappedLabel(styleClass) {
    const label = new St.Label({style_class: styleClass});
    label.clutter_text.line_wrap = true;
    label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return label;
}
