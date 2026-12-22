/**
 * @file 文件选择
 * @desc 系统文件框只能由原生 input 打开。可见控件用 Button，文件名用文本；input 仅作无障碍与触发。
 *   选完即清空 input value，同一文件可再次选择。表单经 FormControl 注入的 id / aria 落在该 input 上。
 */
import { useRef, type ComponentProps, type ReactNode, type Ref } from 'react';

import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface FileInputProps extends Omit<
  ComponentProps<'input'>,
  'type' | 'value' | 'onChange' | 'children'
> {
  /** 已选文件；空则显示「未选择文件」 */
  file?: File | null;
  onFile: (file: File | undefined) => void;
  /** 触发按钮文案，默认「选择文件」 */
  buttonLabel?: ReactNode;
  /** 按钮样式。表单内用 outline，页头主动作可用 default */
  buttonVariant?: ButtonProps['variant'];
  /** 为 false 时不显示文件名，按钮本身就是动作 */
  showName?: boolean;
}

function assignRef(ref: Ref<HTMLInputElement> | undefined, node: HTMLInputElement | null) {
  if (typeof ref === 'function') ref(node);
  else if (ref) ref.current = node;
}

export function FileInput({
  ref,
  file = null,
  onFile,
  buttonLabel = '选择文件',
  buttonVariant = 'outline',
  showName = true,
  disabled,
  className,
  id,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  'aria-label': ariaLabel,
  ...inputProps
}: FileInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const invalid = ariaInvalid === true || ariaInvalid === 'true';

  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <Button
        type="button"
        variant={buttonVariant}
        disabled={disabled}
        aria-invalid={invalid}
        className={invalid ? 'border-danger' : undefined}
        onClick={() => inputRef.current?.click()}
      >
        {buttonLabel}
      </Button>
      {showName ? (
        <span className="min-w-0 truncate text-meta text-muted-foreground">
          {file ? file.name : '未选择文件'}
        </span>
      ) : null}
      <input
        {...inputProps}
        ref={(node) => {
          inputRef.current = node;
          assignRef(ref, node);
        }}
        id={id}
        type="file"
        disabled={disabled}
        className="sr-only"
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel}
        onChange={(event) => {
          const next = event.target.files?.[0];
          event.target.value = '';
          onFile(next);
        }}
      />
    </div>
  );
}
