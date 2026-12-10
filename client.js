/**
 * dsh-smart-memory — Client half (web bundle).
 *
 * Renders a **记忆库** page inside the Settings panel (`settings.section`,
 * order 35) with seven tabs:
 *
 *   概览  counts, storage paths, tag cloud, generated prompt index, log tail
 *   记忆  search / filter / create / edit / archive / restore
 *   召回  auto-recall tuning plus a live "what would be injected" test
 *   整理  duplicate + forgetting report, promotion, LLM merge preview/apply
 *   专题  topic clusters and one-click LLM topic rollups
 *   秘钥  masked secret inventory, explicit reveal, add/scan/prune
 *   设置  storage root (with OS directory picker), forgetting curve, tags,
 *         volatility, promotion, topics, secrets and AI route
 *
 * Every component is declared once at bundle scope: an inline component type
 * would change identity on each render and remount the subtree (losing input
 * state). Host calls go through `ctx.remote.smartMemory.*`, mounted below from
 * the same invocation table as `typert.host.js`.
 */
window.__ModuleLoader__.load({
  id: "dsh-smart-memory",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const h = React.createElement;

    const PKG = "dsh-smart-memory";
    const SERVICE = "smartMemory";
    const SETTINGS_LABEL = "记忆库";
    const NAV_MARKER = "data-dsh-smart-memory-settings-nav";
    const TAB_KEY = "dsh-smart-memory:tab";

    /* ------------------------------------------------------------------ */
    /* styles                                                             */
    /* ------------------------------------------------------------------ */

    const CSS = `
.sm-page{max-width:820px;width:100%;box-sizing:border-box;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:14px}
.sm-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.sm-title{font-size:16px;font-weight:500;line-height:24px;margin:0;flex:1}
.sm-head-actions{display:flex;align-items:center;gap:8px;flex:none}
.sm-tabs{display:flex;gap:4px;flex-wrap:wrap;border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:6px}
.sm-tab{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;padding:6px 12px;border-radius:8px;cursor:pointer}
.sm-tab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}
.sm-tab.is-active{background:var(--dsw-alias-brand-primary,#4a7dff);color:#fff}
.sm-status{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;min-height:18px}
.sm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:10px}
.sm-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:10px 14px;display:flex;flex-direction:column;gap:3px;min-width:0}
.sm-card-label{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.sm-card-value{font-size:18px;font-weight:600;line-height:26px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-card-hint{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.sm-panel{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.sm-panel-title{font-size:13px;font-weight:500;line-height:20px;margin:0}
.sm-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.sm-select,.sm-input{box-sizing:border-box;height:30px;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:0 8px;outline:none;min-width:0}
.sm-input{padding:0 10px}
.sm-input:focus,.sm-select:focus,.sm-textarea:focus{border-color:var(--dsw-alias-brand-primary,#4a7dff)}
.sm-search{flex:1;min-width:150px}
.sm-textarea{box-sizing:border-box;width:100%;min-height:150px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:19px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:8px 10px;outline:none;white-space:pre-wrap}
.sm-textarea.is-short{min-height:64px}
.sm-btn{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;padding:5px 10px;border-radius:8px;cursor:pointer;white-space:nowrap}
.sm-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}
.sm-btn[disabled]{opacity:.5;cursor:not-allowed}
.sm-btn.is-primary{background:var(--dsw-alias-brand-primary,#4a7dff);border-color:transparent;color:#fff}
.sm-btn.is-primary:hover{opacity:.9}
.sm-btn.is-danger{color:var(--dsw-alias-state-error-primary,#e5484d);border-color:var(--dsw-alias-state-error-primary,#e5484d)}
.sm-row{display:flex;align-items:flex-start;gap:10px;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.sm-row-main{flex:1;min-width:0}
.sm-row-title{font-size:13px;line-height:18px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-row-desc{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);margin-top:2px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.sm-row-meta{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);margin-top:4px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.sm-row-actions{display:flex;gap:4px;flex:none;align-items:center}
.sm-badge{display:inline-flex;align-items:center;height:18px;padding:0 8px;border-radius:999px;font-size:11px;line-height:18px;white-space:nowrap}
.sm-b-user{background:rgba(90,140,255,.14);color:#5b8cff}
.sm-b-feedback{background:rgba(245,185,66,.16);color:#d99a1f}
.sm-b-reference{background:rgba(62,207,142,.15);color:#2fb37d}
.sm-b-project{background:rgba(167,139,250,.15);color:#9b7ff0}
.sm-b-other{background:rgba(128,128,128,.14);color:var(--dsw-alias-label-secondary)}
.sm-b-warn{background:rgba(229,72,77,.12);color:var(--dsw-alias-state-error-primary,#e5484d)}
.sm-b-star{background:rgba(74,125,255,.12);color:#4a7dff}
.sm-b-tag{background:rgba(128,128,128,.12);color:var(--dsw-alias-label-secondary)}
.sm-chip{border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;padding:2px 8px;border-radius:999px;cursor:pointer}
.sm-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}
.sm-field{display:flex;flex-direction:column;gap:5px}
.sm-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.sm-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.sm-toggle{display:flex;align-items:flex-start;gap:9px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);cursor:pointer;font-size:13px;line-height:20px}
.sm-toggle input{accent-color:var(--dsw-alias-brand-primary,#4a7dff);width:15px;height:15px;margin-top:3px;cursor:pointer;flex:none}
.sm-toggle-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.sm-num{display:grid;grid-template-columns:minmax(120px,1fr) 92px;gap:8px;align-items:center}
.sm-error{padding:8px 14px;border-radius:10px;background:rgba(229,72,77,.08);color:var(--dsw-alias-state-error-primary,#e5484d);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.sm-ok{padding:8px 14px;border-radius:10px;background:rgba(47,179,125,.1);color:#2fb37d;font-size:12px;line-height:18px}
.sm-empty{text-align:center;padding:30px 16px;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.sm-loading{display:flex;align-items:center;gap:10px;color:var(--dsw-alias-label-secondary);font-size:13px;padding:20px 0}
.sm-spinner{width:16px;height:16px;border-radius:50%;border:2px solid var(--dsw-alias-border-l1);border-top-color:var(--dsw-alias-brand-primary);animation:sm-spin .8s linear infinite;flex:none}
@keyframes sm-spin{to{transform:rotate(360deg)}}
.sm-overlay{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.42);display:flex;align-items:center;justify-content:center;padding:24px}
.sm-modal{width:min(620px,94vw);max-height:88vh;display:flex;flex-direction:column;background:var(--dsw-specific-input-major,#fff);color:var(--dsw-alias-label-primary,inherit);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.25);overflow:hidden}
.sm-modal-head{display:flex;align-items:center;gap:10px;padding:16px 18px 10px}
.sm-modal-title{font-weight:600;font-size:15px;flex:1;line-height:22px}
.sm-modal-close{border:none;background:transparent;cursor:pointer;font-size:15px;width:26px;height:26px;border-radius:999px;color:var(--dsw-alias-label-tertiary,inherit);padding:0}
.sm-modal-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}
.sm-modal-body{flex:1;overflow-y:auto;padding:6px 18px 18px;display:flex;flex-direction:column;gap:10px}
.sm-modal-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid var(--dsw-alias-border-l1)}
.sm-pre{margin:0;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:17px;white-space:pre-wrap;word-break:break-word;max-height:300px;overflow-y:auto;color:var(--dsw-alias-label-secondary)}
.sm-kv{display:grid;grid-template-columns:120px 1fr;gap:6px 10px;font-size:12px;line-height:18px}
.sm-kv-key{color:var(--dsw-alias-label-tertiary)}
.sm-kv-val{overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.sm-table{width:100%;border-collapse:collapse;font-size:12px}
.sm-table th{text-align:left;font-weight:500;color:var(--dsw-alias-label-tertiary);font-size:11px;padding:4px 6px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sm-table td{padding:5px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);vertical-align:top;overflow-wrap:anywhere}
.sm-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
[${NAV_MARKER}]>svg:first-child{display:none}
[${NAV_MARKER}]::before{content:'';flex:none;width:16px;height:16px;background:currentColor;-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z'/%3E%3Cpath d='M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z'/%3E%3Cpath d='M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4'/%3E%3C/svg%3E") center/contain no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z'/%3E%3Cpath d='M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z'/%3E%3Cpath d='M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4'/%3E%3C/svg%3E") center/contain no-repeat}
`;

    /* ------------------------------------------------------------------ */
    /* remote contribution                                                */
    /* ------------------------------------------------------------------ */

    const passthrough = () => ({ parse: (v) => v });
    const METHODS = [
      "overview", "list", "get", "create", "update", "deleteMemory", "archive", "restore",
      "search", "report", "proposeMerge", "applyMerge", "consolidate", "recallTest",
      "promote", "topics", "subjectTopics", "topicCustom", "secrets", "revealSecret", "setSecret", "removeSecret",
      "scanSecrets", "pruneSecrets", "getSettings", "setSettings", "resetSettings",
      "testAi", "log",
    ];

    function descriptor(method) {
      const codec = () => ({
        mode: "strict",
        typeSymbol: PKG + "#" + method + "Request",
        schema: passthrough(),
        create: () => passthrough(),
      });
      return {
        id: PKG + "#" + SERVICE + "/" + method,
        service: SERVICE,
        namespace: SERVICE,
        method,
        invocation: { kind: "direct" },
        parameters: [{ name: "request", wire: "request", source: "json", codec: codec() }],
        result: {
          mode: "strict",
          typeSymbol: PKG + "#" + method + "Result",
          schema: passthrough(),
          create: () => passthrough(),
        },
      };
    }

    const CLIENT_REMOTE = { package: PKG, descriptors: METHODS.map(descriptor) };

    /* ------------------------------------------------------------------ */
    /* shared helpers                                                     */
    /* ------------------------------------------------------------------ */

    /** Normalize the Remote transport envelope into `{ok, value|error}`. */
    function unwrap(res) {
      if (!res || res.ok !== true) {
        return { ok: false, error: (res && res.error) || { code: "transport", message: "调用失败" } };
      }
      const inner = res.value;
      if (inner && typeof inner === "object" && "ok" in inner) {
        if (inner.ok === true) return { ok: true, value: inner.value };
        return { ok: false, error: inner.error || { code: "unknown", message: "操作失败" } };
      }
      return { ok: true, value: inner };
    }

    function errText(error) {
      if (!error) return "未知错误";
      if (typeof error === "string") return error;
      return (error.message || error.code || "未知错误") + (error.code && error.message ? `（${error.code}）` : "");
    }

    function fmtBytes(n) {
      const v = Number(n) || 0;
      if (v < 1024) return `${v} B`;
      if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
      return `${(v / 1024 / 1024).toFixed(1)} MB`;
    }

    function fmtDate(ms) {
      if (!ms) return "—";
      try {
        const d = new Date(ms);
        const p = (x) => String(x).padStart(2, "0");
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
      } catch {
        return "—";
      }
    }

    function setIn(obj, section, key, value) {
      const next = Object.assign({}, obj);
      next[section] = Object.assign({}, obj[section], { [key]: value });
      return next;
    }

    /* ---- primitives ---- */

    function Card(props) {
      return h(
        "div",
        { className: "sm-card" },
        h("div", { className: "sm-card-label" }, props.label),
        h("div", { className: "sm-card-value", title: props.title || "" }, props.value),
        props.hint ? h("div", { className: "sm-card-hint" }, props.hint) : null,
      );
    }

    function Panel(props) {
      return h(
        "div",
        { className: "sm-panel" },
        props.title
          ? h(
              "div",
              { className: "sm-toolbar" },
              h("h4", { className: "sm-panel-title" }, props.title),
              props.actions ? h("div", { style: { marginLeft: "auto", display: "flex", gap: 6 } }, props.actions) : null,
            )
          : null,
        props.children,
      );
    }

    function Btn(props) {
      const cls = ["sm-btn", props.primary ? "is-primary" : "", props.danger ? "is-danger" : ""].filter(Boolean).join(" ");
      return h("button", { type: "button", className: cls, onClick: props.onClick, disabled: Boolean(props.disabled) }, props.children);
    }

    function Toggle(props) {
      return h(
        "label",
        { className: "sm-toggle" },
        h("input", { type: "checkbox", checked: Boolean(props.checked), onChange: (e) => props.onChange(e.target.checked), disabled: Boolean(props.disabled) }),
        h(
          "span",
          { className: "sm-toggle-text" },
          h("span", null, props.label),
          props.hint ? h("span", { className: "sm-hint" }, props.hint) : null,
        ),
      );
    }

    function Num(props) {
      return h(
        "label",
        { className: "sm-num" },
        h("span", { style: { display: "flex", flexDirection: "column", gap: 2 } }, h("span", { className: "sm-label" }, props.label), props.hint ? h("span", { className: "sm-hint" }, props.hint) : null),
        h("input", {
          type: "number",
          className: "sm-input",
          value: props.value,
          min: props.min,
          max: props.max,
          step: props.step || 1,
          disabled: Boolean(props.disabled),
          onChange: (e) => {
            const raw = e.target.value;
            props.onChange(raw === "" ? 0 : Number(raw));
          },
        }),
      );
    }

    function Txt(props) {
      const cls = ["sm-input", props.grow ? "sm-search" : ""].filter(Boolean).join(" ");
      return h(
        "label",
        { className: "sm-field" },
        h("span", { className: "sm-label" }, props.label),
        h("input", {
          className: cls,
          value: props.value == null ? "" : props.value,
          placeholder: props.placeholder || "",
          disabled: Boolean(props.disabled),
          onChange: (e) => props.onChange(e.target.value),
        }),
        props.hint ? h("span", { className: "sm-hint" }, props.hint) : null,
      );
    }

    function Area(props) {
      return h(
        "label",
        { className: "sm-field" },
        h("span", { className: "sm-label" }, props.label),
        h("textarea", {
          className: "sm-textarea" + (props.short ? " is-short" : ""),
          value: props.value == null ? "" : props.value,
          placeholder: props.placeholder || "",
          disabled: Boolean(props.disabled),
          onChange: (e) => props.onChange(e.target.value),
        }),
        props.hint ? h("span", { className: "sm-hint" }, props.hint) : null,
      );
    }

    function Err(props) {
      return props.text ? h("div", { className: "sm-error" }, props.text) : null;
    }

    function Ok(props) {
      return props.text ? h("div", { className: "sm-ok" }, props.text) : null;
    }

    function Loading(props) {
      return h("div", { className: "sm-loading" }, h("span", { className: "sm-spinner" }), props.text || "加载中…");
    }

    function Empty(props) {
      return h("div", { className: "sm-empty" }, props.text || "暂无数据");
    }

    function Tags(props) {
      const tags = props.tags || [];
      if (!tags.length) return null;
      return h(
        "span",
        { style: { display: "inline-flex", gap: 4, flexWrap: "wrap" } },
        tags.map((t) => h("button", { key: t, type: "button", className: "sm-chip", onClick: props.onClick ? () => props.onClick(t) : undefined, title: props.onClick ? `检索 #${t}` : undefined }, "#" + t)),
      );
    }

    function Badges(props) {
      const it = props.item;
      const out = [];
      out.push(h("span", { key: "type", className: "sm-badge sm-b-" + (it.type || "other") }, it.type));
      if (it.pinned) out.push(h("span", { key: "pin", className: "sm-badge sm-b-star" }, "📌 置顶"));
      else if (it.persistent) out.push(h("span", { key: "persist", className: "sm-badge sm-b-star" }, "★ 持久"));
      if (it.volatile) out.push(h("span", { key: "vol", className: "sm-badge sm-b-warn" }, "时效·需实测"));
      if (it.topic) out.push(h("span", { key: "topic", className: "sm-badge sm-b-tag" }, "专题:" + it.topic));
      if (it.revisionCount) out.push(h("span", { key: "rev", className: "sm-badge sm-b-tag" }, "修订 " + it.revisionCount));
      if (it.secretKeys && it.secretKeys.length) out.push(h("span", { key: "sec", className: "sm-badge sm-b-warn" }, "含秘钥 " + it.secretKeys.length));
      return h("span", { style: { display: "inline-flex", gap: 4, flexWrap: "wrap" } }, out);
    }

    function Modal(props) {
      return h(
        "div",
        { className: "sm-overlay", onMouseDown: (e) => { if (e.target === e.currentTarget) props.onClose(); } },
        h(
          "div",
          { className: "sm-modal", role: "dialog", "aria-modal": "true" },
          h(
            "div",
            { className: "sm-modal-head" },
            h("div", { className: "sm-modal-title" }, props.title),
            h("button", { type: "button", className: "sm-modal-close", onClick: props.onClose, title: "关闭" }, "×"),
          ),
          h("div", { className: "sm-modal-body" }, props.children),
          props.footer ? h("div", { className: "sm-modal-foot" }, props.footer) : null,
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* overview                                                           */
    /* ------------------------------------------------------------------ */

    function OverviewTab(props) {
      const ov = props.ov;
      if (!ov) return props.error ? h(Err, { text: props.error }) : h(Loading, null);
      const c = ov.counts || {};
      const sec = ov.secrets || {};
      const storage = ov.storage || {};
      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 12 } },
        h(
          "div",
          { className: "sm-grid" },
          h(Card, { label: "活跃记忆", value: c.active ?? 0, hint: `${c.projects ?? 0} 个项目 · ${fmtBytes(c.chars)}` }),
          h(Card, { label: "持久化", value: c.persistent ?? 0, hint: `上限 ${(ov.promotion && ov.promotion.settings && ov.promotion.settings.maxPersistent) || 0}` }),
          h(Card, { label: "时效性", value: c.volatile ?? 0, hint: "引用前需重新核实" }),
          h(Card, { label: "专题记忆", value: c.topics ?? 0, hint: `${(ov.topics || []).length} 个待汇总` }),
          h(Card, { label: "已归档", value: c.archived ?? 0, hint: "可恢复，不删除" }),
          h(Card, { label: "秘钥", value: sec.count ?? 0, hint: `${sec.unused ?? 0} 条未被引用` }),
        ),
        h(
          Panel,
          { title: "存储位置" },
          h(
            "div",
            { className: "sm-kv" },
            h("div", { className: "sm-kv-key" }, "记忆目录"),
            h("div", { className: "sm-kv-val" }, ov.storageRoot || ""),
            h("div", { className: "sm-kv-key" }, "秘钥文件"),
            h("div", { className: "sm-kv-val" }, sec.file || ""),
            h("div", { className: "sm-kv-key" }, "状态目录"),
            h("div", { className: "sm-kv-val" }, ov.stateDir || ""),
            h("div", { className: "sm-kv-key" }, "插件状态"),
            h("div", { className: "sm-kv-val" }, storage.stateFile || ""),
            h("div", { className: "sm-kv-key" }, "日志"),
            h("div", { className: "sm-kv-val" }, storage.logFile || ""),
            h("div", { className: "sm-kv-key" }, "工具"),
            h(
              "div",
              { className: "sm-kv-val", style: ov.tools && ov.tools.error ? { color: "#d9534f" } : undefined },
              ov.tools && ov.tools.error
                ? `注册失败：${ov.tools.error}`
                : `已注册 ${ov.tools ? ov.tools.registered : 0} 个${ov.tools && ov.tools.skipped.length ? `（跳过 ${ov.tools.skipped.join(", ")}）` : ""}`,
            ),
          ),
        ),
        h(
          Panel,
          { title: "标签云", actions: [h(Btn, { key: "r", onClick: props.reload }, "刷新")] },
          (ov.tags || []).length
            ? h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } }, ov.tags.map((t) => h("button", { key: t.tag, type: "button", className: "sm-chip", onClick: () => props.onTag(t.tag) }, `#${t.tag} ${t.count}`)))
            : h(Empty, { text: "还没有标签；保存记忆时会自动分析填入。" }),
        ),
        h(
          Panel,
          { title: `提示词索引（${ov.indexChars ?? 0} 字）` },
          h("pre", { className: "sm-pre" }, ov.indexPreview || "（索引为空）"),
        ),
        h(
          Panel,
          { title: "最近日志" },
          (ov.log || []).length ? h("pre", { className: "sm-pre" }, ov.log.join("\n")) : h(Empty, { text: "暂无日志" }),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* memory browser                                                     */
    /* ------------------------------------------------------------------ */

    function Editor(props) {
      const [d, setD] = React.useState(props.initial || {});
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState("");
      const patch = (k) => (v) => setD((prev) => Object.assign({}, prev, { [k]: v }));
      const save = async () => {
        setBusy(true);
        setError("");
        try {
          const res = await props.onSave(d);
          if (!res.ok) setError(errText(res.error));
          else props.onClose();
        } finally {
          setBusy(false);
        }
      };
      const tagsText = Array.isArray(d.tags) ? d.tags.join(", ") : String(d.tags || "");
      return h(
        Modal,
        {
          title: props.title,
          onClose: props.onClose,
          footer: [
            h(Btn, { key: "c", onClick: props.onClose, disabled: busy }, "取消"),
            h(Btn, { key: "s", primary: true, onClick: save, disabled: busy }, busy ? "保存中…" : "保存"),
          ],
        },
        h(Err, { text: error }),
        h(
          "div",
          { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } },
          h(Txt, { label: "名称", value: d.name, onChange: patch("name") }),
          h(Txt, { label: "项目 key", value: d.project, onChange: patch("project"), hint: "global = 全局记忆" }),
        ),
        h(Area, { label: "描述（一句话）", short: true, value: d.description, onChange: patch("description") }),
        h(
          "div",
          { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } },
          h(
            "label",
            { className: "sm-field" },
            h("span", { className: "sm-label" }, "类型"),
            h(
              "select",
              { className: "sm-select", value: d.type || "other", onChange: (e) => patch("type")(e.target.value) },
              (props.types || ["user", "feedback", "reference", "project", "other"]).map((t) => h("option", { key: t, value: t }, t)),
            ),
          ),
          h(Txt, { label: "标签（逗号分隔，留空自动分析）", value: tagsText, onChange: (v) => patch("tags")(v.split(/[,，\s]+/).filter(Boolean)) }),
        ),
        h(Area, { label: "正文（Markdown）", value: d.body, onChange: patch("body"), hint: "改动正文会把修改前的内容追加到修订记录；秘钥会自动脱敏进 env 文件。" }),
        h(
          "div",
          { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
          h(Toggle, { label: "置顶", checked: Boolean(d.pinned), onChange: patch("pinned"), hint: "永不自动遗忘" }),
          h(Toggle, { label: "持久化", checked: Boolean(d.persistent), onChange: patch("persistent"), hint: "常用条目自动升级" }),
          h(Toggle, { label: "时效性", checked: Boolean(d.volatile), onChange: patch("volatile"), hint: "数据会过期" }),
        ),
      );
    }

    function MemoryTab(props) {
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState("");
      const [busy, setBusy] = React.useState(false);
      const [filters, setFilters] = React.useState({ query: props.query || "", project: "", type: "", scope: props.scope || "", includeArchived: false });
      const [editing, setEditing] = React.useState(null);
      const [viewing, setViewing] = React.useState(null);

      const load = React.useCallback(async (f) => {
        setBusy(true);
        try {
          const res = unwrap(await props.remote.list(Object.assign({ limit: 200 }, f || filters)));
          if (res.ok) {
            setData(res.value);
            setError("");
          } else setError(errText(res.error));
        } catch (error) {
          setError(String(error && error.message ? error.message : error));
        } finally {
          setBusy(false);
        }
      }, [props.remote, filters]);

      React.useEffect(() => {
        load(filters);
      }, [load]);

      React.useEffect(() => {
        if (props.query !== undefined && props.query !== null && props.query !== filters.query) {
          setFilters((prev) => Object.assign({}, prev, { query: props.query }));
        }
      }, [props.query]);

      const openView = async (item) => {
        const res = unwrap(await props.remote.get({ id: item.id }));
        if (res.ok) setViewing(res.value);
        else setError(errText(res.error));
      };

      /** Edit needs the full body, which the list payload deliberately omits. */
      const openEdit = async (item) => {
        const res = unwrap(await props.remote.get({ id: item.id }));
        if (res.ok) setEditing({ title: "编辑记忆", initial: res.value.item });
        else setError(errText(res.error));
      };

      const act = async (fn) => {
        const res = unwrap(await fn());
        if (!res.ok) setError(errText(res.error));
        else setError("");
        await load(filters);
        props.onChanged && props.onChanged();
      };

      const items = (data && data.items) || [];

      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 10 } },
        h(Err, { text: error }),
        h(
          "div",
          { className: "sm-toolbar" },
          h("input", {
            className: "sm-input sm-search",
            placeholder: "搜索名称 / 描述 / 正文",
            value: filters.query,
            onChange: (e) => {
              const q = e.target.value;
              setFilters((prev) => Object.assign({}, prev, { query: q }));
            },
          }),
          h(
            "select",
            { className: "sm-select", value: filters.project, onChange: (e) => setFilters((prev) => Object.assign({}, prev, { project: e.target.value })) },
            h("option", { value: "" }, "全部项目"),
            ((data && data.projects) || []).map((p) => h("option", { key: p.key, value: p.key }, `${p.label}（${p.count}）`)),
          ),
          h(
            "select",
            { className: "sm-select", value: filters.type, onChange: (e) => setFilters((prev) => Object.assign({}, prev, { type: e.target.value })) },
            h("option", { value: "" }, "全部类型"),
            ((data && data.types) || []).map((t) => h("option", { key: t, value: t }, t)),
          ),
          h(
            "select",
            { className: "sm-select", value: filters.scope || "", onChange: (e) => setFilters((prev) => Object.assign({}, prev, { scope: e.target.value })) },
            h("option", { value: "" }, "全部档位"),
            h("option", { value: "persistent" }, "仅 ★持久/📌置顶"),
            h("option", { value: "topic" }, "仅 专题记忆"),
            h("option", { value: "plain" }, "仅 普通记忆"),
          ),
          h("label", { className: "sm-hint", style: { display: "inline-flex", gap: 5, alignItems: "center" } }, h("input", {
            type: "checkbox",
            checked: filters.includeArchived,
            onChange: (e) => setFilters((prev) => Object.assign({}, prev, { includeArchived: e.target.checked })),
          }), "含已归档"),
          h(Btn, { onClick: () => load(filters), disabled: busy }, busy ? "查询中…" : "刷新"),
          h(Btn, { primary: true, onClick: () => setEditing({ title: "新建记忆", initial: { project: filters.project || "", type: "reference", tags: [] } }) }, "新建"),
        ),
        data
          ? h("div", { className: "sm-hint" }, `共 ${data.total} 条（活跃 ${data.stats ? data.stats.active : 0} / 归档 ${data.stats ? data.stats.archived : 0}）`)
          : null,
        busy && !data ? h(Loading, null) : null,
        items.length === 0 && data ? h(Empty, { text: "没有符合条件的记忆" }) : null,
        items.map((it) =>
          h(
            "div",
            { key: it.id + (it.archived ? ":a" : ""), className: "sm-row" },
            h(
              "div",
              { className: "sm-row-main" },
              h("div", { className: "sm-row-title" }, it.name, it.archived ? " （已归档）" : ""),
              h("div", { className: "sm-row-desc" }, it.description || it.snippet || "（无描述）"),
              h(
                "div",
                { className: "sm-row-meta" },
                h(Badges, { item: it }),
                h("span", null, it.label),
                h("span", null, `R=${it.retrievability}`),
                h("span", null, `召回 ${it.recalls}`),
                h("span", null, `${it.chars} 字`),
                h(Tags, { tags: it.tags }),
              ),
            ),
            h(
              "div",
              { className: "sm-row-actions" },
              h(Btn, { onClick: () => openView(it) }, "查看"),
              h(Btn, { onClick: () => openEdit(it) }, "编辑"),
              it.archived
                ? h(Btn, { onClick: () => act(() => props.remote.restore({ ids: [it.id] })) }, "恢复")
                : h(Btn, { onClick: () => act(() => props.remote.archive({ ids: [it.id], reason: "ui" })) }, "归档"),
              h(Btn, { danger: true, onClick: () => { if (window.confirm(`永久删除 ${it.id}？此操作不可恢复（归档才是可逆的）。`)) act(() => props.remote.deleteMemory({ id: it.id })); } }, "删除"),
            ),
          ),
        ),
        viewing
          ? h(
              Modal,
              {
                title: viewing.item.id,
                onClose: () => setViewing(null),
                footer: [h(Btn, { key: "c", onClick: () => setViewing(null) }, "关闭")],
              },
              h(Badges, { item: viewing.item }),
              h("div", { className: "sm-hint" }, `更新 ${fmtDate(viewing.item.updatedAt)} · 半衰期 ${viewing.item.halfLifeDays} 天 · 重要度 ${viewing.item.importance}`),
              viewing.item.sources && viewing.item.sources.length
                ? h(
                    "div",
                    { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" } },
                    h("span", { className: "sm-hint" }, `专题来源 ${viewing.item.sources.length} 条（原条目仍在，点开可查）：`),
                    viewing.item.sources.map((sid) =>
                      h(
                        "button",
                        {
                          key: sid,
                          type: "button",
                          className: "sm-chip",
                          onClick: async () => {
                            const res = unwrap(await props.remote.get({ id: sid }));
                            if (res.ok) setViewing(res.value);
                            else setError(errText(res.error));
                          },
                        },
                        sid,
                      ),
                    ),
                  )
                : null,
              h("pre", { className: "sm-pre", style: { maxHeight: viewing.item.history ? "26vh" : "44vh" } }, viewing.item.body),
              viewing.item.history ? h("div", { className: "sm-hint" }, "修订记录（历史，不参与检索）") : null,
              viewing.item.history ? h("pre", { className: "sm-pre", style: { maxHeight: "18vh", opacity: 0.75 } }, viewing.item.history) : null,
            )
          : null,
        editing
          ? h(Editor, {
              title: editing.title,
              initial: editing.initial,
              types: data ? data.types : undefined,
              onClose: () => setEditing(null),
              onSave: (d) => {
                const request = Object.assign({}, d);
                delete request.history;
                delete request.fullBody;
                delete request.snippet;
                if (d.id) return props.remote.update(request).then(unwrap).then((r) => { if (r.ok) load(filters); return r; });
                if (!request.project) request.project = filters.project || undefined;
                return props.remote.create(request).then(unwrap).then((r) => { if (r.ok) load(filters); return r; });
              },
            })
          : null,
      );
    }

    /* ------------------------------------------------------------------ */
    /* recall                                                             */
    /* ------------------------------------------------------------------ */

    function RecallTab(props) {
      const [s, setS] = React.useState(props.settings.recall);
      const [query, setQuery] = React.useState("");
      const [hits, setHits] = React.useState(null);
      const [error, setError] = React.useState("");
      const [note, setNote] = React.useState("");
      const [busy, setBusy] = React.useState(false);
      React.useEffect(() => setS(props.settings.recall), [props.settings.recall]);

      const save = async () => {
        setBusy(true);
        try {
          const res = unwrap(await props.remote.setSettings({ recall: s }));
          if (res.ok) {
            setNote("召回设置已保存");
            props.onSaved(res.value.settings);
          } else setError(errText(res.error));
        } finally {
          setBusy(false);
        }
      };
      const test = async () => {
        setBusy(true);
        setError("");
        try {
          const res = unwrap(await props.remote.recallTest({ query }));
          if (res.ok) setHits(res.value.hits || []);
          else setError(errText(res.error));
        } finally {
          setBusy(false);
        }
      };
      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 12 } },
        h(Err, { text: error }),
        h(Ok, { text: note }),
        h(
          Panel,
          { title: "自动召回", actions: [h(Btn, { key: "s", primary: true, onClick: save, disabled: busy }, "保存")] },
          h(Toggle, { label: "开启自动召回", checked: Boolean(s.enabled), onChange: (v) => setS((prev) => Object.assign({}, prev, { enabled: v })), hint: "每次模型调用前按本句话检索记忆并注入 <memory-recall> 摘要" }),
          h(Num, { label: "召回条数 topK", value: s.topK, onChange: (v) => setS((prev) => Object.assign({}, prev, { topK: v })), min: 1, max: 12 }),
          h(Num, { label: "最低综合分", value: s.minScore, onChange: (v) => setS((prev) => Object.assign({}, prev, { minScore: v })), min: 0, max: 1, step: 0.01 }),
          h(Num, { label: "最低相关度", value: s.minRelevance, onChange: (v) => setS((prev) => Object.assign({}, prev, { minRelevance: v })), min: 0, max: 1, step: 0.01 }),
          h(Num, { label: "注入摘要字数", value: s.snippetChars, onChange: (v) => setS((prev) => Object.assign({}, prev, { snippetChars: v })), min: 40, max: 600 }),
          h(Num, { label: "注入上限字数", value: s.maxChars, onChange: (v) => setS((prev) => Object.assign({}, prev, { maxChars: v })), min: 400, max: 12000 }),
          h(Num, { label: "查询截断字数", value: s.maxQueryChars, onChange: (v) => setS((prev) => Object.assign({}, prev, { maxQueryChars: v })), min: 80, max: 4000 }),
        ),
        h(
          Panel,
          { title: "召回演练" },
          h(
            "div",
            { className: "sm-toolbar" },
            h("input", { className: "sm-input sm-search", placeholder: "输入一句像你会说的话，看会自动召回什么", value: query, onChange: (e) => setQuery(e.target.value) }),
            h(Btn, { primary: true, onClick: test, disabled: busy || query.trim().length < 2 }, busy ? "检索中…" : "演练"),
          ),
          hits === null
            ? h("div", { className: "sm-hint" }, "演练不会写状态、不会计数，也不会真的注入。")
            : hits.length === 0
              ? h(Empty, { text: "这句话不会召回任何记忆。" })
              : h(
                  "div",
                  { style: { display: "flex", flexDirection: "column", gap: 6 } },
                  hits.map((hit) =>
                    h(
                      "div",
                      { key: hit.id, className: "sm-row" },
                      h(
                        "div",
                        { className: "sm-row-main" },
                        h("div", { className: "sm-row-title" }, hit.name),
                        h("div", { className: "sm-row-desc" }, hit.description || hit.snippet || ""),
                        h("div", { className: "sm-row-meta" }, h(Badges, { item: hit }), h("span", null, `score=${hit.score}`), h("span", null, `相关度=${hit.relevance}`)),
                      ),
                    ),
                  ),
                ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* curation                                                           */
    /* ------------------------------------------------------------------ */

    function CurateTab(props) {
      const [report, setReport] = React.useState("");
      const [error, setError] = React.useState("");
      const [note, setNote] = React.useState("");
      const [busy, setBusy] = React.useState("");
      const [pair, setPair] = React.useState({ a: "", b: "", proposal: null });
      const [preview, setPreview] = React.useState(null);

      const run = async (label, fn) => {
        setBusy(label);
        setError("");
        setNote("");
        try {
          const res = unwrap(await fn());
          if (!res.ok) setError(errText(res.error));
          else return res.value;
        } catch (error) {
          setError(String(error && error.message ? error.message : error));
        } finally {
          setBusy("");
        }
        return null;
      };

      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 12 } },
        h(Err, { text: error }),
        h(Ok, { text: note }),
        h(
          Panel,
          {
            title: "记忆体检",
            actions: [
              h(Btn, { key: "r", onClick: async () => { const v = await run("report", () => props.remote.report({})); if (v) setReport(v.text || JSON.stringify(v.report, null, 2)); } }, busy === "report" ? "分析中…" : "生成报告"),
              h(Btn, { key: "p", onClick: async () => { const v = await run("promote", () => props.remote.promote()); if (v) setNote(`持久化：升级 ${v.promoted.length} 条，降级 ${v.demoted.length} 条`); } }, "运行持久化"),
            ],
          },
          report ? h("pre", { className: "sm-pre" }, report) : h("div", { className: "sm-hint" }, "报告包含重复候选、遗忘候选（按记忆强度排序）、超长条目与超量项目。"),
        ),
        h(
          Panel,
          {
            title: "AI 合并",
            actions: [
              h(Btn, { key: "c", onClick: async () => { const v = await run("preview", () => props.remote.consolidate({ apply: false, maxPairs: 3 })); if (v) setPreview(v); } }, busy === "preview" ? "整理中…" : "预览合并"),
              h(Btn, { key: "a", primary: true, onClick: async () => { const v = await run("apply", () => props.remote.consolidate({ apply: true, maxPairs: 3 })); if (v) { setPreview(v); setNote(`已合并 ${v.applied.length} 条`); } } }, busy === "apply" ? "合并中…" : "执行合并"),
            ],
          },
          h("div", { className: "sm-hint" }, "AI 判断两条记忆是否讲同一事实；合并后原条目移入归档（可恢复），新条目保留来源记录。"),
          preview
            ? h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: 6 } },
                h("div", { className: "sm-hint" }, `${preview.proposals ? preview.proposals.length : 0} 个建议 / 已落地 ${preview.applied ? preview.applied.length : 0} 条`),
                (preview.proposals || []).map((p, i) =>
                  h(
                    "div",
                    { key: i, className: "sm-row" },
                    h(
                      "div",
                      { className: "sm-row-main" },
                      h("div", { className: "sm-row-title" }, `${p.merge ? "建议合并" : "不建议"}：${p.a.name} + ${p.b.name}`),
                      h("div", { className: "sm-row-desc" }, p.merge ? `${p.name} — ${p.description}` : p.reason || ""),
                    ),
                    p.merge
                      ? h(Btn, { onClick: async () => { const v = await run("one", () => props.remote.applyMerge({ a: p.a.id, b: p.b.id, name: p.name, description: p.description, type: p.type, body: p.body, reason: p.reason })); if (v) setNote(`已合并 → ${v.item.id}`); } }, "落地")
                      : null,
                  ),
                ),
                (preview.errors || []).length ? h("pre", { className: "sm-pre" }, preview.errors.map((e) => `${e.pair}: ${e.message}`).join("\n")) : null,
              )
            : null,
        ),
        h(
          Panel,
          { title: "手动合并两对" },
          h(
            "div",
            { className: "sm-toolbar" },
            h("input", { className: "sm-input sm-search", placeholder: "第一条 id（project/name）", value: pair.a, onChange: (e) => setPair(Object.assign({}, pair, { a: e.target.value })) }),
            h("input", { className: "sm-input sm-search", placeholder: "第二条 id", value: pair.b, onChange: (e) => setPair(Object.assign({}, pair, { b: e.target.value })) }),
            h(Btn, { onClick: async () => { const v = await run("propose", () => props.remote.proposeMerge({ a: pair.a, b: pair.b })); if (v) setPair(Object.assign({}, pair, { proposal: v.proposal })); } }, busy === "propose" ? "请求中…" : "让 AI 判断"),
          ),
          pair.proposal
            ? h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: 6 } },
                h("div", { className: "sm-hint" }, pair.proposal.merge ? `建议合并为《${pair.proposal.name}》` : `不建议合并：${pair.proposal.reason || ""}`),
                pair.proposal.merge
                  ? h(
                      "div",
                      { style: { display: "flex", gap: 6 } },
                      h(Btn, { primary: true, onClick: async () => { const v = await run("applyOne", () => props.remote.applyMerge({ a: pair.a, b: pair.b, name: pair.proposal.name, description: pair.proposal.description, type: pair.proposal.type, body: pair.proposal.body, reason: pair.proposal.reason })); if (v) { setNote(`已合并 → ${v.item.id}`); setPair({ a: "", b: "", proposal: null }); } } }, "落地合并"),
                      h(Btn, { onClick: () => setPair(Object.assign({}, pair, { proposal: null })) }, "取消"),
                    )
                  : null,
                h("pre", { className: "sm-pre" }, pair.proposal.body || ""),
              )
            : null,
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* topics                                                             */
    /* ------------------------------------------------------------------ */

    function TopicsTab(props) {
      const [data, setData] = React.useState(null);
      const [subject, setSubject] = React.useState(null);
      const [error, setError] = React.useState("");
      const [note, setNote] = React.useState("");
      const [busy, setBusy] = React.useState("");
      const load = React.useCallback(async () => {
        try {
          const [tagRes, subRes] = await Promise.all([props.remote.topics({}), props.remote.subjectTopics({})]);
          const tag = unwrap(tagRes);
          if (tag.ok) setData(tag.value);
          else setError(errText(tag.error));
          const sub = unwrap(subRes);
          if (sub.ok) setSubject(sub.value);
          else if (tag.ok) setError(errText(sub.error));
        } catch (error) {
          setError(String(error && error.message ? error.message : error));
        }
      }, [props.remote]);
      React.useEffect(() => {
        load();
      }, [load]);
      const runTopic = async () => {
        setBusy("tag");
        setError("");
        setNote("");
        try {
          const res = unwrap(await props.remote.topics({ run: true }));
          if (res.ok) {
            setData(res.value);
            setNote(res.value.written && res.value.written.length ? `已生成 ${res.value.written.length} 条专题记忆` : "没有可生成的专题");
            props.onChanged && props.onChanged();
          } else setError(errText(res.error));
        } finally {
          setBusy("");
        }
      };
      const runSubject = async () => {
        setBusy("subject");
        setError("");
        setNote("");
        try {
          const res = unwrap(await props.remote.subjectTopics({ run: true }));
          if (res.ok) {
            setSubject(res.value);
            const w = res.value.written || [];
            setNote(w.length ? `按主题归集出 ${w.length} 条专题记忆：${w.map((x) => x.subject).join("、")}` : "没有识别出新的同主题分组");
            props.onChanged && props.onChanged();
          } else setError(errText(res.error));
        } finally {
          setBusy("");
        }
      };
      const cands = (data && data.candidates) || [];
      const existing = (subject && subject.existing) || (data && data.existing) || [];
      const cards = (subject && subject.cards) || {};
      const groups = (subject && subject.groups) || [];
      const errors = (subject && subject.errors) || [];
      const [mTitle, setMTitle] = React.useState("");
      const [mSources, setMSources] = React.useState("");
      const [mHint, setMHint] = React.useState("");
      const [mDeep, setMDeep] = React.useState(8);
      const runCustom = async () => {
        if (!mTitle.trim()) {
          setError("先填专题名");
          return;
        }
        setBusy("custom");
        setError("");
        setNote("");
        try {
          const sources = mSources
            .split(/[,，;；\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
          const res = unwrap(await props.remote.topicCustom({ title: mTitle.trim(), sources: sources, hint: mHint.trim(), deep: mDeep }));
          if (res.ok) {
            setNote(`已手动生成 ${res.value.id}（${res.value.sources} 条来源，其中 ${res.value.depth} 条喂了正文）`);
            setMTitle("");
            setMSources("");
            setMHint("");
            await load();
            props.onChanged && props.onChanged();
          } else setError(errText(res.error));
        } catch (e) {
          setError(String(e && e.message ? e.message : e));
        } finally {
          setBusy("");
        }
      };
      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 12 } },
        h(Err, { text: error }),
        h(Ok, { text: note }),
        h(
          Panel,
          { title: "按主题归集（语义）", actions: [h(Btn, { key: "r", onClick: load, disabled: Boolean(busy) }, "刷新"), h(Btn, { key: "x", primary: true, onClick: runSubject, disabled: Boolean(busy) }, busy === "subject" ? "归集中…" : "立即按主题归集")] },
          h("div", { className: "sm-hint" }, "把全部活跃记忆的名称+描述交给模型，让它找出“在讲同一件事”的条目（跨项目，名称不必相同），一次性汇总成《专题-主题》。原条目全部保留，只新增专题；本次涉及 " + (cards.offered || 0) + " / " + (cards.total || 0) + " 张卡片" + (cards.truncated ? "（按更新时间截断）" : "") + "。"),
          groups.length
            ? h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: 6 } },
                h("div", { className: "sm-hint" }, "上次归集结果："),
                groups.map((g) =>
                  h(
                    "div",
                    { key: g.slug, className: "sm-row" },
                    h(
                      "div",
                      { className: "sm-row-main" },
                      h("div", { className: "sm-row-title" }, `「${g.subject}」`),
                      h("div", { className: "sm-row-meta" }, h("span", null, `${g.count} 条来源`), h("span", null, g.projects.join("、")), g.existing ? h("span", null, `更新：${g.existing}`) : h("span", null, "新建")),
                    ),
                  ),
                ),
              )
            : null,
          errors.length ? h("div", { className: "sm-error" }, errors.join("；")) : null,
        ),
        h(
          Panel,
          { title: "手动建专题", actions: [h(Btn, { key: "x", primary: true, onClick: runCustom, disabled: Boolean(busy) }, busy === "custom" ? "汇总中…" : "生成专题")] },
          h("div", { className: "sm-hint" }, "你自己点名：给一个专题名 + 指定来源记忆（可留空 = 全库最近更新的若干条），模型立刻汇总成《专题-题目》。不受“同标签 ≥3 条持久记忆”门槛限制；原条目全部保留，只新增/更新专题。"),
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 8 } },
            h("input", { className: "sm-input", placeholder: "专题名（≤40 字，如：Mac 硬件与环境）", value: mTitle, onChange: (e) => setMTitle(e.target.value) }),
            h("textarea", {
              className: "sm-textarea is-short",
              placeholder: "来源记忆（项目/名称，一行一个或用逗号分隔）；留空 = 全库最近更新的若干条",
              value: mSources,
              onChange: (e) => setMSources(e.target.value),
            }),
            h("input", { className: "sm-input", placeholder: "重点保留什么（可选）", value: mHint, onChange: (e) => setMHint(e.target.value) }),
            h(
              "label",
              { className: "sm-num" },
              h("span", { className: "sm-label" }, "喂正文条数"),
              h("input", { className: "sm-input", type: "number", min: 0, max: 60, value: mDeep, onChange: (e) => setMDeep(Number(e.target.value) || 0), style: { width: 90 } }),
              h("span", { className: "sm-hint" }, "其余来源只给摘要，省 token"),
            ),
          ),
        ),
        h(
          Panel,
          { title: `已有专题记忆（${existing.length}）` },
          existing.length
            ? existing.map((e) =>
                h(
                  "div",
                  { key: e.id, className: "sm-row" },
                  h(
                    "div",
                    { className: "sm-row-main" },
                    h("div", { className: "sm-row-title" }, e.name, e.topic ? ` （#${e.topic}）` : ""),
                    h("div", { className: "sm-row-meta" }, h("span", null, `${e.sources} 条来源`), h("span", null, e.project), h("span", null, fmtDate(e.updatedAt))),
                  ),
                  h("div", { className: "sm-row-actions" }, h(Btn, { onClick: () => props.onOpen && props.onOpen(e.id) }, "查看")),
                ),
              )
            : h(Empty, { text: "还没有专题记忆。" }),
        ),
        h(
          Panel,
          { title: "标签汇总", actions: [h(Btn, { key: "x", onClick: runTopic, disabled: Boolean(busy) }, busy === "tag" ? "生成中…" : "运行标签专题汇总")] },
          h("div", { className: "sm-hint" }, "同一标签下 ≥3 条持久/置顶记忆时会汇总成《专题-标签》；泛标签（出现次数超过阈值）整档跳过，避免生成“专题-pc”这种空壳。矛盾处并列，时效数据单独标注。"),
          cands.length === 0
            ? h(Empty, { text: data ? "暂无待汇总的标签聚类。" : "加载中…" })
            : cands.map((c) =>
                h(
                  "div",
                  { key: c.topic, className: "sm-row" },
                  h(
                    "div",
                    { className: "sm-row-main" },
                    h("div", { className: "sm-row-title" }, `#${c.topic}`),
                    h("div", { className: "sm-row-meta" }, h("span", null, `${c.count} 条来源`), c.existing ? h("span", null, `已存在：${c.existing}`) : h("span", null, "尚未汇总")),
                  ),
                ),
              ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* secrets                                                            */
    /* ------------------------------------------------------------------ */

    function SecretsTab(props) {
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState("");
      const [note, setNote] = React.useState("");
      const [busy, setBusy] = React.useState("");
      const [revealed, setRevealed] = React.useState({});
      const [form, setForm] = React.useState({ key: "", value: "", note: "" });

      const load = React.useCallback(async () => {
        try {
          const res = unwrap(await props.remote.secrets({}));
          if (res.ok) setData(res.value);
          else setError(errText(res.error));
        } catch (error) {
          setError(String(error && error.message ? error.message : error));
        }
      }, [props.remote]);
      React.useEffect(() => {
        load();
      }, [load]);

      const act = async (label, fn) => {
        setBusy(label);
        setError("");
        setNote("");
        try {
          const res = unwrap(await fn());
          if (!res.ok) setError(errText(res.error));
          await load();
          props.onChanged && props.onChanged();
          return res.ok ? res.value : null;
        } finally {
          setBusy("");
        }
      };

      const entries = (data && data.entries) || [];
      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 12 } },
        h(Err, { text: error }),
        h(Ok, { text: note }),
        h(
          Panel,
          {
            title: `秘钥清单（${(data && data.count) || 0} 条，${(data && data.unused) || 0} 条未引用）`,
            actions: [
              h(Btn, { key: "s", onClick: async () => { const v = await act("scan", () => props.remote.scanSecrets()); if (v) setNote(`扫描 ${v.scanned} 条记忆，脱敏 ${v.redacted} 条`); } }, busy === "scan" ? "扫描中…" : "扫描脱敏"),
              h(Btn, { key: "p", danger: true, onClick: async () => { const v = await act("prune", () => props.remote.pruneSecrets()); if (v) setNote(`已删除 ${v.removed.length} 条未引用秘钥`); } }, "清理未引用"),
            ],
          },
          h("div", { className: "sm-kv" }, h("div", { className: "sm-kv-key" }, "env 文件"), h("div", { className: "sm-kv-val" }, (data && data.file) || "—")),
          entries.length === 0
            ? h(Empty, { text: "还没有秘钥。记忆里出现的 token/密码会自动脱敏并落到这个文件。" })
            : h(
                "table",
                { className: "sm-table" },
                h("thead", null, h("tr", null, h("th", null, "主键"), h("th", null, "值"), h("th", null, "引用"), h("th", null, "说明"), h("th", null, "操作"))),
                h(
                  "tbody",
                  null,
                  entries.map((e) =>
                    h(
                      "tr",
                      { key: e.key },
                      h("td", { className: "sm-mono" }, e.key),
                      h("td", { className: "sm-mono" }, revealed[e.key] || e.masked),
                      h("td", null, e.refs.length ? e.refs.join(", ") : "—"),
                      h("td", null, e.note || ""),
                      h(
                        "td",
                        null,
                        h(
                          "div",
                          { style: { display: "flex", gap: 4 } },
                          h(Btn, {
                            onClick: async () => {
                              if (revealed[e.key]) {
                                const next = Object.assign({}, revealed);
                                delete next[e.key];
                                setRevealed(next);
                                return;
                              }
                              const v = await act("reveal:" + e.key, () => props.remote.revealSecret({ key: e.key }));
                              if (v) setRevealed((prev) => Object.assign({}, prev, { [e.key]: v.value }));
                            },
                          }, revealed[e.key] ? "隐藏" : "显示"),
                          h(Btn, { danger: true, onClick: () => { if (window.confirm(`删除秘钥 ${e.key}？引用它的记忆会留下失效占位符。`)) act("del:" + e.key, () => props.remote.removeSecret({ key: e.key })); } }, "删除"),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        ),
        h(
          Panel,
          { title: "新增 / 覆盖秘钥" },
          h(
            "div",
            { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } },
            h(Txt, { label: "主键（留空自动生成 SM_<KIND>_<SLUG>_<hash8>）", value: form.key, onChange: (v) => setForm(Object.assign({}, form, { key: v })) }),
            h(Txt, { label: "说明", value: form.note, onChange: (v) => setForm(Object.assign({}, form, { note: v })) }),
          ),
          h(Area, { label: "明文值（只写入 env，不进记忆）", short: true, value: form.value, onChange: (v) => setForm(Object.assign({}, form, { value: v })) }),
          h(
            "div",
            { className: "sm-toolbar" },
            h(Btn, {
              primary: true,
              disabled: !form.value.trim() || busy === "set",
              onClick: async () => {
                const v = await act("set", () => props.remote.setSecret(Object.assign({}, form, { kind: "secret" })));
                if (v) {
                  setNote(`已写入 ${v.key}`);
                  setForm({ key: "", value: "", note: "" });
                }
              },
            }, "写入 env"),
          ),
          h("div", { className: "sm-hint" }, "正文里只保留 {{secret:KEY}} 占位符；memory_get 默认不返回值，需要时显式 show。"),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* settings                                                           */
    /* ------------------------------------------------------------------ */

    function SettingsTab(props) {
      const src = props.settings;
      const [s, setS] = React.useState(src);
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState("");
      const [note, setNote] = React.useState("");
      const [aiTest, setAiTest] = React.useState("");
      const [logLines, setLogLines] = React.useState(null);
      React.useEffect(() => setS(src), [src]);

      if (!s) return h(Loading, null);
      const set = (section, key, sub) => (v) =>
        setS((prev) => {
          if (!sub) return setIn(prev, section, key, v);
          const group = prev && prev[section] && prev[section][key] ? prev[section][key] : {};
          return setIn(prev, section, key, Object.assign({}, group, { [sub]: v }));
        });

      const save = async () => {
        setBusy(true);
        setError("");
        setNote("");
        try {
          const payload = {
            storageRoot: s.storageRoot,
            index: s.index,
            recall: s.recall,
            forgetting: s.forgetting,
            promotion: s.promotion,
            tags: s.tags,
            volatile: s.volatile,
            topics: s.topics,
            secrets: s.secrets,
            ai: s.ai,
          };
          const res = unwrap(await props.remote.setSettings(payload));
          if (res.ok) {
            setNote("设置已保存，存储目录：" + res.value.root);
            props.onSaved(res.value.settings);
          } else setError(errText(res.error));
        } finally {
          setBusy(false);
        }
      };

      const pick = async () => {
        setError("");
        try {
          if (!props.pickDir) throw new Error("当前宿主没有目录选择器，请手动填写绝对路径");
          const picked = await props.pickDir();
          if (picked) setS((prev) => Object.assign({}, prev, { storageRoot: picked }));
        } catch (error) {
          setError(String(error && error.message ? error.message : error));
        }
      };

      return h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 12 } },
        h(Err, { text: error }),
        h(Ok, { text: note }),
        h(
          Panel,
          {
            title: "存储",
            actions: [
              h(Btn, { key: "pick", onClick: pick }, "选择目录"),
              h(Btn, { key: "save", primary: true, onClick: save, disabled: busy }, busy ? "保存中…" : "保存全部"),
              h(Btn, { key: "reset", danger: true, onClick: async () => { if (!window.confirm("恢复默认设置？记忆文件不会被删除，存储目录会保留。")) return; const res = unwrap(await props.remote.resetSettings({})); if (res.ok) { props.onSaved(res.value.settings); setNote("已恢复默认设置"); } else setError(errText(res.error)); } }, "重置"),
            ],
          },
          h(Txt, { label: "记忆 Markdown 目录", value: s.storageRoot, onChange: set("", "storageRoot"), hint: "支持 ~、$HOME、%USERPROFILE% 等变量；默认为 <DSH_HOME>/memories。秘钥文件（secrets.env）默认也放在这个目录里，除非在下面另填路径" }),
          h(
            "div",
            { style: { display: "grid", gridTemplateColumns: "1fr auto auto", gap: 8, alignItems: "end" } },
            h(Txt, {
              label: "秘钥文件路径（留空 = 记忆目录/secrets.env）",
              value: s.secrets.file,
              onChange: set("secrets", "file"),
              hint: "可以指到任意目录（独立凭据库、加密盘都行）；留空就跟着上面的记忆目录走",
            }),
            h(Btn, {
              key: "pickSecret",
              onClick: async () => {
                setError("");
                try {
                  if (!props.pickDir) throw new Error("当前宿主没有目录选择器，请手动填写绝对路径");
                  const dir = await props.pickDir();
                  if (!dir) return;
                  const sep = dir.includes("\\") ? "\\" : "/";
                  set("secrets", "file")(dir.replace(/[\\/]+$/, "") + sep + "secrets.env");
                } catch (error) {
                  setError(String(error && error.message ? error.message : error));
                }
              },
            }, "选择目录"),
            h(Btn, { key: "followRoot", onClick: () => set("secrets", "file")("") }, "跟随记忆目录"),
          ),
          h(
            "div",
            { className: "sm-kv" },
            h("div", { className: "sm-kv-key" }, "当前生效"),
            h("div", { className: "sm-kv-val" }, props.root || ""),
            h("div", { className: "sm-kv-key" }, "秘钥文件"),
            h("div", { className: "sm-kv-val" }, String(s.secrets.file || "").trim() ? s.secrets.file : (props.root ? props.root.replace(/[\\/]+$/, "") + "\\secrets.env" : "<记忆目录>/secrets.env")),
            h("div", { className: "sm-kv-key" }, "插件设置文件"),
            h("div", { className: "sm-kv-val" }, props.overviewPath || ""),
          ),
        ),
        h(
          Panel,
          { title: "提示词索引" },
          h(Toggle, { label: "向 agent 注入记忆索引", checked: Boolean(s.index.enabled), onChange: set("index", "enabled"), hint: "只注入名称 + 描述 + 标签，正文按需 memory_get" }),
          h(Toggle, { label: "索引里显示标签", checked: Boolean(s.index.showTags), onChange: set("index", "showTags") }),
          h(Num, { label: "每段最多条数", value: s.index.maxItemsPerSection, onChange: set("index", "maxItemsPerSection"), min: 1, max: 60 }),
          h(Num, { label: "索引最大字数", value: s.index.maxChars, onChange: set("index", "maxChars"), min: 500, max: 20000 }),
        ),
        h(
          Panel,
          { title: "遗忘曲线" },
          h(Toggle, { label: "开启遗忘", checked: Boolean(s.forgetting.enabled), onChange: set("forgetting", "enabled"), hint: "记忆强度随闲置时间指数衰减；只归档，永不删除" }),
          h(Toggle, { label: "自动归档", checked: Boolean(s.forgetting.autoArchive), onChange: set("forgetting", "autoArchive"), hint: "启动 45 秒后跑一次，之后每 6 小时最多归档 5 条" }),
          h(Num, { label: "闲置多少天后可归档", value: s.forgetting.minIdleDays, onChange: set("forgetting", "minIdleDays"), min: 1, max: 730 }),
          h(Num, { label: "强度低于多少归档", value: s.forgetting.archiveBelow, onChange: set("forgetting", "archiveBelow"), min: 0, max: 1, step: 0.01 }),
          h(Num, { label: "每项目最多活跃条数", value: s.forgetting.maxActivePerProject, onChange: set("forgetting", "maxActivePerProject"), min: 5, max: 2000 }),
          h(Num, { label: "每轮最多归档", value: s.forgetting.maxPerRun, onChange: set("forgetting", "maxPerRun"), min: 1, max: 50 }),
          h(
            "div",
            { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 8 } },
            ["user", "feedback", "project", "reference", "other"].map((t) =>
              h(Num, {
                key: t,
                label: `半衰期 · ${t}（天）`,
                value: (s.forgetting.halfLifeDays || {})[t],
                min: 1,
                max: 3650,
                onChange: (v) =>
                  setS((prev) => {
                    const next = Object.assign({}, prev);
                    next.forgetting = Object.assign({}, prev.forgetting, {
                      halfLifeDays: Object.assign({}, prev.forgetting.halfLifeDays, { [t]: v }),
                    });
                    return next;
                  }),
              }),
            ),
          ),
        ),
        h(
          Panel,
          { title: "持久化（按使用频率）" },
          h(Toggle, { label: "开启持久化升级", checked: Boolean(s.promotion.enabled), onChange: set("promotion", "enabled"), hint: "召回次数达标后转为持久记忆：半衰期加倍、索引优先、不参与自动遗忘" }),
          h(Num, { label: "升级所需召回次数", value: s.promotion.minRecalls, onChange: set("promotion", "minRecalls"), min: 1, max: 100 }),
          h(Num, { label: "持久化上限（含置顶）", value: s.promotion.maxPersistent, onChange: set("promotion", "maxPersistent"), min: 1, max: 500 }),
          h(Num, { label: "闲置多少天后参加降级", value: s.promotion.demoteIdleDays, onChange: set("promotion", "demoteIdleDays"), min: 1, max: 730 }),
        ),
        h(
          Panel,
          { title: "标签与时效性" },
          h(Toggle, { label: "写入时自动分析标签", checked: Boolean(s.tags.auto), onChange: set("tags", "auto"), hint: "从名称/描述/正文提取领域、系统、主题标签" }),
          h(Num, { label: "每条最多标签数", value: s.tags.max, onChange: set("tags", "max"), min: 1, max: 20 }),
          h(Toggle, { label: "启用时效性判定", checked: Boolean(s.volatile.enabled), onChange: set("volatile", "enabled"), hint: "关闭后旧内容会被当成永久事实，不建议" }),
          h(Toggle, { label: "自动识别时效性内容", checked: Boolean(s.volatile.autoDetect), onChange: set("volatile", "autoDetect"), hint: "占用率/速度/版本/状态这类会过期的事实" }),
          h(Num, { label: "时效记忆半衰期系数", value: s.volatile.extraHalfLifeFactor, onChange: set("volatile", "extraHalfLifeFactor"), min: 0.1, max: 1, step: 0.05, hint: "越小遗忘越快" }),
        ),
        h(
          Panel,
          { title: "专题汇总" },
          h(Toggle, { label: "开启主题化", checked: Boolean(s.topics.enabled), onChange: set("topics", "enabled"), hint: "把同一标签的多条持久记忆汇总成专题记忆（会额外调用 AI）" }),
          h(Num, { label: "至少几条来源", value: s.topics.minSources, onChange: set("topics", "minSources"), min: 2, max: 20 }),
          h(Num, { label: "每轮最多生成", value: s.topics.maxPerRun, onChange: set("topics", "maxPerRun"), min: 1, max: 5 }),
          h(Num, { label: "多少天后可刷新", value: s.topics.refreshDays, onChange: set("topics", "refreshDays"), min: 1, max: 365 }),
          h(Num, {
            label: "泛标签阈值（出现超过多少次就跳过）",
            value: s.topics.skipTagCount,
            onChange: set("topics", "skipTagCount"),
            min: 0,
            max: 5000,
            hint: "0 = 不跳；本机 pc/dsh/network 这类标签上百次，按标签聚类只会产出“专题-pc”空壳",
          }),
          h(Txt, {
            label: "强制跳过的标签（逗号分隔）",
            value: Array.isArray(s.topics.skipTags) ? s.topics.skipTags.join(", ") : "",
            onChange: (v) => set("topics", "skipTags")(v.split(/[,，]/).map((x) => x.trim()).filter(Boolean)),
          }),
          h(Toggle, {
            label: "启用按主题归集（语义）",
            checked: Boolean(s.topics.subject && s.topics.subject.enabled),
            onChange: set("topics", "subject", "enabled"),
            hint: "把全部活跃记忆的名称+描述交给模型，跨项目归纳两种专题：领域级（本机 PC 硬件、NAS 存储、maibot…）与管线级（H3 视频生成管线…）；原条目全部保留",
          }),
          h(Num, { label: "归集：每组至少几条", value: s.topics.subject ? s.topics.subject.minSources : 3, onChange: set("topics", "subject", "minSources"), min: 2, max: 20 }),
          h(Num, { label: "归集：每轮最多几组", value: s.topics.subject ? s.topics.subject.maxGroups : 6, onChange: set("topics", "subject", "maxGroups"), min: 1, max: 12, hint: "领域组与管线组各占一半名额" }),
          h(Num, { label: "归集：最多送多少张卡片", value: s.topics.subject ? s.topics.subject.maxCards : 260, onChange: set("topics", "subject", "maxCards"), min: 40, max: 2000, hint: "按更新时间优先；卡片越多越贵" }),
          h(Num, { label: "归集：多少天后可刷新", value: s.topics.subject ? s.topics.subject.refreshDays : 30, onChange: set("topics", "subject", "refreshDays"), min: 1, max: 730 }),
          h(Toggle, {
            label: "归集：跟着定时任务自动跑",
            checked: Boolean(s.topics.subject && s.topics.subject.auto),
            onChange: set("topics", "subject", "auto"),
            hint: "默认关闭：归集要花费一次整库 AI 调用，建议在“专题”页手动点",
          }),
        ),
        h(
          Panel,
          { title: "秘钥" },
          h(Toggle, { label: "启用秘钥管理", checked: Boolean(s.secrets.enabled), onChange: set("secrets", "enabled"), hint: "关闭后正文里的凭据不会被脱敏，风险自负" }),
          h(Toggle, { label: "写入时自动脱敏", checked: Boolean(s.secrets.redactOnWrite), onChange: set("secrets", "redactOnWrite"), hint: "正文里的 token/密码替换为 {{secret:KEY}}" }),
          h(Toggle, { label: "启动时扫描存量记忆", checked: Boolean(s.secrets.autoScan), onChange: set("secrets", "autoScan") }),
          h(Toggle, { label: "memory_get 直接返回秘钥值", checked: Boolean(s.secrets.revealInGet), onChange: set("secrets", "revealInGet"), hint: "默认关闭：只返回占位符，避免把凭据写进对话" }),
          h(
            "div",
            { style: { display: "grid", gridTemplateColumns: "1fr auto auto", gap: 8, alignItems: "end" } },
            h(Txt, {
              label: "env 文件路径（留空 = 记忆目录/secrets.env）",
              value: s.secrets.file,
              onChange: set("secrets", "file"),
              hint: "留空即跟随“存储”里的记忆目录：记忆和凭据同目录，换路径只改一处",
            }),
            h(Btn, {
              key: "sf",
              onClick: async () => {
                try {
                  if (!props.pickDir) throw new Error("当前宿主没有目录选择器，请手动填写绝对路径");
                  const dir = await props.pickDir();
                  if (!dir) return;
                  const sep = dir.includes("\\") ? "\\" : "/";
                  set("secrets", "file")(dir.replace(/[\\/]+$/, "") + sep + "secrets.env");
                } catch (error) {
                  setError(String(error && error.message ? error.message : error));
                }
              },
            }, "选择目录"),
            h(Btn, { key: "sr", onClick: () => set("secrets", "file")("") }, "跟随记忆目录"),
          ),
          h(
            "div",
            { className: "sm-kv" },
            h("div", { className: "sm-kv-key" }, "当前生效"),
            h("div", { className: "sm-kv-val" }, String(s.secrets.file || "").trim() ? s.secrets.file : (props.root ? props.root.replace(/[\\/]+$/, "") + "\\secrets.env" : "<记忆目录>/secrets.env")),
          ),
        ),
        h(
          Panel,
          {
            title: "AI 整理",
            actions: [h(Btn, {
              key: "t",
              onClick: async () => {
                setAiTest("测试中…");
                const res = unwrap(await props.remote.testAi({}));
                setAiTest(res.ok ? `连通：${res.value.provider}/${res.value.model} → ${res.value.reply}` : errText(res.error));
              },
            }, "测试连通"), h(Btn, { key: "l", onClick: async () => { const res = unwrap(await props.remote.log({ limit: 120 })); if (res.ok) setLogLines(res.value.lines); } }, "看日志")],
          },
          h(Toggle, { label: "允许调用 AI 整理记忆", checked: Boolean(s.ai.enabled), onChange: set("ai", "enabled"), hint: "合并重复条目、生成专题记忆；失败只写日志，不影响会话" }),
          h(Toggle, { label: "自动合并", checked: Boolean(s.ai.autoMerge), onChange: set("ai", "autoMerge") }),
          h(
            "div",
            { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } },
            h(Txt, { label: "provider（留空用默认模型）", value: s.ai.provider, onChange: set("ai", "provider") }),
            h(Txt, { label: "model", value: s.ai.model, onChange: set("ai", "model") }),
          ),
          h(Num, { label: "每几小时整理一次", value: s.ai.scheduleHours, onChange: set("ai", "scheduleHours"), min: 1, max: 168 }),
          h(Num, { label: "每轮最多合并数", value: s.ai.maxMergesPerRun, onChange: set("ai", "maxMergesPerRun"), min: 1, max: 10 }),
          h(Num, { label: "相似度阈值", value: s.ai.mergeThreshold, onChange: set("ai", "mergeThreshold"), min: 0.3, max: 0.99, step: 0.01 }),
          h(Num, { label: "每日调用上限", value: s.ai.dailyLimit, onChange: set("ai", "dailyLimit"), min: 1, max: 500 }),
          h(Num, { label: "单次 maxTokens", value: s.ai.maxTokens, onChange: set("ai", "maxTokens"), min: 200, max: 32000 }),
          aiTest ? h("div", { className: "sm-hint" }, aiTest) : null,
          logLines ? h("pre", { className: "sm-pre" }, logLines.join("\n")) : null,
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* page shell                                                         */
    /* ------------------------------------------------------------------ */

    const TABS = [
      ["overview", "概览"],
      ["memory", "记忆"],
      ["recall", "召回"],
      ["curate", "整理"],
      ["topics", "专题"],
      ["secrets", "秘钥"],
      ["settings", "设置"],
    ];

    function Page(props) {
      const [tab, setTab] = React.useState(() => {
        try {
          return window.localStorage.getItem(TAB_KEY) || "overview";
        } catch {
          return "overview";
        }
      });
      const [ov, setOv] = React.useState(null);
      const [ovError, setOvError] = React.useState("");
      const [settings, setSettings] = React.useState(null);
      const [query, setQuery] = React.useState("");
      const [nonce, setNonce] = React.useState(0);

      const loadOverview = React.useCallback(async () => {
        try {
          const res = unwrap(await props.remote.overview({}));
          if (res.ok) {
            setOv(res.value);
            setSettings(res.value.settings);
            setOvError("");
          } else setOvError(errText(res.error));
        } catch (error) {
          setOvError(String(error && error.message ? error.message : error));
        }
      }, [props.remote]);

      React.useEffect(() => {
        loadOverview();
      }, [loadOverview, nonce]);

      React.useEffect(() => {
        try {
          window.localStorage.setItem(TAB_KEY, tab);
        } catch {
          /* private mode */
        }
      }, [tab]);

      const onSaved = (next) => {
        if (next) setSettings(next);
        setNonce((n) => n + 1);
      };

      const switchTab = (next) => {
        setTab(next);
        if (next === "overview") setNonce((n) => n + 1);
      };

      const body = (() => {
        if (tab === "overview") return h(OverviewTab, { ov, error: ovError, reload: () => setNonce((n) => n + 1), onTag: (t) => { setQuery(t); setTab("memory"); } });
        if (tab === "memory") return h(MemoryTab, { remote: props.remote, query, onChanged: loadOverview });
        if (tab === "recall") return settings ? h(RecallTab, { remote: props.remote, settings, onSaved }) : ovError ? h(Err, { text: ovError }) : h(Loading, null);
        if (tab === "curate") return h(CurateTab, { remote: props.remote, onChanged: loadOverview });
        if (tab === "topics") return h(TopicsTab, { remote: props.remote, onChanged: loadOverview, onOpen: (name) => { setQuery(name); setTab("memory"); } });
        if (tab === "secrets") return h(SecretsTab, { remote: props.remote, onChanged: loadOverview });
        if (tab === "settings") return settings ? h(SettingsTab, { remote: props.remote, settings, root: ov && ov.storageRoot, overviewPath: ov && ov.storage && ov.storage.settingsFile, pickDir: props.pickDir, onSaved }) : ovError ? h(Err, { text: ovError }) : h(Loading, null);
        return null;
      })();

      return h(
        "div",
        { className: "sm-page" },
        h(
          "div",
          { className: "sm-head" },
          h("h3", { className: "sm-title" }, SETTINGS_LABEL),
          h(
            "div",
            { className: "sm-head-actions" },
            h(Btn, { onClick: () => setNonce((n) => n + 1) }, "刷新"),
          ),
        ),
        ov
          ? h("div", { className: "sm-status" }, `${ov.counts.active} 条活跃 · ${ov.counts.persistent} 条持久 · ${ov.counts.volatile} 条时效 · ${ov.secrets ? ov.secrets.count : 0} 条秘钥 · ${ov.ai.callsToday}/${ov.ai.dailyLimit} 次 AI 调用`)
          : h("div", { className: "sm-status" }, ovError || ""),
        h(
          "div",
          { className: "sm-tabs" },
          TABS.map(([id, label]) => h("button", { key: id, type: "button", className: "sm-tab" + (tab === id ? " is-active" : ""), onClick: () => switchTab(id) }, label)),
        ),
        body,
      );
    }

    /* ------------------------------------------------------------------ */
    /* plugin entry                                                       */
    /* ------------------------------------------------------------------ */

    function registerSettingsNavIcon() {
      let disposed = false;
      const sync = () => {
        if (disposed) return;
        const rows = document.querySelectorAll("nav a, nav button, [role='tab'], [role='option'], li, button");
        for (let i = 0; i < rows.length; i++) {
          const el = rows[i];
          if (el.getAttribute(NAV_MARKER) === "1") continue;
          const text = (el.textContent || "").trim();
          if (text === SETTINGS_LABEL && el.querySelector("svg")) el.setAttribute(NAV_MARKER, "1");
        }
      };
      sync();
      const observer = new MutationObserver(sync);
      observer.observe(document.body, { childList: true, subtree: true });
      return () => {
        disposed = true;
        observer.disconnect();
        const marked = document.querySelectorAll("[" + NAV_MARKER + "]");
        for (let i = 0; i < marked.length; i++) marked[i].removeAttribute(NAV_MARKER);
      };
    }

    async function apply(ctx) {
      await ctx.remote.$mount(CLIENT_REMOTE);

      const styleTag = document.createElement("style");
      styleTag.setAttribute("data-dsh-smart-memory", "1");
      styleTag.textContent = CSS;
      document.head.appendChild(styleTag);
      ctx.effect(() => () => styleTag.remove());

      let navDispose = null;
      try {
        navDispose = registerSettingsNavIcon();
      } catch {
        navDispose = null;
      }
      if (navDispose) ctx.effect(() => navDispose);

      const remote = ctx.get("remote." + SERVICE);

      const pickDir = async () => {
        const picker = ctx.get("remote.directoryPicker");
        if (!picker) throw new Error("宿主没有目录选择器，请手动填写绝对路径");
        if (typeof picker.pick === "function") {
          const res = await picker.pick();
          const value = res && typeof res === "object" && "ok" in res ? (res.ok ? res.value : null) : res;
          if (typeof value === "string" && value) return value;
          return "";
        }
        throw new Error("目录选择器不支持原生选择，请手动填写绝对路径");
      };

      ctx.slots.inject("settings.section", () =>
        ctx.slots.register({ name: "settings.section", id: "dsh-smart-memory", order: 35, label: () => SETTINGS_LABEL }, function SettingsSection() {
          return h(Page, { remote, pickDir });
        }),
      );
    }

    exports.apply = apply;
    exports.inject = ["slots", "remote"];
    return module.exports;
  },
});
