import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {MonitorMode, Timing} from '../../constants.js';
import {elapsedSecondsSince} from '../../helpers/durationFormatter.js';
import {computeOverlayGeometry, selectTargetMonitors} from '../../helpers/monitorPolicy.js';
import {buildOverlayStyles} from '../../helpers/themeHelper.js';
import {Disposables} from '../../utils/disposables.js';
import {EventEmitter} from '../../utils/eventEmitter.js';
import {_} from '../../utils/i18n.js';
import {createBox} from '../common/uiPrimitives.js';
import {CallDetails} from './callDetails.js';
import {MirrorOverlay} from './mirrorOverlay.js';
import {OverlayActions} from './overlayActions.js';
import {OverlayHeader} from './overlayHeader.js';

const WindowMode = Object.freeze({
    FULLSCREEN: 'fullscreen',
    MAXIMIZED: 'maximized',
    WINDOWED: 'windowed',
});

/**
 * Wayland-native non-modal overlay mounted via `Main.layoutManager.addTopChrome`.
 *
 * Intentionally does NOT call `Main.pushModal()`: the overlay card floats
 * reliably above Wayland windows while keeping the GNOME Top Bar, Dock,
 * `Super` Overview, `Alt+Tab`, and windows outside the card 100% responsive —
 * the user is never locked out of the desktop.
 *
 * Events:
 *  - `'close-requested'`
 *  - `'minimize-requested'`
 *  - `'toggle-ring-mute'`
 *  - `'mute-phone-requested'`
 */
export class CallOverlay extends EventEmitter {
    #card = null;
    #scrim = null;
    #header = null;
    #details = null;
    #actions = null;
    #hint = null;
    #isOpen = false;
    #windowMode = WindowMode.WINDOWED;
    #preFullscreenMode = WindowMode.WINDOWED;
    #monitorMode = MonitorMode.ACTIVE;
    #themeConfig = null;
    #computedStyles = null;
    #currentCall = null;
    #activeCount = 0;
    #callEnded = false;
    #displayMeta = {customHeading: null, customIconPath: null, showTimer: true};
    #timerSourceId = 0;
    /** @type {MirrorOverlay[]} */
    #mirrors = [];
    #disposables = new Disposables();

    get isOpen() {
        return this.#isOpen;
    }

