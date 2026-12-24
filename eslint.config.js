import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'dist-native', 'dist-e2e', 'coverage', 'test-results', 'android', 'ios']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    // await を忘れた検査は、失敗しても成功と表示される
    files: ['tests/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { project: './tsconfig.test.json', tsconfigRootDir: import.meta.dirname },
    },
    rules: { '@typescript-eslint/no-floating-promises': 'error' },
  },
  {
    // 飛ばしたテストは、結果の表示だけでは気づけない
    files: ['tests/**/*.{ts,tsx}', 'server/tests/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: [
          'CallExpression[callee.property.name=/^(skip|todo|fixme)$/]:matches([arguments.length=0], [arguments.0.type=/Literal$/], [arguments.1.type=/Function/])',
          'CallExpression[callee.object.name=/^(test|it|describe)$/][callee.property.name=/^(fail|fails)$/]:matches([arguments.length=0], [arguments.0.type=/Literal$/])',
          'CallExpression[callee.property.name=/^(skipIf|runIf)$/][arguments.0.type="Literal"]',
          'MemberExpression[object.property.name="skip"]',
          'Property[key.name=/^(skip|todo|fails)$/][value.type=/Literal$/]',
        ].join(', '),
        message: 'テストを飛ばしたまま残さない。環境によって飛ばすときは、test.skip(条件, 理由) か { skip: 条件 && 理由 } にする',
      }],
    },
  },
])
