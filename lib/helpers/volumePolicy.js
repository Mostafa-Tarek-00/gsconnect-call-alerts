import {RouteKind, Volume} from '../constants.js';
import {clamp} from '../utils/math.js';

/**
 * The single place that decides how loud a ring may be.
 *
 * Rules:
 *  - Laptop speakers may exceed 100% only when the user opted in (max 200%).
 *  - Wired headphones, Bluetooth, USB and the default output are always capped at 100%.
 */

/** @returns {number} the highest percentage allowed for this kind of route */
export function maxVolumeFor(kind, allowBoost) {
    return kind === RouteKind.SPEAKER && allowBoost ? Volume.MAX_BOOST : Volume.MAX_STANDARD;
}

/** Upper bound of the speaker volume control (slider, spin button). */
export function maxSpeakerVolume(allowBoost) {
    return maxVolumeFor(RouteKind.SPEAKER, allowBoost);
}

/**
 * @param {string} kind - a {@link RouteKind}
 * @param {{speakerVolume: number, externalVolume: number, allowBoost: boolean}} config
 * @returns {number} the volume to apply, already capped
 */
export function effectiveVolume(kind, {speakerVolume, externalVolume, allowBoost}) {
    const requested = kind === RouteKind.SPEAKER ? speakerVolume : externalVolume;
    return clamp(requested, Volume.MIN, maxVolumeFor(kind, allowBoost));
}
