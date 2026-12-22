/**
 * @file 接口能力开关
 * @desc 治理端接口能力的唯一开关（研发标准 §10.2）：全部默认 false；接口补齐后只改这里，页面不改；
 *   键名对应当前尚未接通的治理端接口。
 * @author TraeCode
 */

/** 能力为 false 时对应控件整块不渲染或禁用 +「接口待补齐」徽标（§10.3），不留半可用状态 */
export const CAPABILITIES = {
  taskProgress: false, // GET /api/admin/tasks/:id
  bulkActions: false, // POST .../bulk-*
  governanceAudit: false, // GET /api/admin/audit
  auditReason: false, // 写接口接受 reason
  serverPaging: false, // 列表分页信封
  telemetrySeries: false, // 时间桶
  exportCsv: false, // 导出
  reviewQueue: false, // 统一待审队列
  artifactRegister: true, // POST /api/admin/artifacts 上传开发机打出的 tar
  terminalCoverage: false, // GET /api/admin/terminals/coverage
  telemetryDevice: false, // 遥测事件携带设备标识（客户端上报 + 服务端保存）
  kctRemint: false, // POST /api/admin/accounts/:id/kb-credentials（管理端代铸知识库凭据）
} as const;
