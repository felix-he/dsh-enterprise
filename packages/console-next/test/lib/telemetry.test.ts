/**
 * @file 遥测展示推导单测
 * @desc 覆盖 OTLP 事件到展示字段的映射（版本优先 app_version、摘要只含事件属性）、运行环境与事件属性拆分、
 *   severityText 归一与级别 / 版本 / 事件码汇总
 * @author TraeCode
 */
import { describe, expect, it } from 'vitest';

import type { TelemetryEvent } from '../../src/contracts/telemetry';
import { telemetryLevel } from '../../src/lib/status';
import { splitAttributes, summarizeTelemetry, telemetryView } from '../../src/lib/telemetry';

describe('遥测字段映射与汇总', () => {
  const event = (over: Partial<TelemetryEvent>): TelemetryEvent => ({
    id: 'x',
    receivedAt: '2026-01-01T00:00:10Z',
    occurredAt: null,
    serviceName: 'dsh-desktop',
    serviceVersion: '3.7.0',
    severity: 'INFO',
    body: 'send_button_click',
    attributes: {
      os_name: 'windows',
      cpu_logical_count: 24,
      memory_total_bytes: 34190098432,
      app_version: '3.8.0',
      session_id: 's1',
      run_mode: 'agent',
      is_new_session: false,
    },
    ...over,
  });

  it('事件码 / 版本 / 会话 / 摘要映射：版本优先 app_version，摘要只含事件属性', () => {
    expect(telemetryView(event({}))).toMatchObject({
      id: 'x',
      level: 'info',
      code: 'send_button_click',
      version: '3.8.0',
      sessionId: 's1',
      summary: 'run_mode=agent is_new_session=false',
      at: '2026-01-01T00:00:10Z',
    });
    expect(telemetryView(event({ attributes: null })).version).toBe('3.7.0');
  });

  it('属性拆分：运行环境与事件属性分开，会话不进任何一组', () => {
    const { env, event: own } = splitAttributes(event({}).attributes);
    expect(env.map(([key]) => key)).toEqual([
      'os_name',
      'cpu_logical_count',
      'memory_total_bytes',
      'app_version',
    ]);
    expect(own).toEqual([
      ['run_mode', 'agent'],
      ['is_new_session', 'false'],
    ]);
  });

  it('severityText 归一', () => {
    expect(telemetryLevel('ERROR')).toBe('error');
    expect(telemetryLevel('fatal')).toBe('error');
    expect(telemetryLevel('WARNING')).toBe('warn');
    expect(telemetryLevel(null)).toBe('info');
  });

  it('汇总级别、按版本与事件码分组（取组内最高级别）', () => {
    const views = [
      event({}),
      event({ severity: 'ERROR', body: 'error.network', receivedAt: '2026-01-01T00:00:00Z' }),
      event({ severity: 'WARN', body: 'error.network', attributes: null, serviceVersion: null }),
    ].map(telemetryView);
    const summary = summarizeTelemetry(views);
    expect(summary.levels).toEqual({ info: 1, warn: 1, error: 1 });
    expect(summary.byEvent[0]).toEqual({ label: 'error.network', count: 2, level: 'error' });
    expect(summary.byVersion.map((v) => v.label)).toEqual(['3.8.0', '未知版本']);
    expect(summary.versions).toBe(1);
    expect(summary.span).toEqual({ from: '2026-01-01T00:00:00Z', to: '2026-01-01T00:00:10Z' });
  });
});
