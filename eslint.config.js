import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // references/ = archivio (*.archived.jsx) non importato da nessun file: fuori dal lint
  globalIgnores(['dist', 'references/**']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  // File eseguiti da Node (non dal browser): globali Node al posto di quelli browser.
  // supabase/functions/** (Deno) e' escluso di proposito.
  {
    files: [
      'api/**/*.{js,mjs}',
      'scripts/**/*.{js,mjs}',
      'tests/**/*.{js,mjs}',
      'ai-ops/**/*.{js,mjs}',
      '*.config.{js,mjs}',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  // Regex di sanificazione con caratteri di controllo: intenzionale (api/ non si tocca).
  {
    files: ['api/kitchen-sumup-webhook.js'],
    rules: { 'no-control-regex': 'off' },
  },
  // Test storico di una migration gia' applicata (supabase/migrations/ non si tocca).
  {
    files: ['supabase/migrations/20260830101227_kitchen_payment_failed_retry_promotion_v1.test.js'],
    rules: { 'no-useless-escape': 'off' },
  },
])