    /**
     * Opens (or updates) the overlay for `call` (or a custom overlay alert).
     *
     * @param {import('../../helpers/callRecord.js').CallRecord} call
     * @param {object} options
     * @param {boolean} options.startFullscreen
     * @param {string} [options.monitorMode]
     * @param {boolean} options.showMutePhone
     * @param {number} options.activeCount
     * @param {object} options.audioStatus
     * @param {boolean} options.ringMuted
     * @param {object} [options.theme]
     * @param {string|null} [options.customHeading]
     * @param {string|null} [options.customIconPath]
     * @param {boolean} [options.showTimer]
     */
    showCall(call, {
        startFullscreen,
        monitorMode = MonitorMode.ACTIVE,
        showMutePhone,
        activeCount,
        audioStatus,
        ringMuted,
        theme,
        customHeading = null,
        customIconPath = null,
        showTimer = true,
        simpleCloseLabel = false,
    }) {
        const opening = !this.#isOpen;
        this.#ensureBuilt();

        this.#currentCall = call;
        this.#activeCount = activeCount;
        this.#callEnded = false;
        this.#monitorMode = monitorMode;
        this.#displayMeta = {customHeading, customIconPath, showTimer};

        if (opening) {
            this.#windowMode = startFullscreen ? WindowMode.FULLSCREEN : WindowMode.WINDOWED;
            this.#preFullscreenMode = WindowMode.WINDOWED;
        }

        if (theme)
            this.applyTheme(theme);

        const elapsed = elapsedSecondsSince(call.startedAtMs);
        this.#details.setCall(call, {
            activeCount,
            ended: false,
            elapsedSeconds: elapsed,
            ...this.#displayMeta,
        });
        this.#actions.setEnded(false, {simpleCloseLabel});
        this.#actions.setMutePhoneVisible(showMutePhone);
        this.#actions.setAudioStatus(audioStatus);
        this.#actions.setRingMuted(ringMuted);
        this.#header.setAudioStatus(audioStatus);

        this.#applyLayout();
        if (showTimer)
            this.#startTimer();
        else
            this.#stopTimer();

        if (opening)
            this.#reveal();
    }

    /** Updates an already-open overlay to reflect that the call has ended. */
    showCallEnded(call) {
        if (!this.#isOpen)
            return;

        this.#stopTimer();
        this.#currentCall = call;
        this.#activeCount = 0;
        this.#callEnded = true;

        const elapsed = elapsedSecondsSince(call.startedAtMs);
        this.#details.setCall(call, {
            activeCount: 0,
            ended: true,
            elapsedSeconds: elapsed,
            ...this.#displayMeta,
        });
        this.#actions.setEnded(true);
        this.#syncMirrors(this.#resolveMonitors().mirrorTargets);
    }

    /** Updates overlay colors and background image live on primary and mirror monitors. */
    applyTheme(themeConfig) {
        this.#themeConfig = themeConfig;
        if (!this.#card || !themeConfig)
            return;

        const styles = buildOverlayStyles(themeConfig);
        this.#computedStyles = styles;
        this.#card.set_style(styles.cardStyle);
        this.#scrim.set_style(styles.scrimStyle);
        this.#details.applyTheme(styles);
        this.#header.setLightSurface(styles.lightSurface);
        this.#hint.set_style(styles.hintStyle);
        this.#mirrors.forEach(mirror => mirror.applyTheme(styles));
    }

    /** Updates multi-monitor placement live if the overlay is currently open. */
    setMonitorMode(mode) {
        this.#monitorMode = mode;
        if (this.#isOpen)
            this.#applyLayout();
    }

    setAudioStatus(status) {
        if (!this.#header)
            return;
        this.#header.setAudioStatus(status);
        this.#actions.setAudioStatus(status);
    }

    setRingMuted(muted) {
        this.#actions?.setRingMuted(muted);
    }

    toggleFullscreen() {
        if (!this.#isOpen)
            return;

        if (this.#windowMode === WindowMode.FULLSCREEN) {
            this.#windowMode = this.#preFullscreenMode;
        } else {
            this.#preFullscreenMode = this.#windowMode;
            this.#windowMode = WindowMode.FULLSCREEN;
        }
        this.#applyLayout();
    }

    toggleMaximize() {
        if (!this.#isOpen)
            return;

        this.#windowMode = this.#windowMode === WindowMode.MAXIMIZED
            ? WindowMode.WINDOWED
            : WindowMode.MAXIMIZED;
        this.#applyLayout();
    }

    /** Hides the overlay, tears down mirror screens and stops the duration timer. */
    close() {
        this.#stopTimer();
        this.#destroyMirrors();

        if (!this.#isOpen)
            return;

        this.#isOpen = false;
        if (this.#card) {
            this.#card.remove_all_transitions();
            this.#card.hide();
        }
    }

    /** Tears down all actors, mirrors, timers, focus groups and signal handlers. */
    destroy() {
        this.close();
        this.#disposables.dispose();
        this.#header?.destroy();
        this.#actions?.destroy();

        if (this.#card) {
            global.focus_manager.remove_group(this.#card);
            Main.layoutManager.removeChrome(this.#card);
            this.#card.destroy();
            this.#card = null;
        }

        this.#scrim = null;
        this.#header = null;
        this.#details = null;
        this.#actions = null;
        this.#hint = null;
        this.#currentCall = null;
        this.clearHandlers();
    }

    #ensureBuilt() {
        if (this.#card)
            return;

        const card = new St.Bin({
            style_class: 'gco-card gco-card-windowed',
            reactive: true,
            can_focus: true,
            visible: false,
            accessible_role: Atk.Role.DIALOG,
            accessible_name: _('Incoming Call'),
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
        });

        const scrim = createBox({
            vertical: true,
            style_class: 'gco-card-scrim gco-card-scrim-windowed',
            x_expand: true,
            y_expand: true,
        });

        const header = new OverlayHeader();
        const details = new CallDetails();
        const actions = new OverlayActions();
        const hint = new St.Label({
            text: _('Esc: Close  •  F11: Toggle Full Screen'),
            style_class: 'gco-shortcut-hint',
            x_align: Clutter.ActorAlign.CENTER,
        });

        scrim.add_child(header.actor);
        scrim.add_child(details.actor);
        scrim.add_child(actions.actor);
        scrim.add_child(hint);
        card.set_child(scrim);

        try {
            // Mount the card directly without a fullscreen modal blocker so
            // the Top Bar, Dock, and apps outside the card stay usable.
            Main.layoutManager.addTopChrome(card, {trackFullscreen: false});
            global.focus_manager.add_group(card);
        } catch (error) {
            if (card.get_parent())
                Main.layoutManager.removeChrome(card);
            header.destroy();
            actions.destroy();
            card.destroy();
            throw error;
        }

        this.#card = card;
        this.#scrim = scrim;
        this.#header = header;
        this.#details = details;
        this.#actions = actions;
        this.#hint = hint;

        this.#wireSignals();
        if (this.#themeConfig)
            this.applyTheme(this.#themeConfig);
    }

    #wireSignals() {
        this.#disposables.connect(this.#header, 'minimize-requested', () => {
            this.emit('minimize-requested');
        });
        this.#disposables.connect(this.#header, 'toggle-maximize-requested', () => {
            this.toggleMaximize();
        });
        this.#disposables.connect(this.#header, 'toggle-fullscreen-requested', () => {
            this.toggleFullscreen();
        });
        this.#disposables.connect(this.#actions, 'close-requested', () => {
            this.emit('close-requested');
        });
        this.#disposables.connect(this.#actions, 'toggle-ring-mute', () => {
            this.emit('toggle-ring-mute');
        });
        this.#disposables.connect(this.#actions, 'mute-phone-requested', () => {
            this.emit('mute-phone-requested');
        });

        this.#disposables.connect(this.#card, 'captured-event', (_actor, event) => {
            return this.#handleCapturedEvent(event);
        });
        this.#disposables.connect(this.#card, 'button-press-event', () => {
            this.#card.grab_key_focus();
            return Clutter.EVENT_PROPAGATE;
        });
        this.#disposables.connect(this.#card, 'key-press-event', (_actor, event) => {
            return global.focus_manager.navigate_from_event(event)
                ? Clutter.EVENT_STOP
                : Clutter.EVENT_PROPAGATE;
        });
        this.#disposables.connect(Main.layoutManager, 'monitors-changed', () => {
            if (this.#isOpen)
                this.#applyLayout();
        });
    }

    #reveal() {
        this.#isOpen = true;
        this.#card.opacity = 0;
        this.#card.show();
        this.#actions.defaultFocusActor.grab_key_focus();

        this.#card.ease({
            opacity: 255,
            duration: Timing.OVERLAY_FADE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    #resolveMonitors() {
        const monitors = Main.layoutManager.monitors ?? [];
        const current = Main.layoutManager.currentMonitor;
        const primary = Main.layoutManager.primaryMonitor;
        return selectTargetMonitors({
            monitors,
            currentIndex: current ? monitors.indexOf(current) : -1,
            primaryIndex: primary ? monitors.indexOf(primary) : 0,
            mode: this.#monitorMode,
        });
    }

    #applyLayout() {
        const {primaryTarget: monitor, mirrorTargets} = this.#resolveMonitors();
        if (!monitor || !this.#card)
            return;

        this.#header.setWindowMode(this.#windowMode);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index) ?? monitor;
        const geo = computeOverlayGeometry(monitor, workArea, this.#windowMode);

        this.#setCardModeClasses(geo.isFullscreen);
        this.#card.set_position(geo.x, geo.y);
        this.#card.set_size(geo.width, geo.height);

        this.#syncMirrors(mirrorTargets);
    }

    #syncMirrors(mirrorTargets) {
        if (!this.#currentCall || mirrorTargets.length === 0) {
            this.#destroyMirrors();
            return;
        }

        while (this.#mirrors.length > mirrorTargets.length)
            this.#mirrors.pop().destroy();
        while (this.#mirrors.length < mirrorTargets.length)
            this.#mirrors.push(new MirrorOverlay());

        const elapsedSeconds = elapsedSecondsSince(this.#currentCall.startedAtMs);
        mirrorTargets.forEach((monitor, index) => {
            this.#mirrors[index].sync({
                monitor,
                windowMode: this.#windowMode,
                call: this.#currentCall,
                activeCount: this.#activeCount,
                ended: this.#callEnded,
                elapsedSeconds,
                styles: this.#computedStyles,
                displayMeta: this.#displayMeta,
            });
        });
    }

    #destroyMirrors() {
        while (this.#mirrors.length > 0)
            this.#mirrors.pop().destroy();
    }

    #startTimer() {
        this.#stopTimer();
        if (!this.#currentCall || this.#callEnded)
            return;

        this.#timerSourceId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (!this.#isOpen || !this.#currentCall || this.#callEnded) {
                this.#timerSourceId = 0;
                return GLib.SOURCE_REMOVE;
            }
            const elapsed = elapsedSecondsSince(this.#currentCall.startedAtMs);
            this.#details.setDuration(elapsed, false);
            this.#mirrors.forEach(mirror => mirror.setDuration(elapsed, false));
            return GLib.SOURCE_CONTINUE;
        });
    }

    #stopTimer() {
        if (!this.#timerSourceId)
            return;
        GLib.source_remove(this.#timerSourceId);
        this.#timerSourceId = 0;
    }

    #setCardModeClasses(isFullscreen) {
        if (isFullscreen) {
            this.#card.add_style_class_name('gco-card-fullscreen');
            this.#card.remove_style_class_name('gco-card-windowed');
            this.#scrim.add_style_class_name('gco-card-scrim-fullscreen');
            this.#scrim.remove_style_class_name('gco-card-scrim-windowed');
        } else {
            this.#card.remove_style_class_name('gco-card-fullscreen');
            this.#card.add_style_class_name('gco-card-windowed');
            this.#scrim.remove_style_class_name('gco-card-scrim-fullscreen');
            this.#scrim.add_style_class_name('gco-card-scrim-windowed');
        }
    }

    #handleCapturedEvent(event) {
        if (event.type() !== Clutter.EventType.KEY_PRESS)
            return Clutter.EVENT_PROPAGATE;

        const symbol = event.get_key_symbol();
        if (symbol === Clutter.KEY_Escape) {
            this.emit('close-requested');
            return Clutter.EVENT_STOP;
        }
        if (symbol === Clutter.KEY_F11) {
            this.toggleFullscreen();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
}
