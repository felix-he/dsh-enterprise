/**
 * @file 启动器视图骨架（Preact）
 * @desc 品牌分栏：.app 左右分栏（aside.brand-pane 品牌区——内联 SVG logo + 产品名主副标 +
 *   底部 slogan、中部主空间预留后期扫码视图；main.content-pane 内容区），布局为常规文档流
 *   （已废除绝对定位复刻稿）；设计令牌见 style.css :root。
 *   三面板：登录表单 / 编排步骤列表 / 全遮盖覆盖层（仍挂 .app 级，inset:0 盖全窗）。
 *   登录/编排两面板常驻 DOM 仅切换可见性（旧壳 Show-Login/Show-Flow 语义——切回登录时输入保留）。
 *   登录方式按 init.loginMethods 经 LOGIN_METHOD_VIEWS 注册表渲染组件位（本期仅 password——
 *   后期加 'wechat-qr' 等只需扩表与新增方式组件，不动登录面板骨架）。
 *   哑渲染契约：仅消费 LauncherState、仅经 LauncherActions 上报，业务语义全在状态机（state.ts）。
 * @author felix-he
 */
import { type ComponentType, type Ref } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { getSavedLauncherUsername } from './saved-username.js';
import type { LauncherState } from './state.js';

/** 用户动作集（main.tsx 实现；上行对齐 GuiEvent 事件全集） */
export interface LauncherActions {
  login(username: string, password: string): void;
  checkUpdate(): void;
  /** 忘记密码：零后端，仅切换提示行文案（规范 C7、§7.7） */
  forgotPassword(): void;
  /** 编辑任一字段时清除提示行（规范 C5、§7.3） */
  clearLoginMessage(): void;
  retry(): void;
  promptAccept(): void;
  promptDecline(): void;
  noticeAck(): void;
}

interface ViewProps {
  state: LauncherState;
  actions: LauncherActions;
}

/** 步骤状态前缀（旧壳 ▶=running / ✓=done / ✗=failed 标记；pending 无前缀）——
 *  协议文案不动，状态色经 step-<status> 类由 style.css 消费 */
const STEP_MARKS = {
  pending: '',
  running: '▶ ',
  done: '✓ ',
  failed: '✗ ',
} as const;

export function LauncherView({ state, actions }: ViewProps) {
  return (
    <div class="app">
      {/* 左品牌区（Task 2 做实）：内联 SVG logo + 产品名主副标 + 底部 slogan，色值/字号全部
          消费 style.css 品牌令牌；中部主空间为后期扫码视图落位区（见下方分节注释） */}
      <aside class="brand-pane">
        <div class="brand-head">
          {/* 品牌徽标：圆角方块 + 内留白，foreignObject flex 居中「企」（优于 SVG text 的 CJK 基线）；纯装饰 */}
          <svg class="brand-logo" viewBox="0 0 48 48" aria-hidden="true">
            <defs>
              <linearGradient id="dsh-logo-gradient" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" style={{ stopColor: 'var(--brand-primary-light)' }} />
                <stop offset="1" style={{ stopColor: 'var(--brand-primary-deep)' }} />
              </linearGradient>
            </defs>
            <rect
              x="4"
              y="4"
              width="40"
              height="40"
              rx="10"
              ry="10"
              fill="url(#dsh-logo-gradient)"
            />
            <foreignObject x="4" y="4" width="40" height="40">
              <div
                xmlns="http://www.w3.org/1999/xhtml"
                style={{
                  margin: 0,
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--brand-text)',
                  fontFamily: "'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif",
                  fontSize: '18px',
                  fontWeight: 600,
                  lineHeight: 1,
                }}
              >
                企
              </div>
            </foreignObject>
          </svg>
          <div class="brand-name">
            <div class="brand-title">智能体工作台</div>
            <div class="brand-subtitle">企业版</div>
          </div>
        </div>

        {/*
         * —— 后期扫码视图落位区（本期仅布局占位注释，不实现任何扫码代码/假二维码）——
         * loginMethods 含 'wechat-qr' 时，扫码主视图（二维码 + 刷新/切换登录方式控件）将
         * 占据此处左区主空间（brand-head 与底部 brand-slogan 之间，flex:1 伸展）；届时
         * 品牌信息上收，扫码方式组件经 LOGIN_METHOD_VIEWS 扩表落位。本期保持留白。
         */}
        <div class="brand-slogan">企业级 AI 智能体工作台</div>
      </aside>
      <main class="content-pane">
        <LoginPanel state={state} actions={actions} />
        <FlowPanel state={state} actions={actions} />
      </main>
      {state.overlay ? <OverlayPanel state={state} actions={actions} /> : null}
    </div>
  );
}

