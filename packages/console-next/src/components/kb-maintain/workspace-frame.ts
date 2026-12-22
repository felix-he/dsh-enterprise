/**
 * @file 维护页工作区外框
 * @desc 文档与待审共用外框高度 class。减数 249px = 顶栏 56 + main pt-6/pb-12 + 页头与 mb-2 + main gap-4 + 下划线页签行 + Tabs 根 gap-2（1080 视口实测）。
 * @author felix-he
 */

/** 工作区唯一外框：圆角描边 + 视口内高度（1080 视口下不撑出整页滚动） */
export const KB_MAINTAIN_WORKSPACE_SHELL =
  'flex h-[calc(100dvh-249px)] min-h-[560px] overflow-hidden rounded-md border';
