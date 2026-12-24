import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ExtensionController} from './lib/core/extensionController.js';
import {setTranslator} from './lib/utils/i18n.js';

/**
 * GNOME Shell Extension entry point.
 * Keeps enable/disable minimal and strictly symmetrical.
 */
export default class GSConnectCallOverlayExtension extends Extension {
    #controller = null;
    /** @type {import('./lib/core/extensionController.js').ResumeState|null} */
    #resumeState = null;

    enable() {
        setTranslator(_);
        this.#controller = new ExtensionController({
            extension: this,
            resumeState: this.#resumeState,
        });
        this.#resumeState = null;
    }

    /*
     * The `unlock-dialog` session mode is used so that an incoming call can ring
     * while the screen is locked, which is when it is most easily missed. Nothing
     * is displayed there: the call window, all alerts and the panel button stay
     * hidden until the screen is unlocked, and global shortcuts are switched off.
     *
     * GNOME also calls disable() and enable() in a row whenever another extension
     * is switched off. What is kept in memory here lets a call that is ringing at
     * that moment continue.
     */
    disable() {
        this.#resumeState = this.#controller?.destroy() ?? null;
        this.#controller = null;
        setTranslator();
    }
}
