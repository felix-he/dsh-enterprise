/**
 * @file 启动器前端入口
 * @desc 组装桥（宿主/mock）→ 状态机 reducer → Preact 视图。全部状态变更经 apply() 唯一入口：
 *   busy 布尔变化时经桥镜像给 C# 宿主（{__hostState:{busy}}——宿主据此决定关窗二次确认，
 *   不转发 Node）；页面加载完成立即回传 ready（对齐旧壳 Shown → ready 握手）。
 * @author felix-he
 */
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createLauncherBridge, type LauncherBridge } from './bridge.js';
import { setSavedLauncherUsername } from './saved-username.js';
import { INITIAL_LAUNCHER_STATE, launcherReducer, type LauncherState } from './state.js';
import { LauncherView, type LauncherActions } from './view.js';
import './style.css';

/** 「忘记密码」行内提示（零后端，不跳转、不弹窗；规范 C7、§7.7） */
const FORGOT_PASSWORD_HINT = '请联系企业管理员重置密码。';

function LauncherApp({ bridge }: { bridge: LauncherBridge }) {
  const [state, setState] = useState(INITIAL_LAUNCHER_STATE);
  // 最新态镜像：指令订阅只挂一次，回调经 ref 读最新状态（避免闭包过期）
  const stateRef = useRef(INITIAL_LAUNCHER_STATE);
  // busy 上次镜像值：仅布尔变化时通知宿主（busy 镜像契约）
  const busyRef = useRef(INITIAL_LAUNCHER_STATE.busy);
  /** 最近一次通过本地校验并提交的登录用户名（登录步 done 时写入 localStorage） */
  const pendingLoginUsernameRef = useRef<string | null>(null);

  /** 唯一状态入口：先镜像 busy 变化再落库（指令归约与用户动作共用） */
  const apply = (updater: (prev: LauncherState) => LauncherState): void => {
    const next = updater(stateRef.current);
    stateRef.current = next;
    if (next.busy !== busyRef.current) {
      busyRef.current = next.busy;
      bridge.notifyBusyChanged(next.busy);
    }
    setState(next);
  };

  // 用户动作（busy 语义照旧壳：login/check-update/retry 点击置 true；覆盖面板按钮不改 busy）
  const actions: LauncherActions = {
    login(username, password) {
      const prev = stateRef.current;
      if (prev.busy) return; // busy 期间点击无效（旧壳一致）
      const user = username.trim();
      if (!user || !password) {
        // 旧壳本地校验：红字提示
        apply((s) => ({
          ...s,
          loginMessage: '请输入用户名与密码。',
          loginMessageTone: 'firebrick',
        }));
        return;
      }
      // 登录在登录框完成。成功后的第一条进度才进入编排面板。
      pendingLoginUsernameRef.current = user;
      apply((s) => ({
        ...s,
        busy: true,
        loginMessage: '正在登录…',
        loginMessageTone: 'black',
        showRetry: false,
      }));
      bridge.sendEvent({ event: 'login', username: user, password });
    },
    checkUpdate() {
      if (stateRef.current.busy) return;
      apply((s) => ({ ...s, busy: true })); // Node 侧经 check-update-done 复位
      bridge.sendEvent({ event: 'check-update' });
    },
    forgotPassword() {
      // 单条互斥：点击即用本提示覆盖任何登录错误；已在显示时再次点击则隐藏（切换语义）
      apply((s) =>
        s.loginMessage === FORGOT_PASSWORD_HINT
          ? { ...s, loginMessage: '' }
          : { ...s, loginMessage: FORGOT_PASSWORD_HINT, loginMessageTone: 'black' },
      );
    },
    clearLoginMessage() {
      if (!stateRef.current.loginMessage) return;
      apply((s) => ({ ...s, loginMessage: '' }));
    },
    retry() {
      if (stateRef.current.busy) return;
      apply((s) => ({ ...s, busy: true, showRetry: false })); // 旧壳：点击即隐藏重试按钮
      bridge.sendEvent({ event: 'retry' });
    },
    promptAccept() {
      const overlay = stateRef.current.overlay;
      if (overlay?.kind !== 'prompt' || !overlay.promptKind) return;
      apply((s) => (s.overlay ? { ...s, overlay: { ...s.overlay, buttonsDisabled: true } } : s));
      bridge.sendEvent({ event: 'prompt-accept', promptKind: overlay.promptKind });
    },
    promptDecline() {
      const overlay = stateRef.current.overlay;
      if (overlay?.kind !== 'prompt' || !overlay.promptKind) return;
      apply((s) => (s.overlay ? { ...s, overlay: { ...s.overlay, buttonsDisabled: true } } : s));
      bridge.sendEvent({ event: 'prompt-decline', promptKind: overlay.promptKind });
    },
    noticeAck() {
      const overlay = stateRef.current.overlay;
      if (overlay?.kind !== 'notice') return;
      apply((s) => (s.overlay ? { ...s, overlay: { ...s.overlay, buttonsDisabled: true } } : s));
      bridge.sendEvent({ event: 'notice-ack' });
    },
  };

  useEffect(() => {
    bridge.onCommand((command) => {
      if (command.type === 'login-error') pendingLoginUsernameRef.current = null;
      if (command.type === 'progress' && pendingLoginUsernameRef.current) {
        setSavedLauncherUsername(pendingLoginUsernameRef.current);
        pendingLoginUsernameRef.current = null;
      }
      apply((prev) => launcherReducer(prev, command));
    });
    bridge.sendEvent({ event: 'ready' }); // 页面加载完成立即上报 ready
  }, [bridge]);

  return <LauncherView state={state} actions={actions} />;
}

render(<LauncherApp bridge={createLauncherBridge()} />, document.body);
