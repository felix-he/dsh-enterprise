/**
 * @file 消费引导技能定义结构单测
 * @desc plugin-market-guide 注册面形状与内容事实锚点断言。内容的事实正确性不可单测
 *   （无 DSH 运行时），由真机走查与消费端工具契约对齐保障；锚点断言防内容演进时
 *   关键事实（工具引用、安装位、遮蔽分层）静默丢失。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { marketGuideSkill } from '../lib/market-guide.js';

// 锚点 = 引导内容必须保有的事实面：两个消费端工具引用、市场安装位、遮蔽排查涉及的
// 各装载层（项目层 / 项目 agent 层 / preset 携带 / 用户层 / 跨 agent 根）、插件生效须
// desktop 重启桌面 / web 重启云 home、GUI
// 面板通道（侧栏图形入口与会话内工具并存——同一市场目录与安装事务）、插件本机更新时
// 收录更新且不回退（「最新」= 最近一次已发布版本）。
const CONTENT_ANCHORS = [
  'plugin_market',
  'plugin_install',
  'plugin_submit',
  '$DSH_HOME/skills',
  '.dsh/skills',
  '.agents/skills',
  'customSkillDirs',
  '重启 DeepSeek Harness',
  '重启该云 home',
  '侧栏',
  '面板',
  '最近一次已经发布',
  '本机更新',
  '收录更新',
  '不提供回退',
];

describe('plugin-market-guide 技能定义', () => {
  it('注册面形状：kebab 名、runtime 来源、调用双开', () => {
    expect(marketGuideSkill.name).toBe('plugin-market-guide');
    expect(marketGuideSkill.source).toBe('runtime');
    expect(marketGuideSkill.invocation).toEqual({
      modelInvocable: true,
      userInvocable: true,
    });
  });

  it('description 非空且含消费触发语', () => {
    expect(marketGuideSkill.description).toBeTruthy();
    expect(marketGuideSkill.description).toContain('市场');
    expect(marketGuideSkill.description).toContain('不生效');
  });

  it('content 非空且含全部事实锚点', () => {
    expect(marketGuideSkill.content).toBeTruthy();
    for (const anchor of CONTENT_ANCHORS) {
      expect(marketGuideSkill.content).toContain(anchor);
    }
  });
});
