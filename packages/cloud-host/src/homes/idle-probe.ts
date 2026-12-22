/**
 * @file 云 home 空闲探针
 * @desc 空闲指没有进行中的 agent 回合；默认恒为空闲，测试可注入。
 * @author felix-he
 */
export interface IdleProbe {
  hasActiveAgentTurn(homeHostPath: string): Promise<boolean>;
}

/** 生产默认：不读会话正文，视其为空闲 */
export const defaultIdleProbe: IdleProbe = {
  /** 默认实现：不探测会话，恒为空闲 */
  async hasActiveAgentTurn() {
    return false;
  },
};
