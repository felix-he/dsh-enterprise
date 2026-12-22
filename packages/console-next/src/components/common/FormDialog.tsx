/**
 * @file 表单浮层组合件
 * @desc 组成：Dialog / Sheet + Form + Alert + AlertDialog + Button（§6.2 白名单）。写操作表单的唯一容器，
 *   统一实现 §8.3–§8.5：
 *   - 打开时重置表单与表单级错误；首次提交前不报错（useZodForm 基线），提交失败后首个错误字段居中滚动并聚焦；
 *   - 提交中主按钮转圈、文案不变，全部字段经 fieldset 禁用，Esc / 遮罩 / 关闭按钮均不关闭；
 *   - 服务端错误按 toActionError 归类：401 只 toast（App 已同步切登录态，浮层随页面卸载）；可落到字段的经
 *     mapFieldError 写入字段错误；其余在滚动区首位渲染 ActionErrorAlert，浮层不关闭，404 提供「刷新」；
 *   - 成功：关闭 + toast.success + onSuccess（调用方 refetch，禁止乐观更新）；焦点由 Radix 交还触发元素；
 *   - 有改动时关闭经 AlertDialog「放弃未保存的更改？」确认（formState.isDirty 必须在渲染期解构订阅，
 *     事件回调里现读会得到未订阅的假阴性）。确认层打开时本浮层不响应 Esc/遮罩，以免抢走确认框。
 *   ActionErrorAlert 与 DangerConfirm 分文件实现，仍由此处再导出，调用方 import 路径不变
 * @author TraeCode
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Loader2Icon } from 'lucide-react';
import type { FieldErrors, FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';

import { ActionErrorAlert } from '@/components/common/ActionErrorAlert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toActionError, type ActionError } from '@/lib/action-error';

export type { ActionErrorAlertProps } from '@/components/common/ActionErrorAlert';
export { ActionErrorAlert };
export { DangerConfirm, type DangerRequest } from '@/components/common/DangerConfirm';

const FOCUSABLE = 'input, textarea, button, select, [tabindex]:not([tabindex="-1"])';

function firstFormErrorMessage(errors: FieldErrors): string | null {
  const visit = (node: unknown): string | null => {
    if (!node || typeof node !== 'object') return null;
    if ('message' in node && typeof (node as { message?: unknown }).message === 'string') {
      return (node as { message: string }).message;
    }
    for (const value of Object.values(node)) {
      const found = visit(value);
      if (found) return found;
    }
    return null;
  };
  return visit(errors);
}

/** 服务端错误落到字段：返回 null 表示按表单级错误呈现 */
export type FieldErrorMapper<TFieldValues extends FieldValues> = (
  error: ActionError,
) => { name: Path<TFieldValues>; message: string } | null;

export interface FormDialogProps<TFieldValues extends FieldValues, TTransformed> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** dialog 宽 480；sheet 宽 540 / 680（sheetSize） */
  container?: 'dialog' | 'sheet';
  /** 居中 Dialog 宽度：wide 640px，供字段较多的配置浮层 */
  dialogSize?: 'default' | 'wide';
  sheetSize?: 'default' | 'wide';
  title: string;
  description?: string;
  /** 由 useZodForm 创建 */
  form: UseFormReturn<TFieldValues, unknown, TTransformed>;
  /** 提交函数：失败必须 throw（§8.1） */
  onSubmit: (values: TTransformed) => Promise<void>;
  /** 主按钮动作动词，不用「确定」（§12.2） */
  submitLabel: string;
  /** 成功提示「{对象}已{动作}」（§12.4） */
  successMessage: string;
  /** 成功后回调，约定为列表 refetch */
  onSuccess?: () => void;
  mapFieldError?: FieldErrorMapper<TFieldValues>;
  /** 字段区；字段之间 gap-3.5 由本组件提供 */
  children: ReactNode;
}

