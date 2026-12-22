// 官方桌面升级契约测试（升级源收编：升级官方新版时人工跑一次——官方格式漂移监控）
// 断言真实官方安装目录 resources/app-update.yml：url 行存在（annex 正则可匹配）+ 收编态指向企业 feed。
// 不依赖真实安装的隔离环境（config/yml 缺失）→ SKIP 放行（verify 不卡真实机器前提）。
// 用法：pnpm contract:desktop-update
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SHELL_DIR } from '../src/config.js';

const results: string[] = [];
const check = (name: string, cond: boolean) => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};

interface ShellConfig {
  serverUrl: string;
  desktopExePath: string;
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
if (!cfg.desktopExePath || !cfg.serverUrl) {
  console.log('SKIP  壳配置缺少 desktopExePath / serverUrl');
  process.exit(0);
}

// 与 start.ts annexUpdateFeed 同包同构路径解析（单层 dirname 定位安装目录）
const ymlPath = join(dirname(cfg.desktopExePath), 'resources', 'app-update.yml');
if (!existsSync(ymlPath)) {
  console.log(`SKIP  app-update.yml 不存在（${ymlPath}）——官方若移除该文件，升级器活跃判定关闭，无需收编`);
  process.exit(0);
}

const yml = readFileSync(ymlPath, 'utf8');
// 契约 1：url 行存在且 annex 正则可匹配（官方格式漂移即红）
check('app-update.yml 存在 url 行（annex 正则可匹配）', /^url: .*$/m.test(yml));
// 契约 2：收编态——url 指向企业 feed（serverUrl 派生期望值）
const feedUrl = `${cfg.serverUrl.replace(/\/+$/, '')}/updates/feeds/win-x64/`;
check(`url 已收编指向企业 feed（${feedUrl}）`, yml.includes(`url: ${feedUrl}`));

console.log(results.join('\n'));
console.log(process.exitCode ? '\n存在失败项' : '\n全部通过');
