/* eslint-disable */
// 企业账号身份插件 · client 半（构建产物，勿手改；构建脚本 scripts/build.mjs）
// 视觉对齐官方账号入口与公共 Menu 浮层（仅用 --dsw-alias-* / --dsw-specific-menu）。
window.__ModuleLoader__.load({
  id: '@local/enterprise-account',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// ../enterprise-plugins/enterprise-account/src/client.js
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);
var import_react = __toESM(require("react"), 1);

// ../enterprise-plugins/enterprise-account/locale/zh.json
var zh_default = {
  meta: {
    title: "企业账号身份",
    description: "在设置启动器展示企业账号身份：字标头像、显示名与用户名，菜单仅保留「设置」。"
  },
  panel: {
    settings: "设置",
    defaultDisplayName: "企业账号"
  }
};

// ../enterprise-plugins/enterprise-account/locale/en.json
var en_default = {
  meta: {
    title: "Enterprise Account Identity",
    description: "Shows enterprise account identity in the settings launcher: glyph avatar, display name and username; menu offers Settings only."
  },
  panel: {
    settings: "Settings",
    defaultDisplayName: "Enterprise account"
  }
};

// ../enterprise-plugins/enterprise-account/src/locale.js
var NS = "enterprise-account";
var zh = zh_default.panel;
var en = en_default.panel;
var t = (key) => key;
function initLocale(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), "enterprise-account: dictionaries");
  t = ctx.locale.bind(NS);
}

