/**
 * @file 维护编辑器正文规范化
 * @desc CodeMirror 只保留 LF。磁盘上的 CRLF 若直接作为基线，载入回写会被当成未保存修改。
 * @author felix-he
 */

/**
 * 把 CR/LF 收成 LF，与编辑器内部文档一致。
 * @param text 磁盘或接口返回的正文
 * @returns 编辑器基线
 */
export function toEditorText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}
