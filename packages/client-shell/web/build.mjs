/**
 * @file 启动器前端构建脚本
 * @desc esbuild API bundle（entry：web/src/main.tsx；JSX automatic + preact）→ 单文件
 *   web/dist/index.html：JS/CSS 全内联、无任何外部 src/href 引用（R2 契约）——宿主
 *   SetVirtualHostNameToFolder 单页加载，打包链可整体内嵌 SEA assets。
 *   gui.ts 协议类型仅经 import type 消费：esbuild 解析期即擦除，Node 内置模块与
 *   ps-script 不会进 bundle。产物保留可读性（不 minify）——M1 真机排障走查用。
 * @author felix-he
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = dirname(fileURLToPath(import.meta.url));
const DIST_DIR = join(WEB_ROOT, 'dist');
const ENTRY = join(WEB_ROOT, 'src', 'main.tsx');

async function main() {
  const result = await build({
    entryPoints: [ENTRY],
    bundle: true,
    write: false, // 产物经 HTML 模板内联后一次写出
    format: 'iife',
    platform: 'browser',
    target: 'es2022', // WebView2 Evergreen Chromium
    charset: 'utf8',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    loader: { '.ts': 'ts', '.tsx': 'tsx', '.css': 'css' },
    outdir: DIST_DIR, // write:false 下仅决定 outputFiles 命名
  });

  const jsFile = result.outputFiles.find((f) => f.path.endsWith('.js'));
  const cssFile = result.outputFiles.find((f) => f.path.endsWith('.css'));
  if (!jsFile || !cssFile) {
    throw new Error(`构建产物不完整：js=${Boolean(jsFile)} css=${Boolean(cssFile)}`);
  }

  // 内联防截断：JS 字面量 "</script" 会提前终结标签；转义 \/ 后 JS 语义等价（该序列仅出现在字符串/正则内）
  const js = jsFile.text.replace(/<\/script/gi, '<\\/script');
  const css = cssFile.text;

  // 单文件模板：JS/CSS 全内联，零外部引用（字符串数组拼接——防产物内反引号/${} 破坏模板字面量）
  const html = [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>智能体工作台企业版</title>',
    '<style>',
    css,
    '</style>',
    '</head>',
    '<body>',
    '<script>',
    js,
    '</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');

  // 结构自检：模板演化不得引入外链（R2 全内联契约）
  if (
    /<link[\s>]/i.test(html) ||
    /<script[^>]*\ssrc\s*=/i.test(html) ||
    /<img[^>]*\ssrc\s*=/i.test(html)
  ) {
    throw new Error('单文件自检失败：检测到外部引用（src/link），违背 R2 全内联契约');
  }

  mkdirSync(DIST_DIR, { recursive: true });
  const out = join(DIST_DIR, 'index.html');
  writeFileSync(out, html);
  console.log(`build:web 完成 → ${out}（${html.length} 字节，JS/CSS 全内联单文件）`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
