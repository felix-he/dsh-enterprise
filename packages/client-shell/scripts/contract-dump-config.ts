// 官方 CLI dump-config 契约测试（dump 输出稳定性基线粒度）
// 断言：桌面内置 CLI `--profile web --dump-config` 的输出与入库基线规范化后零差异——
// 企业 home 物化（sync）不得引起 profile 契约漂移；官方版本演进由「按 desktopVersion 分基线」承担。
// 基线按 runtime.json 的 desktopVersion 自动选择；新版本无基线 → FAIL 提示人工采集。
// 规范化：行尾 CRLF→LF（git autocrlf 稳健）+ 防御性抹平绝对路径/随机 ID/时间戳；
// 版本字段白名单显式声明放行预期漂移；差异报告含「分节#条目」语义路径与行号。
// 隔离环境（无真实安装）→ SKIP 放行（verify 不卡真实机器前提）。用法：pnpm contract:dump-config
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME_DIR, SHELL_DIR } from '../src/config.js';

// 版本字段白名单：预期随官方版次漂移的键（须两侧值均为版本号形态才放行，其余仍全量断言）
const VERSION_KEYS = new Set(['version', 'serviceVersion', 'appVersion', 'cliVersion']);
const MAX_REPORT = 20; // 差异明细上限，超出折叠为计数

interface ShellConfig {
  serverUrl: string;
  desktopExePath: string;
  desktopRuntimeJson: string;
}

// —— 前置：真实安装齐备，否则 SKIP（同 contract-desktop-update.ts 语义）——
if (process.platform !== 'win32') {
  console.log('SKIP  非 Windows 平台（本契约当前仅覆盖 Windows 桌面安装）');
  process.exit(0);
}
const configPath = join(SHELL_DIR, 'config.json');
if (!existsSync(configPath)) {
  console.log(`SKIP  壳配置不存在（${configPath}），无真实安装可测`);
  process.exit(0);
}
let cfg: ShellConfig;
try {
  cfg = JSON.parse(readFileSync(configPath, 'utf8')) as ShellConfig;
} catch {
  console.log(`SKIP  壳配置不可解析（${configPath}）`);
  process.exit(0);
}
if (!cfg.desktopExePath || !cfg.desktopRuntimeJson || !cfg.serverUrl) {
  console.log('SKIP  壳配置缺少 desktopExePath / desktopRuntimeJson / serverUrl');
  process.exit(0);
}

// —— 版本锚：runtime.json 的 desktopVersion 决定基线选择 ——
if (!existsSync(cfg.desktopRuntimeJson)) {
  console.log(`FAIL  runtime.json 不存在（${cfg.desktopRuntimeJson}）——安装损坏或配置漂移`);
  process.exit(1);
}
let desktopVersion: string;
try {
  desktopVersion = (
    JSON.parse(readFileSync(cfg.desktopRuntimeJson, 'utf8')) as { desktopVersion: string }
  ).desktopVersion;
} catch {
  console.log(`FAIL  runtime.json 不可解析或缺 desktopVersion（${cfg.desktopRuntimeJson}）`);
  process.exit(1);
}

// dump 入口：桌面内置 CLI；in-place 升级后仍是 resources/runtime/cli/bin/dsh.cmd
const cliPath = join(dirname(cfg.desktopExePath), 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd');
if (!existsSync(cliPath)) {
  console.log(`FAIL  dump 入口缺失（${cliPath}）——官方安装结构漂移，须更新脚本定位`);
  process.exit(1);
}

const baselinePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'contract-baselines',
  `dump-config-web.${desktopVersion}.yml`,
);
if (!existsSync(baselinePath)) {
  console.log(
    `FAIL  基线缺失：dump-config-web.${desktopVersion}.yml\n` +
      '     新桌面版本须先采集基线入库：用桌面内置 CLI 执行 dsh --profile web --dump-config',
  );
  process.exit(1);
}

