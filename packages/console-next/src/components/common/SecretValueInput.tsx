/**
 * @file 敏感字符串输入（API 密钥等）
 * @desc 不用 type=password，避免 Chrome「保存密码」；掩码用 -webkit-text-security。
 * @author felix-he
 */
import { EyeIcon, EyeOffIcon } from 'lucide-react';
import type { ComponentProps } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export type SecretValueInputProps = Omit<ComponentProps<typeof Input>, 'type'> & {
  visible: boolean;
  onToggleVisible: () => void;
  toggleDisabled?: boolean;
  toggleLabel?: { show: string; hide: string };
};

export function SecretValueInput({
  visible,
  onToggleVisible,
  toggleDisabled,
  toggleLabel = { show: '显示密钥', hide: '隐藏密钥' },
  className,
  disabled,
  id,
  ...props
}: SecretValueInputProps) {
  return (
    <div className="relative">
      <Input
        {...props}
        id={id}
        disabled={disabled}
        type="text"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-1p-ignore="true"
        data-lpignore="true"
        data-bwignore="true"
        data-form-type="other"
        className={cn('pr-11', !visible && '[-webkit-text-security:disc]', className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-1/2 right-1 -translate-y-1/2"
        aria-label={visible ? toggleLabel.hide : toggleLabel.show}
        aria-pressed={visible}
        aria-controls={id}
        disabled={disabled || toggleDisabled}
        onClick={onToggleVisible}
      >
        {visible ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
      </Button>
    </div>
  );
}
