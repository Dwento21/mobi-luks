import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import react from 'eslint-plugin-react';

const unusedVars = ['warn', { varsIgnorePattern: '^(_|React$)', argsIgnorePattern: '^_', caughtErrors: 'none' }];

export default [
  { ignores: ['dist/**', 'node_modules/**', 'public/**', 'samples/**', 'storage/**', 'outputs/**', '.claude/**'] },
  js.configs.recommended,
  {
    // Клієнт (React)
    files: ['src/**/*.{js,jsx}', 'lib/**/*.{js,jsx}', 'components/**/*.{js,jsx}', 'hooks/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks, react },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react/jsx-uses-vars': 'error',
      'react/jsx-key': 'warn',
      'react/jsx-no-target-blank': 'warn',
      'no-unused-vars': unusedVars,
    },
  },
  {
    // Сервер, скрипти, конфіги (Node)
    files: ['server/**/*.js', 'scripts/**/*.{js,mjs}', 'tests/**/*.mjs', 'prisma/**/*.js', 'vite.config.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    rules: { 'no-unused-vars': unusedVars },
  },
];
