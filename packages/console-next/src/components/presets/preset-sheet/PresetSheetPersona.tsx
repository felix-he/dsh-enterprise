/**
 * @file 专家详情人格阅读区
 * @desc 右侧整块正文；滚动由外层承载，正文区限阅读宽度 720px。
 * @author TraeCode
 */
import type { PresetVersionDetail } from '@/contracts/catalog';

export function PresetSheetPersona({ detail }: { detail: PresetVersionDetail }) {
  if (!detail.persona) {
    return <p className="text-sm text-muted-foreground">该版本未声明人格</p>;
  }
  return (
    <div className="max-w-[720px] whitespace-pre-wrap text-sm leading-6 text-foreground">
      {detail.persona}
    </div>
  );
}
