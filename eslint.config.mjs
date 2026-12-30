const correctnessRules = {
  'no-constant-binary-expression': 'error',
  'no-dupe-args': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-invalid-regexp': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-throw-literal': 'error',
  'no-prototype-builtins': 'error',
  'no-var': 'error',
  'valid-typeof': 'error'
};

export default [
  { files: ['vz-tv-remote.js'], rules: {
    ...correctnessRules,
    'no-undef': 'error',
    'no-unused-vars': ['error', {args: 'none'}]
  }, languageOptions: {
    ecmaVersion: 'latest', sourceType: 'module',
    globals: Object.fromEntries(['HTMLElement', 'document', 'window', 'navigator', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'customElements', 'Event', 'CustomEvent'].map(name => [name, 'readonly']))
  } },
  { files: ['tests/*.cjs'], languageOptions: {ecmaVersion: 'latest', sourceType: 'commonjs'}, rules: {
    ...correctnessRules,
    'no-throw-literal': 'off'
  } }
];
