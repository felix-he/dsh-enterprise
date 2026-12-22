/**
 * @file 业务失败与 403 统一面板
 * @desc 研发标准 §5.5 四态分工：首次加载由 Skeleton、空态由 EmptyState、刷新中由调用方保留旧数据
 *       （表格容器 aria-busy）实现，StatePanel 只承载「业务失败（tone="danger"）」与「403（tone="neutral"）」
 *       两态。由 lucide-react 图标 + 原生标题/说明文本 + 调用方传入的 Button 组合，不重写任何原语。
 *       形态照原型 assets/app.css 的 .state / .state-icon--danger（内边距 28×24、左对齐）
 * @author TraeCode
 */
import type { ReactNode } from 'react';
import { TriangleAlertIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';

export interface StatePanelProps {
  /** danger = 业务失败（5xx / 网络）；neutral = 403 无权访问 */
  tone: 'danger' | 'neutral';
  /** 面板标题，如「加载失败」「无权访问该页面」 */
  title: string;
  /** 说明文字，13/20 muted，最大宽 560px */
  desc?: string;
  /** 动作行（如 Button「重试」「返回总览」），多个动作由调用方自行排布 */
  actions?: ReactNode;
}

export function StatePanel({ tone, title, desc, actions }: StatePanelProps) {
  const danger = tone === 'danger';
  return (
    <div className="flex flex-col items-start gap-1 px-6 py-7">
      <TriangleAlertIcon
        size={20}
        aria-hidden="true"
        className={danger ? 'text-danger' : 'text-muted-foreground'}
      />
      <h2 className="mt-1 text-title font-semibold tracking-[-0.01em]">{title}</h2>
      {desc ? (
        <p className="max-w-[560px] text-meta leading-5 text-muted-foreground">{desc}</p>
      ) : null}
      {actions ? <div className="mt-3 flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** 页面级 403：§5.5 固定文案 +「返回总览」 */
export function PageForbiddenPanel() {
  return (
    <StatePanel
      tone="neutral"
      title="无权访问该页面"
      desc="当前账号无权访问该页面。如需权限，请联系管理员。"
      actions={
        <Button variant="outline" size="sm" asChild>
          <Link to="/overview">返回总览</Link>
        </Button>
      }
    />
  );
}
