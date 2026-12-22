// @ts-check
/**
 * @file 治理端控制台 ESLint 规则（研发标准 §15.A.1，标准/08-验收与门禁.md）
 * @desc 独立配置，不并入根 eslint.config.js；作用域只有新建的 packages/console-next/src。
 *       由 `pnpm lint:console` 与 `scripts/check-eslint-selectors.mjs` 消费。
 * @author TraeCode
 */
import tseslint from 'typescript-eslint';

/** 业务代码规则：导入前缀、动态导入、内联样式、HTML 注入。role 分支改为人工评审（§15.A.3）。 */
export const businessRules = {
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        { group: ['antd', 'antd/*'], message: 'ADR-011：控制台禁止 antd。' },
        {
          group: ['@radix-ui/*', 'radix-ui', 'radix-ui/*'],
          message: '只经 components/ui 使用 Radix。',
        },
      ],
    },
  ],
  'no-restricted-syntax': [
    'error',
    {
      selector: 'ImportExpression > Literal.source[value=/^antd(\\/|$)/]',
      message: '动态 import antd 同样禁止。',
    },
    {
      selector: 'ImportExpression > Literal.source[value=/^@radix-ui\\//]',
      message: '动态 import Radix 同样禁止。',
    },
    {
      selector: 'ImportExpression > Literal.source[value=/^radix-ui(\\/|$)/]',
      message: '动态 import Radix 同样禁止。',
    },
    {
      selector:
        "JSXAttribute[name.name='style'] > JSXExpressionContainer > ObjectExpression > Property > :matches(Literal, TemplateLiteral[expressions.length=0])",
      message: 'style 只允许变量或含变量的表达式。',
    },
    { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: '禁止注入 HTML。' },
    {
      selector:
        "AssignmentExpression > MemberExpression.left > Identifier.property[name='innerHTML']",
      message: '禁止 innerHTML 赋值。',
    },
  ],
};

/** shadcn 原语目录：允许 Radix（原语本身依赖它），仍禁 antd 与 HTML 注入。 */
export const uiRules = {
  'no-restricted-imports': [
    'error',
    {
      patterns: [{ group: ['antd', 'antd/*'], message: 'ADR-011：控制台禁止 antd。' }],
    },
  ],
  'no-restricted-syntax': [
    'error',
    { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: '禁止注入 HTML。' },
  ],
};

export const languageOptions = {
  parser: tseslint.parser,
  parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
};

/**
 * 同一源码也受根 eslint.config.js（typescript-eslint recommended）检查：注册插件但不启用其规则，
 * 只为让根配置所需的 eslint-disable 指令在本配置下可解析
 */
const plugins = { '@typescript-eslint': tseslint.plugin };

export default [
  {
    // 指令针对的是根配置的规则，在本配置下必然「未使用」；指令是否多余由根配置判定
    linterOptions: { reportUnusedDisableDirectives: 'off' },
  },
  {
    files: ['packages/console-next/src/**/*.{ts,tsx}'],
    ignores: ['packages/console-next/src/components/ui/**'],
    languageOptions,
    plugins,
    rules: businessRules,
  },
  {
    files: ['packages/console-next/src/components/ui/**/*.{ts,tsx}'],
    languageOptions,
    plugins,
    rules: uiRules,
  },
];
