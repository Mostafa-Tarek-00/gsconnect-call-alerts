import {RingMode, RingState} from '../lib/constants.js';
import {findActiveQuietRange, parseQuietSchedule} from '../lib/helpers/quietHours.js';
import {resolveAlertSilence, resolveCallSilence} from '../lib/helpers/silencePolicy.js';
import {format} from '../lib/utils/i18n.js';
import {assertDeepEqual, assertEqual, test} from './harness.js';

/** June 2026: the 14th is a Sunday, so the day of the month minus 14 is the weekday. */
const at = (day, hours, minutes = 0) => new Date(2026, 5, day, hours, minutes);
const NIGHT = {enabled: true, start: '23:00', end: '07:00', applyToAlerts: true};

test('resolveCallSilence explains the first reason that applies', () => {
    const nowDate = at(15, 2);
    assertEqual(resolveCallSilence({ringMode: RingMode.ALTERNATE, nowDate}), null);
    assertEqual(resolveCallSilence({ringMode: RingMode.SILENT, quietHours: NIGHT, nowDate}), RingState.SILENT_MODE);
    assertEqual(resolveCallSilence({quietHours: NIGHT, nowDate}), RingState.QUIET_HOURS);
    assertEqual(resolveCallSilence({quietHours: NIGHT, doNotDisturb: true, nowDate}), RingState.DO_NOT_DISTURB);
    assertEqual(resolveCallSilence({doNotDisturb: true, lockedSilently: true}), RingState.SCREEN_LOCKED);
    assertEqual(resolveCallSilence({quietHours: NIGHT, nowDate: at(15, 12)}), null);
});

test('resolveAlertSilence lets emergency rules through, except on a silent lock screen', () => {
    const nowDate = at(15, 2);
    const normal = {overrideQuietHours: false};
    const emergency = {overrideQuietHours: true};
    assertEqual(resolveAlertSilence(normal, {quietHours: NIGHT, nowDate}), RingState.QUIET_HOURS);
    assertEqual(resolveAlertSilence(normal, {quietHours: {...NIGHT, applyToAlerts: false}, nowDate}), null);
    assertEqual(resolveAlertSilence(normal, {doNotDisturb: true, nowDate}), RingState.DO_NOT_DISTURB);
    assertEqual(resolveAlertSilence(emergency, {quietHours: NIGHT, doNotDisturb: true, nowDate}), null);
    assertEqual(resolveAlertSilence(emergency, {lockedSilently: true, nowDate}), RingState.SCREEN_LOCKED);
});

test('per-day Quiet Hours: a night belongs to the day it starts on', () => {
    const days = parseQuietSchedule('[]', NIGHT);
    days[5] = {enabled: true, start: '01:00', end: '10:00'};
    days[6].enabled = false;
    const config = {enabled: true, perDay: true, start: '00:00', end: '00:00', days};
    const isQuiet = date => findActiveQuietRange(config, date) !== null;

    assertDeepEqual(findActiveQuietRange(config, at(18, 23, 30)), {start: '23:00', end: '07:00'});
    assertDeepEqual(findActiveQuietRange(config, at(19, 0, 30)), {start: '23:00', end: '07:00'});
    assertDeepEqual(findActiveQuietRange(config, at(19, 8)), {start: '01:00', end: '10:00'});
    assertEqual(isQuiet(at(19, 23, 30)), false, 'Friday night has no quiet range');
    assertEqual(isQuiet(at(20, 23, 30)), false, 'Saturday is switched off');
    assertEqual(isQuiet(at(21, 2)), false, 'and so is the night from Saturday to Sunday');
    assertEqual(isQuiet(at(21, 23)), true);
});

test('parseQuietSchedule repairs damaged settings', () => {
    const fallback = {start: '22:00', end: '06:00'};
    for (const damaged of ['', '{', '{}', 'null'])
        assertEqual(parseQuietSchedule(damaged, fallback).length, 7);
    const [sunday, monday] = parseQuietSchedule('[{"enabled":false,"start":"25:00","end":"8:30"}]', fallback);
    assertDeepEqual(sunday, {enabled: false, start: '22:00', end: '08:30'});
    assertDeepEqual(monday, {enabled: true, ...fallback});
});

test('format fills placeholders and prints percent signs', () => {
    assertEqual(format('%s: %s%%', 'Speaker', 35), 'Speaker: 35%');
});