// ../enterprise-plugins/enterprise-account/src/client.js
var CHANNEL = "/api";
var RPC_ENDPOINT = "enterprise-account";
var hostCtx = null;
function initRpc(ctx) {
  hostCtx = ctx;
}
async function accountCall(signal) {
  const call = hostCtx?.connection?.rpc?.call;
  if (typeof call !== "function") {
    return {
      ok: false,
      error: { code: "enterprise-account/network", message: "身份通道未就绪" }
    };
  }
  try {
    return await call(CHANNEL, RPC_ENDPOINT, { method: "get", args: {} }, signal);
  } catch (err) {
    if (err?.name === "AbortError") {
      return {
        ok: false,
        error: { code: "enterprise-account/network", message: "请求已取消" }
      };
    }
    return {
      ok: false,
      error: { code: "enterprise-account/network", message: "身份通道调用失败" }
    };
  }
}
function displayLabel(username, displayName) {
  if (typeof displayName === "string" && displayName.trim()) return displayName.trim();
  if (typeof username === "string" && username.trim()) return username.trim();
  return t("defaultDisplayName");
}
function letterGlyph(label) {
  const fallback = t("defaultDisplayName");
  const s = String(label || fallback).trim();
  if (s) return Array.from(s)[0];
  return fallback ? Array.from(fallback)[0] : "";
}
function shortcutKeyCap(entry) {
  if (typeof entry === "string") return entry.trim();
  if (entry && typeof entry === "object") {
    const label = entry.label ?? entry.text ?? entry.name ?? entry.key;
    if (typeof label === "string") return label.trim();
  }
  return "";
}
function shortcutKeyCaps(shortcut) {
  const keys = shortcut?.keys;
  if (!Array.isArray(keys) || keys.length === 0) return [];
  const caps = [];
  for (const entry of keys) {
    const cap = shortcutKeyCap(entry);
    if (!cap || cap === "+") continue;
    caps.push(cap);
  }
  return caps;
}
function ShortcutHint({ shortcut }) {
  const caps = shortcutKeyCaps(shortcut);
  if (caps.length === 0) return null;
  const children = [];
  caps.forEach((cap, i) => {
    if (i > 0) {
      children.push(
        import_react.default.createElement("span", { className: "ea-acct-item-kbd-sep", key: `sep-${i}` }, "+")
      );
    }
    children.push(
      import_react.default.createElement("span", { className: "ea-acct-item-kbd-cap", key: `cap-${i}` }, cap)
    );
  });
  return import_react.default.createElement(
    "span",
    { className: "ea-acct-item-kbd", "aria-hidden": true },
    children
  );
}
function IconSettingsOutlineMedium() {
  return import_react.default.createElement(
    "svg",
    {
      width: 16,
      height: 16,
      viewBox: "0 0 16 16",
      fill: "none",
      xmlns: "http://www.w3.org/2000/svg",
      "aria-hidden": true,
      strokeWidth: 1.3
    },
    import_react.default.createElement("path", {
      d: "M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z",
      stroke: "currentColor"
    }),
    import_react.default.createElement("path", {
      d: "M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z",
      stroke: "currentColor",
      strokeMiterlimit: 10
    })
  );
}
var LAUNCHER_STYLE_ID = "enterprise-account-launcher";
var LAUNCHER_CSS = [
  ".ea-acct{position:relative;flex:1;min-width:0;width:100%;box-sizing:border-box}",
  ".ea-acct-trigger{user-select:none;display:flex;align-items:center;width:100%;height:44px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;cursor:pointer;padding:6px;gap:8px;text-align:left}",
  ".ea-acct-trigger[data-collapsed=true]{box-sizing:border-box;justify-content:center;gap:0;width:36px;height:36px;padding:0}",
  '.ea-acct-trigger:hover,.ea-acct-trigger[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover)}',
  ".ea-acct-glyph{flex:none;width:24px;height:24px;border-radius:50%;corner-shape:round;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary-foreground);font-size:12px;font-weight:600;line-height:1}",
  ".ea-acct-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}",
  ".ea-acct-menu{position:absolute;left:0;bottom:calc(100% + 4px);z-index:1100;box-sizing:border-box;display:flex;flex-direction:column;gap:0;width:max-content;min-width:144px;max-width:360px;padding:4px;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary)}",
  ".ea-acct-item{display:flex;align-items:center;gap:6px;width:100%;min-height:34px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;padding:6px 8px;text-align:left}",
  ".ea-acct-item:hover{background:var(--dsw-alias-interactive-bg-hover)}",
  ".ea-acct-item-icon{flex:none;width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary)}",
  ".ea-acct-item-icon svg{width:16px;height:16px}",
  ".ea-acct-item-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".ea-acct-item-kbd{flex:none;display:inline-flex;align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}",
  ".ea-acct-item-kbd-sep{margin:0 1px}",
  ".ea-acct-item-kbd-cap{font-variant-numeric:tabular-nums}"
].join("");
function ensureLauncherStyles() {
  if (typeof document === "undefined" || document.getElementById(LAUNCHER_STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = LAUNCHER_STYLE_ID;
  el.textContent = LAUNCHER_CSS;
  document.head.appendChild(el);
}
function EnterpriseAccountLauncher(props) {
  const wide = !!(props && props.wide);
  const openSettings = props && props.openSettings;
  const settingsShortcut = props && props.settingsShortcut;
  const [identity, setIdentity] = import_react.default.useState({ username: "", displayName: "" });
  const [menuOpen, setMenuOpen] = import_react.default.useState(false);
  const rootRef = import_react.default.useRef(null);
  const triggerRef = import_react.default.useRef(null);
  import_react.default.useEffect(() => {
    ensureLauncherStyles();
  }, []);
  import_react.default.useEffect(() => {
    const ctrl = new AbortController();
    accountCall(ctrl.signal).then((r) => {
      if (r?.ok && r.value) {
        setIdentity({
          username: r.value.username ?? "",
          displayName: r.value.displayName ?? ""
        });
      }
    });
    return () => ctrl.abort();
  }, []);
  import_react.default.useEffect(() => {
    if (!menuOpen) return void 0;
    const onDoc = (ev) => {
      if (rootRef.current && !rootRef.current.contains(ev.target)) setMenuOpen(false);
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);
  const label = displayLabel(identity.username, identity.displayName);
  const glyph = letterGlyph(label);
  const onSettings = () => {
    setMenuOpen(false);
    triggerRef.current?.focus();
    if (typeof openSettings === "function") openSettings();
  };
  return import_react.default.createElement(
    "div",
    { ref: rootRef, className: "ea-acct" },
    import_react.default.createElement(
      "button",
      {
        ref: triggerRef,
        type: "button",
        className: "ea-acct-trigger",
        "data-collapsed": wide ? "false" : "true",
        "aria-haspopup": "menu",
        "aria-expanded": menuOpen,
        onClick: () => setMenuOpen((v) => !v)
      },
      import_react.default.createElement("span", { className: "ea-acct-glyph", "aria-hidden": true }, glyph),
      wide ? import_react.default.createElement("span", { className: "ea-acct-name" }, label) : null
    ),
    menuOpen ? import_react.default.createElement(
      "div",
      { role: "menu", className: "ea-acct-menu" },
      import_react.default.createElement(
        "button",
        {
          type: "button",
          role: "menuitem",
          className: "ea-acct-item",
          "aria-keyshortcuts": settingsShortcut?.aria,
          onClick: onSettings
        },
        import_react.default.createElement(
          "span",
          { className: "ea-acct-item-icon", "aria-hidden": true },
          import_react.default.createElement(IconSettingsOutlineMedium)
        ),
        import_react.default.createElement("span", { className: "ea-acct-item-label" }, t("settings")),
        import_react.default.createElement(ShortcutHint, { shortcut: settingsShortcut })
      )
    ) : null
  );
}
var inject = ["slots", "connection", "locale"];
function apply(ctx) {
  initRpc(ctx);
  initLocale(ctx);
  ctx.effect(
    () => ctx.slots.inject(
      "settings.launcher",
      () => ctx.slots.register({ name: "settings.launcher" }, EnterpriseAccountLauncher)
    ),
    "enterprise-account: slot settings.launcher"
  );
}

    Object.defineProperty(module.exports, Symbol.toStringTag, { value: "Module" });
    return module.exports;
  },
});
