/**
 * @file 异步操作 Hook
 * @desc 写操作统一收口：成功后 toast 轻提示并回调 opts.onDone 触发列表 refetch（本项目禁止乐观更新）；
 *       失败 toast 错误 message（非 Error 实例时文案「操作失败」），UnauthorizedError 等登录态错误由上层统一处理；
 *       run 捕获异常后不 rethrow，调用方以返回值判断成败（true 成功 / false 失败）
 * @author TraeCode
 */
import { useCallback, useState } from 'react';
import { toast } from 'sonner';

export interface AsyncActionOptions {
  /** 成功提示文案，缺省不提示 */
  success?: string;
  /** 成功后回调，约定为触发列表 refetch */
  onDone?: () => void;
}

/** 包装异步写操作：期间 loading 为 true，成功/失败的提示与回调按文件头约定执行 */
export function useAsyncAction() {
  const [loading, setLoading] = useState(false);

  const run = useCallback(
    async (action: () => Promise<unknown>, opts?: AsyncActionOptions): Promise<boolean> => {
      setLoading(true);
      try {
        await action();
        if (opts?.success) toast.success(opts.success);
        opts?.onDone?.();
        return true;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '操作失败');
        return false;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  return { loading, run };
}
