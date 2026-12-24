import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {formatRingTimerLabel} from '../../helpers/durationFormatter.js';
import {_, format} from '../../utils/i18n.js';
import {truncateText} from '../../utils/text.js';
import {createBox, createCenteredLabel} from '../common/uiPrimitives.js';

/** Longer texts would push the buttons off the screen. */
const MAX_TITLE_LENGTH = 80;
const MAX_DETAILS_LENGTH = 280;

/**
 * Central caller / alert presentation area: emblem (symbolic or custom logo),
 * heading / device title, optional multi-call badge, primary title / caller,
 * details text, and optional live duration timer.
 * Reused identically by `CallOverlay` and secondary-monitor `MirrorOverlay`.
 */
export class CallDetails {
    #actor;
    #badgeIcon;
    #badgeBin;
    #deviceLabel;
    #multiCallLabel;
    #callerLabel;
    #detailsLabel;
    #timerLabel;
    #ended = false;
    #lastStyles = null;

    constructor() {
        this.#actor = createBox({
            vertical: true,
            style_class: 'gco-details',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            y_expand: true,
        });

        this.#badgeIcon = new St.Icon({
            icon_name: 'call-start-symbolic',
            style_class: 'gco-call-badge-icon',
        });
        this.#badgeBin = new St.Bin({
            style_class: 'gco-call-badge',
            child: this.#badgeIcon,
            x_align: Clutter.ActorAlign.CENTER,
        });

        this.#deviceLabel = createCenteredLabel({styleClass: 'gco-device-title'});
        this.#multiCallLabel = createCenteredLabel({styleClass: 'gco-multi-call-pill'});
        this.#multiCallLabel.visible = false;

        this.#callerLabel = createCenteredLabel({styleClass: 'gco-caller-name'});
        this.#detailsLabel = createCenteredLabel({styleClass: 'gco-caller-details'});
        this.#timerLabel = createCenteredLabel({styleClass: 'gco-ring-timer'});

        this.#actor.add_child(this.#badgeBin);
        this.#actor.add_child(this.#deviceLabel);
        this.#actor.add_child(this.#multiCallLabel);
        this.#actor.add_child(this.#callerLabel);
        this.#actor.add_child(this.#detailsLabel);
        this.#actor.add_child(this.#timerLabel);
    }

    get actor() {
        return this.#actor;
    }

    /**
     * @param {import('../../helpers/callRecord.js').CallRecord} call
     * @param {object} [options]
     * @param {number} [options.activeCount]
     * @param {boolean} [options.ended]
     * @param {number} [options.elapsedSeconds]
     * @param {string|null} [options.customHeading]
     * @param {string|null} [options.customIconPath]
     * @param {boolean} [options.showTimer]
     */
    setCall(call, {
        activeCount = 1,
        ended = false,
        elapsedSeconds = 0,
        customHeading = null,
        customIconPath = null,
        showTimer = true,
    } = {}) {
        this.#ended = Boolean(ended);
        this.#applyIcon(customIconPath, ended);

        if (ended)
            this.#badgeBin.add_style_class_name('gco-call-badge-ended');
        else
            this.#badgeBin.remove_style_class_name('gco-call-badge-ended');

        if (customHeading) {
            this.#deviceLabel.text = customHeading;
        } else {
            this.#deviceLabel.text = ended
                ? (call.deviceName ? format(_('Call ended on %s'), call.deviceName) : _('Call ended'))
                : (call.deviceName ? format(_('Incoming call on %s'), call.deviceName) : _('Incoming call'));
        }

        const extraCalls = activeCount - 1;
        this.#multiCallLabel.visible = !ended && extraCalls > 0;
        if (this.#multiCallLabel.visible) {
            this.#multiCallLabel.text = extraCalls === 1
                ? _('+1 other call')
                : format(_('+%s other calls'), extraCalls);
        }

        this.#callerLabel.text = truncateText(call.caller || _('Unknown Caller'), MAX_TITLE_LENGTH);
        this.#detailsLabel.text = truncateText(call.details, MAX_DETAILS_LENGTH);
        this.#detailsLabel.visible = Boolean(call.details);

        this.#timerLabel.visible = Boolean(showTimer);
        if (showTimer)
            this.setDuration(elapsedSeconds, ended);

        this.#applyCachedTheme();
    }

    /** Updates the live ring duration pill text. */
    setDuration(elapsedSeconds, ended = this.#ended) {
        this.#timerLabel.text = formatRingTimerLabel(elapsedSeconds, ended);
    }

    /** @param {ReturnType<import('../../helpers/themeHelper.js').buildOverlayStyles>} styles */
    applyTheme(styles) {
        this.#lastStyles = styles;
        this.#applyCachedTheme();
    }

    #applyIcon(customIconPath, ended) {
        if (!ended && customIconPath && GLib.file_test(customIconPath, GLib.FileTest.IS_REGULAR)) {
            this.#badgeIcon.gicon = Gio.FileIcon.new(Gio.File.new_for_path(customIconPath));
            return;
        }
        this.#badgeIcon.gicon = null;
        this.#badgeIcon.icon_name = ended ? 'call-stop-symbolic' : 'call-start-symbolic';
    }

    #applyCachedTheme() {
        const styles = this.#lastStyles;
        if (!styles)
            return;

        this.#badgeBin.set_style(this.#ended ? null : styles.badgeStyle);
        this.#badgeIcon.set_style(this.#ended ? null : styles.badgeIconStyle);
        this.#deviceLabel.set_style(this.#ended ? null : styles.deviceTitleStyle);
        this.#callerLabel.set_style(styles.callerStyle);
        this.#detailsLabel.set_style(styles.detailsStyle);

        if (styles.lightSurface)
            this.#timerLabel.add_style_class_name('gco-ring-timer-light');
        else
            this.#timerLabel.remove_style_class_name('gco-ring-timer-light');
    }
}
