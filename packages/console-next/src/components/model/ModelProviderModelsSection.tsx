/**
 * @file 模型提供商对话框 · 模型目录
 * @desc 参考桌面模型页：折叠行 + 展开详情；推理等级按模型配置；§4.4 获取可用模型。
 * @author felix-he
 */
import { useCallback, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import type { UseFormReturn } from 'react-hook-form';
import { useFieldArray } from 'react-hook-form';
import { toast } from 'sonner';

import { discoverModelProviders, discoverModelProvidersWithKey } from '@/contracts/model-providers';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { canStartDiscover, DISCOVER_ERRORS, resolveDiscoverModelIds } from '@/lib/model-discover';
import type { DiscoveredModelPayload } from '@/lib/discovered-model';
import { mergeSelectedDiscoveredModels } from '@/lib/merge-discovered-models';
import { defaultModelRow, type ModelProviderFormValues } from '@/lib/model-provider-form';

import { DiscoverLoadingLabel, DiscoverModelsDialog } from './DiscoverModelsDialog';
import { ModelProviderModelReasoning } from './ModelProviderModelReasoning';

export function ModelProviderModelsSection({
  form,
  disabled,
  creating,
  providerId,
  apiKeySaved,
}: {
  form: UseFormReturn<ModelProviderFormValues>;
  disabled?: boolean;
  creating: boolean;
  providerId?: string;
  apiKeySaved: boolean;
}) {
  const models = useFieldArray({ control: form.control, name: 'models' });
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [discovering, setDiscovering] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerModels, setPickerModels] = useState<DiscoveredModelPayload[]>([]);

  const protocol = form.watch('protocol');
  const baseUrl = form.watch('baseUrl');
  const apiKey = form.watch('apiKey');

  const toggle = useCallback((index: number) => {
    setExpanded((prev) => ({ ...prev, [index]: !prev[index] }));
  }, []);

  const modelCount = models.fields.length;

  const runDiscover = async () => {
    const plan = canStartDiscover({
      creating,
      providerId,
      apiKeySaved,
      protocol,
      baseUrl: baseUrl ?? '',
      apiKey: apiKey ?? '',
    });
    if (!plan.ok) {
      toast.error(plan.error);
      return;
    }

    setDiscovering(true);
    try {
      const result = await resolveDiscoverModelIds(plan, {
        discoverOnServer: discoverModelProviders,
        discoverWithKey: discoverModelProvidersWithKey,
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setPickerModels(result.models);
      setPickerOpen(true);
    } catch {
      toast.error(DISCOVER_ERRORS.failed);
    } finally {
      setDiscovering(false);
    }
  };

  const handleAddSelected = (ids: string[]) => {
    const idSet = new Set(ids);
    const selected = pickerModels.filter((m) => idSet.has(m.id));
    const current = form.getValues('models');
    const merged = mergeSelectedDiscoveredModels(current, selected);
    models.replace(merged);
    form.trigger('models');
  };

  return (
    <div className="flex flex-col gap-3">
      <FormField
        control={form.control}
        name="models"
        render={() => (
          <FormItem className="space-y-0">
            <FormMessage />
          </FormItem>
        )}
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">模型目录</h3>
          <p className="text-xs text-muted-foreground">
            {modelCount > 0 ? '已自定义模型目录' : '尚未添加模型'}
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-auto gap-1 px-1 text-xs text-muted-foreground"
          disabled={disabled || discovering}
          onClick={() => void runDiscover()}
        >
          <DiscoverLoadingLabel loading={discovering} />
        </Button>
      </div>

      <DiscoverModelsDialog
        open={pickerOpen}
        models={pickerModels}
        onOpenChange={setPickerOpen}
        onAddSelected={handleAddSelected}
      />

      <ul className="flex flex-col gap-2">
        {models.fields.map((field, index) => {
          const isOpen = expanded[index] === true;
          const summaryId = form.watch(`models.${index}.id`);
          return (
            <li key={field.id} className="rounded-lg border bg-card">
              <div className="flex items-center gap-2 p-2">
                <FormField
                  control={form.control}
                  name={`models.${index}.displayName`}
                  render={({ field: f }) => (
                    <FormItem className="min-w-0 flex-1 space-y-0">
                      <FormControl>
                        <Input
                          {...f}
                          placeholder="显示名"
                          disabled={disabled}
                          className="h-8 text-sm"
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`models.${index}.id`}
                  render={({ field: f }) => (
                    <FormItem className="min-w-0 flex-1 space-y-0">
                      <FormControl>
                        <Input
                          {...f}
                          placeholder="模型 id"
                          disabled={disabled}
                          className="h-8 font-mono text-sm"
                          autoComplete="off"
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0"
                  disabled={disabled}
                  aria-expanded={isOpen}
                  aria-label={isOpen ? '收起模型详情' : `展开模型 ${summaryId || index + 1} 详情`}
                  onClick={() => toggle(index)}
                >
                  {isOpen ? (
                    <ChevronDownIcon className="size-4" />
                  ) : (
                    <ChevronRightIcon className="size-4" />
                  )}
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0 text-muted-foreground"
                  disabled={disabled || models.fields.length <= 1}
                  aria-label="删除模型"
                  onClick={() => {
                    models.remove(index);
                    setExpanded((prev) => {
                      const next = { ...prev };
                      delete next[index];
                      return next;
                    });
                  }}
                >
                  <Trash2Icon className="size-4" />
                </Button>
              </div>

              {isOpen ? (
                <div className="flex flex-col gap-3.5 border-t px-3 py-3">
                  <FormField
                    control={form.control}
                    name={`models.${index}.id`}
                    render={() => (
                      <FormItem className="hidden">
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`models.${index}.displayName`}
                    render={() => (
                      <FormItem className="hidden">
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <FormField
                      control={form.control}
                      name={`models.${index}.contextWindow`}
                      render={({ field: f }) => (
                        <FormItem>
                          <FormLabel>上下文窗口</FormLabel>
                          <FormControl>
                            <Input
                              {...f}
                              placeholder="256K"
                              disabled={disabled}
                              className="tabular-nums"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`models.${index}.maxOutput`}
                      render={({ field: f }) => (
                        <FormItem>
                          <FormLabel>最大输出 token 数</FormLabel>
                          <FormControl>
                            <Input
                              {...f}
                              placeholder="32K"
                              disabled={disabled}
                              className="tabular-nums"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <FormLabel>输入类型</FormLabel>
                    <div className="flex flex-wrap gap-4">
                      <FormField
                        control={form.control}
                        name={`models.${index}.inputText`}
                        render={({ field: f }) => (
                          <FormItem className="flex flex-row items-center gap-2 space-y-0">
                            <FormControl>
                              <Checkbox
                                checked={f.value}
                                disabled={disabled}
                                onCheckedChange={(checked) => f.onChange(checked === true)}
                              />
                            </FormControl>
                            <FormLabel className="font-normal">文本</FormLabel>
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name={`models.${index}.inputImage`}
                        render={({ field: f }) => (
                          <FormItem className="flex flex-row items-center gap-2 space-y-0">
                            <FormControl>
                              <Checkbox
                                checked={f.value}
                                disabled={disabled}
                                onCheckedChange={(checked) => f.onChange(checked === true)}
                              />
                            </FormControl>
                            <FormLabel className="font-normal">图片</FormLabel>
                          </FormItem>
                        )}
                      />
                    </div>
                    <FormField
                      control={form.control}
                      name={`models.${index}.inputText`}
                      render={() => (
                        <FormItem>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <ModelProviderModelReasoning form={form} modelIndex={index} disabled={disabled} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        disabled={disabled}
        onClick={() => models.append(defaultModelRow())}
      >
        <PlusIcon className="size-4" />
        添加模型
      </Button>
    </div>
  );
}
