import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {formatHourMinute, splitTimeString} from '../helpers/quietHours.js';
import {createPlainRow} from './rowFactory.js';

/**
 * Creates a row with hour and minute spinners for a 24-hour `"HH:MM"` value.
 *
 * @param {object} options
 * @param {string} options.title
 * @param {string} [options.subtitle]
 * @param {() => string} options.getTime
 * @param {(hhmm: string) => void} options.setTime
 * @param {import('../utils/disposables.js').Disposables} options.disposables
 * @returns {{row: Adw.ActionRow, refresh: () => void}} `refresh` shows the stored value again
 */
export function createTimePickerRow({title, subtitle = '', getTime, setTime, disposables}) {
    const row = createPlainRow(Adw.ActionRow, {title, subtitle});
    const hourSpin = createTwoDigitSpin({upper: 23, step: 1, page: 3, disposables});
    const minuteSpin = createTwoDigitSpin({upper: 59, step: 5, page: 15, disposables});

    let syncing = false;
    const refresh = () => {
        const {hours, minutes} = splitTimeString(getTime());
        syncing = true;
        hourSpin.set_value(hours);
        minuteSpin.set_value(minutes);
        syncing = false;
    };
    const store = () => {
        if (!syncing)
            setTime(formatHourMinute(hourSpin.get_value(), minuteSpin.get_value()));
    };
    refresh();
    disposables.connect(hourSpin, 'value-changed', store);
    disposables.connect(minuteSpin, 'value-changed', store);

    // A clock time is written left to right in Arabic as well.
    const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
    box.set_direction(Gtk.TextDirection.LTR);
    box.append(hourSpin);
    box.append(new Gtk.Label({label: ':'}));
    box.append(minuteSpin);
    row.add_suffix(box);
    return {row, refresh};
}

function createTwoDigitSpin({upper, step, page, disposables}) {
    const spin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({lower: 0, upper, step_increment: step, page_increment: page}),
        wrap: true,
        digits: 0,
        width_chars: 2,
        valign: Gtk.Align.CENTER,
    });
    const showTwoDigits = () => {
        spin.set_text(String(Math.round(spin.get_value())).padStart(2, '0'));
        return true;
    };
    disposables.connect(spin, 'output', showTwoDigits);
    showTwoDigits();
    return spin;
}
