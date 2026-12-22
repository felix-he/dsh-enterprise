/**
 * @file 专家账号授权
 * @desc 单列账号白名单，保存走 PUT 全量替换。允许空名单。已禁用账号不能新勾，已有勾选保留在提交名单里。
 * @author TraeCode
 */
import { z } from 'zod';

import { FormDialog } from '@/components/common/FormDialog';
import { PresetAccessEditor } from '@/components/presets/PresetAccessEditor';
import { PageForbiddenPanel, StatePanel } from '@/components/common/StatePanel';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { FormField, FormItem, FormMessage } from '@/components/ui/form';
import { listAccounts, type Account } from '@/contracts/accounts';
import { getPresetGrants, putPresetGrants } from '@/contracts/catalog';
import { useRemoteData } from '@/hooks/useRemoteData';
import { useZodForm } from '@/hooks/useZodForm';
import type { PresetRow } from '@/lib/catalog-view';
import { InfoIcon } from 'lucide-react';

/** FormDialog 主按钮文案（§8.5 / §12.2） */
export const PRESET_GRANT_SUBMIT_LABEL = '保存授权';

const schema = z.object({
  accountIds: z.array(z.string()),
});

export function PresetGrantSheet({
  row,
  onClose,
  onDone,
}: {
  row: PresetRow | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const remote = useRemoteData(
    async (signal) => {
      if (!row) return null;
      const presetId = row.preset.presetId;
      const [accounts, grants] = await Promise.all([
        listAccounts(signal).then((res) => res.accounts),
        getPresetGrants(presetId, signal),
      ]);
      return {
        presetId,
        displayName: row.preset.displayName,
        accounts,
        accountIds: grants.accountIds,
        authorId: grants.authorId,
      };
    },
    [row?.preset.presetId],
  );

  const ready = remote.data?.presetId === row?.preset.presetId ? remote.data : null;

  if (!row) return null;
  if (!ready) {
    return (
      <Sheet open onOpenChange={(next) => (next ? undefined : onClose())}>
        <SheetContent size="wide">
          <SheetHeader>
            <SheetTitle>{`授权 · ${row.preset.displayName}`}</SheetTitle>
            <SheetDescription>{`${row.preset.presetId} · 勾选即可使用 · 保存时全量替换`}</SheetDescription>
          </SheetHeader>
          <SheetBody>
            {remote.status === 'forbidden' ? (
              <PageForbiddenPanel />
            ) : remote.status === 'error' ? (
              <StatePanel
                tone="danger"
                title="加载失败"
                desc="授权名单没有返回，请重试。"
                actions={
                  <Button variant="outline" size="sm" onClick={remote.reload}>
                    重试
                  </Button>
                }
              />
            ) : (
              <Skeleton className="h-40" />
            )}
          </SheetBody>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <PresetGrantForm
      key={`${ready.presetId}:${ready.accountIds.join(',')}`}
      presetId={ready.presetId}
      displayName={ready.displayName}
      accounts={ready.accounts}
      authorId={ready.authorId}
      initialAccountIds={ready.accountIds}
      onClose={onClose}
      onDone={onDone}
    />
  );
}

function PresetGrantForm({
  presetId,
  displayName,
  accounts,
  authorId,
  initialAccountIds,
  onClose,
  onDone,
}: {
  presetId: string;
  displayName: string;
  accounts: Account[];
  authorId: string | null;
  initialAccountIds: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const form = useZodForm(schema, { accountIds: initialAccountIds });

  return (
    <FormDialog
      open
      container="sheet"
      sheetSize="wide"
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={`授权 · ${displayName}`}
      description={`${presetId} · 勾选即可使用 · 保存时全量替换`}
      form={form}
      submitLabel={PRESET_GRANT_SUBMIT_LABEL}
      successMessage="授权已保存"
      onSubmit={async ({ accountIds: ids }) => {
        await putPresetGrants(presetId, ids);
      }}
      onSuccess={onDone}
    >
      <Alert>
        <InfoIcon />
        <AlertBody>
          <AlertTitle>账号白名单</AlertTitle>
          <AlertDescription>
            勾选的账号在下次同步后可使用这个专家；取消作者的勾选即收回作者本人；允许一个都不勾。
          </AlertDescription>
        </AlertBody>
      </Alert>
      <FormField
        control={form.control}
        name="accountIds"
        render={({ field }) => (
          <FormItem>
            <PresetAccessEditor
              accounts={accounts}
              authorId={authorId}
              value={field.value}
              onChange={field.onChange}
            />
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialog>
  );
}
