/**
 * @file 登录页
 * @desc 不走 AppShell 的全屏页（§2.4 不设 /login 路由，未登录由 App 直接渲染）。
 *   视觉与字段交互对齐 v3/login.html：品牌块、必填错误（role="alert"）、密码可见切换、
 *   右上角主题切换、成功后 1.8 秒进入总览。提交级错误用表单内 Alert，不用 toast（§8.6）。
 *   服务端 401 放在密码与提交按钮之间（原型注释：保留输入值，就地修正）。
 *   不复刻原型页脚的演示口令、状态预览和「返回总览」（原型专用导航）。
 *   品牌 mark 字号按 §13.12 取 text-xs；副标题 11.5px 不在字档内，取 text-xs。
 * @author felix
 */
import { useEffect, useRef, useState } from 'react';
import {
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  LockIcon,
  MoonIcon,
  SunIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { UnauthorizedError, api, setToken } from '@/api';
import { Alert, AlertBody, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { logout, signIn } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import { useZodForm } from '@/hooks/useZodForm';
import {
  LOGIN_REDIRECT_MS,
  loginFailureMessage,
  loginSchema,
  type LoginValues,
} from '@/lib/login-form';

interface LoginResponse {
  token: string;
  expiresAt: string;
}

export function Login() {
  const navigate = useNavigate();
  const { theme, toggle } = useTheme();
  const form = useZodForm(loginSchema, { username: '', password: '' });
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [live, setLive] = useState('');
  const tokenRef = useRef<string | null>(null);
  const enteringRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  async function enterOverview() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const token = tokenRef.current;
    if (!token || enteringRef.current) return;
    enteringRef.current = true;
    navigate('/overview', { replace: true });
    try {
      await signIn(token);
    } catch (error) {
      enteringRef.current = false;
      tokenRef.current = null;
      logout();
      setSucceeded(false);
      setServerError(loginFailureMessage(error));
      setLive('登录失败：无法建立会话。');
    }
  }

  function armRedirect() {
    timerRef.current = window.setTimeout(() => {
      void enterOverview();
    }, LOGIN_REDIRECT_MS);
  }

  async function onSubmit(values: LoginValues) {
    setServerError(null);
    setSubmitting(true);
    setLive('正在验证账号，请稍候。');
    try {
      const result = await api<LoginResponse>('/api/auth/login', {
        method: 'POST',
        body: { username: values.username, password: values.password },
      });
      tokenRef.current = result.token;
      setToken(result.token);
      navigate('/overview', { replace: true });
      setSucceeded(true);
      setLive('登录成功，正在进入总览。');
      armRedirect();
    } catch (error) {
      setServerError(loginFailureMessage(error));
      setLive(
        error instanceof UnauthorizedError ? '登录失败：用户名或密码错误。' : '登录失败：请重试。',
      );
      form.setFocus('password');
    } finally {
      setSubmitting(false);
    }
  }

  function onInvalid() {
    const usernameMissing = !form.getValues('username').trim();
    if (usernameMissing) {
      form.setFocus('username');
      setLive('请检查表单：用户名未填写。');
      return;
    }
    form.setFocus('password');
    setLive('请检查表单：密码未填写。');
  }

  const usernameError = form.formState.errors.username?.message;
  const passwordError = form.formState.errors.password?.message;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12 max-[440px]:px-5 max-[440px]:pt-6 max-[440px]:pb-8 [@media(max-height:680px)]:items-start [@media(max-height:680px)]:pt-8">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="fixed top-4 right-4"
        aria-label={theme === 'dark' ? '切换到浅色' : '切换到深色'}
        aria-pressed={theme === 'dark'}
        onClick={toggle}
      >
        {theme === 'dark' ? <SunIcon className="size-4" /> : <MoonIcon className="size-4" />}
      </Button>

      <div className="w-full max-w-[400px] min-w-0">
        <div className="mb-5 flex items-center gap-2.5">
          <div
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-md bg-foreground text-xs font-bold tracking-[0.04em] text-background"
          >
            AI
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="text-meta font-semibold">智能体治理平台</span>
            <span className="text-xs text-muted-foreground">Agent Governance Platform</span>
          </div>
        </div>

        <section
          aria-labelledby="authTitle"
          className="rounded-lg border border-border bg-card p-7 shadow-xs max-[440px]:rounded-none max-[440px]:border-0 max-[440px]:bg-transparent max-[440px]:p-0 max-[440px]:pt-1 max-[440px]:shadow-none dark:shadow-sm"
        >
          {succeeded ? (
            <div className="pt-1 text-center">
              <div
                aria-hidden="true"
                className="mx-auto mb-3 grid size-10 place-items-center rounded-full border border-ok/28 bg-ok-soft text-ok"
              >
                <CheckIcon className="size-5" />
              </div>
              <h1 id="authTitle" className="text-page font-semibold tracking-[-0.01em]">
                登录成功
              </h1>
              <p className="mt-1.5 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden="true" />
                正在进入总览…
              </p>
              <Button
                type="button"
                className="mt-5 h-10 w-full"
                onClick={() => void enterOverview()}
              >
                立即进入总览
              </Button>
              <p className="mt-2.5 text-xs text-muted-foreground">
                目标页：总览（判断 · 发布链 · 阻断与待办）。1.8 秒后自动跳转，未跳转请点上方按钮。
              </p>
            </div>
          ) : (
            <div>
              <h1 id="authTitle" className="text-page font-semibold tracking-[-0.01em]">
                登录
              </h1>
              <p className="mt-1 text-xs text-muted-foreground">
                内部治理工具。账号由管理员创建，不开放自助注册。
              </p>

              <form
                className="mt-5 flex flex-col gap-4"
                aria-busy={submitting}
                noValidate
                onSubmit={form.handleSubmit(onSubmit, onInvalid)}
              >
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="username">用户名</Label>
                  <Input
                    id="username"
                    className="h-10 px-2.5 text-sm"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="请输入用户名"
                    autoFocus
                    readOnly={submitting}
                    aria-invalid={usernameError ? true : undefined}
                    aria-describedby={usernameError ? 'username-error' : undefined}
                    {...form.register('username', {
                      onChange: () => setServerError(null),
                    })}
                  />
                  {usernameError ? (
                    <p
                      id="username-error"
                      role="alert"
                      className="flex items-start gap-1.5 text-xs text-danger"
                    >
                      <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      <span>{usernameError}</span>
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="password">密码</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      className="h-10 px-2.5 pr-11 text-sm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder="请输入密码"
                      readOnly={submitting}
                      aria-invalid={passwordError ? true : undefined}
                      aria-describedby={passwordError ? 'password-error' : undefined}
                      {...form.register('password', {
                        onChange: () => setServerError(null),
                      })}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute top-1/2 right-1 -translate-y-1/2"
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      aria-pressed={showPassword}
                      aria-controls="password"
                      onClick={() => {
                        setShowPassword((shown) => !shown);
                        form.setFocus('password');
                      }}
                    >
                      {showPassword ? (
                        <EyeOffIcon className="size-4" />
                      ) : (
                        <EyeIcon className="size-4" />
                      )}
                    </Button>
                  </div>
                  {passwordError ? (
                    <p
                      id="password-error"
                      role="alert"
                      className="flex items-start gap-1.5 text-xs text-danger"
                    >
                      <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      <span>{passwordError}</span>
                    </p>
                  ) : null}
                </div>

                {serverError ? (
                  <Alert variant="danger" className="px-3 py-2.5 text-meta text-danger">
                    <TriangleAlertIcon />
                    <AlertBody>
                      <AlertTitle>{serverError}</AlertTitle>
                    </AlertBody>
                  </Alert>
                ) : null}

                <Button
                  type="submit"
                  className="h-10 w-full disabled:bg-primary/55 disabled:opacity-100"
                  disabled={submitting}
                >
                  {submitting ? (
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  {submitting ? '登录中…' : '登录'}
                </Button>
              </form>

              <div className="mt-4 flex items-start gap-1.5 border-t border-border pt-4 text-xs text-muted-foreground">
                <LockIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <p>会话有效期 7 天。账号被禁用或密码被重置后，该账号已登录的会话会立即失效。</p>
              </div>
            </div>
          )}
        </section>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          无法登录？请联系管理员在「账号与权限」中重置密码。
        </p>
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {live}
      </p>
    </div>
  );
}
