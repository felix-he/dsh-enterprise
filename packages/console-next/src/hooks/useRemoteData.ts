/**
 * @file 页面数据加载 Hook
 * @desc 页面读数据的唯一入口（研发标准 §5.5 四态）：每次加载新建 AbortController，依赖变化或卸载时
 *   中止上一次请求；首载（尚无数据）为 loading，之后的重载保留旧数据并标记 refreshing；
 *   403 → forbidden，其余失败（5xx / 网络）→ error，401 由 api 层交 App 统一处理。
 *   DEV 下 ?state=loading|error|403 直接进入对应态且不发请求；?state=empty 正常请求，
 *   由 forcedEmpty 告知调用方按空数据渲染。hash 查询变化（地址栏改参后回车）会重新读取。
 *   retainOnRefreshError：已有数据时的刷新失败保留旧数据并累计连续失败次数（桌面页轮询，§10.4）。
 *   首载失败与 403 仍进入 error / forbidden，不受该选项影响。
 * @author TraeCode
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DependencyList } from 'react';

import { ApiError } from '@/api';
import { readForcedState } from '@/lib/forced-state';

export type RemoteStatus = 'loading' | 'ready' | 'error' | 'forbidden';

export interface RemoteData<T> {
  data: T | undefined;
  status: RemoteStatus;
  /** 已有数据时的重载进行中（表格容器 aria-busy、刷新图标旋转） */
  refreshing: boolean;
  /** 连续刷新失败次数；成功一次归零。未开启 retainOnRefreshError 时恒为 0 */
  refreshFailures: number;
  reload: () => void;
  forcedEmpty: boolean;
}

export interface RemoteDataOptions {
  /** 已有数据时，5xx / 网络失败保留旧数据并累计 refreshFailures；403 仍切到 forbidden */
  retainOnRefreshError?: boolean;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function useRemoteData<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
  options?: RemoteDataOptions,
): RemoteData<T> {
  // HashRouter 下 ?state= 在 hash 查询段。只改查询时路由组件不一定重渲染，地址栏改完按回车也只发 hashchange。
  const [locationEpoch, setLocationEpoch] = useState(0);
  useEffect(() => {
    const bump = () => setLocationEpoch((epoch) => epoch + 1);
    window.addEventListener('hashchange', bump);
    return () => window.removeEventListener('hashchange', bump);
  }, []);
  const forced = useMemo(() => readForcedState(), [locationEpoch]);
  const retain = options?.retainOnRefreshError === true;
  const [data, setData] = useState<T | undefined>(undefined);
  const [status, setStatus] = useState<RemoteStatus>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailures, setRefreshFailures] = useState(0);
  const [token, setToken] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const hasData = useRef(false);

  useEffect(() => {
    if (forced === 'loading' || forced === 'error' || forced === '403') return;
    const controller = new AbortController();
    if (hasData.current) setRefreshing(true);
    else setStatus('loading');
    loadRef
      .current(controller.signal)
      .then((result) => {
        hasData.current = true;
        setData(result);
        setStatus('ready');
        setRefreshFailures(0);
      })
      .catch((error: unknown) => {
        if (isAbort(error) || controller.signal.aborted) return;
        const forbidden = error instanceof ApiError && error.status === 403;
        if (retain && hasData.current && !forbidden) {
          setRefreshFailures((count) => count + 1);
          return;
        }
        hasData.current = false;
        setData(undefined);
        setStatus(forbidden ? 'forbidden' : 'error');
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
    // 依赖由调用方声明；load 经 ref 取最新，不进依赖，避免内联函数每次渲染触发重载
  }, [...deps, token, forced, retain]);

  const reload = useCallback(() => setToken((n) => n + 1), []);

  if (forced === 'loading')
    return {
      data: undefined,
      status: 'loading',
      refreshing: false,
      refreshFailures: 0,
      reload,
      forcedEmpty: false,
    };
  if (forced === 'error')
    return {
      data: undefined,
      status: 'error',
      refreshing: false,
      refreshFailures: 0,
      reload,
      forcedEmpty: false,
    };
  if (forced === '403')
    return {
      data: undefined,
      status: 'forbidden',
      refreshing: false,
      refreshFailures: 0,
      reload,
      forcedEmpty: false,
    };
  return {
    data,
    status,
    refreshing,
    refreshFailures,
    reload,
    forcedEmpty: forced === 'empty',
  };
}
