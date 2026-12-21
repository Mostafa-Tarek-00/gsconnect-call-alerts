import {
    formatHourMinute,
    formatQuietHoursRange,
    isQuietHoursActive,
    parseTimeMinutes,
    sanitizeTimeString,
    splitTimeString,
} from '../lib/helpers/quietHours.js';
import {assertEqual, test} from './harness.js';

function dateAt(hours, minutes) {
    return new Date(2026, 5, 15, hours, minutes, 0, 0);
}

test('parseTimeMinutes and sanitizeTimeString validate 24-hour HH:MM values', () => {
    assertEqual(parseTimeMinutes('00:00'), 0);
    assertEqual(parseTimeMinutes('23:59'), 23 * 60 + 59);
    assertEqual(parseTimeMinutes('7:05'), 7 * 60 + 5);
    assertEqual(parseTimeMinutes('24:00'), null);
    assertEqual(parseTimeMinutes('12:60'), null);
    assertEqual(parseTimeMinutes('bad'), null);

    assertEqual(formatHourMinute(7, 5), '07:05');
    assertEqual(sanitizeTimeString('7:05', '23:00'), '07:05');
    assertEqual(sanitizeTimeString('invalid', '23:00'), '23:00');

    const parts = splitTimeString('06:45');
    assertEqual(parts.hours, 6);
    assertEqual(parts.minutes, 45);
});

test('isQuietHoursActive evaluates same-day windows accurately', () => {
    const cfg = {enabled: true, start: '13:00', end: '15:30'};
    assertEqual(isQuietHoursActive(cfg, dateAt(12, 59)), false);
    assertEqual(isQuietHoursActive(cfg, dateAt(13, 0)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(14, 20)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(15, 29)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(15, 30)), false);
});

test('isQuietHoursActive evaluates overnight midnight-crossing windows accurately', () => {
    const cfg = {enabled: true, start: '23:00', end: '07:00'};
    assertEqual(isQuietHoursActive(cfg, dateAt(22, 59)), false);
    assertEqual(isQuietHoursActive(cfg, dateAt(23, 0)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(23, 45)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(0, 0)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(2, 15)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(6, 59)), true);
    assertEqual(isQuietHoursActive(cfg, dateAt(7, 0)), false);
    assertEqual(isQuietHoursActive(cfg, dateAt(14, 0)), false);
});

test('isQuietHoursActive returns false when disabled or when start equals end', () => {
    assertEqual(isQuietHoursActive({enabled: false, start: '23:00', end: '07:00'}, dateAt(2, 0)), false);
    assertEqual(isQuietHoursActive({enabled: true, start: '23:00', end: '23:00'}, dateAt(23, 0)), false);
    assertEqual(formatQuietHoursRange({start: '23:00', end: '07:00'}), '23:00 – 07:00');
});
