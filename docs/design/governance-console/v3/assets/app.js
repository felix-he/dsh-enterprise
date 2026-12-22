/**
 * DSH 企业治理控制台 · v3
 * 静态多页原型：共享壳层（侧栏 / 顶栏 / 命令面板）与通用交互
 * （筛选、Tabs、批量、分页、Sheet、Dialog、Toast）。
 *
 * 页面约定：
 * - body[data-page] / body[data-title]
 * - 新页面用 <aside class="sidebar" id="sidebar"> 与 <header class="topbar" id="topbar"> 占位
 * - 列表卡片加 [data-filter-scope]，行加 tr[data-row] 与 data-f-* 属性
 * - 详情用 <template id="...">，触发按钮写 data-sheet / data-dialog / data-confirm
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var body = document.body;
  var pageId = body.getAttribute('data-page') || 'index';
  var pageTitle = body.getAttribute('data-title') || '总览';
  var lastFocus = null;

  /* ============================================================
     1. 图标
     ============================================================ */

  var SPRITE =
    '<symbol id="i-layout" viewBox="0 0 24 24"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></symbol>' +
    '<symbol id="i-monitor" viewBox="0 0 24 24"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></symbol>' +
    '<symbol id="i-package" viewBox="0 0 24 24"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></symbol>' +
    '<symbol id="i-bot" viewBox="0 0 24 24"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></symbol>' +
    '<symbol id="i-blocks" viewBox="0 0 24 24"><rect width="7" height="7" x="14" y="3" rx="1"/><path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3"/></symbol>' +
    '<symbol id="i-database" viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></symbol>' +
    '<symbol id="i-users" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></symbol>' +
    '<symbol id="i-activity" viewBox="0 0 24 24"><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/></symbol>' +
    '<symbol id="i-shield" viewBox="0 0 24 24"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></symbol>' +
    '<symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></symbol>' +
    '<symbol id="i-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></symbol>' +
    '<symbol id="i-moon" viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></symbol>' +
    '<symbol id="i-chevron-right" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></symbol>' +
    '<symbol id="i-chevron-left" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></symbol>' +
    '<symbol id="i-chevron-down" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>' +
    '<symbol id="i-refresh" viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></symbol>' +
    '<symbol id="i-arrow-right" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></symbol>' +
    '<symbol id="i-plus" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="M12 5v14"/></symbol>' +
    '<symbol id="i-upload" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/></symbol>' +
    '<symbol id="i-download" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></symbol>' +
    '<symbol id="i-key" viewBox="0 0 24 24"><path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/></symbol>' +
    '<symbol id="i-x" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></symbol>' +
    '<symbol id="i-check" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></symbol>' +
    '<symbol id="i-alert" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></symbol>' +
    '<symbol id="i-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></symbol>' +
    '<symbol id="i-folder" viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></symbol>' +
    '<symbol id="i-file" viewBox="0 0 24 24"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></symbol>' +
    '<symbol id="i-copy" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></symbol>' +
    '<symbol id="i-external" viewBox="0 0 24 24"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></symbol>' +
    '<symbol id="i-more" viewBox="0 0 24 24"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></symbol>' +
    '<symbol id="i-trash" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></symbol>' +
    '<symbol id="i-pencil" viewBox="0 0 24 24"><path d="M21.17 6.83a2.83 2.83 0 0 0-4-4L3 17v4h4Z"/><path d="m15 5 4 4"/></symbol>' +
    '<symbol id="i-lock" viewBox="0 0 24 24"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></symbol>' +
    '<symbol id="i-unlock" viewBox="0 0 24 24"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></symbol>' +
    '<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></symbol>' +
    '<symbol id="i-filter" viewBox="0 0 24 24"><path d="M22 3H2l8 9.46V19l4 2v-8.54Z"/></symbol>' +
    '<symbol id="i-eye" viewBox="0 0 24 24"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></symbol>' +
    '<symbol id="i-history" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></symbol>' +
    '<symbol id="i-boxes" viewBox="0 0 24 24"><path d="M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3-4.03 2.42Z"/><path d="m7 16.5-4.74-2.85"/><path d="M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5l-5 3Z"/><path d="m17 16.5-5-3"/><path d="M7 7.5 2.97 5.08A2 2 0 0 1 2 3.37V2h5v5.5Z"/><path d="M7 2v5.5l5 3 4.03-2.42A2 2 0 0 0 17 6.37V3.13a2 2 0 0 0-.97-1.71L13 0 7 3.5Z"/></symbol>';

  function icon(id, cls) {
    return '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#' + id + '"/></svg>';
  }

  function ensureSprite() {
    if (document.getElementById('i-layout')) return;
    var holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    holder.innerHTML = '<svg width="0" height="0" focusable="false">' + SPRITE + '</svg>';
    document.body.insertBefore(holder, document.body.firstChild);
  }

  /* ============================================================
     2. 工具
     ============================================================ */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function varsOf(el) {
    var vars = {};
    if (!el || !el.attributes) return vars;
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      if (a.name.indexOf('data-v-') === 0) vars[a.name.slice(7)] = a.value;
    }
    return vars;
  }

  function fillVars(html, vars) {
    return html.replace(/\{\{([\w-]+)\}\}/g, function (m, key) {
      return vars[key] != null ? vars[key] : m;
    });
  }

  /* ============================================================
     3. 导航与壳层
     ============================================================ */

  var NAV = [
    { label: '判断', items: [
      { id: 'index', text: '总览', icon: 'i-layout', badge: '1', kind: 'danger', hint: '1 个发布阻断' }
    ] },
    { label: '发布', items: [
      { id: 'desktop', text: '桌面安装包', icon: 'i-monitor', badge: '1', kind: 'danger', hint: '1 个版本待发布但被适配锚阻断' },
      { id: 'artifacts', text: '装配包', icon: 'i-package' }
    ] },
    { label: '内容', items: [
      { id: 'presets', text: '专家', icon: 'i-bot', badge: '4', kind: 'warn', hint: '4 个专家各有 1 个未发布版本' },
      { id: 'extensions', text: '插件与技能', icon: 'i-blocks', badge: '3', kind: 'warn', hint: '3 个插件或技能待审核' },
      { id: 'kb', text: '知识库', icon: 'i-database', badge: '2', kind: 'warn', hint: '2 个凭据待处理：1 个 5 天后过期、1 个已过期' }
    ] },
    { label: '访问', items: [
      { id: 'accounts', text: '账号与权限', icon: 'i-users' }
    ] },
    { label: '审计', items: [
      { id: 'telemetry', text: '遥测事件', icon: 'i-activity' },
      { id: 'kb-audit', text: '知识库访问', icon: 'i-shield' }
    ] }
  ];

  var PAGE_FILE = {
    index: 'index.html',
    desktop: 'desktop.html',
    artifacts: 'artifacts.html',
    presets: 'presets.html',
    extensions: 'extensions.html',
    kb: 'kb.html',
    accounts: 'accounts.html',
    telemetry: 'telemetry.html',
    'kb-audit': 'kb-audit.html'
  };

  function navHtml() {
    return NAV.map(function (group) {
      return '<div class="nav-group"><div class="nav-label">' + group.label + '</div>' +
        group.items.map(function (item) {
          var active = item.id === pageId;
          return '<a class="nav-item' + (active ? ' is-active' : '') + '" href="' + PAGE_FILE[item.id] + '"' +
            (active ? ' aria-current="page"' : '') + '>' +
            icon(item.icon) + '<span>' + item.text + '</span>' +
            (item.badge
              ? '<span class="nav-count nav-count--' + item.kind + '" title="' + esc(item.hint) + '" aria-label="' + esc(item.hint) + '">' + item.badge + '</span>'
              : '') +
            '</a>';
        }).join('') + '</div>';
    }).join('');
  }

  function renderSidebar() {
    var host = document.getElementById('sidebar');
    if (!host) return;
    host.innerHTML =
      '<div class="brand">' +
        '<div class="brand-mark">DSH</div>' +
        '<div class="brand-text"><span class="brand-name">企业治理控制台</span>' +
        '<span class="brand-sub">Governance Console</span></div>' +
      '</div>' +
      '<div class="env"><span class="dot dot--ok"></span><span class="env-name">生产环境</span>' +
      '<span class="env-host mono">dsh.internal:8443</span></div>' +
      '<nav class="nav" aria-label="主导航">' + navHtml() + '</nav>' +
      '<div class="sidebar-foot"><a class="user" href="accounts.html" aria-label="当前账号 何斐，管理员，打开账号与权限">' +
        '<div class="avatar">何</div>' +
        '<div class="user-meta"><strong>何斐</strong><span>felix-he · 管理员</span></div>' +
        icon('i-chevron-down', 'user-chevron') +
      '</a></div>';
  }

  function renderTopbar() {
    var host = document.getElementById('topbar');
    if (!host) return;
    host.innerHTML =
      '<div class="crumbs"><span>治理</span><span class="muted">/</span><b>' + esc(pageTitle) + '</b></div>' +
      '<button class="search-trigger" type="button" data-command aria-label="搜索页面或对象">' +
        icon('i-search') + '<span>搜索页面或对象</span><kbd>Ctrl K</kbd>' +
      '</button>' +
      '<div class="topbar-right">' +
        '<span class="status"><span class="dot dot--ok"></span>官方源可达</span>' +
        '<span class="status"><span class="dot dot--warn"></span>1 项阻断</span>' +
        '<span class="vr"></span>' +
        '<button class="icon-btn" id="themeToggle" type="button" aria-label="切换到深色">' +
          '<svg class="icon" id="themeIcon"><use href="#i-moon"/></svg>' +
        '</button>' +
      '</div>';
  }

  /* ============================================================
     4. 主题
     ============================================================ */

  function initTheme() {
    var toggle = document.getElementById('themeToggle');
    var iconUse = document.querySelector('#themeIcon use');
    var saved = null;

    try { saved = localStorage.getItem('dsh-theme'); } catch (e) { /* file:// 下可能不可用 */ }
    if (/[?&]theme=dark(&|$)/.test(location.search)) saved = 'dark';
    if (saved === 'dark') root.classList.add('dark');

    function sync() {
      var dark = root.classList.contains('dark');
      if (iconUse) iconUse.setAttribute('href', dark ? '#i-sun' : '#i-moon');
      if (toggle) toggle.setAttribute('aria-label', dark ? '切换到浅色' : '切换到深色');
    }

    if (toggle) {
      toggle.addEventListener('click', function () {
        root.classList.toggle('dark');
        try {
          localStorage.setItem('dsh-theme', root.classList.contains('dark') ? 'dark' : 'light');
        } catch (e) { /* 忽略存储失败 */ }
        sync();
      });
    }

    sync();
  }

  /* ============================================================
     5. 浮层：Sheet / Dialog / Toast
     ============================================================ */

  function injectHosts() {
    if (document.getElementById('dshShell')) return;
    var wrap = document.createElement('div');
    wrap.id = 'dshShell';
    wrap.innerHTML =
      '<div class="overlay" id="dshOverlay" hidden data-close></div>' +
      '<aside class="sheet" id="dshSheet" role="dialog" aria-modal="true" aria-labelledby="dshSheetTitle" hidden>' +
        '<div class="sheet-head"><div><h2 class="sheet-title" id="dshSheetTitle"></h2>' +
        '<p class="sheet-sub" id="dshSheetSub"></p></div>' +
        '<button class="icon-btn" type="button" data-close aria-label="关闭">' + icon('i-x') + '</button></div>' +
        '<div class="sheet-body" id="dshSheetBody"></div>' +
        '<div class="sheet-foot" id="dshSheetFoot" hidden></div>' +
      '</aside>' +
      '<div class="dialog" id="dshDialog" role="dialog" aria-modal="true" aria-labelledby="dshDialogTitle" hidden>' +
        '<div class="dialog-head"><div><h2 id="dshDialogTitle"></h2><p id="dshDialogDesc"></p></div>' +
        '<button class="icon-btn" type="button" data-close aria-label="关闭">' + icon('i-x') + '</button></div>' +
        '<div class="dialog-body" id="dshDialogBody"></div>' +
        '<div class="dialog-foot" id="dshDialogFoot"></div>' +
      '</div>' +
      '<div class="toast-host" id="dshToastHost" role="status" aria-live="polite"></div>';
    document.body.appendChild(wrap);
  }

  function openOverlays(kind, wide) {
    var overlay = document.getElementById('dshOverlay');
    var sheet = document.getElementById('dshSheet');
    var dialog = document.getElementById('dshDialog');
    lastFocus = document.activeElement;
    overlay.hidden = false;
    sheet.hidden = kind !== 'sheet';
    dialog.hidden = kind !== 'dialog';
    sheet.classList.toggle('sheet--wide', !!wide);
    dialog.classList.toggle('dialog--wide', !!wide);
    document.body.style.overflow = 'hidden';
    var panel = kind === 'sheet' ? sheet : dialog;
    panel.setAttribute('tabindex', '-1');
    panel.focus();
    markIcons(panel);
  }

  function closeOverlays() {
    ['dshOverlay', 'dshSheet', 'dshDialog'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    document.body.style.overflow = '';
    restoreFocus();
  }

  // 键盘焦点限制在当前浮层内，避免 Tab 穿透到背景页面
  function trapFocus(event) {
    var panel = null;
    if (!document.getElementById('dshDialog').hidden) panel = document.getElementById('dshDialog');
    else if (!document.getElementById('dshSheet').hidden) panel = document.getElementById('dshSheet');
    else panel = document.getElementById('dshCommand');
    if (!panel) return;
    var found = panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    var list = Array.prototype.filter.call(found, function (node) { return node.offsetParent !== null; });
    if (!list.length) { event.preventDefault(); return; }
    var first = list[0];
    var last = list[list.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function openSheet(trigger) {
    var tpl = document.getElementById(trigger.getAttribute('data-sheet'));
    if (!tpl) return;
    var holder = document.createElement('div');
    holder.innerHTML = fillVars(tpl.innerHTML, varsOf(trigger));

    var footNode = holder.querySelector('[data-sheet-foot]');
    var foot = document.getElementById('dshSheetFoot');
    if (footNode) {
      foot.innerHTML = footNode.innerHTML;
      foot.hidden = false;
      footNode.remove();
    } else {
      foot.innerHTML = '';
      foot.hidden = true;
    }

    document.getElementById('dshSheetTitle').textContent = trigger.getAttribute('data-sheet-title') || pageTitle;
    var sub = trigger.getAttribute('data-sheet-sub') || '';
    var subEl = document.getElementById('dshSheetSub');
    subEl.textContent = sub;
    subEl.hidden = !sub;
    document.getElementById('dshSheetBody').innerHTML = holder.innerHTML;
    applyGrants(trigger);
    openOverlays('sheet', trigger.getAttribute('data-sheet-wide') === '1');
  }

  // 授权 Sheet：按触发按钮的 data-grants 预置复选框（空格分隔的账号 ID）
  function applyGrants(trigger) {
    var raw = trigger.getAttribute('data-grants');
    if (!raw) return;
    var granted = raw.split(/\s+/);
    document.querySelectorAll('#dshSheetBody [data-grant-account]').forEach(function (row) {
      var box = row.querySelector('input[type="checkbox"]');
      if (box) box.checked = granted.indexOf(row.getAttribute('data-grant-account')) >= 0;
    });
  }

  function openDialog(trigger) {
    var tpl = document.getElementById(trigger.getAttribute('data-dialog'));
    if (!tpl) return;
    var holder = document.createElement('div');
    holder.innerHTML = fillVars(tpl.innerHTML, varsOf(trigger));

    var footNode = holder.querySelector('[data-dialog-foot]');
    var foot = document.getElementById('dshDialogFoot');
    if (footNode) {
      foot.innerHTML = footNode.innerHTML;
      footNode.remove();
    } else {
      var toastText = trigger.getAttribute('data-dialog-toast') || '已保存';
      foot.innerHTML =
        '<button class="btn" type="button" data-close>取消</button>' +
        '<button class="btn btn--primary" type="button" data-close data-toast="' + esc(toastText) + '">确认</button>';
    }

    document.getElementById('dshDialogTitle').textContent = trigger.getAttribute('data-dialog-title') || pageTitle;
    var desc = trigger.getAttribute('data-dialog-desc') || '';
    var descEl = document.getElementById('dshDialogDesc');
    descEl.textContent = desc;
    descEl.hidden = !desc;
    document.getElementById('dshDialogBody').innerHTML = holder.innerHTML;
    openOverlays('dialog', trigger.getAttribute('data-dialog-wide') === '1');
  }

  function confirmAction(trigger) {
    var danger = trigger.getAttribute('data-confirm-danger') === '1';
    var reason = trigger.getAttribute('data-confirm-reason') === '1';
    var title = trigger.getAttribute('data-confirm-title') || '确认操作';
    var desc = trigger.getAttribute('data-confirm-desc') || '';
    var okText = trigger.getAttribute('data-confirm-ok') || '确认';
    var toastText = trigger.getAttribute('data-confirm-toast') || '操作已提交';
    var tplId = trigger.getAttribute('data-confirm-tpl');
    var extra = '';
    if (tplId) {
      var tpl = document.getElementById(tplId);
      if (tpl) extra = fillVars(tpl.innerHTML, varsOf(trigger));
    }

    document.getElementById('dshDialogTitle').textContent = title;
    var descEl = document.getElementById('dshDialogDesc');
    descEl.textContent = desc;
    descEl.hidden = !desc;
    document.getElementById('dshDialogBody').innerHTML = extra +
      (reason
        ? '<div class="form-row"><label class="label" for="dshReason">原因</label>' +
          '<textarea class="textarea" id="dshReason" placeholder="说明原因，写入操作记录"></textarea>' +
          '<span class="hint">该原因会随操作记录保留，供后续审计查看。</span></div>'
        : '');
    document.getElementById('dshDialogFoot').innerHTML =
      '<button class="btn" type="button" data-close>取消</button>' +
      '<button class="btn ' + (danger ? 'btn--danger' : 'btn--primary') + '" type="button" id="dshConfirmOk">' +
      esc(okText) + '</button>';
    openOverlays('dialog', false);

    document.getElementById('dshConfirmOk').addEventListener('click', function () {
      closeOverlays();
      toast(toastText, danger ? 'warn' : 'ok');
    });
  }

  function toast(text, kind) {
    var host = document.getElementById('dshToastHost');
    if (!host) return;
    var node = document.createElement('div');
    node.className = 'toast' + (kind ? ' toast--' + kind : ' toast--ok');
    node.innerHTML = icon(kind === 'danger' ? 'i-alert' : kind === 'warn' ? 'i-alert' : 'i-check') +
      '<span>' + esc(text) + '</span>';
    host.appendChild(node);
    setTimeout(function () {
      node.style.opacity = '0';
      node.style.transition = 'opacity .2s';
      setTimeout(function () { node.remove(); }, 220);
    }, 2400);
  }

  /* ============================================================
     6. 命令面板
     ============================================================ */

  var COMMAND_OBJECTS = [
    { label: '桌面 3.9.0（待发布，被适配拦截）', page: 'desktop', icon: 'i-monitor' },
    { label: '装配包 dsh-desktop-enterprise@1.0.1', page: 'artifacts', icon: 'i-package' },
    { label: '插件 dshhub.sql-runner（待审，红线未过）', page: 'extensions', icon: 'i-blocks' },
    { label: '专家 preset.market-research（草稿）', page: 'presets', icon: 'i-bot' },
    { label: '知识库 legal-kb（已注册未装载）', page: 'kb', icon: 'i-database' },
    { label: '凭据 kct_7c02b8d519（5 天后过期）', page: 'kb', icon: 'i-key' }
  ];

  function openCommand() {
    closeCommand();
    var items = [];
    NAV.forEach(function (group) {
      group.items.forEach(function (item) {
        items.push({ label: item.text, group: '页面', page: item.id, icon: item.icon });
      });
    });
    COMMAND_OBJECTS.forEach(function (obj) {
      items.push({ label: obj.label, group: '对象', page: obj.page, icon: obj.icon });
    });

    var groups = [];
    items.forEach(function (item) {
      if (groups.indexOf(item.group) < 0) groups.push(item.group);
    });

    var list = groups.map(function (group) {
      return '<div class="command-group">' + group + '</div>' +
        items.filter(function (item) { return item.group === group; }).map(function (item) {
          return '<button class="command-item" type="button" data-command-go="' + PAGE_FILE[item.page] + '" ' +
            'data-command-text="' + esc(item.label.toLowerCase()) + '">' +
            icon(item.icon) + '<span>' + esc(item.label) + '</span>' +
            '<small>' + (PAGE_FILE[item.page] === PAGE_FILE[pageId] ? '当前页' : '打开') + '</small></button>';
        }).join('');
    }).join('');

    lastFocus = document.activeElement;
    var node = document.createElement('div');
    node.id = 'dshCommand';
    node.className = 'command';
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-modal', 'true');
    node.setAttribute('aria-label', '快速跳转');
    node.innerHTML =
      '<div class="command-input">' + icon('i-search') +
        '<input id="dshCommandInput" placeholder="跳转到页面或对象…" autocomplete="off" />' +
        '<kbd>Esc</kbd></div>' +
      '<div class="command-list">' + list + '</div>';
    document.body.appendChild(node);

    var overlay = document.getElementById('dshOverlay');
    overlay.hidden = false;
    overlay.setAttribute('data-command-overlay', '1');
    document.body.style.overflow = 'hidden';

    var input = document.getElementById('dshCommandInput');
    input.focus();
    input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase();
      var nodes = node.querySelectorAll('.command-item');
      for (var i = 0; i < nodes.length; i++) {
        var hit = !q || nodes[i].getAttribute('data-command-text').indexOf(q) >= 0;
        nodes[i].style.display = hit ? '' : 'none';
      }
    });
    input.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      var first = node.querySelector('.command-item:not([style*="none"])');
      if (first) first.click();
    });
  }

  function closeCommand() {
    var node = document.getElementById('dshCommand');
    if (!node) return;
    node.remove();
    restoreFocus();
  }

  function restoreFocus() {
    if (lastFocus && document.contains(lastFocus)) {
      try { lastFocus.focus(); } catch (e) { /* 忽略失焦失败 */ }
    }
    lastFocus = null;
  }

  function closeAll() {
    var command = document.getElementById('dshCommand');
    if (command) {
      command.remove();
      var overlay = document.getElementById('dshOverlay');
      if (overlay) overlay.hidden = true;
      document.body.style.overflow = '';
      restoreFocus();
      return;
    }
    closeOverlays();
  }

  /* ============================================================
     7. 列表：筛选 / 分页 / 批量
     ============================================================ */

  function initFilterScope(scope) {
    var rows = Array.prototype.slice.call(scope.querySelectorAll('tr[data-row]'));
    if (!rows.length) return;
    var emptyEl = scope.querySelector('[data-empty]');
    var pagerEl = scope.querySelector('[data-pager]');
    var pageSize = pagerEl ? parseInt(pagerEl.getAttribute('data-page-size') || '0', 10) : 0;
    var current = 0;

    function chipState() {
      var map = {};
      var groups = scope.querySelectorAll('[data-chip-group]');
      for (var i = 0; i < groups.length; i++) {
        map[groups[i].getAttribute('data-chip-group')] = groups[i].getAttribute('data-value') || 'all';
      }
      return map;
    }

    function match(row) {
      var q = scope.querySelector('[data-filter="q"]');
      if (q && q.value.trim()) {
        var hay = (row.getAttribute('data-search') || '').toLowerCase();
        if (hay.indexOf(q.value.trim().toLowerCase()) < 0) return false;
      }

      var selects = scope.querySelectorAll('select[data-filter]');
      for (var i = 0; i < selects.length; i++) {
        var key = selects[i].getAttribute('data-filter');
        var val = selects[i].value;
        if (!val || val === 'all') continue;
        var list = (row.getAttribute('data-f-' + key) || '').split(/\s+/);
        if (list.indexOf(val) < 0) return false;
      }

      var chips = chipState();
      for (var k in chips) {
        if (!Object.prototype.hasOwnProperty.call(chips, k)) continue;
        var cv = chips[k];
        if (!cv || cv === 'all') continue;
        var av = (row.getAttribute('data-f-' + k) || '').split(/\s+/);
        if (av.indexOf(cv) < 0) return false;
      }
      return true;
    }

    function updateCount(total) {
      var nodes = scope.querySelectorAll('[data-filter-count]');
      for (var i = 0; i < nodes.length; i++) nodes[i].textContent = total;
    }

    function render(reset) {
      if (reset) current = 0;
      var visible = rows.filter(match);
      var total = visible.length;

      if (pageSize) {
        var pages = Math.max(1, Math.ceil(total / pageSize));
        if (current > pages - 1) current = pages - 1;
        if (current < 0) current = 0;
        for (var i = 0; i < rows.length; i++) rows[i].hidden = true;
        visible.slice(current * pageSize, (current + 1) * pageSize).forEach(function (row) {
          row.hidden = false;
        });
        if (pagerEl) {
          var label = pagerEl.querySelector('[data-pager-label]');
          if (label) label.textContent = total ? '第 ' + (current + 1) + ' / ' + pages + ' 页 · 共 ' + total + ' 条' : '0 条';
          var prev = pagerEl.querySelector('[data-pager-prev]');
          var next = pagerEl.querySelector('[data-pager-next]');
          if (prev) prev.disabled = current <= 0;
          if (next) next.disabled = current >= pages - 1;
        }
      } else {
        for (var j = 0; j < rows.length; j++) rows[j].hidden = !match(rows[j]);
      }

      if (emptyEl) emptyEl.hidden = total > 0;
      updateCount(total);
    }

    scope._dshRender = render;

    var inputs = scope.querySelectorAll('[data-filter]');
    for (var i = 0; i < inputs.length; i++) {
      inputs[i].addEventListener('input', function () { render(true); });
      inputs[i].addEventListener('change', function () { render(true); });
    }

    if (pagerEl) {
      pagerEl.querySelector('[data-pager-prev]').addEventListener('click', function () {
        current -= 1;
        render(false);
      });
      pagerEl.querySelector('[data-pager-next]').addEventListener('click', function () {
        current += 1;
        render(false);
      });
    }

    render(false);
  }

  function refreshBulk(scope) {
    var checks = scope.querySelectorAll('[data-row-check]');
    var count = 0;
    for (var i = 0; i < checks.length; i++) if (checks[i].checked) count++;
    var bar = scope.querySelector('[data-bulkbar]');
    if (bar) bar.hidden = count === 0;
    var countEl = scope.querySelector('[data-bulk-count]');
    if (countEl) countEl.textContent = count;
    var all = scope.querySelector('[data-check-all]');
    if (all) {
      var visible = 0;
      var visibleChecked = 0;
      for (var j = 0; j < checks.length; j++) {
        var row = checks[j].closest('tr');
        if (row && row.hidden) continue;
        visible++;
        if (checks[j].checked) visibleChecked++;
      }
      all.checked = visible > 0 && visible === visibleChecked;
      all.indeterminate = visibleChecked > 0 && visibleChecked < visible;
    }
  }

  function initBulk(scope) {
    var all = scope.querySelector('[data-check-all]');
    if (!all) return;
    all.addEventListener('change', function () {
      var checks = scope.querySelectorAll('[data-row-check]');
      for (var i = 0; i < checks.length; i++) {
        var row = checks[i].closest('tr');
        if (row && row.hidden) continue;
        checks[i].checked = all.checked;
      }
      refreshBulk(scope);
    });
    var checks = scope.querySelectorAll('[data-row-check]');
    for (var i = 0; i < checks.length; i++) {
      checks[i].addEventListener('change', function () { refreshBulk(scope); });
    }
    scope._dshRefreshBulk = function () { refreshBulk(scope); };
  }

  /* ============================================================
     8. 全局绑定
     ============================================================ */

  function bindGlobal() {
    document.addEventListener('click', function (event) {
      var el = event.target.closest ? event.target.closest('[data-close],[data-command],[data-command-go],[data-tab],[data-chip],[data-switch],[data-sheet],[data-dialog],[data-confirm],[data-toast],[data-copy],[data-state-retry]') : null;
      if (!el) return;

      if (el.hasAttribute('data-state-retry')) {
        event.preventDefault();
        window.location.reload();
        return;
      }

      if (el.hasAttribute('data-toast')) {
        event.preventDefault();
        var toastText = el.getAttribute('data-toast');
        var toastKind = el.getAttribute('data-toast-kind') || 'ok';
        if (el.hasAttribute('data-close')) closeAll();
        toast(toastText, toastKind);
        return;
      }

      if (el.hasAttribute('data-close')) {
        event.preventDefault();
        closeAll();
        return;
      }

      if (el.hasAttribute('data-command-go')) {
        event.preventDefault();
        closeAll();
        location.href = el.getAttribute('data-command-go');
        return;
      }

      if (el.hasAttribute('data-command')) {
        event.preventDefault();
        openCommand();
        return;
      }

      if (el.hasAttribute('data-tab')) {
        event.preventDefault();
        var group = el.getAttribute('data-tab-group') || 'default';
        var target = el.getAttribute('data-tab');
        document.querySelectorAll('[data-tab][data-tab-group="' + group + '"]').forEach(function (tab) {
          var active = tab === el;
          tab.classList.toggle('is-active', active);
          tab.setAttribute('aria-selected', active ? 'true' : 'false');
          tab.setAttribute('tabindex', active ? '0' : '-1');
        });
        document.querySelectorAll('[data-tab-panel][data-tab-panel-group="' + group + '"]').forEach(function (panel) {
          panel.hidden = panel.getAttribute('data-tab-panel') !== target;
        });
        return;
      }

      if (el.hasAttribute('data-chip')) {
        event.preventDefault();
        var chipGroup = el.closest('[data-chip-group]');
        if (!chipGroup) return;
        chipGroup.setAttribute('data-value', el.getAttribute('data-chip'));
        chipGroup.querySelectorAll('[data-chip]').forEach(function (chip) {
          chip.classList.toggle('is-active', chip === el);
          chip.setAttribute('aria-pressed', chip === el ? 'true' : 'false');
        });
        var scope = el.closest('[data-filter-scope]');
        if (scope && scope._dshRender) scope._dshRender(true);
        return;
      }

      if (el.hasAttribute('data-switch')) {
        event.preventDefault();
        var on = !el.classList.contains('is-on');
        el.classList.toggle('is-on', on);
        el.setAttribute('aria-checked', on ? 'true' : 'false');
        var switchGroup = el.closest('[data-switch-group]');
        if (switchGroup) {
          var counter = switchGroup.querySelector('[data-switch-count]');
          if (counter) counter.textContent = switchGroup.querySelectorAll('.switch.is-on').length;
        }
        return;
      }

      if (el.hasAttribute('data-sheet')) {
        event.preventDefault();
        openSheet(el);
        return;
      }

      if (el.hasAttribute('data-dialog')) {
        event.preventDefault();
        var bulkBar = el.closest('[data-bulkbar]');
        if (bulkBar) {
          var scope = el.closest('[data-filter-scope]');
          var count = scope ? scope.querySelector('[data-bulk-count]') : null;
          el.setAttribute('data-v-count', count ? count.textContent : '0');
        }
        openDialog(el);
        return;
      }

      if (el.hasAttribute('data-confirm')) {
        event.preventDefault();
        confirmAction(el);
        return;
      }

      if (el.hasAttribute('data-copy')) {
        event.preventDefault();
        var value = el.getAttribute('data-copy');
        var done = function () { toast('已复制到剪贴板', 'ok'); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(value).then(done, done);
        } else {
          var temp = document.createElement('textarea');
          temp.value = value;
          document.body.appendChild(temp);
          temp.select();
          try { document.execCommand('copy'); } catch (e) { /* 忽略 */ }
          temp.remove();
          done();
        }
      }
    });

    document.addEventListener('keydown', function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openCommand();
      }
      if (event.key === 'Escape') closeAll();
      if (event.key === 'Tab') trapFocus(event);
    });
  }

  // 为 Tab 组补语义与左右方向键切换
  function initTabs() {
    document.querySelectorAll('.tabs').forEach(function (group) {
      group.setAttribute('role', 'tablist');
      var tabs = Array.prototype.slice.call(group.querySelectorAll('[data-tab]'));
      tabs.forEach(function (tab) {
        var active = tab.classList.contains('is-active');
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.setAttribute('tabindex', active ? '0' : '-1');
      });
      group.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        var index = tabs.indexOf(document.activeElement);
        if (index < 0) index = 0;
        var next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        if (next) { next.click(); next.focus(); }
      });
    });
  }

  /* ============================================================
     9. 共享状态：加载 / 错误 / 无权限（?state=loading|error|403）
     ============================================================ */

  function renderState(kind) {
    var content = document.querySelector('.content');
    if (!content) return;
    var head = content.querySelector('.page-head');
    var headHtml = '';
    if (head) {
      head.querySelectorAll('button').forEach(function (btn) { btn.disabled = true; });
      head.querySelectorAll('a.btn').forEach(function (link) {
        link.setAttribute('aria-disabled', 'true');
        link.setAttribute('tabindex', '-1');
      });
      headHtml = head.outerHTML;
    }
    var html = '';
    if (kind === '403') {
      html =
        '<section class="card state" role="alert">' +
          icon('i-lock', 'state-icon') +
          '<h2>没有访问权限</h2>' +
          '<p>治理控制台只对管理员开放。当前账号没有访问权限，无法查看或修改发布、账号与知识库配置。</p>' +
          '<p class="hint">如需访问，请联系管理员在「账号与权限」中调整角色。</p>' +
          '<div class="row"><a class="btn" href="index.html">返回总览</a></div>' +
        '</section>';
    } else if (kind === 'error') {
      html =
        '<section class="card state" role="alert">' +
          icon('i-alert', 'state-icon state-icon--danger') +
          '<h2>数据加载失败</h2>' +
          '<p>请求超时（HTTP 504），本次筛选与列表未加载。可以重试；若持续失败，请检查治理服务状态。</p>' +
          '<div class="row"><button class="btn btn--primary" type="button" data-state-retry>重试</button></div>' +
        '</section>';
    } else if (kind === 'loading') {
      html =
        '<section class="card" aria-busy="true">' +
          '<div class="card-head">' +
            '<div class="skeleton skeleton--line" style="width:120px"></div>' +
            '<div class="skeleton skeleton--line" style="width:72px"></div>' +
          '</div>' +
          '<div class="state-rows">' +
            new Array(8).join('<div class="skeleton"></div>') +
          '</div>' +
          '<span class="hint" style="padding:0 16px 16px">正在加载列表…</span>' +
        '</section>';
    } else {
      return;
    }
    content.innerHTML = headHtml + html;
    body.setAttribute('data-state', kind);
  }

  /* ============================================================
     10. 启动
     ============================================================ */

  function markIcons(scope) {
    (scope || document).querySelectorAll('svg.icon').forEach(function (svg) {
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
    });
  }

  function init() {
    ensureSprite();
    renderSidebar();
    renderTopbar();
    injectHosts();
    initTheme();
    initTabs();
    bindGlobal();
    markIcons();

    var state = new URLSearchParams(window.location.search).get('state');
    if (state) {
      renderState(state);
      return;
    }

    document.querySelectorAll('[data-filter-scope]').forEach(function (scope) {
      initFilterScope(scope);
      initBulk(scope);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
