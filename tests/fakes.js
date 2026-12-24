import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {AlertDisplayStyle, RingMode, RingState} from '../lib/constants.js';
import {EventEmitter} from '../lib/utils/eventEmitter.js';
import {delay} from '../lib/utils/timers.js';

/**
 * Fake AudioManager reproducing the exact IDLE-before-RINGING status sequence.
 * Like the real one, a later start or stop cancels a start still in progress.
 */
export class FakeAudioManager extends EventEmitter {
    #generation = 0;

    constructor() {
        super();
        this.toolchain = {player: {}, issues: []};
        this.status = {code: RingState.IDLE, routes: []};
        this.isRinging = false;
        this.startCalls = 0;
        this.stopCalls = 0;
        this.lastConfig = null;
    }

    async startRing(config) {
        this.startCalls++;
        this.lastConfig = config;
        const generation = ++this.#generation;
        this.#setStatus(RingState.IDLE, false);
        await delay(20);
        return generation === this.#generation
            ? this.#setStatus(RingState.RINGING, true)
            : this.status;
    }

    async stopRing({nextCode = RingState.IDLE} = {}) {
        this.stopCalls++;
        this.#generation++;
        this.#setStatus(nextCode, false);
    }

    #setStatus(code, isRinging) {
        this.isRinging = isRinging;
        this.status = {code, routes: []};
        this.emit('status-changed', this.status);
        return this.status;
    }
}

/** Stands in for both `CallOverlay` and `AlertBanner`. */
export class FakeView extends EventEmitter {
    isOpen = false;
    showCount = 0;
    /** Options of the last `show()` / `showCall()`. */
    shown = null;
    shownCall = null;
    endedCall = null;
    audioStatus = null;
    ringMuted = false;
    soundButtonVisible = false;

    show(options) {
        this.isOpen = true;
        this.showCount++;
        this.shown = options;
        this.audioStatus = options.audioStatus;
        this.soundButtonVisible = Boolean(options.showMuteButton);
    }

    showCall(call, options) {
        this.shownCall = call;
        this.show(options);
    }

    showCallEnded(call) {
        this.endedCall = call;
    }

    close() {
        this.isOpen = false;
    }

    setAudioStatus(status) {
        this.audioStatus = status;
    }

    setRingMuted(muted) {
        this.ringMuted = muted;
    }

    setSoundButtonVisible(visible) {
        this.soundButtonVisible = Boolean(visible);
    }

    applyTheme() {}

    setMonitorMode() {}
}

/** The part of `SettingsStore` used by the coordinators. */
export function createFakeSettings(overrides = {}) {
    return {
        ringMode: RingMode.ALTERNATE,
        callDisplayStyle: AlertDisplayStyle.OVERLAY,
        monitorMode: 'active',
        startFullscreen: false,
        autoCloseOnRemove: true,
        showMutePhoneButton: true,
        maxRingSeconds: 120,
        phoneRulesEnabled: true,
        customAlertRules: [],
        recentApps: [],
        getThemeConfig: () => ({bgColor: '#18090c', accentColor: '#ff6b7c', bgImage: '', dimOpacity: 55, bgSize: 'cover'}),
        getAudioConfig: (extra = {}) => ({
            ringMode: RingMode.ALTERNATE,
            speakerVolume: 25,
            externalVolume: 50,
            allowBoost: false,
            ringtoneFile: '',
            ringPauseMs: 800,
            ...extra,
        }),
        getShortcuts: () => ({close: '', mute: ''}),
        getMessageHistoryConfig: () => ({enabled: false, mode: 'matched_rules', selectedApps: []}),
        getMessageHistoryRetention: () => ({unlimited: false, limit: 200}),
        touchMessageHistoryUpdated: () => {},
        ...overrides,
    };
}

/** Collects every emission of `names` as `[name, ...args]`. */
export function recordEvents(emitter, names) {
    const events = [];
    for (const name of names)
        emitter.connect(name, (...args) => events.push([name, ...args]));
    return events;
}

/** Runs `callback(directoryPath)` with a fresh directory that is deleted afterwards. */
export async function withTempDir(callback) {
    const path = GLib.Dir.make_tmp('gco-test-XXXXXX');
    try {
        await callback(path);
    } finally {
        deleteRecursively(Gio.File.new_for_path(path));
    }
}

function deleteRecursively(directory) {
    const children = directory.enumerate_children('standard::name,standard::type',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    for (const info of children) {
        const child = directory.get_child(info.get_name());
        if (info.get_file_type() === Gio.FileType.DIRECTORY)
            deleteRecursively(child);
        else
            child.delete(null);
    }
    directory.delete(null);
}
