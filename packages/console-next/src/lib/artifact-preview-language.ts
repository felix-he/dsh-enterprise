/**
 * @file 装配包文件预览语言判定
 * @desc 由文件路径 basename 扩展名映射 CodeMirror 语言；与服务端预览白名单独立。
 * @author felix
 */

/** 预览查看器语言种类；plain 表示不挂语言包 */
export type ArtifactPreviewLanguage =
  | 'plain'
  | 'json'
  | 'javascript'
  | 'javascript-jsx'
  | 'javascript-typescript'
  | 'javascript-jsx-typescript'
  | 'css'
  | 'html'
  | 'yaml'
  | 'markdown';

/** 扩展名取自路径 basename 最后一个点之后，小写比较 */
export function artifactPreviewLanguage(filePath: string): ArtifactPreviewLanguage {
  const base = filePath.split('/').pop() ?? filePath;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return 'plain';
  const ext = base.slice(dot + 1).toLowerCase();
  switch (ext) {
    case 'json':
      return 'json';
    case 'js':
    case 'mjs':
      return 'javascript';
    case 'jsx':
      return 'javascript-jsx';
    case 'ts':
      return 'javascript-typescript';
    case 'tsx':
      return 'javascript-jsx-typescript';
    case 'css':
      return 'css';
    case 'html':
      return 'html';
    case 'yml':
    case 'yaml':
      return 'yaml';
    case 'md':
      return 'markdown';
    case 'txt':
      return 'plain';
    default:
      return 'plain';
  }
}
