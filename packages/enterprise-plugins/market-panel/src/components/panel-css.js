/**
 * @file 插件市场面板样式
 * @desc 浏览卡片与详情弹层共用，由 Panel 的 StyleInjector 注入。颜色只引用 DSH
 *   官方语义令牌（--dsw-alias-*，见 docs/code-style/dsh-client-theme.md），明暗由
 *   ui-theme / ui-layout 写 body，面板不自带主题开关、不写主题选择器。实心主按钮文字
 *   用 --dsw-alias-label-primary-foreground。
 * @author felix-he
 */

const PANEL_CSS = `
.mkt-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.mkt-toolbar{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;padding:6px 28px 0;border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2)}
.mkt-tabs{display:flex;gap:4px}
.mkt-tab{position:relative;border:0;background:transparent;padding:14px 12px 12px;color:var(--dsw-alias-label-secondary);font-size:15px;cursor:pointer}
.mkt-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);font-weight:650}
.mkt-tab[aria-selected="true"]::after{content:"";position:absolute;left:12px;right:12px;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-label-primary)}
.mkt-search{display:flex;align-items:center;gap:6px;width:min(280px,36vw);margin-bottom:8px;padding:0 10px;height:34px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary)}
.mkt-search input{flex:1 1 auto;min-width:0;border:0;padding:0;background:transparent;color:var(--dsw-alias-label-primary);outline:none;font:inherit}
.mkt-search input::placeholder{color:var(--dsw-alias-label-tertiary)}
.mkt-search:has(:focus-visible){outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.mkt-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding:12px 20px 28px}
.mkt-orphan{margin:4px 8px 12px;padding:8px 12px;border-radius:8px;background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label);font-size:12px}
.mkt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(440px,100%),1fr));gap:4px 12px}
.mkt-card{display:flex;align-items:center;gap:12px;padding:12px;border-radius:12px}
.mkt-card:hover,.mkt-card.is-open{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-3))}
.mkt-card-open{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:12px;border:0;padding:0;background:transparent;color:inherit;text-align:left;cursor:pointer;font:inherit}
.mkt-card-open:disabled{cursor:default}
.mkt-mark{flex:0 0 auto;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;font-size:16px;font-weight:650;background:var(--dsw-alias-bg-layer-2);background:color-mix(in srgb,hsl(var(--h) 65% 48%) 24%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.mkt-card-main{flex:1 1 auto;min-width:0}
.mkt-title{display:block;font-size:14px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mkt-desc{margin-top:2px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.mkt-status{margin-top:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.mkt-status.up{color:var(--dsw-alias-state-warn-label)}
.mkt-btn{flex:0 0 auto;height:28px;padding:0 12px;border-radius:8px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit}
.mkt-btn:hover{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}
.mkt-btn-upgrade{border-color:transparent;background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.mkt-btn-upgrade:hover{border-color:transparent;color:var(--dsw-alias-state-warn-label)}
.mkt-btn-quiet{color:var(--dsw-alias-label-secondary)}
.mkt-btn-solid{border-color:transparent;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary-foreground)}
.mkt-btn-solid:hover{color:var(--dsw-alias-label-primary-foreground);filter:brightness(1.08)}
.mkt-btn-danger{border-color:var(--dsw-alias-state-error-primary);background:transparent;color:var(--dsw-alias-state-error-primary)}
.mkt-btn-danger:hover{color:var(--dsw-alias-state-error-primary)}
.mkt-btn:disabled{opacity:.55;cursor:default;filter:none}
.mkt-empty{grid-column:1 / -1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:240px;color:var(--dsw-alias-label-secondary);text-align:center}
.mkt-empty strong{color:var(--dsw-alias-label-primary);font-size:14px}
.mkt-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:24px 12px;color:var(--dsw-alias-label-secondary);text-align:center;flex:1 1 auto}
.mkt-error{color:var(--dsw-alias-state-error-primary)}
.mkt-spin{width:14px;height:14px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-state-business-primary);border-radius:50%;animation:mkt-rotate .8s linear infinite}
@keyframes mkt-rotate{to{transform:rotate(360deg)}}
.mkt-backdrop{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-3)}
.mkt-modal{position:relative;width:min(560px,100%);max-height:min(720px,100%);display:flex;flex-direction:column;border-radius:16px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-prominent)}
.mkt-x{position:absolute;top:12px;right:12px;z-index:1;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:18px;line-height:1;cursor:pointer}
.mkt-x:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-3))}
.mkt-x:disabled{opacity:.4;cursor:default}
.mkt-modal-head{display:flex;gap:12px;padding:20px 48px 0 20px}
.mkt-modal-head .mkt-mark{width:44px;height:44px}
.mkt-modal-id{flex:1 1 auto;min-width:0}
.mkt-modal-title{font-size:18px;font-weight:650}
.mkt-modal-sub{margin-top:2px;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,Consolas,monospace;font-size:12px;word-break:break-all}
.mkt-modal-body{overflow:auto;padding:12px 20px 8px}
.mkt-badge{display:inline-block;margin-top:8px;padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px}
.mkt-lead{margin:8px 0 0;color:var(--dsw-alias-label-secondary)}
.mkt-warn,.mkt-hint,.mkt-info{margin-top:12px;padding:8px 12px;border-radius:8px;font-size:12px}
.mkt-warn{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.mkt-info{color:var(--dsw-alias-label-secondary)}
.mkt-hint{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.mkt-hint summary{cursor:pointer;color:var(--dsw-alias-label-primary)}
.mkt-section{margin-top:18px}
.mkt-section-title{margin:0 0 8px;font-size:12px;font-weight:650;color:var(--dsw-alias-label-secondary)}
.mkt-table{width:100%;border-collapse:collapse;font-size:12px}
.mkt-table th,.mkt-table td{padding:6px 0;border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);text-align:left;font-weight:400}
.mkt-table th{color:var(--dsw-alias-label-secondary)}
.mkt-ver{font-weight:650}
.mkt-chip{margin-left:6px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-size:11px;font-weight:600}
.mkt-meta{display:grid;grid-template-columns:72px 1fr;gap:4px 12px;font-size:12px}
.mkt-meta dt{color:var(--dsw-alias-label-secondary)}
.mkt-meta dd{margin:0;word-break:break-all}
.mkt-modal-foot{padding:12px 20px 16px;border-top:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2)}
.mkt-install{margin:0;width:100%;display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:12px}
.mkt-install-btn{margin-left:auto}
.mkt-install-progress,.mkt-foot-col,.mkt-install-error{flex:1 1 200px;min-width:0}
.mkt-install-progress{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.mkt-install-line{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 auto}
.mkt-progress-bar{flex:1 1 auto;width:auto;height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.mkt-progress-fill{height:100%;border-radius:3px;background:var(--dsw-alias-state-business-primary);transition:width .25s ease}
.mkt-foot-col{display:flex;flex-direction:column;gap:8px}
.mkt-callout{padding:8px 12px;border-radius:8px;background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label);font-size:12px;font-weight:650}
.mkt-install-result{margin:0;padding:8px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;white-space:pre-line}
.mkt-install-error{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-state-error-primary)}
.mkt-install-overlay{position:fixed;inset:0;background:var(--dsw-alias-bg-mask-3);display:flex;align-items:center;justify-content:center;z-index:100}
.mkt-install-dialog{width:min(380px,calc(100% - 32px));padding:16px;border-radius:12px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.mkt-install-dialog-title{font-weight:650}
.mkt-install-dialog-message{margin-top:8px;font-size:12px;color:var(--dsw-alias-state-warn-label)}
.mkt-install-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
.mkt-btn:focus-visible,.mkt-tab:focus-visible,.mkt-card-open:focus-visible,.mkt-x:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
`;

export { PANEL_CSS };
