/**
 * @file 顶栏命令面板
 * @desc 原型命令面板的跨页跳转：宽 560、距顶 14vh、层叠 70。只列九个导航页，
 *   不放入原型里的演示对象。输入过滤，回车或点击跳转；Ctrl/⌘K 开关，Esc 关闭。
 * @author felix
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { matchNavItem, useNavGroups } from '@/lib/nav-access';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const navGroups = useNavGroups();
  const currentNav = matchNavItem(pathname, navGroups);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      // 同一次按键若挂了两个监听（热更新残留），只处理第一个，避免开了又关
      const marked = event as KeyboardEvent & { __dshCommand?: boolean };
      if (marked.__dshCommand) return;
      marked.__dshCommand = true;
      event.preventDefault();
      const next = !openRef.current;
      openRef.current = next;
      onOpenChange(next);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        aria-label="快速跳转"
        className="top-[14vh] z-[70] max-h-[64vh] w-[560px] translate-y-0 overflow-hidden bg-card"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>快速跳转</DialogTitle>
          <DialogDescription>跳转到页面</DialogDescription>
        </DialogHeader>
        <Command className="bg-card text-card-foreground" label="页面">
          <CommandInput
            placeholder="跳转到页面或对象…"
            trailing={
              <kbd className="rounded-sm border border-border px-1 text-xs text-muted-foreground">
                Esc
              </kbd>
            }
          />
          <CommandList className="max-h-none p-1.5">
            <CommandEmpty>没有匹配的页面</CommandEmpty>
            <CommandGroup heading="页面">
              {navGroups.flatMap((group) =>
                group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <CommandItem
                      key={item.path}
                      value={item.label}
                      onSelect={() => {
                        onOpenChange(false);
                        navigate(item.path);
                      }}
                    >
                      <Icon aria-hidden="true" />
                      <span>{item.label}</span>
                      <small className="ml-auto text-xs text-muted-foreground">
                        {currentNav?.path === item.path ? '当前页' : '打开'}
                      </small>
                    </CommandItem>
                  );
                }),
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
