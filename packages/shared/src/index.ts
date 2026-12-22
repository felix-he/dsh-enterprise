/**
 * @file 公共库入口
 * @desc 公共库统一出口：签名/清单/净化/patch 按 id 写入/权益清单类型
 * @author felix-he
 */
export const SHARED_VERSION = '0.0.0';

export { uuidv7 } from './util/id.js';
export { cmpSemver } from './util/semver.js';
export * from './artifact/manifest.js';
export * from './patch/overlay-writer.js';
export * from './patch/patch-file.js';
export * from './patch/patch-entry.js';
export * from './patch/apply-enterprise-patch.js';
export * from './patch/trim-patch-render.js';
export * from './patch/trim-patch-parse.js';
export * from './desktop/profile-ensure.js';
export * from './model/patch.js';
export * from './model/patch-parse.js';
export * from './model/patch-merge.js';
export * from './model/enterprise-snapshot.js';
export * from './model/credentials.js';
export * from './artifact/redline.js';
export * from './artifact/builder.js';
export * from './patch/rewrite-patch-yaml.js';
export * from './patch/trim-apply.js';
export * from './desktop/enterprise-sync-snapshot.js';
export * from './desktop/plugin-identity.js';
export * from './artifact/tar.js';
export * from './extension-pack.js'; // 扩展打包器：插件源码/技能目录 → 确定性扩展条目 tar（零依赖，后续 verbatim vendor 进插件运行时）
export * from './util/move.js';
export * from './kb/wikilink.js';
export * from './kb/backlinks.js';
export * from './desktop/feed.js';
export * from './credentials/refs.js';
export * from './cloud-home/web-profile-ensure.js';
export * from './cloud-home/profile-link.js';
export * from './cloud-home/enterprise-mount.js';
export * from './cloud-home/preset-materialize.js';
export * from './cloud-home/materialize.js';
export * from './egress/host-literal.js';
