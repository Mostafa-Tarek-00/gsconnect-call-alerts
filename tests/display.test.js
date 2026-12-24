import {MonitorMode} from '../lib/constants.js';
import {
    elapsedSecondsSince,
    formatClockDuration,
    formatRingTimerLabel,
} from '../lib/helpers/durationFormatter.js';
import {
    computeBannerGeometry,
    computeOverlayGeometry,
    monitorModeLabel,
    selectTargetMonitors,
} from '../lib/helpers/monitorPolicy.js';
import {formatAccelerator, formatShortcutHint} from '../lib/helpers/shortcutHint.js';
import {truncateText} from '../lib/utils/text.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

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

test('computeOverlayGeometry grows a windowed card with its content, but not beyond the screen', () => {
    const screen = {x: 0, y: 32, width: 1280, height: 768};
    const heightFor = needed =>
        computeOverlayGeometry(screen, screen, 'windowed', {measureHeight: () => needed}).height;
    assertEqual(heightFor(300), 480);
    assertEqual(heightFor(560.4), 561);
    assertEqual(heightFor(5000), 744);
});

test('truncateText shortens long texts without breaking emoji', () => {
    assertEqual(truncateText('short', 10), 'short');
    assertEqual(truncateText('abcdefghij', 5), 'abcd…');
    assertEqual(truncateText('👋👋👋👋', 3), '👋👋…');
    assertEqual(truncateText(null, 3), '');
});

test('computeOverlayGeometry centers windowed/maximized cards inside workArea and fullscreens cleanly', () => {
    const mon = {x: 1920, y: 0, width: 1920, height: 1080};
    const workArea = {x: 1920, y: 32, width: 1920, height: 1048};

    const win = computeOverlayGeometry(mon, workArea, 'windowed');
    assertEqual(win.width, 820);
    assertEqual(win.height, 480);
    assert(win.y >= workArea.y, 'windowed card must stay below Top Bar');

    const max = computeOverlayGeometry(mon, workArea, 'maximized');
    assert(max.height < mon.height && max.y >= workArea.y, 'maximized card must respect workArea');

    const fs = computeOverlayGeometry(mon, workArea, 'fullscreen');
    assertEqual(fs.x, 1920);
    assertEqual(fs.width, 1920);
});

test('cards and banners keep their proportions on HiDPI displays', () => {
    const screen = {x: 0, y: 0, width: 1280, height: 800};
    const hidpi = {x: 0, y: 0, width: 2560, height: 1600};
    const double = rectangle => Object.fromEntries(Object.entries(rectangle).map(([key, value]) => [key, value * 2]));

    for (const mode of ['windowed', 'maximized', 'fullscreen']) {
        assertDeepEqual(computeOverlayGeometry(hidpi, hidpi, mode, {scale: 2}),
            double(computeOverlayGeometry(screen, screen, mode)), mode);
    }
    assertDeepEqual(computeBannerGeometry(hidpi, 2), double(computeBannerGeometry(screen)));
    assertDeepEqual(computeBannerGeometry(screen), {x: 340, y: 14, width: 600});
});

test('cards and banners never become wider than a small screen', () => {
    const narrow = {x: 0, y: 0, width: 400, height: 300};
    const card = computeOverlayGeometry(narrow, narrow, 'windowed', {measureHeight: () => 900});
    assert(card.width <= 400 && card.height <= 300 && card.x >= 0 && card.y >= 0);

    const banner = computeBannerGeometry({x: 0, y: 0, width: 320, height: 300});
    assertDeepEqual([banner.x, banner.width], [0, 320]);
});

test('shortcut hint names the keys, or explains the window when there are none', () => {
    assertEqual(formatAccelerator('<Super><Alt>c'), 'Super+Alt+C');
    assertEqual(formatAccelerator('<Primary>F9'), 'Ctrl+F9');
    assertEqual(formatAccelerator(''), '');

    const hint = formatShortcutHint({close: '<Super><Alt>c', mute: '<Super><Alt>m'});
    assert(hint.includes('Super+Alt+C') && hint.includes('Super+Alt+M'));
    assertEqual(formatShortcutHint({mute: 'F7'}).includes('close'), false);
    assert(formatShortcutHint({}).includes('Esc'));
});
