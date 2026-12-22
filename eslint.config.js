// @ts-check
import eslint from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import jsdoc from 'eslint-plugin-jsdoc';

export default tseslint.config(
  // data/ = DATA_DIR 运行数据（发行物存储 / feed / dogfood 会话物化 home / 副本）——非源码，
  // 误扫误写都会破坏契约内容；实际落位 packages/server/data，须 ** 前缀才命中
  // docs/ = 设计文档与原型资产（HTML 原型自带 app.js），设计交付物不按产品源码规训
  // 两个面板的 lib/client.js 由 build.mjs 写出，不入库；本机构建后也不参与 lint
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/data/**',
      'docs/**',
      'packages/enterprise-plugins/kb-panel/lib/client.js',
      'packages/enterprise-plugins/market-panel/lib/client.js',
      'packages/enterprise-plugins/enterprise-account/lib/client.js',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.mjs', 'eslint.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    // 企业插件 client 半：浏览器侧自注册脚本（ModuleLoader 契约）
    files: ['packages/enterprise-plugins/**/lib/client.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    // 企业插件 client 半源码（esbuild 入口）：与产物同浏览器全局
    files: ['packages/enterprise-plugins/**/src/**/*.{js,jsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    // 注释规范 docs/code-style/comment-standard.md §五：JSDoc 描述与 @param/@returns 说明必须完整
    files: ['packages/*/src/**/*.{js,ts,tsx}', 'packages/enterprise-plugins/*/lib/**/*.js'],
    ignores: [
      // vendored 字节等同守卫文件：外部拷贝形态，函数级注释不随之规训
      'packages/enterprise-plugins/extension-market/lib/extension-pack.js',
      'packages/enterprise-plugins/extension-market/lib/define-tool.js',
      'packages/enterprise-plugins/enterprise-publish/lib/define-tool.js',
      'packages/enterprise-plugins/kb-tools/lib/define-tool.js',
    ],
    plugins: { jsdoc },
    rules: {
      'jsdoc/require-description': 'warn',
      'jsdoc/require-param-description': 'warn',
      'jsdoc/require-returns-description': 'warn',
    },
  },
  {
    // TS 文件：类型归签名，JSDoc 标签禁止重复写类型
    files: ['**/*.ts', '**/*.tsx'],
    plugins: { jsdoc },
    rules: { 'jsdoc/no-types': 'error' },
  },
);
