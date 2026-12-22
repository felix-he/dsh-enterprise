#!/usr/bin/env node
/**
 * @file 控制台门禁总入口：ESLint 段 + 脚本段（研发标准 §15.A.0）
 * @desc 两段各自独立执行，任一段失败则整体失败；输出用分隔标题区分来源。
 * @author TraeCode
 */
import { spawnSync } from 'node:child_process';

// pnpm 在 Windows 是 .cmd，必须经 shell；整条命令单字符串传入，避免 args+shell 的 DEP0190
const run = (title, command, { args = [], shell = false } = {}) => {
  console.log(`\n===== ${title} =====`);
  const r = spawnSync(command, args, { stdio: 'inherit', shell });
  return r.status ?? 1;
};

const eslintStatus = run('第一段：ESLint（eslint.console.config.js）', 'pnpm run lint:console', {
  shell: true,
});
const scriptStatus = run('第二段：脚本（check-console-gates.mjs）', process.execPath, {
  args: ['scripts/check-console-gates.mjs'],
});

console.log(`\n===== 汇总 =====`);
console.log(`第一段 ESLint：${eslintStatus === 0 ? 'PASS' : 'FAIL'}`);
console.log(`第二段 脚本：  ${scriptStatus === 0 ? 'PASS' : 'FAIL'}`);
process.exitCode = eslintStatus === 0 && scriptStatus === 0 ? 0 : 1;
