/**
 * @file 状态点
 * @desc 研发标准 §6.2 / §11.5：原生 span 组合（6px 圆点 + 文字），用于「点 + 中文短标签」的服务状态、
 *       指标标签等场景。必须与文字同现，不得单独用颜色表状态；圆点仅装饰（aria-hidden），
 *       语义由同现文字承担（§11.4）。形态照原型 assets/app.css 的 .dot / .dot--ok|warn|danger
 *       与 .status（gap 6px、12/16 muted）
 * @author TraeCode
 */
import { TONE_DOT_CLASS, type Tone } from '@/lib/status';

export interface StatusDotProps {
  /** 圆点颜色语义；neutral 为默认灰点 */
  tone: Tone;
  /** 同现文字（必需）：中文短标签，承载状态语义 */
  children: string;
}

export function StatusDot({ tone, children }: StatusDotProps) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 flex-none rounded-full ${TONE_DOT_CLASS[tone]}`}
      />
      {children}
    </span>
  );
}
