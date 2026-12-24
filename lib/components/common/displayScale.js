import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Sizes set from JavaScript are in physical pixels, while St multiplies those of
 * the stylesheet with this factor itself (2 on most HiDPI displays with X11).
 *
 * @returns {number}
 */
export function getScaleFactor() {
    return getThemeContext().scale_factor;
}

/**
 * Calls `callback` when the monitors or the display scale change.
 *
 * @param {import('../../utils/disposables.js').Disposables} disposables
 * @param {() => void} callback
 */
export function connectLayoutChanged(disposables, callback) {
    disposables.connect(Main.layoutManager, 'monitors-changed', callback);
    disposables.connect(getThemeContext(), 'notify::scale-factor', callback);
}

function getThemeContext() {
    return St.ThemeContext.get_for_stage(global.stage);
}
