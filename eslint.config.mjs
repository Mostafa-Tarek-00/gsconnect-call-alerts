/**
 * Finds mistakes that a syntax check cannot see, above all undefined names.
 * Uses only rules that are built into ESLint, so nothing has to be installed
 * besides ESLint itself.
 */

const GJS_GLOBALS = Object.fromEntries([
    'ARGV', 'console', 'imports', 'log', 'logError', 'pkg', 'print', 'printerr',
    'TextDecoder', 'TextEncoder',
].map(name => [name, 'readonly']));

const RULES = {
    'constructor-super': 'error',
    'eqeqeq': 'error',
    'no-const-assign': 'error',
    'no-dupe-args': 'error',
    'no-dupe-class-members': 'error',
    'no-dupe-else-if': 'error',
    'no-dupe-keys': 'error',
    'no-duplicate-case': 'error',
    'no-eval': 'error',
    'no-fallthrough': 'error',
    'no-implied-eval': 'error',
    'no-new-func': 'error',
    'no-redeclare': 'error',
    'no-self-assign': 'error',
    'no-shadow': 'error',
    'no-this-before-super': 'error',
    'no-undef': 'error',
    'no-unreachable': 'error',
    'no-unsafe-finally': 'error',
    'no-unused-private-class-members': 'error',
    'no-unused-vars': ['error', {argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_'}],
    'no-use-before-define': ['error', {functions: false, classes: false, variables: false}],
    'no-var': 'error',
    'prefer-const': 'error',
    'valid-typeof': 'error',
};

export default [
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: GJS_GLOBALS,
        },
        rules: RULES,
    },
    {
        // Only the Shell process has `global`.
        files: ['extension.js', 'lib/components/**', 'lib/core/**', 'lib/services/**'],
        languageOptions: {globals: {global: 'readonly'}},
    },
];
