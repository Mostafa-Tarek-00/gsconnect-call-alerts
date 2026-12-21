import Gio from 'gi://Gio';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {PrefsPageId} from './lib/constants.js';
import {SettingKey, SettingsStore} from './lib/core/settingsStore.js';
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
import {MessageHistoryStore} from './lib/services/messageHistoryStore.js';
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
        const messageHistoryStore = new MessageHistoryStore();
        const disposables = new Disposables();
        const cancellable = new Gio.Cancellable();

        window.set_default_size(680, 720);
        const pages = {
            [PrefsPageId.GENERAL]: buildGeneralPage({settingsStore, disposables}),
            [PrefsPageId.APPEARANCE]: buildAppearancePage({window, settingsStore, disposables, cancellable}),
            [PrefsPageId.AUDIO]: buildAudioPage({
                window,
                settingsStore,
                toolchain,
                pactl,
                disposables,
                cancellable,
            }),
            [PrefsPageId.ALERTS]: buildRulesPage({window, settingsStore, disposables, cancellable}),
            [PrefsPageId.HISTORY]: buildHistoryPage({
                window,
                settingsStore,
                historyStore,
                messageHistoryStore,
                disposables,
                cancellable,
            }),
            [PrefsPageId.DIAGNOSTICS]: buildDiagnosticsPage({
                settingsStore,
                toolchain,
                pactl,
                gsconnect,
                disposables,
                cancellable,
            }),
        };

        for (const page of Object.values(pages))
            window.add(page);

        const jumpToRequestedPage = () => {
            const targetPage = settingsStore.consumePrefsTargetPage();
            if (targetPage && pages[targetPage])
                window.set_visible_page(pages[targetPage]);
        };
        jumpToRequestedPage();
        disposables.connect(settingsStore.raw, `changed::${SettingKey.PREFS_TARGET_PAGE}`, jumpToRequestedPage);

        window.connect('close-request', () => {
            cancellable.cancel();
            disposables.dispose();
            settingsStore.destroy();
            setTranslator();
            return false;
        });
    }
}
