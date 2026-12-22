/**
 * @file 云 home 插件安装命令条
 * @desc 关键字检索浮层与精确安装解析；命中后由页级 DangerConfirm 确认，不直接调 cloudHomePluginAction。
 * @author felix-he
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import {
  searchPublishedPluginsForAdmin,
  type PublishedPluginAdminSearchHit,
} from '@/contracts/catalog';
import {
  pluginInstallErrorMessage,
  pluginInstallSubmitDisabled,
  resolvePluginInstallInput,
  shouldOpenPluginSearchPopover,
} from '@/lib/cloud-home-plugin-install';
import { cn } from '@/lib/utils';

const SUGGEST_DEBOUNCE_MS = 250;
const SEARCH_RETRY_MESSAGE = '检索没有返回，请重试';

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function CloudHomePluginInstallBar({
  username,
  installedNames,
  disabled,
  onRequestInstall,
  onSuggestEscape,
}: {
  username: string | null;
  installedNames: ReadonlySet<string>;
  disabled?: boolean;
  onRequestInstall: (entryName: string) => void;
  /** 浮层打开时 Esc 优先关浮层，避免连带关对话框 */
  onSuggestEscape?: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<PublishedPluginAdminSearchHit[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestFetchFailed, setSuggestFetchFailed] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(-1);
  const [suggestDismissed, setSuggestDismissed] = useState(false);

  const onSuggestEscapeRef = useRef(onSuggestEscape);
  onSuggestEscapeRef.current = onSuggestEscape;

  const suggestAbort = useRef<AbortController | null>(null);
  const exactAbort = useRef<AbortController | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trimmedKeywordRef = useRef('');

  const trimmed = query.trim();
  trimmedKeywordRef.current = trimmed;

  const selectable = useMemo(
    () => suggestions.filter((s) => !installedNames.has(s.name)),
    [suggestions, installedNames],
  );

  const notifySuggestOpen = useCallback((open: boolean) => {
    setSuggestOpen(open);
    onSuggestEscapeRef.current?.(open);
  }, []);

  const dismissSuggest = useCallback(
    (dismiss = false) => {
      if (dismiss) setSuggestDismissed(true);
      notifySuggestOpen(false);
    },
    [notifySuggestOpen],
  );

  useEffect(() => {
    if (!shouldOpenPluginSearchPopover(query)) {
      setSuggestDismissed(false);
      setSuggestions([]);
      setSuggestLoading(false);
      setSuggestFetchFailed(false);
      suggestAbort.current?.abort();
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      notifySuggestOpen(false);
      return;
    }
    if (!suggestDismissed) notifySuggestOpen(true);

    suggestAbort.current?.abort();
    if (debounceTimer.current) clearTimeout(debounceTimer.current);

    const keywordAtSchedule = trimmed;
    debounceTimer.current = setTimeout(() => {
      suggestAbort.current?.abort();
      const ac = new AbortController();
      suggestAbort.current = ac;
      setSuggestLoading(true);
      setSuggestFetchFailed(false);
      searchPublishedPluginsForAdmin(keywordAtSchedule, ac.signal)
        .then((r) => {
          if (ac.signal.aborted) return;
          if (trimmedKeywordRef.current !== keywordAtSchedule) return;
          setSuggestions(r.extensions);
          setSuggestFetchFailed(false);
          setHighlight(-1);
        })
        .catch((err) => {
          if (ac.signal.aborted || isAbort(err)) return;
          if (trimmedKeywordRef.current !== keywordAtSchedule) return;
          setSuggestions([]);
          setSuggestFetchFailed(true);
        })
        .finally(() => {
          if (ac.signal.aborted) return;
          if (trimmedKeywordRef.current !== keywordAtSchedule) return;
          setSuggestLoading(false);
        });
    }, SUGGEST_DEBOUNCE_MS);

    return () => {
      suggestAbort.current?.abort();
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [query, trimmed, suggestDismissed, notifySuggestOpen]);

  useEffect(() => {
    setInlineError(null);
    exactAbort.current?.abort();
    setResolving(false);
  }, [query]);

  useEffect(() => {
    return () => {
      suggestAbort.current?.abort();
      exactAbort.current?.abort();
    };
  }, []);

  const pickSuggestion = useCallback(
    (name: string) => {
      setQuery(name);
      dismissSuggest(true);
      setHighlight(-1);
    },
    [dismissSuggest],
  );

  const moveHighlight = useCallback(
    (delta: number) => {
      if (selectable.length === 0) {
        setHighlight(-1);
        return;
      }
      setHighlight((prev) => {
        let next = prev;
        if (next < 0) next = delta > 0 ? 0 : selectable.length - 1;
        else next = (next + delta + selectable.length) % selectable.length;
        return next;
      });
    },
    [selectable.length],
  );

  const runInstall = useCallback(() => {
    const name = query.trim();
    if (!name || !username || resolving) return;
    exactAbort.current?.abort();
    const ac = new AbortController();
    exactAbort.current = ac;
    setResolving(true);
    setInlineError(null);
    searchPublishedPluginsForAdmin(name, ac.signal)
      .then((r) => {
        if (ac.signal.aborted) return;
        if (trimmedKeywordRef.current !== name) return;
        const resolution = resolvePluginInstallInput(name, r.extensions, installedNames);
        const err = pluginInstallErrorMessage(resolution);
        if (err) {
          setInlineError(err);
          return;
        }
        if (resolution.kind === 'install') {
          onRequestInstall(resolution.name);
        }
      })
      .catch((err) => {
        if (ac.signal.aborted || isAbort(err)) return;
        if (trimmedKeywordRef.current !== name) return;
        setInlineError(SEARCH_RETRY_MESSAGE);
      })
      .finally(() => {
        if (ac.signal.aborted) return;
        if (trimmedKeywordRef.current !== name) return;
        setResolving(false);
      });
  }, [query, username, resolving, installedNames, onRequestInstall]);

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (suggestOpen) {
        event.preventDefault();
        event.stopPropagation();
        dismissSuggest(true);
      }
      return;
    }
    if (!suggestOpen) {
      if (event.key === 'Enter') {
        event.preventDefault();
        runInstall();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveHighlight(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveHighlight(-1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (highlight >= 0 && highlight < selectable.length) {
        pickSuggestion(selectable[highlight]!.name);
      }
    }
  };

  const popoverBody = suggestLoading ? (
    <p className="px-2 py-2 text-sm text-muted-foreground">搜索中</p>
  ) : suggestFetchFailed ? (
    <p className="px-2 py-2 text-sm text-muted-foreground">{SEARCH_RETRY_MESSAGE}</p>
  ) : suggestions.length === 0 ? (
    <p className="px-2 py-2 text-sm text-muted-foreground">无匹配</p>
  ) : (
    <ul className="max-h-[320px] overflow-y-auto py-1">
      {suggestions.map((row) => {
        const installed = installedNames.has(row.name);
        const selectableIndex = selectable.findIndex((s) => s.name === row.name);
        const active = !installed && selectableIndex === highlight;
        return (
          <li key={row.name}>
            <button
              type="button"
              disabled={installed}
              className={cn(
                'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden disabled:pointer-events-none disabled:opacity-50',
                active && 'bg-accent text-accent-foreground',
                !installed && !active && 'hover:bg-accent/60',
              )}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (installed) return;
                pickSuggestion(row.name);
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="font-mono text-xs">{row.name}</span>
                {row.displayName && row.displayName !== row.name ? (
                  <span className="ml-2 text-xs text-muted-foreground">{row.displayName}</span>
                ) : null}
              </span>
              {installed ? (
                <Badge variant="neutral">已安装</Badge>
              ) : (
                <Badge className="font-mono">{row.version}</Badge>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="border-t bg-muted/30 px-4 py-3">
      <Popover
        open={suggestOpen && !suggestDismissed && shouldOpenPluginSearchPopover(query)}
        onOpenChange={() => undefined}
      >
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <PopoverAnchor asChild>
              <Input
                className="h-9"
                placeholder="包名"
                value={query}
                disabled={disabled || !username}
                aria-expanded={suggestOpen}
                aria-autocomplete="list"
                onChange={(e) => {
                  setSuggestDismissed(false);
                  setQuery(e.target.value);
                }}
                onKeyDown={onInputKeyDown}
              />
            </PopoverAnchor>
            {inlineError ? <p className="mt-1.5 text-xs text-danger">{inlineError}</p> : null}
          </div>
          <Button
            className="h-9 shrink-0"
            disabled={disabled || !username || pluginInstallSubmitDisabled(query, resolving)}
            onClick={runInstall}
          >
            安装
          </Button>
        </div>
        <PopoverContent
          side="top"
          align="start"
          className="w-[var(--radix-popover-trigger-width)] p-0"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            dismissSuggest(true);
          }}
        >
          {popoverBody}
        </PopoverContent>
      </Popover>
    </div>
  );
}
