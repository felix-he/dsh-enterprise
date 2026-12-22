/**
 * @file cordis.patch.yml 技能目录路径段改写
 * @desc customSkillDirs 内 preset-bundles 段确定性改为 enterprise/presets（两种表达形态）。
 *   装配包 buildArtifact 与专家提交打包器各自消费；逻辑须与 enterprise-publish/lib/pack.js 一致
 * @author felix-he
 */

const ARG_FORM_RE = /(['"])preset-bundles\1(\s*,\s*)/g;
const PATH_FORM_RE = /preset-bundles([\\/])/g;

/**
 * customSkillDirs 路径段改写（纯文本、幂等；不校验 presetId，id 保留原文）
 * @param yaml cordis.patch.yml 全文
 */
export function rewritePatchYaml(yaml: string): { yaml: string; changed: boolean } {
  let changed = false;
  let out = yaml.replace(ARG_FORM_RE, (_m, q: string, sep: string) => {
    changed = true;
    return `${q}enterprise${q}${sep}${q}presets${q}${sep}`;
  });
  out = out.replace(PATH_FORM_RE, (_m, sep: string) => {
    changed = true;
    return `enterprise/presets${sep}`;
  });
  return { yaml: out, changed };
}
