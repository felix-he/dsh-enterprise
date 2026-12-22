/**
 * @file 企业知识库面板样式
 * @desc StyleInjector 注入；仅用 DSH 语义令牌（见 docs/code-style/dsh-client-theme.md）。
 *   含阅读布局与「我的投稿」分段、统计、列表与状态标签样式。
 * @author felix-he
 */

const PANEL_CSS = `
.kbp-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size,13px);line-height:1.6}
.kbp-toolbar{display:flex;flex:0 0 auto;gap:12px;align-items:center;padding:8px 20px;border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.kbp-vault{flex:0 1 auto;max-width:min(260px,40vw);min-width:0;height:34px;padding:0 10px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}
.kbp-search{flex:1 1 auto;max-width:min(360px,50vw);min-width:120px;height:34px;padding:0 10px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}
.kbp-search::placeholder{color:var(--dsw-alias-label-tertiary)}
.kbp-body{display:flex;flex:1 1 auto;min-height:0}
.kbp-side{display:flex;flex-direction:column;flex:0 0 auto;width:min(280px,34vw);min-width:200px;overflow:auto;padding:8px 6px;border-right:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.kbp-main{flex:1 1 auto;overflow:auto;padding:20px 28px 32px;background:var(--dsw-alias-bg-base)}
.kbp-row{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:8px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (hover:hover){
.kbp-row:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-3))}
.kbp-hit:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-3))}
.kbp-btn:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-3))}
}
.kbp-row.selected{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-weight:600}
.kbp-caret{flex:0 0 auto;width:14px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:11px}
.kbp-name{min-width:0;overflow:hidden;text-overflow:ellipsis}
.kbp-doc-head{margin:0 0 20px;padding-bottom:16px;border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);max-width:860px}
.kbp-doc-title{margin:0 0 8px;font-size:20px;font-weight:650;line-height:1.35;color:var(--dsw-alias-label-primary)}
.kbp-crumb{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.5;word-break:break-all}
.kbp-doc-error{margin-bottom:12px;padding:8px 12px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-state-error-primary);border-radius:8px;color:var(--dsw-alias-state-error-primary);max-width:860px}
.kbp-doc-loading{margin-bottom:8px;color:var(--dsw-alias-label-secondary);font-size:12px}
.kbp-md{max-width:860px;color:var(--dsw-alias-label-primary)}
.kbp-md pre{padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);overflow:auto}
.kbp-md code{font-family:var(--ds-font-family-code,ui-monospace,Consolas,monospace);font-size:0.92em}
.kbp-md table{border-collapse:collapse;margin:12px 0}
.kbp-md th,.kbp-md td{border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);padding:6px 10px}
.kbp-md th{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.kbp-md img{max-width:100%}
.kbp-wl{color:var(--dsw-alias-link);font-weight:500;cursor:pointer}
.kbp-wl-miss{color:var(--dsw-alias-label-tertiary);border-bottom:1px dashed var(--dsw-alias-border-l3);cursor:default}
.kbp-asset-error,.kbp-asset-blocked{display:inline-block;margin:4px 0;padding:6px 10px;border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;color:var(--dsw-alias-label-secondary)}
.kbp-asset-loading{color:var(--dsw-alias-label-secondary)}
.kbp-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:24px 12px;color:var(--dsw-alias-label-secondary);text-align:center}
.kbp-empty-title{font-weight:650;color:var(--dsw-alias-label-primary)}
.kbp-empty-line{font-size:12px}
.kbp-error{color:var(--dsw-alias-state-error-primary)}
.kbp-btn{padding:5px 12px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-state-business-primary);cursor:pointer;font:inherit}
.kbp-banner{display:flex;flex:0 0 auto;align-items:center;justify-content:space-between;gap:12px;padding:8px 20px;background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label);border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2)}
.kbp-spin{width:14px;height:14px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-state-business-primary);border-radius:50%;animation:kbp-rotate .8s linear infinite}
@keyframes kbp-rotate{to{transform:rotate(360deg)}}
.kbp-hit{display:flex;flex-direction:column;gap:3px;width:100%;text-align:left;padding:8px 10px;border:0;border-radius:8px;background:transparent;cursor:pointer;font:inherit;color:inherit}
.kbp-hit-title{font-weight:650;color:var(--dsw-alias-label-primary)}
.kbp-hit-path{font-size:11px;color:var(--dsw-alias-label-tertiary)}
.kbp-hit-snippet{font-size:12px;color:var(--dsw-alias-label-secondary);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.kbp-row:focus-visible,.kbp-hit:focus-visible,.kbp-btn:focus-visible,.kbp-vault:focus-visible,.kbp-search:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.kbp-search-results{display:flex;flex-direction:column;gap:4px}
.kbp-seg{display:flex;flex:0 0 auto;margin-left:auto;gap:2px;padding:2px;border-radius:8px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.kbp-seg-btn{height:30px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;white-space:nowrap}
.kbp-seg-btn[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600}
.kbp-main-inner{display:flex;flex:1 1 auto;flex-direction:column;min-height:0;width:100%}
.kbp-main-centered{display:flex;flex-direction:column}
.kbp-main-centered>.kbp-state,.kbp-main-centered .kbp-main-inner>.kbp-state{flex:1 1 auto;justify-content:center}
.kbp-mine{display:flex;flex:1 1 auto;flex-direction:column;min-height:0}
.kbp-mine-head{flex:0 0 auto;display:flex;flex-direction:column;gap:10px;padding:12px 20px;border-bottom:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.kbp-mine-summary{display:flex;flex-wrap:wrap;gap:12px 20px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.kbp-mine-sum-item strong{margin-right:4px;font-size:14px;color:var(--dsw-alias-label-primary)}
.kbp-mine-filters{display:flex;flex-wrap:wrap;gap:6px}
.kbp-chip{padding:4px 10px;border:var(--dsh-hairline-width,1px) solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;max-width:min(240px,100%);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kbp-chip.selected{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-weight:600}
.kbp-mine-body{display:flex;flex:1 1 auto;min-height:0}
.kbp-mine-list{width:min(300px,38vw)}
.kbp-sub-list{display:flex;flex-direction:column;gap:4px;width:100%}
.kbp-sub-row{display:flex;flex-direction:column;align-items:flex-start;gap:6px;width:100%;padding:10px;border:0;border-radius:8px;background:transparent;text-align:left;cursor:pointer;font:inherit;color:inherit}
@media (hover:hover){.kbp-sub-row:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-3))}}
.kbp-sub-row.selected{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}
.kbp-sub-row-title{font-weight:650;line-height:1.35;word-break:break-word}
.kbp-sub-row-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;width:100%;font-size:11px}
.kbp-sub-vault{color:var(--dsw-alias-label-tertiary)}
.kbp-badge{display:inline-flex;align-items:center;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:600;line-height:1.4}
.kbp-badge-pending{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.kbp-badge-approved{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}
.kbp-badge-rejected{background:var(--dsw-alias-state-error-tertiary,var(--dsw-alias-bg-layer-3));color:var(--dsw-alias-state-error-primary)}
.kbp-load-more{align-self:center;margin-top:8px;width:calc(100% - 8px)}
.kbp-sub-detail{width:100%;max-width:860px}
.kbp-sub-detail-tags{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:8px}
.kbp-sub-notice{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.kbp-sub-link-disabled{color:var(--dsw-alias-label-primary);border-bottom:1px dashed var(--dsw-alias-border-l3);cursor:default}
.kbp-load-more-error{margin-top:6px;font-size:12px;color:var(--dsw-alias-state-error-primary);text-align:center}
.kbp-seg-btn:focus-visible,.kbp-chip:focus-visible,.kbp-sub-row:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
`;

/** 注入式面板样式表；选择器统一 `kbp-` 前缀 */
export { PANEL_CSS };
