/**
 * @file 待审合入路径状态
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import {
  compareAbsenceNote,
  mergeDisposition,
  mergeDispositionLabel,
} from '../../../src/components/kb-maintain/submission-disposition';

describe('mergeDisposition', () => {
  it('空白路径不对照', () => {
    expect(mergeDisposition('  ', { exists: true }, true)).toBe('empty');
    expect(mergeDispositionLabel('empty')).toBeNull();
  });

  it('对照未返回时不判定新建或无效', () => {
    expect(mergeDisposition('a.md', null, false)).toBe('pending');
    expect(mergeDisposition('a.md', { exists: true }, false)).toBe('pending');
    expect(mergeDispositionLabel('pending')).toBeNull();
    expect(compareAbsenceNote('pending')).toBeNull();
  });

  it('formal 为 null 时路径无效', () => {
    expect(mergeDisposition('a.md', null, true)).toBe('invalid');
    expect(mergeDispositionLabel('invalid')).toBe('路径无效');
    expect(compareAbsenceNote('invalid')).toBe('合入路径无法对照正式库');
  });

  it('正式库无文件为新建，有文件为覆盖', () => {
    expect(mergeDisposition('a.md', { exists: false }, true)).toBe('create');
    expect(mergeDispositionLabel('create')).toBe('新建');
    expect(compareAbsenceNote('create')).toBe('正式库无此路径，通过后将新建');
    expect(mergeDisposition('a.md', { exists: true }, true)).toBe('overwrite');
    expect(mergeDispositionLabel('overwrite')).toBe('覆盖');
    expect(compareAbsenceNote('overwrite')).toBeNull();
  });
});
