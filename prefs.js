import Gio from 'gi://Gio';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {SettingsStore} from './lib/core/settingsStore.js';
import {buildAppearancePage} from './lib/prefs/appearancePage.js';
import {buildAudioPage} from './lib/prefs/audioPage.js';
import {buildDiagnosticsPage} from './lib/prefs/diagnosticsPage.js';
import {buildGeneralPage} from './lib/prefs/generalPage.js';
import {buildHistoryPage} from './lib/prefs/historyPage.js';
import {buildRulesPage} from './lib/prefs/rulesPage.js';
import {PactlClient} from './lib/services/audio/pactlClient.js';
import {detectToolchain} from './lib/services/audio/toolchain.js';
import {CallHistoryStore} from './lib/services/callHistoryStore.js';
import {GSConnectClient} from './lib/services/gsconnectClient.js';
import {Disposables} from './lib/utils/disposables.js';
import {setTranslator} from './lib/utils/i18n.js';

/**
 * GTK 4 / Libadwaita preferences entry point (GNOME 45+ ESModules).
 */
export default class GSConnectCallOverlayPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        setTranslator(_);

        const settingsStore = new SettingsStore(this.getSettings());
        const toolchain = detectToolchain();
        const pactl = new PactlClient(toolchain.pactl);
        const gsconnect = new GSConnectClient();
        const historyStore = new CallHistoryStore();
        const disposables = new Disposables();
        const cancellable = new Gio.Cancellable();

        window.set_default_size(680, 720);
        window.add(buildGeneralPage({settingsStore, disposables}));
        window.add(buildAppearancePage({window, settingsStore, disposables, cancellable}));
        window.add(buildAudioPage({
            window,
            settingsStore,
            toolchain,
            pactl,
            disposables,
            cancellable,
        }));
        window.add(buildRulesPage({window, settingsStore, disposables, cancellable}));
        window.add(buildHistoryPage({
            window,
            settingsStore,
            historyStore,
            disposables,
            cancellable,
        }));
        window.add(buildDiagnosticsPage({
            settingsStore,
            toolchain,
            pactl,
            gsconnect,
            disposables,
            cancellable,
        }));

        window.connect('close-request', () => {
            cancellable.cancel();
            disposables.dispose();
            settingsStore.destroy();
            setTranslator();
            return false;
        });
    }
}
