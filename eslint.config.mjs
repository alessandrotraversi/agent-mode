// Lint do Balcão (G2). Vale para api/ e web/ inteiras: código, testes, seed e configs.
// Sem supressões: o gate falha se aparecer eslint-disable em api/src ou web/src.
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'],
  },
  {
    files: ['api/**/*.{ts,mts,cts,js,mjs,cjs}', 'web/**/*.{ts,tsx,mts,js,mjs,jsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      noInlineConfig: true,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'all', ignoreRestSiblings: false }],
      'no-console': 'off',
    },
  },
  {
    files: ['api/**/*.{ts,mts,cts,js,mjs,cjs}', 'web/vite.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['web/src/**/*.{ts,tsx,js,jsx}'],
    languageOptions: { globals: globals.browser },
  },
)
