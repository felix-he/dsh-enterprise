/**
 * @file 时间与数量格式化
 * @desc 设计说明 §6.3 时间三档：活动类 MM-DD HH:mm、事件类 MM-DD HH:mm:ss、创建/到期类 YYYY-MM-DD HH:mm；
 *       空值与无效日期统一回退为「—」（U+2014），个位数一律补零，纯函数实现不依赖日期库。
 *       数量：整数千分位；字节按 1024 进位取 B / KB / MB / GB，非 B 档保留一位小数（整数去尾零）
 * @author TraeCode
 */

/** 时间入参：Date 实例、可被 Date 解析的 string/number，或空值 */
export type TimeInput = Date | string | number | null | undefined;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function monthDay(d: Date): string {
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function hourMinute(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 归一化入参：空值与无效日期返回 null */
function toDate(v: TimeInput): Date | null {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 活动类时间：MM-DD HH:mm */
export function formatActivityTime(v: TimeInput): string {
  const d = toDate(v);
  if (!d) return '—';
  return `${monthDay(d)} ${hourMinute(d)}`;
}

/** 事件类时间：MM-DD HH:mm:ss */
export function formatEventTime(v: TimeInput): string {
  const d = toDate(v);
  if (!d) return '—';
  return `${monthDay(d)} ${hourMinute(d)}:${pad(d.getSeconds())}`;
}

/** 创建/到期类时间：YYYY-MM-DD HH:mm */
export function formatRecordTime(v: TimeInput): string {
  const d = toDate(v);
  if (!d) return '—';
  return `${d.getFullYear()}-${monthDay(d)} ${hourMinute(d)}`;
}

const COUNT_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** 整数千分位；空值回退 — */
export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return COUNT_FORMAT.format(n);
}

const BYTE_UNITS = ['KB', 'MB', 'GB'] as const;

/** 字节量：< 1024 为「N B」（千分位），其余按 1024 进位保留一位小数；空值回退 — */
export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (Math.abs(n) < 1024) return `${formatCount(n)} B`;
  let value = n;
  let unit: (typeof BYTE_UNITS)[number] = 'KB';
  for (const u of BYTE_UNITS) {
    value /= 1024;
    unit = u;
    if (Math.abs(value) < 1024) break;
  }
  const fixed = value.toFixed(1);
  return `${fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed} ${unit}`;
}
