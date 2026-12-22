/**
 * @file 探测模型条目
 * @desc 与 server discover-parse DiscoveredModel 及 GET discover-models 响应 models[] 同形。
 * @author felix-he
 */
import type { AdminReasoningEffort, InputType } from '@/contracts/model-providers';

export interface DiscoveredModelPayload {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputTypes: InputType[];
  reasoningEfforts?: AdminReasoningEffort[];
}
