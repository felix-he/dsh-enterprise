/**
 * @file 遥测出口
 * @desc OTLP/HTTP JSON 产品使用事件接收 + 控制台查询；端点匿名（OTLP exporter 不携带
 *   凭据头，协议约束；信任模型显式接受尽力上报）；事件面 = dsh-client-product-analytics
 *   （页面曝光/消息提交/模型切换等；不含提示词/回答/凭证）。
 * @author felix-he
 */
import type { FastifyInstance } from 'fastify';
import { desc, sql } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { telemetryEvents } from '../db/schema.js';
import { requireAdmin } from '../auth/guard.js';

/**
 * OTLP JSON 属性值封包：{ stringValue } | { intValue } | { doubleValue } | { boolValue } | { kvlistValue }
 */
type OtlpValue = {
  stringValue?: string;
  intValue?: string | number;
  doubleValue?: number;
  boolValue?: boolean;
  kvlistValue?: { values?: OtlpAttribute[] };
};
type OtlpAttribute = { key: string; value?: OtlpValue };

interface OtlpLogRecord {
  timeUnixNano?: string;
  severityText?: string;
  body?: { stringValue?: string };
  attributes?: OtlpAttribute[];
}

interface OtlpExportRequest {
  resourceLogs?: {
    resource?: { attributes?: OtlpAttribute[] };
    scopeLogs?: { scope?: { name?: string }; logRecords?: OtlpLogRecord[] }[];
  }[];
}

function flattenValue(value: OtlpValue | undefined): unknown {
  if (!value) return null;
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.intValue !== undefined) return Number(value.intValue);
  if (value.doubleValue !== undefined) return value.doubleValue;
  if (value.boolValue !== undefined) return value.boolValue;
  if (value.kvlistValue?.values) {
    return Object.fromEntries(value.kvlistValue.values.map((a) => [a.key, flattenValue(a.value)]));
  }
  return null;
}

function flattenAttributes(attrs: OtlpAttribute[] | undefined): Record<string, unknown> {
  return Object.fromEntries((attrs ?? []).map((a) => [a.key, flattenValue(a.value)]));
}

/**
 * 遥测域路由注册
 * @param app Fastify 实例
 */
export async function telemetryRoutes(app: FastifyInstance): Promise<void> {
  // OTLP/HTTP logs 接收端点（客户端经 trim v5 的 desktop-product-telemetry endpoint 指向此处）
  app.post('/api/telemetry/otlp', async (req, reply) => {
    // exporter 压缩为可选项（组合 config 未设 compression，遵循 OTel 环境变量默认 none）；
    // 收到 gzip 时 JSON 解析必然失败，日志留痕以便真机实证后按需补解压
    const encoding = req.headers['content-encoding'];
    if (encoding && encoding !== 'identity') {
      req.log.warn(
        { contentEncoding: encoding },
        '遥测端点收到压缩请求，当前仅支持未压缩 OTLP JSON',
      );
    }

    const payload = req.body as OtlpExportRequest;
    const resourceLogs = payload?.resourceLogs;
    if (!Array.isArray(resourceLogs)) {
      return reply.code(400).send({ error: '非合法 OTLP JSON 结构（缺少 resourceLogs）' });
    }

    const rows: (typeof telemetryEvents.$inferInsert)[] = [];
    for (const rl of resourceLogs) {
      const resource = flattenAttributes(rl.resource?.attributes);
      for (const sl of rl.scopeLogs ?? []) {
        for (const record of sl.logRecords ?? []) {
          const occurredMs = record.timeUnixNano ? Number(record.timeUnixNano) / 1e6 : null;
          rows.push({
            id: uuidv7(),
            occurredAt:
              occurredMs !== null && Number.isFinite(occurredMs) ? new Date(occurredMs) : null,
            serviceName:
              typeof resource['service.name'] === 'string' ? resource['service.name'] : null,
            serviceVersion:
              typeof resource['service.version'] === 'string' ? resource['service.version'] : null,
            scopeName: sl.scope?.name ?? null,
            severity: record.severityText ?? null,
            body: record.body?.stringValue ?? null,
            attributes: flattenAttributes(record.attributes),
            raw: record,
          });
        }
      }
    }
    if (rows.length > 0) await db.insert(telemetryEvents).values(rows);
    // OTLP 语义：接收即成功（无逐条确认回执）
    return reply.code(200).send({ partialSuccess: {} });
  });

  // 控制台查询（admin）：最近事件列表
  app.get('/api/admin/telemetry/events', { preHandler: requireAdmin }, async (req) => {
    const q = req.query as { limit?: string };
    const limit = Math.min(Math.max(Number(q.limit ?? 200) || 200, 1), 1000);
    const rows = await db
      .select({
        id: telemetryEvents.id,
        receivedAt: telemetryEvents.receivedAt,
        occurredAt: telemetryEvents.occurredAt,
        serviceName: telemetryEvents.serviceName,
        serviceVersion: telemetryEvents.serviceVersion,
        severity: telemetryEvents.severity,
        body: telemetryEvents.body,
        attributes: telemetryEvents.attributes,
      })
      .from(telemetryEvents)
      .orderBy(desc(telemetryEvents.receivedAt))
      .limit(limit);
    const countRows = await db.select({ count: sql<number>`count(*)::int` }).from(telemetryEvents);
    return {
      total: countRows[0]?.count ?? 0,
      events: rows.map((r) => ({
        ...r,
        receivedAt: r.receivedAt.toISOString(),
        occurredAt: r.occurredAt?.toISOString() ?? null,
      })),
    };
  });
}
