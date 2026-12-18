import GLib from 'gi://GLib';

/**
 * Minimal zero-dependency async test runner for plain `gjs -m`.
 */

const suite = [];

export function test(name, fn) {
    suite.push({name, fn});
}

export function assert(condition, message = 'Assertion failed') {
    if (!condition)
        throw new Error(message);
}

export function assertEqual(actual, expected, message = '') {
    if (!Object.is(actual, expected)) {
        const prefix = message ? `${message}: ` : '';
        throw new Error(`${prefix}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

export function assertDeepEqual(actual, expected, message = '') {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) {
        const prefix = message ? `${message}: ` : '';
        throw new Error(`${prefix}expected ${b}, got ${a}`);
    }
}

export function runAll() {
    const loop = new GLib.MainLoop(null, false);
    let failed = 0;

    (async () => {
        for (const {name, fn} of suite) {
            try {
                await fn();
                print(`  PASS  ${name}`);
            } catch (error) {
                failed++;
                printerr(`  FAIL  ${name}\n        ${error.message}`);
                if (error.stack)
                    printerr(error.stack);
            }
        }
        print(`\nSummary: ${suite.length - failed}/${suite.length} passed.`);
        loop.quit();
    })();

    loop.run();
    if (failed > 0)
        imports.system.exit(1);
}
