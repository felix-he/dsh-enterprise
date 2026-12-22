#!/usr/bin/env node
/**
 * @file 治理端控制台静态门禁（docs/design/governance-console/v3/标准/08-验收与门禁.md §15.A.1）
 * @desc 只实现 ESLint 管不到的 4 条：G02/G04/G06/G08（标准 §15.A.1 分工）。
 *       G01/G03/G05/G07 由 eslint.console.config.js 承担，不在本脚本重复实现，
 *       同一规则两套 AST 引擎各写一遍只会带来双维护与判定漂移。
 *       能用 AST 表达的用 TypeScript 编译器 API 判断，不做纯文本正则匹配
 *       （避免注释误报与引号/子路径漏报）。
 *       新增门禁的判据见标准 §15.A.1：写不出具体返工场景的规则不加。
 * @author TraeCode
 */
import ts from 'typescript';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const ROOT = resolve(opt('--root', 'packages/console-next'));
const ALLOWLIST_FILE = resolve(opt('--allowlist', join(ROOT, 'gate-allowlist.json')));

/** 从 root 向上找 pnpm-workspace.yaml，找不到就用 root。 */
function findRepoRoot(start) {
  let dir = start;
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}
const REPO_ROOT = resolve(opt('--repo-root', findRepoRoot(ROOT)));

const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', '.baseline', 'data']);

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

const allowlist = new Set(readJson(ALLOWLIST_FILE, { values: [] }).values ?? []);

const GATES = [
  { id: 'G02', name: '禁止内联色值（ts 与 tsx，含任意色类）' },
  { id: 'G04', name: '任意值（含任意字号）必须在 gate-allowlist.json 登记' },
  { id: 'G06', name: '禁止 tailwind/postcss 配置文件（全部形态）' },
  { id: 'G08', name: '禁止 Tailwind v3 写法' },
];

const hits = Object.fromEntries(GATES.map((g) => [g.id, []]));

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, out);
    } else {
      out.push(p);
    }
  }
  return out;
}

const rel = (f) => relative(REPO_ROOT, f).split(sep).join('/');
const inUi = (f) => rel(f).includes('/components/ui/');

/** G04 关心的工具类族；text-* 一并纳入，任意字号不再单列一条门禁。 */
const SIZED_UTILS = new Set([
  'text',
  'w',
  'h',
  'min-w',
  'max-w',
  'min-h',
  'max-h',
  'size',
  'p',
  'px',
  'py',
  'pt',
  'pb',
  'pl',
  'pr',
  'm',
  'mx',
  'my',
  'mt',
  'mb',
  'ml',
  'mr',
  'gap',
  'gap-x',
  'gap-y',
  'space-x',
  'space-y',
  'top',
  'left',
  'right',
  'bottom',
  'inset',
  'inset-x',
  'inset-y',
  'z',
  'leading',
  'tracking',
  'rounded',
  'basis',
  'grid-cols',
  'grid-rows',
  'grid-flow',
  'translate-x',
  'translate-y',
  'opacity',
  'shadow',
  'ring',
]);

/** 去掉白名单里已登记的字面量，再判颜色/字号（标准 §5.1 的 text-[hsl(…)] 不能被 G02 误伤）。 */
function stripAllowed(text) {
  let out = text;
  for (const value of allowlist) out = out.split(value).join('');
  return out;
}

const COLOR_RE = /\bhsl\s*\(|\brgb\s*\(|\brgba\s*\(|\bhsla\s*\(|(?<![\w&])#[0-9a-fA-F]{3,8}\b/;
const ARBITRARY_COLOR_RE =
  /\b(?:bg|border|text|from|via|to|ring|fill|stroke|shadow|outline|divide|accent|caret|decoration)-\[(?:#|rgb|hsl|color:)/;
const ARBITRARY_TOKEN_RE = /([a-z][a-z0-9-]*-\[[^\]\s]+\])/g;
const V3_RE = /\b(?:bg|text|ring|border|divide|placeholder|from|to|via)-opacity-\d/;

/** 取字符串类节点的值；返回 null 表示不是字符串。 */
function stringValue(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))
    return node.text;
  return null;
}

const sourceFiles = walk(join(ROOT, 'src')).filter((f) => /\.(ts|tsx)$/.test(f));

for (const file of sourceFiles) {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const add = (id, node, msg) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    hits[id].push(`${rel(file)}:${line + 1}: ${msg}`);
  };

  const visit = (node) => {
    // G02 / G04 / G08：字符串字面量（注释不是 AST 节点，天然不误报）
    const value = stringValue(node);
    if (value !== null) {
      const stripped = stripAllowed(value);
      if (COLOR_RE.test(stripped) || ARBITRARY_COLOR_RE.test(stripped)) {
        add('G02', node, `内联色值 ${value.trim().slice(0, 80)}`);
      }
      if (!inUi(file)) {
        for (const m of value.matchAll(ARBITRARY_TOKEN_RE)) {
          const token = m[1];
          const util = token.slice(0, token.indexOf('-['));
          if (!SIZED_UTILS.has(util)) continue;
          if (ARBITRARY_COLOR_RE.test(token)) continue; // 颜色已由 G02 报告，不重复计数
          if (allowlist.has(token)) continue;
          add('G04', node, `未登记任意值 ${token}`);
        }
      }
      if (V3_RE.test(stripped) || /\btheme\(/.test(stripped)) {
        add('G08', node, `Tailwind v3 写法 ${value.trim().slice(0, 60)}`);
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(sf);
}

// G06：tailwind/postcss 配置文件的全部形态 + @config 指回 JS 配置。
// 只扫 console 工程内：其他包正当引入 postcss 与本门禁无关
const CONFIG_RE = /^(tailwind|postcss)\.config\.([cm]?[jt]s|json)$/;
for (const f of walk(ROOT)) {
  const base = f.split(/[\\/]/).pop();
  if (CONFIG_RE.test(base)) hits.G06.push(`${rel(f)}: 存在 ${base}`);
}
const globalCss = join(ROOT, 'src/styles/globals.css');
const cssRaw = existsSync(globalCss) ? readFileSync(globalCss, 'utf8') : '';
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');
if (/@config\b/.test(css)) hits.G06.push('src/styles/globals.css: 使用 @config 指回 JS 配置');

// G08：CSS 侧的 v3 写法
if (/@tailwind\s+(base|components|utilities)\b/.test(css))
  hits.G08.push('globals.css: 使用 @tailwind base/components/utilities');
if (/\btheme\(/.test(css)) hits.G08.push('globals.css: 使用 theme()');

const results = GATES.map((g) => ({
  id: g.id,
  name: g.name,
  ok: hits[g.id].length === 0,
  hits: hits[g.id],
}));

if (args.includes('--json')) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id}  ${r.name}`);
    for (const h of r.hits.slice(0, 5)) console.log(`      ${h}`);
    if (r.hits.length > 5) console.log(`      … 另有 ${r.hits.length - 5} 条`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed  (root=${rel(ROOT) || '.'})`);
  if (failed) process.exitCode = 1;
}
