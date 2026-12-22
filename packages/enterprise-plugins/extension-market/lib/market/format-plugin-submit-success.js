/**
 * @file 插件提交成功展示文案
 * @desc 与 plugin_submit 工具 render 插件分支逐字一致。纯字符串，供面板构建产物引用。
 * @author felix-he
 */

/**
 * @param {{ name: string, version: string, status: string, idempotent?: boolean }} value 域层提交返回值
 * @returns {string} 成功展示句
 */
export function formatPluginSubmitSuccess(value) {
  const head =
    value.status === 'draft'
      ? `已登记待审核：${value.name}@v${value.version}（管理员审核发布后目录全员可见）`
      : value.status === 'unpublished'
        ? `已下架：${value.name}@v${value.version}（该版本已下架，目录不再可见）`
        : `已发布：${value.name}@v${value.version}（该版本已发布，目录全员可见）`;
  const extra = value.idempotent ? '\n（内容与最新版一致，幂等返回既有版本）' : '';
  return `${head}${extra}`;
}
