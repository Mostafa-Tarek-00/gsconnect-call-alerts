import {MonitorMode} from '../lib/constants.js';
import {
    elapsedSecondsSince,
    formatClockDuration,
    formatRingTimerLabel,
} from '../lib/helpers/durationFormatter.js';
import {computeOverlayGeometry, monitorModeLabel, selectTargetMonitors} from '../lib/helpers/monitorPolicy.js';
import {assert, assertEqual, test} from './harness.js';

test('durationFormatter computes elapsed seconds and formats MM:SS / H:MM:SS cleanly', () => {
    assertEqual(elapsedSecondsSince(1000, 1000), 0);
    assertEqual(elapsedSecondsSince(1000, 15999), 14);
    assertEqual(elapsedSecondsSince(5000, 2000), 0);
    assertEqual(elapsedSecondsSince(NaN, 5000), 0);

    assertEqual(formatClockDuration(0), '00:00');
    assertEqual(formatClockDuration(9), '00:09');
    assertEqual(formatClockDuration(75), '01:15');
    assertEqual(formatClockDuration(3661), '1:01:01');
    assertEqual(formatClockDuration(-10), '00:00');

    assertEqual(formatRingTimerLabel(14, false), 'Ringing • 00:14');
    assertEqual(formatRingTimerLabel(23, true), 'Rang for 00:23');
});

test('selectTargetMonitors selects active, primary, or all monitors accurately', () => {
    const mon0 = {index: 0, width: 1920, height: 1080};
    const mon1 = {index: 1, width: 2560, height: 1440};
    const mon2 = {index: 2, width: 1920, height: 1080};
    const monitors = [mon0, mon1, mon2];

    const active = selectTargetMonitors({monitors, currentIndex: 1, primaryIndex: 0, mode: MonitorMode.ACTIVE});
    assertEqual(active.primaryTarget, mon1);
    assertEqual(active.mirrorTargets.length, 0);

    const primary = selectTargetMonitors({monitors, currentIndex: 1, primaryIndex: 0, mode: MonitorMode.PRIMARY});
    assertEqual(primary.primaryTarget, mon0);
    assertEqual(primary.mirrorTargets.length, 0);

    const all = selectTargetMonitors({monitors, currentIndex: 1, primaryIndex: 0, mode: MonitorMode.ALL});
    assertEqual(all.primaryTarget, mon1);
    assertEqual(all.mirrorTargets.length, 2);
    assert(all.mirrorTargets.includes(mon0) && all.mirrorTargets.includes(mon2));

    const empty = selectTargetMonitors({monitors: [], currentIndex: 0, primaryIndex: 0, mode: MonitorMode.ALL});
    assertEqual(empty.primaryTarget, null);
    assertEqual(empty.mirrorTargets.length, 0);

    assert(monitorModeLabel(MonitorMode.ALL).length > 0);
});

test('computeOverlayGeometry centers windowed/maximized cards inside workArea and fullscreens cleanly', () => {
    const mon = {x: 1920, y: 0, width: 1920, height: 1080};
    const workArea = {x: 1920, y: 32, width: 1920, height: 1048};

    const win = computeOverlayGeometry(mon, workArea, 'windowed');
    assertEqual(win.isFullscreen, false);
    assertEqual(win.width, 820);
    assertEqual(win.height, 480);
    assert(win.y >= workArea.y, 'windowed card must stay below Top Bar');

    const max = computeOverlayGeometry(mon, workArea, 'maximized');
    assertEqual(max.isFullscreen, false);
    assert(max.height < mon.height && max.y >= workArea.y, 'maximized card must respect workArea');

    const fs = computeOverlayGeometry(mon, workArea, 'fullscreen');
    assertEqual(fs.isFullscreen, true);
    assertEqual(fs.x, 1920);
    assertEqual(fs.width, 1920);
});
