/**
 * @file 单条模型的推理等级配置
 * @desc 开关 + 档位与 API 参数值映射表；预设档位用下拉选择。
 * @author felix-he
 */
import { CircleHelpIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import type { UseFormReturn } from 'react-hook-form';
import { useFieldArray } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { defaultReasoningEfforts, type ModelProviderFormValues } from '@/lib/model-provider-form';

const PRESET_LEVEL_OPTIONS = [
  { value: 'off', label: 'off' },
  { value: 'low', label: 'low' },
  { value: 'medium', label: 'medium' },
  { value: 'high', label: 'high' },
  { value: 'max', label: 'max' },
] as const;

export function ModelProviderModelReasoning({
  form,
  modelIndex,
  disabled,
}: {
  form: UseFormReturn<ModelProviderFormValues>;
  modelIndex: number;
  disabled?: boolean;
}) {
  const enabled = form.watch(`models.${modelIndex}.reasoningEnabled`);
  const efforts = useFieldArray({
    control: form.control,
    name: `models.${modelIndex}.reasoningEfforts`,
  });

  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <FormField
        control={form.control}
        name={`models.${modelIndex}.reasoningEnabled`}
        render={({ field }) => (
          <FormItem className="flex flex-row items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <FormLabel className="font-normal">推理等级</FormLabel>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground"
                    aria-label="推理等级说明"
                  >
                    <CircleHelpIcon className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs text-xs">
                  打开后配置档位与 API 参数值；off 的发送值可空。落盘时写入该模型条目下的
                  reasoningEfforts。
                </TooltipContent>
              </Tooltip>
            </div>
            <FormControl>
              <Switch
                checked={field.value}
                disabled={disabled}
                onCheckedChange={(checked) => {
                  field.onChange(checked);
                  if (checked && efforts.fields.length === 0) {
                    form.setValue(
                      `models.${modelIndex}.reasoningEfforts`,
                      defaultReasoningEfforts(),
                    );
                  }
                }}
              />
            </FormControl>
          </FormItem>
        )}
      />
      {enabled ? (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2 px-0.5 text-xs text-muted-foreground">
            <span>档位</span>
            <span>API 参数值</span>
            <span className="w-8" />
          </div>
          {efforts.fields.map((field, effortIndex) => (
            <div key={field.id} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
              <FormField
                control={form.control}
                name={`models.${modelIndex}.reasoningEfforts.${effortIndex}.level`}
                render={({ field: f }) => (
                  <FormItem className="min-w-0">
                    <Select
                      value={f.value || undefined}
                      onValueChange={f.onChange}
                      disabled={disabled}
                    >
                      <FormControl>
                        <SelectTrigger className="h-8 w-full min-w-0 font-mono text-sm">
                          <SelectValue placeholder="档位" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {PRESET_LEVEL_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`models.${modelIndex}.reasoningEfforts.${effortIndex}.sendValue`}
                render={({ field: f }) => (
                  <FormItem className="min-w-0">
                    <FormControl>
                      <Input
                        {...f}
                        disabled={disabled}
                        placeholder="off 可留空"
                        className="h-8 w-full"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                disabled={disabled || efforts.fields.length <= 1}
                aria-label="删除档位"
                onClick={() => efforts.remove(effortIndex)}
              >
                <Trash2Icon className="size-4" />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            disabled={disabled}
            onClick={() => efforts.append({ level: 'low', sendValue: '' })}
          >
            <PlusIcon className="size-4" />
            添加档位
          </Button>
          <FormField
            control={form.control}
            name={`models.${modelIndex}.reasoningEfforts`}
            render={() => (
              <FormItem className="hidden">
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      ) : null}
    </div>
  );
}
