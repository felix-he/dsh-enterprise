// WebView2 Runtime 检测测试：parseRegPvValue 纯解析 + detectWebview2Runtime 多枝判定
// （注入桩替 reg.exe，不触真实注册表）——覆盖 per-user / per-machine 双视图命中、全缺失、
// pv=0.0.0.0 占位、输出畸形、reg.exe 非零退出码与检测枝短路顺序。
import { describe, expect, it } from 'vitest';
import {
  detectWebview2Runtime,
  parseRegPvValue,
  type RegHive,
  type RegQuery,
  type RegQueryResult,
} from '../../src/launcher/webview2-runtime.js';

// reg.exe 成功输出夹具（真实形态：空行 + 键名行 + 值行，CRLF 行尾；值段全 ASCII）
const regOk = (hive: RegHive, pv: string): RegQueryResult => ({
  status: 0,
  stdout: [
    '',
    `HKEY_${hive === 'HKCU' ? 'CURRENT_USER' : 'LOCAL_MACHINE'}\\SOFTWARE\\${hive === 'HKLM32' ? 'WOW6432Node\\' : ''}Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`,
    `    pv    REG_SZ    ${pv}`,
    '',
  ].join('\r\n'),
});

// 键/值不存在：reg.exe exit 1（stderr 本地化错误文案，检测只看退出码不解析 stderr）
const regMissing: RegQueryResult = { status: 1, stdout: '' };

// 桩：按检测枝回放固定结果 + 记录实际查询顺序（验证 HKCU → HKLM32 → HKLM64 与短路）
function stubQuery(byHive: Partial<Record<RegHive, RegQueryResult>>): {
  query: RegQuery;
  calls: RegHive[];
} {
  const calls: RegHive[] = [];
  const query: RegQuery = (hive) => {
    calls.push(hive);
    const result = byHive[hive];
    if (!result) throw new Error(`测试桩未配置 ${hive} 的查询结果`);
    return result;
  };
  return { query, calls };
}

describe('parseRegPvValue（reg query 输出解析）', () => {
  it('标准输出提取 pv 值（CRLF 行尾、值名前导空白）', () => {
    expect(parseRegPvValue(regOk('HKLM32', '130.0.2849.80').stdout)).toBe('130.0.2849.80');
    expect(parseRegPvValue(regOk('HKCU', '131.0.2903.86').stdout)).toBe('131.0.2903.86');
  });

  it('畸形输出（空 / 无 pv 行 / 非 REG_SZ 类型 / 本地化错误文案）→ null', () => {
    expect(parseRegPvValue('')).toBeNull();
    expect(parseRegPvValue('    其他值    REG_SZ    1.0\r\n')).toBeNull();
    expect(parseRegPvValue('    pv    REG_DWORD    0x1\r\n')).toBeNull();
    expect(parseRegPvValue('系统找不到指定的注册表项或值。\r\n')).toBeNull();
  });
});

describe('detectWebview2Runtime（多枝判定）', () => {
  it('per-user（HKCU）命中即在场，且短路（不再查 per-machine）', () => {
    const { query, calls } = stubQuery({
      HKCU: regOk('HKCU', '131.0.2903.86'),
      HKLM32: regMissing,
      HKLM64: regMissing,
    });
    expect(detectWebview2Runtime(query)).toEqual({ present: true, version: '131.0.2903.86' });
    expect(calls).toEqual(['HKCU']);
  });

  it('per-machine 标准落点（HKLM32 / WOW6432Node）命中 → 在场（本机 Win11 实测形态）', () => {
    const { query, calls } = stubQuery({
      HKCU: regMissing,
      HKLM32: regOk('HKLM32', '156.0.4314.58'),
      HKLM64: regMissing,
    });
    expect(detectWebview2Runtime(query)).toEqual({ present: true, version: '156.0.4314.58' });
    expect(calls).toEqual(['HKCU', 'HKLM32']);
  });

  it('per-machine 64 位视图（HKLM64）兜底命中 → 在场（仅查 64 位视图会漏检标准落点，反之亦然）', () => {
    const { query, calls } = stubQuery({
      HKCU: regMissing,
      HKLM32: regMissing,
      HKLM64: regOk('HKLM64', '120.0.2210.144'),
    });
    expect(detectWebview2Runtime(query)).toEqual({ present: true, version: '120.0.2210.144' });
    expect(calls).toEqual(['HKCU', 'HKLM32', 'HKLM64']);
  });

  it('三枝全缺失 → 不在场', () => {
    const { query } = stubQuery({ HKCU: regMissing, HKLM32: regMissing, HKLM64: regMissing });
    expect(detectWebview2Runtime(query)).toEqual({ present: false, version: null });
  });

  it('pv=0.0.0.0（安装中断占位）视为缺失：单枝占位 → 不在场；他枝正常值兜底命中', () => {
    expect(
      detectWebview2Runtime(
        stubQuery({ HKCU: regOk('HKCU', '0.0.0.0'), HKLM32: regMissing, HKLM64: regMissing }).query,
      ),
    ).toEqual({
      present: false,
      version: null,
    });
    expect(
      detectWebview2Runtime(
        stubQuery({
          HKCU: regOk('HKCU', '0.0.0.0'),
          HKLM32: regOk('HKLM32', '130.0.2849.80'),
          HKLM64: regMissing,
        }).query,
      ),
    ).toEqual({ present: true, version: '130.0.2849.80' });
  });

  it('reg.exe 非零退出码（键/值不存在 exit 1 / 自身异常其他码）该枝视为缺失', () => {
    expect(
      detectWebview2Runtime(
        stubQuery({
          HKCU: { status: 1, stdout: '' },
          HKLM32: { status: 2, stdout: '部分输出' },
          HKLM64: regMissing,
        }).query,
      ),
    ).toEqual({ present: false, version: null });
  });

  it('输出畸形（status 0 但无 pv 行）该枝视为缺失，继续查他枝兜底', () => {
    const { query, calls } = stubQuery({
      HKCU: { status: 0, stdout: '    其他    REG_SZ    x\r\n' },
      HKLM32: regMissing,
      HKLM64: regOk('HKLM64', '99.0.1150.30'),
    });
    expect(detectWebview2Runtime(query)).toEqual({ present: true, version: '99.0.1150.30' });
    expect(calls).toEqual(['HKCU', 'HKLM32', 'HKLM64']);
  });
});