// —— 规范化：行尾归一 + 防御性抹平（升级版次间稳定的字段仍全量断言）——
function normalize(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[A-Za-z]:\\[^\s'"]*/g, '<WIN-PATH>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<UUID>')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?/g, '<TS>');
}

// —— 结构解析：行流 → 条目（分节注释 + `- id:` 起始，缩进体现嵌套深度）——
interface Entry {
  key: string; // section + 缩进深度 + id（对齐用）
  label: string; // 语义路径（报告用）
  lines: string[];
}
function parseEntries(text: string): Entry[] {
  const entries: Entry[] = [];
  let section = '(head)';
  let cur: Entry | null = null;
  for (const line of text.split('\n')) {
    const sec = /^# == (.+)$/.exec(line);
    if (sec) {
      section = (sec[1] ?? '').trim();
      cur = null;
      continue;
    }
    const idm = /^(\s*)- id:\s*(.+)$/.exec(line);
    if (idm) {
      const depth = '>'.repeat(Math.max(1, Math.floor((idm[1] ?? '').length / 2)));
      const id = (idm[2] ?? '').trim();
      cur = {
        key: `${section}\u0000${depth}${id}`,
        label: `${section} ${depth}${id}`,
        lines: [line],
      };
      entries.push(cur);
      continue;
    }
    if (cur) cur.lines.push(line);
    else if (line.trim())
      entries.push({
        key: `${section}\u0000(preamble)`,
        label: `${section} (preamble)`,
        lines: [line],
      });
  }
  return entries.filter((e) => e.lines.some((l) => l.trim()));
}

// 版本白名单判定：行呈 key: value 形态、key 在白名单、两侧值均为版本号字面量
const KV = /^(\s*)([\w.$-]+):\s*(.*)$/;
const isVersionLiteral = (v: string) => /^\d+\.\d+[^\s]*$/.test(v.replace(/^['"]|['"]$/g, ''));
function whitelisted(a: string, b: string): boolean {
  const ma = KV.exec(a);
  const mb = KV.exec(b);
  if (!ma || !mb) return false;
  const keyA = ma[2] ?? '';
  return (
    keyA === (mb[2] ?? '') &&
    VERSION_KEYS.has(keyA) &&
    isVersionLiteral(ma[3] ?? '') &&
    isVersionLiteral(mb[3] ?? '')
  );
}

// —— 执行 dump（DSH_HOME 指企业 home，与基线采集时一致）——
const run = spawnSync(`"${cliPath}" --profile web --dump-config`, {
  env: { ...process.env, DSH_HOME: HOME_DIR },
  encoding: 'utf8',
  timeout: 90_000,
  shell: true,
  windowsHide: true,
});
if (run.error || run.status !== 0) {
  console.log(`FAIL  dump 执行失败（exit=${run.status ?? 'spawn-error'}）`);
  console.log(String(run.stderr ?? run.error ?? '').slice(0, 2000));
  process.exit(1);
}
if (!run.stdout || !run.stdout.trim()) {
  console.log('FAIL  dump 输出为空');
  process.exit(1);
}

const baselineRaw = readFileSync(baselinePath, 'utf8');
const base = parseEntries(normalize(baselineRaw));
const cur = parseEntries(normalize(run.stdout));
console.log(
  `基线：dump-config-web.${desktopVersion}.yml（本机 desktopVersion ${desktopVersion}，${base.length} 条目）\n` +
    `CLI：${cliPath} --profile web --dump-config（DSH_HOME=${HOME_DIR}）`,
);

// —— 条目序列 LCS 对齐 → 差异明细（含语义路径与行号）——
const n = base.length;
const m = cur.length;
const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
for (let i = n - 1; i >= 0; i--)
  for (let j = m - 1; j >= 0; j--) {
    const be = base[i];
    const ce = cur[j];
    const row = lcs[i];
    const nextRow = lcs[i + 1];
    if (!be || !ce || !row || !nextRow) continue;
    row[j] =
      be.key === ce.key ? (nextRow[j + 1] ?? 0) + 1 : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
  }
const lcsAt = (i: number, j: number): number => lcs[i]?.[j] ?? 0;

const issues: string[] = [];
let whitelistedCount = 0;
let i = 0;
let j = 0;
while (i < n && j < m) {
  const be = base[i];
  const ce = cur[j];
  if (!be || !ce) break;
  if (be.key === ce.key) {
    const a = be.lines;
    const b = ce.lines;
    const len = Math.max(a.length, b.length);
    for (let k = 0; k < len; k++) {
      const la = a[k];
      const lb = b[k];
      if (la === undefined || lb === undefined) {
        issues.push(`[${be.label}] 行数不一致：基线 ${a.length} 行 vs 当前 ${b.length} 行`);
        break;
      }
      if (la !== lb) {
        if (whitelisted(la, lb)) whitelistedCount++;
        else
          issues.push(`[${be.label}] 第${k + 1}行\n    基线: ${la.trim()}\n    当前: ${lb.trim()}`);
      }
    }
    i++;
    j++;
  } else if (lcsAt(i + 1, j) >= lcsAt(i, j + 1)) {
    issues.push(`[${be.label}] 条目缺失（当前输出无此条目）`);
    i++;
  } else {
    issues.push(`[${ce.label}] 条目新增（基线无此条目）`);
    j++;
  }
}
for (; i < n; i++) {
  const be = base[i];
  if (be) issues.push(`[${be.label}] 条目缺失（当前输出无此条目）`);
}
for (; j < m; j++) {
  const ce = cur[j];
  if (ce) issues.push(`[${ce.label}] 条目新增（基线无此条目）`);
}

if (issues.length === 0) {
  console.log(
    `PASS  dump-config 契约（${base.length} 条目零差异，版本白名单放行 ${whitelistedCount} 处）`,
  );
  process.exit(0);
}
for (const item of issues.slice(0, MAX_REPORT)) console.log(`FAIL  ${item}`);
if (issues.length > MAX_REPORT) console.log(`…… 其余 ${issues.length - MAX_REPORT} 处差异省略`);
console.log(
  `\n共 ${issues.length} 处差异（版本白名单放行 ${whitelistedCount} 处）——契约漂移，须人工判定后重建基线`,
);
process.exit(1);
