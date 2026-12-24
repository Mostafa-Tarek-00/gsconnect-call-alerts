import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {HistoryStorage} from '../lib/constants.js';
import {JsonHistoryFile} from '../lib/services/jsonHistoryFile.js';
import {fileReadUtf8, fileWriteUtf8} from '../lib/utils/gioAsync.js';
import {delay} from '../lib/utils/timers.js';
import {withTempDir} from './fakes.js';
import {assert, assertDeepEqual, assertEqual, test} from './harness.js';

/** Storage for a plain list of strings; `retention.limit` caps its length. */
function openList(filePath, {writeDelayMs = 0, ...overrides} = {}) {
    const trim = (entries, {limit = Infinity}) => entries.slice(0, limit);
    return new JsonHistoryFile({
        filePath,
        label: 'test',
        parse: JSON.parse,
        serialize: JSON.stringify,
        append: (entries, entry, retention) => trim([entry, ...entries], retention),
        remove: (entries, id) => entries.filter(entry => entry !== id),
        trim,
        writeDelayMs,
        ...overrides,
    });
}

/** Older kernels only update file times every few milliseconds. */
const TIMESTAMP_STEP_MS = 12;

const fileAt = path => Gio.File.new_for_path(path);

/** Changes the file at once, with a modification time that is certainly different. */
function writeFromOutside(path, entries) {
    const file = fileAt(path);
    file.replace_contents(new TextEncoder().encode(JSON.stringify(entries)), null, false,
        Gio.FileCreateFlags.NONE, null);
    file.set_attribute_uint64('time::modified', 1_800_000_000, Gio.FileQueryInfoFlags.NONE, null);
}

function modeOf(path) {
    const info = fileAt(path).query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
    return (info.get_attribute_uint32('unix::mode') & 0o777).toString(8);
}

function listNames(directory) {
    return [...fileAt(directory).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null)]
        .map(info => info.get_name())
        .sort();
}

test('JsonHistoryFile is private to the user', () => withTempDir(async directory => {
    const path = `${directory}/data/list.json`;
    const list = openList(path);
    await list.append('a');
    await list.append('b');
    assertEqual(modeOf(path), '600');
    assertEqual(modeOf(`${directory}/data`), '700');
}));

test('JsonHistoryFile keeps the changes of two writers', () => withTempDir(async directory => {
    const path = `${directory}/list.json`;
    const shell = openList(path);
    const preferences = openList(path);

    await shell.append('a');
    assertDeepEqual(await preferences.load(), ['a']);
    await delay(TIMESTAMP_STEP_MS);
    await shell.append('b');
    await preferences.remove('a');
    await delay(TIMESTAMP_STEP_MS);
    await shell.append('c');
    assertDeepEqual(await shell.load(), ['c', 'b']);
}));

test('JsonHistoryFile applies its change again if the file changes between reading and writing', () =>
    withTempDir(async directory => {
        const path = `${directory}/list.json`;
        let conflicts = 0;
        const list = openList(path, {
            serialize: entries => {
                if (conflicts++ === 0)
                    writeFromOutside(path, ['from elsewhere']);
                return JSON.stringify(entries);
            },
        });
        await fileWriteUtf8(fileAt(path), '["a"]');
        await list.append('b');
        assertDeepEqual(await openList(path).load(), ['b', 'from elsewhere']);
        assertEqual(conflicts, 2);
    }));

test('JsonHistoryFile does not bring back a file the user deleted', () => withTempDir(async directory => {
    const path = `${directory}/list.json`;
    const list = openList(path);
    await list.append('old');
    fileAt(path).delete(null);
    await list.append('new');
    assertDeepEqual(await openList(path).load(), ['new']);
}));

test('JsonHistoryFile sets a damaged file aside instead of overwriting it', () => withTempDir(async directory => {
    const path = `${directory}/list.json`;
    await fileWriteUtf8(fileAt(path), '["a", "b"');
    const list = openList(path);
    assertDeepEqual(await list.load(), []);
    assertDeepEqual(listNames(directory), ['list.json'], 'reading must not change anything');

    await list.append('c');
    assertDeepEqual(await list.load(), ['c']);
    const backup = listNames(directory).find(name => name.startsWith('list.json.corrupt-'));
    assert(backup, 'the damaged file must be kept');
    assertEqual(await fileReadUtf8(fileAt(`${directory}/${backup}`)), '["a", "b"');
}));

test('JsonHistoryFile never overwrites a file it may not read', () => withTempDir(async directory => {
    if (GLib.get_user_name() === 'root')
        return;
    const path = `${directory}/list.json`;
    const list = openList(path);
    await fileWriteUtf8(fileAt(path), '["precious"]');
    GLib.chmod(path, 0o000);

    let failed = false;
    await list.append('new').catch(() => {
        failed = true;
    });
    GLib.chmod(path, 0o600);
    assert(failed, 'the write must be rejected');
    assertEqual(await fileReadUtf8(fileAt(path)), '["precious"]');
}));

test('JsonHistoryFile collects entries and writes them together', () => withTempDir(async directory => {
    let writes = 0;
    const list = openList(`${directory}/list.json`, {
        writeDelayMs: 40,
        serialize: entries => {
            writes++;
            return JSON.stringify(entries);
        },
    });
    const saved = ['a', 'b', 'c'].map(entry => list.append(entry, {limit: 2}));
    assertDeepEqual(listNames(directory), []);
    await Promise.all(saved);
    assertEqual(writes, 1);
    assertDeepEqual(await list.load(), ['c', 'b']);
}));

test('JsonHistoryFile writes waiting entries when it is closed and leaves no timer', () => withTempDir(async directory => {
    const path = `${directory}/list.json`;
    const list = openList(path, {writeDelayMs: 60_000});
    const saved = list.append('a');
    list.close();
    await saved;
    await list.append('b');
    assertDeepEqual(await openList(path).load(), ['b', 'a']);
}));

test('JsonHistoryFile does not keep a large history in memory', () => withTempDir(async directory => {
    const path = `${directory}/list.json`;
    let reads = 0;
    const list = openList(path, {
        parse: text => {
            reads++;
            return JSON.parse(text);
        },
    });
    await list.append('a');
    await list.append('b');
    assertEqual(reads, 0, 'a small list is written from memory');

    await delay(TIMESTAMP_STEP_MS);
    const large = Array.from({length: HistoryStorage.MAX_CACHED_ENTRIES + 1}, (_unused, i) => `${i}`);
    await fileWriteUtf8(fileAt(path), JSON.stringify(large));
    await delay(TIMESTAMP_STEP_MS);
    await list.append('c');
    await list.append('d');
    assertEqual(reads, 2);
}));
