/**
 * @file 页头
 * @desc 研发标准 §5.2：左侧标题行（h1 + 可选徽标槽）与整行下方的页面描述，右侧为动作区。
 *   desc 只放一句「这页做什么判断」；actions 只放页面级动作（最多 2 个），行级动作一律在表格里。
 *   页头与下一区块的间距固定 24px（mb-2 + 父级 gap-4），不得再加大。
 * @author TraeCode
 */
import type { ReactNode } from 'react';

export interface PageHeaderProps {
  /** 页面标题（每页唯一 h1） */
  title: string;
  /** 一句页面描述：说「这页做什么判断」，不复述字段 */
  desc?: string;
  /** 标题右侧状态徽标槽（Badge 等原语） */
  badge?: ReactNode;
  /** 页面级动作（最多 2 个）；行级动作一律在表格里 */
  actions?: ReactNode;
}

export function PageHeader({ title, desc, badge, actions }: PageHeaderProps) {
  return (
    <div className="mb-2 flex items-start justify-between gap-6 max-[900px]:flex-col">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <h1 className="text-page font-semibold tracking-[-0.01em]">{title}</h1>
          {badge}
        </div>
        {desc ? <p className="mt-1 max-w-[760px] text-sm text-muted-foreground">{desc}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
