import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// 只检查本项目源码；public/native 是第三方交付资源，dist/artifacts 是构建产物。
export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      '.pnpm-store/**',
      'dist/**',
      'artifacts/**',
      'public/**',
      'native/**',
      // 日历随包携带的上游压缩历法库；插件适配代码仍正常检查。
      'plugins/calendar/assets/tyme.js',
      // 便签编辑器同样由上游构建交付，不对压缩产物执行源码规则。
      'plugins/notes/assets/editor.js',
      '.superpowers/**',
      'tests/fixtures/**',
      '*.crx',
      'CHANGELOG.md',
      'pnpm-lock.yaml',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  {
    // 兼容既有测试与生成器写法，避免为了接入 lint 改动无关业务逻辑。
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      'no-control-regex': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['**/*.{ts,tsx,vue}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node, __XTAB_BUILD__: 'readonly' },
      parserOptions: {
        // .vue 文件由 vue-eslint-parser 解析，内部 script 交给 TS 解析器。
        parser: tseslint.parser,
        ecmaVersion: 'latest',
        sourceType: 'module',
        extraFileExtensions: ['.vue'],
      },
    },
    rules: {
      // 现有源码保留宽松类型写法，只让 ESLint 负责明显错误，格式交给 Prettier。
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-unused-expressions': 'off',
      'vue/multi-word-component-names': 'off',
      'vue/no-unused-vars': 'warn',
      'no-unused-vars': 'off',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node }, sourceType: 'module' },
  },
  prettier,
)
