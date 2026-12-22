/**
 * @file patch 写出用 YAML 1.1 标量引用（与 Cordis loader 子集一致）
 * @desc 仅用于企业/模型 **生成** 的字段；读路径仍以行级/条目标量解析为主。
 * @author felix-he
 */

/** 需加双引号时用双引号转义；否则原样输出 */
export function yamlScalar(value: string): string {
  if (/[:#[\]{}&*!|>'"%@`]/.test(value) || /^\s|\s$/.test(value) || value === '') {
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return value;
}

/**
 * trim / loader patch config 字串：保留 `!!js`、占位符与常见 URL，仅对其它歧义标量加引号
 */
export function patchConfigScalar(value: string): string {
  if (value.startsWith('!!js ')) return value;
  if (value.includes('${')) return value;
  if (/^https?:\/\//.test(value)) return value;
  return yamlScalar(value);
}
