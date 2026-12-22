#!/usr/bin/env node
/**
 * @file ESLint 选择器自检（手动执行，不接 CI、不在 gates:console 内）
 * @desc 用途：改 eslint.console.config.js 的规则后自检。把 scripts/gate-selectors.fixture.txt
 *       复制为临时 .tsx，用同一份业务规则实跑 ESLint，逐条比对期望告警；
 *       选择器被改坏、或规则被删，本命令立即失败。
 * @author TraeCode
 */
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { businessRules } from '../eslint.console.config.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(here);
const fixture = readFileSync(join(here, 'gate-selectors.fixture.txt'), 'utf8');
const expected = [
  'ADR-011：控制台禁止 antd。',
  'ADR-011：控制台禁止 antd。',
  '只经 components/ui 使用 Radix。',
  '只经 components/ui 使用 Radix。',
  '动态 import antd 同样禁止。',
  '动态 import Radix 同样禁止。',
  '动态 import Radix 同样禁止。',
  'style 只允许变量或含变量的表达式。',
  '禁止注入 HTML。',
  '禁止 innerHTML 赋值。',
];

const tmp = join(here, '.tmp-gate-selectors.tsx');
writeFileSync(tmp, fixture);

try {
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: join(repoRoot, 'eslint.console.config.js'),
    overrideConfig: [
      {
        files: ['scripts/.tmp-gate-selectors.tsx'],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            ecmaFeatures: { jsx: true },
          },
        },
        rules: businessRules,
      },
    ],
  });
  const [result] = await eslint.lintFiles([tmp]);
  const actual = (result?.messages ?? []).map((m) => m.message);
  // no-restricted-imports 会把 message 拼在 "'x' import is restricted…" 之后，故用包含匹配
  const unmatched = [...actual];
  const missing = [];
  for (const want of expected) {
    const i = unmatched.findIndex((m) => m.includes(want));
    if (i >= 0) unmatched.splice(i, 1);
    else missing.push(want);
  }

  if (missing.length || unmatched.length) {
    console.error('FAIL  选择器回归：实际告警与期望不一致');
    console.error('  缺少：', missing);
    console.error('  多出：', unmatched);
    process.exitCode = 1;
  } else {
    console.log(`PASS  选择器回归：${expected.length}/${expected.length} 条期望告警全部命中`);
  }
} finally {
  try {
    unlinkSync(tmp);
  } catch {
    // 临时文件已被清理，忽略
  }
}
