# 企业 desktop patch 按 id 写入契约

> 定位：企业 desktop patch 按 id 写入的实施契约；取代 `04-系统架构.md` 旧 §3.3「标记块」写法。覆盖 sync 套件挂载、结构裁剪、模型 id、启动快照写回等路径。
> 消费方：`packages/shared` patch 写入器、`packages/client-shell` sync / 启动写回。

## 一、原则（一句话）

`profiles/desktop/cordis.patch.yml` 对官方与对企业都是**同一份扁平条目表**：企业壳只维护一张**企业拥有 id 登记表**，对表内 id 做「全文去重后写回一条」；表外 id 不动。文件中**不写** `DSH-ENTERPRISE BLOCK` 注释。

## 二、企业拥有 id 从哪来

登记表在同步成功时固化到 home 根 `enterprise-sync-snapshot.json`（见第四节）。单次 sync 的来源如下。

| 来源 | 拥有的 id | 条目形态 |
|------|-----------|----------|
| 装配包 `trim-profile.json` | 声明中每个 `patches[].id` | 顶格 `- id:` + `disabled` 或整段 `config` |
| 装配包套件插件 | 每个插件的 insert 子 id：`<插件目录名>-ent`（现约定） | 顶格 `- insert:` + 子项 `id` / `name: '@local/...'` |
| `GET /api/model-profile` | `llm-pi-ai`（providers 合并语义另文）、有下发时 `agent-default-model` | 顶格 `- id:`，规则见 `model-config/` |

不在此表内的 id（用户插件、桌面设置、第三方配置）**永不**由企业壳增删改。

版本信息（装配包版本、插件 package 版本、`trim-profile.version`）只存在于快照 JSON 与 `build-manifest.json`，**不**写入 patch 注释或虚拟 blockId。

## 三、写入纪律

1. **同一 loader id 全文只留一份**：写企业 id 前，在用户区与其它顶格条目中删除同名 `- id:`（已有 `removePatchEntryById`）；insert 类另按 insert 子 id 去重（实现扩展）。
2. **config 整段替换**：官方约定不深合并；企业下发何种 config，就重述该 id 下全部字段。
3. **文件头**：保留官方三行注释 header；缺省时自愈为标准 header。不写标记行。
4. **编码**：Node fs、LF、去 BOM；禁止 PowerShell 改 patch（见 `06-工程纪律.md`）。
5. **与桌面共处**：桌面运行中可能改 patch；企业写回只在 sync 后与启动拉起前执行，只碰登记表内 id。
6. **迁移**：读入时若仍存在 `DSH-ENTERPRISE BLOCK`，剥掉标记行，块内顶格条目并入扁平原数组，再按登记表整理（一次性自愈）。
7. **YAML 子集**：顶格 `- id:` / `- insert:` 及约定缩进；企业/模型**生成**的标量经 `yamlScalar` 写出；用户与官方的 `!!js` 等字面量读入保留、写回不改编码策略。
8. **同文件写顺序**：`applyEnterpriseDesktopPatch`（trim + suite）→ `applyModelProfileToPatch`（`llm-pi-ai` / `agent-default-model`）。`agent-default-model` 仅模型步写入。

## 四、`enterprise-sync-snapshot.json` 形状

`specVersion: 2` 起采用下列形状。`specVersion: 1` 的 `blocks[]` 仅兼容读取，写回成功后升级为 2。

```json
{
  "format": "dsh-enterprise-sync-snapshot",
  "specVersion": 2,
  "artifact": {
    "artifactId": "…",
    "version": "…",
    "desktopVersion": "…"
  },
  "dependencies": { "@local/ui-brand": "link:…" },
  "bundles": ["@local/enterprise-publish"],
  "trim": {
    "version": 9,
    "patches": []
  },
  "suiteInserts": [
    {
      "pluginDir": "ui-brand",
      "packageVersion": "0.1.0",
      "insertId": "ui-brand-ent",
      "packageName": "@local/ui-brand"
    }
  ]
}
```

| 字段 | 说明 |
|------|------|
| `artifact` | 可选；本次 sync 成功的装配包身份，便于排障 |
| `dependencies` / `bundles` | 与现 v1 相同 |
| `trim` | 与装配包根 `trim-profile.json` 同形（占位符已在 sync 时解析） |
| `suiteInserts` | 本次装配包含的套件 insert，**不**再存 YAML 块正文 |

**不放进此文件**：模型 providers 明细（已有 `enterprise-model-snapshot.yaml`）、凭据、用户 patch 条目。

### 启动写回（M9）

`requireEnterpriseSnapshotReapplied` 读取 v2 快照后：

1. `ensureDesktopProfile` 写 `dependencies` / `bundles`；
2. 用 `trim` + `suiteInserts` **调用与 sync 相同的按 id 写入函数**（不是 `upsertBlock`）；
3. 重建 `@local` junction。

模型相关 id 仍由上次 sync 落在 patch 上的结果保留；离线启动不重拉 `model-profile`，与现行为一致。

## 五、实施批次（代码）

| 批次 | 内容 |
|------|------|
| A | `patch-entry-writer`：按 id upsert + 去标记块迁移；快照 v2 采集/写回 |
| B | 删除 `upsertBlock` 在 sync/reapply/trim/suite 路径上的调用；测试与 verify 脚本 |
| C | 治理端组成视图只读 `trim-profile.json`，不再解析 patch 标记块 |

## 六、验收

- 结构裁剪：trim 声明 id 在 patch 中恰好一份，声明外 id 字节不变。
- 启动写回：删 patch 后写回恢复企业 id；v2 快照中未登记的用户 id（如 `mnemon`）在写回后仍保留。
- 文件中无 `DSH-ENTERPRISE BLOCK` 子串（迁移完成后）。