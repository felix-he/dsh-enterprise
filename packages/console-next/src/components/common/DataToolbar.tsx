/**
 * @file 列表工具栏
 * @desc 研发标准 §5.4 / §6.2：列表卡头下方的统一工具栏，由 Input + ToggleGroup + Select + Badge + Button（刷新）组合；
 *       类型分段、状态 chips 与下拉筛选经插槽注入（seg / chips / filters）；同文件导出的 ToolbarChips
 *       （ToggleGroup chip 胶囊 + 计数）与 ToolbarSelect（Select，首项「全部…」）是插槽的标准填充物。
 *       形态照原型 .toolbar：筛选留在左侧，搜索框进 .toolbar-right（ml-auto），排在计数与刷新之前。
 *       搜索框 w-60、高随 Input、前置 16px 图标、padding-left 30px。
 *       约定：状态 chips 场景调用方须用 <ToggleGroup type="single" size="chip" spacing={2}>——
 *       spacing 默认 0 是连体分段形态，chip 胶囊必须显式 spacing，否则胶囊会黏连并丢失圆角
 * @author TraeCode
 */
import { useEffect, useState, type ReactNode } from 'react';
import { RefreshCwIcon, SearchIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

export interface ToolbarOption {
  value: string;
  label: string;
  /** 胶囊内计数（muted 等宽） */
  count?: number;
}

/** 状态 chips：单选胶囊组，必须有一项选中（再次点击当前项不取消） */
export function ToolbarChips({
  label,
  value,
  options,
  onChange,
}: {
  /** 组的无障碍名称，如「按状态筛选」 */
  label: string;
  value: string;
  options: ToolbarOption[];
  onChange: (value: string) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      size="chip"
      spacing={2}
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    >
      {options.map((option) => (
        <ToggleGroupItem key={option.value} value={option.value}>
          {option.label}
          {option.count !== undefined ? (
            <span className="text-muted-foreground tabular-nums">{option.count}</span>
          ) : null}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** 「全部」哨兵值：Radix Select 不接受空串作为选项值 */
export const ALL_OPTION = 'all';

/** 下拉筛选：首项固定为「全部…」（值 ALL_OPTION） */
export function ToolbarSelect({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  /** 无障碍名称，如「按装配包筛选」 */
  label: string;
  /** 首项文案，如「全部装配包」 */
  allLabel: string;
  value: string;
  options: ToolbarOption[];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="max-w-[190px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_OPTION}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export interface DataToolbarSearchProps {
  /** 受控值：防抖后的真源（父组件的过滤/请求依据） */
  value: string;
  /** 防抖 250ms 后才触发，输入期间不调用 */
  onChange: (v: string) => void;
  /** 说明可搜索的字段，如「搜索版本或桌面版本」；同时作为 aria-label，缺省「搜索」 */
  placeholder?: string;
}

export interface DataToolbarProps {
  /** 搜索框（不传则不渲染）；输入即时显示、250ms 防抖后才提交 onChange */
  search?: DataToolbarSearchProps;
  /** 类型分段插槽（仅「类型」维度，ToggleGroup type="single"） */
  seg?: ReactNode;
  /** 状态 chips 插槽（仅「状态」维度，ToggleGroup type="single" size="chip" spacing={2}） */
  chips?: ReactNode;
  /** 下拉筛选插槽（对象 / 版本等枚举维度，Select 原语），排在 chips 之后 */
  filters?: ReactNode;
  /** 条目总数；文案固定「共 N 条」，undefined 不渲染 */
  count?: number;
  /** 计数旁的说明徽标，如「前端过滤」「仅最近 200 条」；多个按顺序排列 */
  countNote?: string | string[];
  /** 点击刷新 */
  onRefresh?: () => void;
  /** 刷新进行中：图标旋转且按钮禁用 */
  refreshing?: boolean;
}

const DEBOUNCE_MS = 250;

export function DataToolbar({
  search,
  seg,
  chips,
  filters,
  count,
  countNote,
  onRefresh,
  refreshing,
}: DataToolbarProps) {
  const notes = countNote === undefined ? [] : Array.isArray(countNote) ? countNote : [countNote];
  // 受控 value 是防抖后真源；draft 只服务输入框的即时显示，停顿 250ms 才提交 onChange，
  // 提交后父组件回写 value，两者重新一致（外部清空等场景由同步 effect 拉回）
  const [draft, setDraft] = useState(search?.value ?? '');
  const searchValue = search?.value ?? '';

  useEffect(() => {
    setDraft(searchValue);
  }, [searchValue]);

  useEffect(() => {
    if (!search || draft === search.value) return;
    const timer = setTimeout(() => search.onChange(draft), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft, search]);

  const rightVisible =
    search !== undefined || count !== undefined || notes.length > 0 || onRefresh !== undefined;

  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
      {seg}
      {chips}
      {filters}
      {rightVisible ? (
        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          {search ? (
            <div className="relative flex items-center">
              <SearchIcon
                size={16}
                aria-hidden="true"
                className="pointer-events-none absolute left-[9px] top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                className="w-60 pl-[30px]"
                placeholder={search.placeholder ?? '搜索'}
                aria-label={search.placeholder ?? '搜索'}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
            </div>
          ) : null}
          {count !== undefined ? <span>共 {count} 条</span> : null}
          {notes.map((note) => (
            <Badge key={note} variant="neutral">
              {note}
            </Badge>
          ))}
          {onRefresh ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="刷新列表"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <RefreshCwIcon size={16} className={refreshing ? 'animate-spin' : undefined} />
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