/** 登录面板：标题 + 登录方式区（按 init.loginMethods 渲染）+「检查更新」次级按钮 + 消息区（红=login-error、黑=check-update-done） */
function LoginPanel({ state, actions }: ViewProps) {
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  /** 挂载时读一次缓存（非受控 defaultValue，切回登录面板不重读） */
  const defaultUsername = useMemo(() => getSavedLauncherUsername(), []);

  useEffect(() => {
    if (state.panel !== 'login' || state.busy || state.overlay) return;
    const tick = requestAnimationFrame(() => {
      const user = (usernameRef.current?.value ?? defaultUsername).trim();
      const target = user ? passwordRef.current : usernameRef.current;
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(tick);
  }, [state.panel, state.busy, state.overlay, defaultUsername]);

  return (
    <form
      class="login-panel"
      style={{ display: state.panel === 'login' ? 'flex' : 'none' }}
      onSubmit={(e) => {
        e.preventDefault(); // Enter=登录（旧壳 AcceptButton 语义；busy 由 action 内部拦截）
        actions.login(usernameRef.current?.value ?? '', passwordRef.current?.value ?? '');
      }}
    >
      <div class="panel-title login-title">登录</div>
      <p class="login-lead">使用企业账号登录工作台</p>
      <div class="login-methods">
        {state.loginMethods.map((method) => {
          const MethodView = LOGIN_METHOD_VIEWS[method];
          // 未知登录方式静默跳过（哑渲染契约：仅渲染协议内已知方式）
          return MethodView ? (
            <MethodView
              key={method}
              usernameRef={usernameRef}
              passwordRef={passwordRef}
              defaultUsername={defaultUsername}
              actions={actions}
            />
          ) : null;
        })}
      </div>
      <button type="submit" class="login-submit" disabled={state.busy}>
        登录
      </button>
      {/* 提示行：常驻预留 16px、单条互斥（登录错误 / 忘记密码提示 / 检查更新结果共用）；
          超长由 CSS 省略号截断，全文经 title 呈现。语义色经 tone-<tone> 类消费 */}
      <div
        class={`login-message tone-${state.loginMessageTone}`}
        role="alert"
        aria-live="assertive"
        title={state.loginMessage || undefined}
      >
        {state.loginMessage}
      </div>
      {/* 右下角落位：绝对定位相对 .content-pane，不参与表单居中；随登录面板同一 display 切换 */}
      <button type="button" class="check-update" onClick={() => actions.checkUpdate()}>
        检查更新
      </button>
    </form>
  );
}

/** 登录方式组件位 props：输入 ref 由 LoginPanel 持有（Enter=登录 经外层 form submit 触发） */
interface LoginMethodViewProps {
  usernameRef: Ref<HTMLInputElement>;
  passwordRef: Ref<HTMLInputElement>;
  defaultUsername: string;
  actions: LauncherActions;
}

/**
 * 登录方式组件位注册表：key = init.loginMethods 协议值。后期加 'wechat-qr' 等登录方式
 * 只需新增方式组件 + 扩本表，不动 LoginPanel 骨架与状态机
 */
const LOGIN_METHOD_VIEWS: Record<string, ComponentType<LoginMethodViewProps>> = {
  password: PasswordLoginForm,
};

/** password 方式：账号密码表单（label 位于输入框上方，字段高 68 = 20 + 8 + 40） */
function PasswordLoginForm({
  usernameRef,
  passwordRef,
  defaultUsername,
  actions,
}: LoginMethodViewProps) {
  return (
    <>
      <div class="field">
        <label class="login-label" for="launcher-username">
          用户名
        </label>
        <input
          id="launcher-username"
          ref={usernameRef}
          class="login-input"
          type="text"
          autocomplete="username"
          defaultValue={defaultUsername}
          onInput={() => actions.clearLoginMessage()}
        />
      </div>
      <div class="field">
        <label class="login-label" for="launcher-password">
          密码
        </label>
        <input
          id="launcher-password"
          ref={passwordRef}
          class="login-input"
          type="password"
          autocomplete="current-password"
          onInput={() => actions.clearLoginMessage()}
        />
        {/* DOM 顺序在 input 之后，Tab 顺序为 输入 → 忘记密码；视觉位于 label 行右端 */}
        <button type="button" class="field-link" onClick={() => actions.forgotPassword()}>
          忘记密码
        </button>
      </div>
    </>
  );
}

/**
 * 编排面板：标题「正在准备企业桌面…」+ 动态步骤列表（init 生成、progress 逐项点亮，文档流
 * 逐行布局）+ 状态行 + error 时的「重 试」按钮
 */
function FlowPanel({ state, actions }: ViewProps) {
  return (
    <div class="flow-panel" style={{ display: state.panel === 'flow' ? 'flex' : 'none' }}>
      <div class="panel-title flow-title">正在准备企业桌面…</div>
      {state.steps.map((step, i) => (
        <div key={i} class={`step step-${step.status}`}>
          {STEP_MARKS[step.status]}
          {step.label}
        </div>
      ))}
      <div class={`flow-status tone-${state.statusTone}`}>{state.statusMessage}</div>
      {state.showRetry ? (
        <button type="button" class="btn btn-retry" onClick={() => actions.retry()}>
          重 试
        </button>
      ) : null}
    </div>
  );
}

/**
 * 覆盖面板：全遮盖置顶层（z-index 盖住登录/编排）。prompt=标题/文案/双按钮（点击即禁用防
 * 双击重复回传）；notice=单按钮「继 续」；upgrade=进度条（download=连续百分比 / install=跑马灯）
 */
function OverlayPanel({ state, actions }: ViewProps) {
  const overlay = state.overlay;
  if (!overlay) return null;
  return (
    <div class="overlay">
      <div class="panel-title overlay-title">{overlay.title}</div>
      {/* overlay 消息无 tone 字段：统一挂中性黑 tone 类，与登录消息区/状态行同一语义色体系 */}
      <div class="overlay-message tone-black">{overlay.message}</div>
      {overlay.kind === 'upgrade' ? (
        <div class="upgrade-bar">
          {overlay.phase === 'install' ? (
            <div class="upgrade-bar-marquee-fill" />
          ) : (
            <div class="upgrade-bar-fill" style={{ width: `${overlay.percent ?? 0}%` }} />
          )}
        </div>
      ) : (
        <div class="overlay-actions">
          {/* 接受=主按钮级（brand 底色）/ 拒绝=次级按钮级（白底描边），视觉层级拉开；
              buttonsDisabled 禁用态经 .btn:disabled 灰态透传 */}
          <button
            type="button"
            class="btn btn-primary btn-accept"
            disabled={overlay.buttonsDisabled}
            onClick={() =>
              overlay.kind === 'notice' ? actions.noticeAck() : actions.promptAccept()
            }
          >
            {overlay.acceptLabel}
          </button>
          {overlay.kind === 'prompt' ? (
            <button
              type="button"
              class="btn btn-decline"
              disabled={overlay.buttonsDisabled}
              onClick={() => actions.promptDecline()}
            >
              {overlay.declineLabel}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
