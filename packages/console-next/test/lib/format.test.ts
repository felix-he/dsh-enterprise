/**
 * @file 时间格式化单测
 * @desc 覆盖三档格式、个位数补零、空值（null/undefined）与无效字符串回退「—」、ISO 字符串与毫秒时间戳入参；
 *       数量千分位与字节进位
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import {
  formatActivityTime,
  formatBytes,
  formatCount,
  formatEventTime,
  formatRecordTime,
} from '../../src/lib/format';

describe('formatActivityTime（活动类 MM-DD HH:mm）', () => {
  it('个位数月/日/时/分补零', () => {
    expect(formatActivityTime(new Date(2026, 0, 5, 3, 4, 5))).toBe('01-05 03:04');
  });

  it('两位数正常输出且不携带秒', () => {
    expect(formatActivityTime(new Date(2026, 11, 31, 23, 59, 59))).toBe('12-31 23:59');
  });

  it('null 回退 —', () => {
    expect(formatActivityTime(null)).toBe('—');
  });

  it('ISO 字符串（无时区后缀，按本地时间解析）入参', () => {
    expect(formatActivityTime('2026-03-09T08:07:06')).toBe('03-09 08:07');
  });
});

describe('formatEventTime（事件类 MM-DD HH:mm:ss）', () => {
  it('个位数月/日/时/分/秒补零', () => {
    expect(formatEventTime(new Date(2026, 0, 5, 3, 4, 5))).toBe('01-05 03:04:05');
  });

  it('两位数正常输出到秒', () => {
    expect(formatEventTime(new Date(2026, 11, 31, 23, 59, 59))).toBe('12-31 23:59:59');
  });

  it('undefined 回退 —', () => {
    expect(formatEventTime(undefined)).toBe('—');
  });

  it('毫秒时间戳入参', () => {
    expect(formatEventTime(new Date(2026, 0, 5, 3, 4, 5).getTime())).toBe('01-05 03:04:05');
  });
});

describe('formatRecordTime（创建/到期类 YYYY-MM-DD HH:mm）', () => {
  it('个位数补零且不携带秒', () => {
    expect(formatRecordTime(new Date(2026, 0, 5, 3, 4, 5))).toBe('2026-01-05 03:04');
  });

  it('两位数正常输出', () => {
    expect(formatRecordTime(new Date(2026, 11, 31, 23, 59, 59))).toBe('2026-12-31 23:59');
  });

  it('无效字符串 not-a-date 回退 —', () => {
    expect(formatRecordTime('not-a-date')).toBe('—');
  });

  it('ISO 字符串入参', () => {
    expect(formatRecordTime('2026-03-09T08:07:06')).toBe('2026-03-09 08:07');
  });
});

describe('formatCount / formatBytes', () => {
  it('整数千分位，空值回退 —', () => {
    expect(formatCount(12698)).toBe('12,698');
    expect(formatCount(null)).toBe('—');
  });

  it('< 1024 为 B 档并千分位', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1,023 B');
  });

  it('按 1024 进位保留一位小数，整数去尾零', () => {
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(184 * 1024 * 1024)).toBe('184 MB');
    expect(formatBytes(3.25 * 1024 ** 3)).toBe('3.3 GB');
    expect(formatBytes(undefined)).toBe('—');
  });
});
