/**
 * @file 插件安装后装载说明
 * @desc 按官方 profile 给出装载时机与重启指引；安装结果携带 loadEffectNote、
 *   restartCallout，供面板与 plugin_install 工具原文呈现（面板不自行解析 profile）。
 * @author felix-he
 */

const DESKTOP_LOAD_EFFECT_NOTE =
  '（插件装载发生在桌面进程启动期——请完全退出并重启 DeepSeek Harness，重启后的新会话即可使用；仅新开会话不会装载）';

const WEB_LOAD_EFFECT_NOTE =
  '（插件装载发生在此云 home 进程重启后——请重启该云 home 后重新打开会话即可使用）';

const DESKTOP_REINSTALLED_TAIL = '（版本与当前一致，幂等收敛；插件须重启桌面后生效）';

const WEB_REINSTALLED_TAIL = '（版本与当前一致，幂等收敛；插件须在本云 home 进程重启后生效）';

/** 安装成功文案中的装载说明句（按 profile） */
export function pluginLoadEffectNote(profile) {
  return profile === 'web' ? WEB_LOAD_EFFECT_NOTE : DESKTOP_LOAD_EFFECT_NOTE;
}

/** 重新安装（幂等）结果的头句后缀（按 profile） */
export function pluginReinstalledTail(profile) {
  return profile === 'web' ? WEB_REINSTALLED_TAIL : DESKTOP_REINSTALLED_TAIL;
}

/** 面板 callout 短句（按 profile，桌面与 locale 对齐） */
export function pluginRestartCallout(profile) {
  return profile === 'web' ? '请重启此云 home 后重新打开会话' : '请完全退出并重启 DeepSeek Harness';
}
