// enterprise-account client 半构建：esbuild 打包 src/client.js → 宿主 ModuleLoader 工厂包装 → lib/client.js。
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(scriptDir, '..');
const repoRoot = join(pluginDir, '..', '..', '..');

function loadId(dir) {
  const name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;
  const expected = `@local/${basename(dir)}`;
  if (name !== expected) throw new Error(`package.json name 必须是 ${expected}，当前是 ${name}`);
  return name;
}

const requireBuildDep = createRequire(join(repoRoot, '.kb-build-deps', 'package.json'));
const esbuild = requireBuildDep('esbuild');

const result = await esbuild.build({
  entryPoints: [join(pluginDir, 'src', 'client.js')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  charset: 'utf8',
  external: ['react'],
  write: false,
  logLevel: 'info',
});

const code = result.outputFiles[0].text;
if (!code) throw new Error('esbuild 产物为空');
if (/[A-Za-z]:[\\]/.test(code) || code.includes(repoRoot)) {
  throw new Error('产物含本地磁盘绝对路径，中止写出');
}

const wrapped = [
  '/* eslint-disable */',
  '// 企业账号身份插件 · client 半（构建产物，勿手改；构建脚本 scripts/build.mjs）',
  '// 视觉对齐官方账号入口与公共 Menu 浮层（仅用 --dsw-alias-* / --dsw-specific-menu）。',
  'window.__ModuleLoader__.load({',
  `  id: '${loadId(pluginDir)}',`,
  '  factory: function (require) {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  code,
  '    Object.defineProperty(module.exports, Symbol.toStringTag, { value: "Module" });',
  '    return module.exports;',
  '  },',
  '});',
  '',
].join('\n');

const outDir = join(pluginDir, 'lib');
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, 'client.js');
writeFileSync(outFile, wrapped);

const kb = wrapped.length / 1024;
console.log(`enterprise-account client 构建完成: ${outFile} (${kb.toFixed(1)} KB)`);
