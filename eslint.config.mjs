// ESLint flat config.
// eslint-config-next v16 ships flat config arrays directly, so they are spread
// here rather than passed through @eslint/eslintrc's FlatCompat (which chokes on
// the circular plugin references inside those presets).
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

const config = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'out/**',
      'build/**',
      'dist/**',
      'coverage/**',
      '.data/**',
      '.vercel/**',
      'next-env.d.ts',
      'tsconfig.tsbuildinfo',
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      // Structured logging replaces console output in server code; scripts and
      // the worker are allowed to write to stdout.
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['warn', { prefer: 'type-imports' }],
      'react/no-unescaped-entities': 'off',
      // Captures are served from a private, authenticated API route and must not
      // go through the image optimizer (it would cache another user's evidence).
      '@next/next/no-img-element': 'off',
    },
  },
  {
    files: ['scripts/**/*.{ts,tsx}', 'workers/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    rules: { 'no-console': 'off' },
  },
  {
    // The structured logger is the sanctioned console consumer.
    files: ['src/lib/logger.ts'],
    rules: { 'no-console': 'off' },
  },
];

export default config;
