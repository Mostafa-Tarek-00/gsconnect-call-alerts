import {BackgroundSize, OverlayTheme} from '../lib/constants.js';
import {
    THEME_PRESETS,
    buildOverlayStyles,
    hexToRgba,
    isLightColor,
    matchPresetId,
    resolveBackgroundImageUri,
    sanitizeHexColor,
} from '../lib/helpers/themeHelper.js';
import {assert, assertEqual, test} from './harness.js';

test('sanitizeHexColor accepts valid hex and rejects malformed/injection strings', () => {
    assertEqual(sanitizeHexColor('#FF6B7C', '#000000'), '#ff6b7c');
    assertEqual(sanitizeHexColor('  #123456  ', '#000000'), '#123456');
    assertEqual(sanitizeHexColor('red; background-image: url(x)', '#18090c'), '#18090c');
    assertEqual(sanitizeHexColor('#123', '#18090c'), '#18090c');
    assertEqual(sanitizeHexColor(null, '#18090c'), '#18090c');
});

test('hexToRgba and isLightColor compute rgba and contrast accurately', () => {
    assertEqual(hexToRgba('#ffffff', 0.5), 'rgba(255, 255, 255, 0.5)');
    assertEqual(hexToRgba('#18090c', 2), 'rgba(24, 9, 12, 1)');
    assertEqual(isLightColor('#18090c'), false);
    assertEqual(isLightColor('#f5f5f5'), true);
    assertEqual(isLightColor('#ffe082'), true);
});

test('matchPresetId identifies presets and returns null for custom pairs', () => {
    const first = THEME_PRESETS[0];
    assertEqual(matchPresetId(first.bgColor, first.accentColor), first.id);
    assertEqual(matchPresetId('#112233', '#445566'), null);
});

test('resolveBackgroundImageUri encodes spaces and unicode paths safely', () => {
    const uri = resolveBackgroundImageUri('/tmp/My Wallpapers/خلفية 1.png', () => true);
    assert(uri !== null && uri.startsWith('file:///tmp/My%20Wallpapers/'));
    assert(!uri.includes(' '), 'URI must percent-encode spaces');

    assertEqual(resolveBackgroundImageUri('relative/path.png', () => true), null);
    assertEqual(resolveBackgroundImageUri('/tmp/missing.png', () => false), null);
    assertEqual(resolveBackgroundImageUri('', () => true), null);
});

test('buildOverlayStyles adapts text contrast on light colors and applies dim scrim for images', () => {
    const lightSolid = buildOverlayStyles({
        bgColor: '#f2f2f2',
        accentColor: '#1976d2',
        bgImage: '',
        dimOpacity: 55,
        bgSize: BackgroundSize.COVER,
    }, () => false);

    assertEqual(lightSolid.hasImage, false);
    assertEqual(lightSolid.lightSurface, true);
    assert(lightSolid.callerStyle.includes('#111111'));
    assertEqual(lightSolid.scrimStyle, 'background-color: transparent;');

    const withImage = buildOverlayStyles({
        bgColor: '#f2f2f2',
        accentColor: OverlayTheme.DEFAULT_ACCENT_COLOR,
        bgImage: '/tmp/bg photo.jpg',
        dimOpacity: 60,
        bgSize: BackgroundSize.CONTAIN,
    }, () => true);

    assertEqual(withImage.hasImage, true);
    assertEqual(withImage.lightSurface, false);
    assert(withImage.cardStyle.includes('file:///tmp/bg%20photo.jpg'));
    assert(withImage.cardStyle.includes('background-size: contain;'));
    assert(withImage.scrimStyle.includes('rgba(0, 0, 0, 0.60)'));
    assert(withImage.callerStyle.includes('#ffffff'));
});