export function FormDialog<TFieldValues extends FieldValues, TTransformed>({
  open,
  onOpenChange,
  container = 'dialog',
  dialogSize = 'default',
  sheetSize = 'default',
  title,
  description,
  form,
  onSubmit,
  submitLabel,
  successMessage,
  onSuccess,
  mapFieldError,
  children,
}: FormDialogProps<TFieldValues, TTransformed>) {
  const [formError, setFormError] = useState<ActionError | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { isSubmitting: submitting, isDirty } = form.formState;

  useEffect(() => {
    if (!open) return;
    form.reset();
    setFormError(null);
  }, [open, form]);

  useEffect(() => {
    if (focusTick === 0) return;
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!invalid) return;
    const target = invalid.matches(FOCUSABLE)
      ? invalid
      : invalid.querySelector<HTMLElement>(FOCUSABLE);
    invalid.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  }, [focusTick]);

  const requestClose = () => {
    if (submitting) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onOpenChange(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (next) onOpenChange(true);
    else requestClose();
  };

  const submit = form.handleSubmit(
    async (values) => {
      setFormError(null);
      try {
        await onSubmit(values);
      } catch (err) {
        const error = toActionError(err);
        if (error.kind === 'unauthorized') {
          toast.error(error.message);
          return;
        }
        const field = mapFieldError?.(error) ?? null;
        if (field) {
          form.setError(field.name, { type: 'server', message: field.message });
          setFocusTick((tick) => tick + 1);
          return;
        }
        setFormError(error);
        bodyRef.current?.scrollTo({ top: 0 });
        return;
      }
      toast.success(successMessage);
      onOpenChange(false);
      onSuccess?.();
    },
    (errors) => {
      setFocusTick((tick) => tick + 1);
      const message = firstFormErrorMessage(errors);
      if (message) toast.error(message);
    },
  );

  const refresh = () => {
    onOpenChange(false);
    onSuccess?.();
  };

  const blockDismiss = (event: Event) => {
    if (submitting || confirmDiscard) event.preventDefault();
  };

  const fields = (
    <>
      {formError ? <ActionErrorAlert error={formError} onRefresh={refresh} /> : null}
      <fieldset disabled={submitting} className="flex min-w-0 flex-col gap-3.5">
        {children}
      </fieldset>
    </>
  );

  const actions = (
    <>
      <Button type="button" variant="outline" disabled={submitting} onClick={requestClose}>
        取消
      </Button>
      <Button type="submit" disabled={submitting}>
        {submitting ? <Loader2Icon className="animate-spin" /> : null}
        {submitLabel}
      </Button>
    </>
  );

  const formProps = {
    ref: formRef,
    noValidate: true,
    autoComplete: 'off',
    className: 'flex min-h-0 flex-1 flex-col',
    onSubmit: (event: FormEvent<HTMLFormElement>) => void submit(event),
  };

  return (
    <>
      {container === 'dialog' ? (
        <Dialog open={open} onOpenChange={handleOpenChange}>
          <DialogContent
            className={dialogSize === 'wide' ? 'w-[640px]' : undefined}
            closeDisabled={submitting}
            onEscapeKeyDown={blockDismiss}
            onInteractOutside={blockDismiss}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              {description ? <DialogDescription>{description}</DialogDescription> : null}
            </DialogHeader>
            <Form {...form}>
              <form {...formProps}>
                <DialogBody ref={bodyRef} className="flex flex-col gap-3">
                  {fields}
                </DialogBody>
                <DialogFooter>{actions}</DialogFooter>
              </form>
            </Form>
          </DialogContent>
        </Dialog>
      ) : (
        <Sheet open={open} onOpenChange={handleOpenChange}>
          <SheetContent
            size={sheetSize}
            closeDisabled={submitting}
            onEscapeKeyDown={blockDismiss}
            onInteractOutside={blockDismiss}
          >
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
              {description ? <SheetDescription>{description}</SheetDescription> : null}
            </SheetHeader>
            <Form {...form}>
              <form {...formProps}>
                <SheetBody ref={bodyRef}>{fields}</SheetBody>
                <SheetFooter>{actions}</SheetFooter>
              </form>
            </Form>
          </SheetContent>
        </Sheet>
      )}
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>放弃未保存的更改？</AlertDialogTitle>
            <AlertDialogDescription>关闭后本次填写的内容不会保留。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmDiscard(false);
                onOpenChange(false);
              }}
            >
              放弃
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
