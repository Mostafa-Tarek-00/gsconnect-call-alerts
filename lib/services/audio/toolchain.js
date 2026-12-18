import {PlayerKind, ToolchainIssue} from '../../constants.js';
import {locateBinary} from '../../utils/binaryLocator.js';

/**
 * Describes which audio tools are installed.
 *
 * @typedef {object} Toolchain
 * @property {string|null} pactl
 * @property {{kind: string, path: string}|null} player preferred ringtone player
 * @property {string|null} pwPlay
 * @property {string|null} paplay
 * @property {string[]} issues   {@link ToolchainIssue} values, empty when fully functional
 */

/** @returns {Readonly<Toolchain>} */
export function detectToolchain() {
    const pactl = locateBinary('pactl');
    const pwPlay = locateBinary('pw-play');
    const paplay = locateBinary('paplay');

    const player = pickPlayer(pwPlay, paplay);
    const issues = [
        ...(pactl ? [] : [ToolchainIssue.PACTL_MISSING]),
        ...(player ? [] : [ToolchainIssue.PLAYER_MISSING]),
    ];
    return Object.freeze({pactl, pwPlay, paplay, player, issues});
}

/** PipeWire's native player is preferred; paplay (PulseAudio protocol) is the fallback. */
function pickPlayer(pwPlay, paplay) {
    if (pwPlay)
        return {kind: PlayerKind.PW_PLAY, path: pwPlay};
    if (paplay)
        return {kind: PlayerKind.PAPLAY, path: paplay};
    return null;
}
