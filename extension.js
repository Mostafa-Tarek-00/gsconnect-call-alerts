import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ExtensionController} from './lib/core/extensionController.js';
import {setTranslator} from './lib/utils/i18n.js';

/**
 * GNOME Shell Extension entry point (GNOME 45+ ESModules).
 * Keeps enable/disable minimal and strictly symmetrical.
 */
export default class GSConnectCallOverlayExtension extends Extension {
    #controller = null;

    enable() {
        setTranslator(_);
        this.#controller = new ExtensionController({extension: this});
    }

    disable() {
        this.#controller?.destroy();
        this.#controller = null;
        setTranslator();
    }
}
