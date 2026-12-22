// kb-panel client 半构建：esbuild 打包 src/client.jsx → 宿主 ModuleLoader 工厂包装 → lib/client.js。
// 关键原理：esbuild cjs 产物内的 require("react") 命中工厂的 require 形参（宿主 ModuleLoader 注入），无需转换；
// src/client.jsx 的 export { apply, inject } 由 esbuild 挂到 module.exports 上，工厂最终 return module.exports。
// 构建依赖装在仓库根 .kb-build-deps/（不得放 enterprise-plugins 下：builder 会把该目录下每个含 package.json
// 的子目录整包复制进发行物）。
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(scriptDir, '..');
const repoRoot = join(pluginDir, '..', '..', '..');

/** package.json name 即 load id，必须是 @local/<目录名> */
function loadId(dir) {
  const name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;
  const expected = `@local/${basename(dir)}`;
  if (name !== expected) throw new Error(`package.json name 必须是 ${expected}，当前是 ${name}`);
  return name;
}

// 解析 esbuild：指向仓库根 .kb-build-deps/node_modules
const requireBuildDep = createRequire(join(repoRoot, '.kb-build-deps', 'package.json'));
const esbuild = requireBuildDep('esbuild');

const sharedKb = join(repoRoot, 'packages', 'shared', 'src', 'kb');

const result = await esbuild.build({
  entryPoints: [join(pluginDir, 'src', 'client.jsx')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  jsx: 'automatic',
  // 字典经 JSON import 内联：charset utf8 保持中文原文形态（对齐官方宿主 client 产物与
  // market-panel 先例），非 ASCII 不转义为 \uXXXX——产物可读性与中文样例断言均按原文
  charset: 'utf8',
  external: ['react', 'react/jsx-runtime'],
  // workspace 包 exports 不经 .kb-build-deps 解析；别名指向 shared 源码由 esbuild 打入 bundle
  alias: {
    '@dsh-enterprise/shared/kb/wikilink': join(sharedKb, 'wikilink.ts'),
    '@dsh-enterprise/shared/kb/backlinks': join(sharedKb, 'backlinks.ts'),
  },
  // react-markdown 等构建依赖装在仓库根 .kb-build-deps/node_modules（kb-panel 自身未安装）
  nodePaths: [join(repoRoot, '.kb-build-deps', 'node_modules')],
  write: false,
  logLevel: 'info',
});

const code = result.outputFiles[0].text;
if (!code) throw new Error('esbuild 产物为空');
// 红线：不得内嵌本地磁盘绝对路径（盘符+反斜杠形态，或仓库根路径原文；https:// 等 URL 不受影响）
if (/[A-Za-z]:[\\]/.test(code) || code.includes(repoRoot)) {
  throw new Error('产物含本地磁盘绝对路径，中止写出');
}

// 宿主 ModuleLoader 工厂模板（与 ui-brand/lib/client.js 同构；React 等 external 由工厂 require 形参供给）。
// 首行 /* eslint-disable */：本文件是 esbuild 生成产物（含第三方依赖代码），不参与源码 lint；
// ui-brand/lib/client.js 为手写产物所以仍受 lint，本产物只许由 build.mjs 再生成。
const wrapped = [
  '/* eslint-disable */',
  '// 企业知识库面板插件 · client 半（构建产物，勿手改；构建脚本 scripts/build.mjs）',
  '// 宿主注入 @deepseek-ai/dsh-client-ui-renderer / ui-sidebar / connection，工厂 require 形参解析 react。',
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
console.log(`kb-panel client 构建完成: ${outFile} (${kb.toFixed(1)} KB)`);
