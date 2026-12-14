import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'coverage/', 'plugin/**/*.ts'] },
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    rules: { 'no-undef': 'error', 'no-unused-vars': ['error', { caughtErrors: 'none' }] },
  },
  {
    files: ['src/dashboard/app.mjs'],
    languageOptions: { globals: { ...globals.browser } },
  },
];
