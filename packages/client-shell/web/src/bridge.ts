/**
 * @file 启动器前端桥接层（宿主/mock 双模式）
 * @desc 协议唯一事实源 = src/launcher/gui.ts（仅 import type 消费，不复制类型定义）。
 *   宿主模式（window.chrome.webview——WebView2 注入；Chromium 浏览器的 window.chrome 无
 *   webview 属性，以此判定宿主）：message 事件收指令（e.data = 宿主注入的 JSON 字符串，
 *   \uXXXX ASCII 转义兼容），postMessage 回事件；busy 布尔变化时 postMessage 内部消息
 *   {__hostState:{busy:true/false}}——宿主据此镜像 busy 决定关窗二次确认，不转发给 Node。
 *   mock 模式（非宿主 + URL 参数 ?mock=1&scenario=<name>）：按场景播放假指令流（每条间隔
 *   ~600ms），事件仅 console.log；非宿主且无 mock 参数 → login 静态初始态。
 * @author felix-he
 */
import type { GuiCommand, GuiEvent } from '../../src/launcher/gui.js';

/** 指令订阅者（宿主注入或 mock 播放，均已解析为 GuiCommand） */
export type CommandListener = (command: GuiCommand) => void;

/** WebView2 注入的宿主桥对象（仅宿主模式存在） */
interface HostWebview {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

declare global {
  interface Window {
    chrome?: { webview?: HostWebview };
  }
}

export type BridgeMode = 'host' | 'mock' | 'static';

export interface LauncherBridge {
  /** 当前桥模式（host=WebView2 宿主 / mock=场景播放 / static=login 静态态） */
  readonly mode: BridgeMode;
  /** 订阅下行指令；mock 模式首次订阅即开始播放 */
  onCommand(listener: CommandListener): void;
  /** 上行 GuiEvent（宿主 postMessage / 非 mock 环境仅 console.log） */
  sendEvent(event: GuiEvent): void;
  /** busy 镜像：busy 布尔变化时由调用方触发；仅宿主模式实际发出 */
  notifyBusyChanged(busy: boolean): void;
}

/** mock 步骤文案（与 flow.ts STEPS 同源——真机由 Node init 指令下发，此处仅供走查） */
const FLOW_STEP_LABELS: string[] = [
  '检查企业更新',
  '同步企业装配包',
  '安装企业插件',
  '同步专家与副本',
  '同步模型配置',
  '改用企业更新地址',
  '校验桌面版本',
  '写回配置并刷新凭据',
  '启动桌面',
];

/** mock 指令流场景（URL：?mock=1&scenario=<name>；未知场景回退 login） */
const MOCK_SCENARIOS: Record<string, readonly GuiCommand[]> = {
  login: [], // 初始态：登录表单静置
  flow: [
    { type: 'init', labels: FLOW_STEP_LABELS, loginMethods: ['password'] },
    { type: 'progress', stepIndex: 0, state: 'done', message: '企业更新检查完成' },
    { type: 'progress', stepIndex: 1, state: 'running', message: '正在下载并校验企业装配包…' },
    { type: 'progress', stepIndex: 1, state: 'done', message: '同步企业装配包完成' },
    { type: 'progress', stepIndex: 2, state: 'done', message: '安装企业插件完成' },
    { type: 'progress', stepIndex: 3, state: 'done', message: '同步专家与副本完成' },
    { type: 'progress', stepIndex: 4, state: 'done', message: '同步模型配置完成' },
    { type: 'progress', stepIndex: 5, state: 'done', message: '改用企业更新地址完成' },
    { type: 'progress', stepIndex: 6, state: 'done', message: '校验桌面版本完成' },
    { type: 'progress', stepIndex: 7, state: 'done', message: '写回配置并刷新凭据完成' },
    { type: 'progress', stepIndex: 8, state: 'running', message: '启动桌面…' },
    { type: 'success', message: '配置完成，正在启动企业桌面…' },
  ],
  'flow-error': [
    { type: 'init', labels: FLOW_STEP_LABELS, loginMethods: ['password'] },
    { type: 'progress', stepIndex: 0, state: 'done', message: '企业更新检查完成' },
    { type: 'progress', stepIndex: 1, state: 'running', message: '同步企业装配包…' },
    { type: 'error', stepIndex: 1, message: '同步失败：无法连接企业服务器（请检查网络后重试）。' },
  ],
  upgrade: [
    {
      type: 'prompt',
      promptKind: 'desktop-upgrade',
      title: '发现桌面新版本',
      message: '检测到企业桌面新版本 v1.2.0。升级约需 3-5 分钟，期间请勿关闭窗口。是否立即升级？',
      acceptLabel: '立即升级',
      declineLabel: '暂不升级',
    },
    { type: 'upgrade-progress', phase: 'download', percent: 8, message: '正在下载升级包…' },
    { type: 'upgrade-progress', phase: 'download', percent: 35, message: '正在下载升级包…' },
    { type: 'upgrade-progress', phase: 'download', percent: 66, message: '正在下载升级包…' },
    { type: 'upgrade-progress', phase: 'download', percent: 92, message: '正在下载升级包…' },
    { type: 'upgrade-progress', phase: 'download', percent: 100, message: '下载完成。' },
    { type: 'upgrade-progress', phase: 'install', message: '正在安装升级包（时长取决于包体）…' },
    { type: 'prompt-close' },
  ],
  notice: [
    { type: 'notice', message: '检测到本机配置已存在，本次登录将直接复用现有配置。' },
    { type: 'prompt-close' },
  ],
  'check-update': [{ type: 'check-update-done', message: '检查完成：当前已是最新版本。' }],
  'login-error': [{ type: 'login-error', message: '用户名或密码错误，请重试。' }],
};

/** mock 指令播放间隔（~600ms/条） */
const MOCK_COMMAND_INTERVAL_MS = 600;

/**
 * 宽容解析宿主注入体：字符串走 JSON.parse（\uXXXX ASCII 转义免疫代码页差异）；
 * 已是对象直用；坏包/非指令静默丢弃（哑渲染器契约：仅接受协议内指令）
 * @param data 宿主 message 事件载荷
 * @returns 协议内指令；无法解析返回 null
 */
function parseCommand(data: unknown): GuiCommand | null {
  try {
    const obj: unknown = typeof data === 'string' ? JSON.parse(data) : data;
    if (typeof obj === 'object' && obj !== null && 'type' in obj) return obj as GuiCommand;
    return null;
  } catch {
    return null;
  }
}

/**
 * 创建启动器桥（模块内单次调用）
 * @returns 宿主/mock/static 三模式桥
 */
export function createLauncherBridge(): LauncherBridge {
  const host: HostWebview | undefined = window.chrome?.webview;
  const listeners = new Set<CommandListener>();
  const lastBusy: { value: boolean | null } = { value: null };
  let mockStarted = false;
  let scenario: readonly GuiCommand[] | null = null;
  let mode: BridgeMode = 'static';

  const dispatch = (command: GuiCommand): void => {
    for (const listener of listeners) listener(command);
  };

  if (host) {
    mode = 'host';
    host.addEventListener('message', (event) => {
      const command = parseCommand(event.data);
      if (command) dispatch(command);
    });
  } else {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mock') === '1') {
      mode = 'mock';
      const name = params.get('scenario') ?? 'login';
      const commands = MOCK_SCENARIOS[name];
      if (commands) {
        scenario = commands;
      } else {
        console.warn(
          `[launcher-mock] 未知场景「${name}」（可用：${Object.keys(MOCK_SCENARIOS).join('、')}），回退 login 静态态。`,
        );
      }
    }
  }

  return {
    mode,
    onCommand(listener) {
      listeners.add(listener);
      // mock 首个订阅（main 挂载）后开始播放：与 ready 握手时序一致，宿主 init 不会抢跑
      if (mode === 'mock' && !mockStarted) {
        mockStarted = true;
        scenario?.forEach((command, i) => {
          setTimeout(() => dispatch(command), MOCK_COMMAND_INTERVAL_MS * (i + 1));
        });
      }
    },
    sendEvent(event) {
      if (host) host.postMessage(event);
      else console.log('[launcher] event', event);
    },
    notifyBusyChanged(busy) {
      if (!host) return; // busy 镜像仅宿主模式
      if (lastBusy.value === busy) return; // 仅布尔变化时上报
      lastBusy.value = busy;
      host.postMessage({ __hostState: { busy } });
    },
  };
}
