/**
 * @file 浮层内错误提示
 * @desc §8.4 的唯一渲染：401 不走这里；409 保留原因；422 列出 rule 与 path；404 可附刷新。
 *   由 FormDialog 与 DangerConfirm 共用，调用方仍从 FormDialog 引入
 * @author TraeCode
 */
import { TriangleAlertIcon } from 'lucide-react';

import { Alert, AlertAction, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { ActionError } from '@/lib/action-error';

export interface ActionErrorAlertProps {
  error: ActionError;
  /** 404 时的「刷新」动作；缺省不渲染按钮 */
  onRefresh?: () => void;
}

export function ActionErrorAlert({ error, onRefresh }: ActionErrorAlertProps) {
  return (
    <Alert variant="danger">
      <TriangleAlertIcon />
      <AlertBody>
        <AlertTitle>{error.message}</AlertTitle>
        {error.violations.length > 0 ? (
          <AlertDescription>
            <ul className="flex flex-col gap-0.5">
              {error.violations.map((violation) => (
                <li key={`${violation.rule}:${violation.path}`}>
                  {`${violation.rule} · `}
                  <span className="font-mono text-foreground">{violation.path}</span>
                </li>
              ))}
            </ul>
          </AlertDescription>
        ) : null}
      </AlertBody>
      {error.kind === 'gone' && onRefresh ? (
        <AlertAction>
          <Button size="sm" variant="outline" onClick={onRefresh}>
            刷新
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
}
