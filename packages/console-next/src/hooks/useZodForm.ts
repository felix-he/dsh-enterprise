/**
 * @file 表单实例 Hook
 * @desc 研发标准 §8.1 基线的唯一入口：zodResolver + mode onSubmit + reValidateMode onChange（首次提交前不报错，
 *   之后实时校验）；表单类型由 schema 推导（输入 z.input、提交值 z.output），不手写第二份 interface。
 *   关闭 rhf 自带的错误聚焦，首个错误字段的滚动与聚焦由 FormDialog 按 DOM 顺序统一处理（§8.3）
 * @author TraeCode
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type DefaultValues, type FieldValues } from 'react-hook-form';
import type { z } from 'zod';

export function useZodForm<TInput extends FieldValues, TOutput extends FieldValues>(
  schema: z.ZodType<TOutput, TInput>,
  defaultValues: DefaultValues<TInput>,
) {
  return useForm<TInput, unknown, TOutput>({
    resolver: zodResolver(schema),
    defaultValues,
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false,
  });
}
