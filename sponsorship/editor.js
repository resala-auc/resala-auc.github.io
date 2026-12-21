// Forms drawn from the server's rules (JSON Schema made from the zod schemas in
// supabase/functions/sponsorship-api/lib/schemas.ts), for admins editing
// approved data. No form is written by hand: a new field in a rule shows up
// here by itself, with its description as the hint.
//
//   schema + value ──fields()──► flat list of fields ──render()──► HTML
//   form inputs [data-path] ──entries()──► { path → raw } ──assemble()──► value
//
// fields(), assemble() and change() are pure, so tests/editor.test.ts (server suite) checks the round trip
// (value → fields → value) for every kind without a browser. The server checks
// everything again (checkDraft), so a mistake here is refused, never saved.
(function (root) {
  "use strict";

  const esc = (v) => String(v ?? "").replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));
  const key = (path) => JSON.stringify(path);
  const WORDS = { egp: "(EGP)", csr: "CSR", ngo: "NGO", url: "link", urls: "links" };
  const label = (name) => String(name).split("_").map((w) => WORDS[w.toLowerCase()] ?? w).join(" ").replace(/^./, (c) => c.toUpperCase());

  /** A "can be null" schema (anyOf [X, null]) → { inner: X, nullable: true }. */
  function unwrap(schema) {
    const options = schema?.anyOf;
    if (Array.isArray(options)) {
      const inner = options.find((o) => o.type !== "null");
      if (inner && options.some((o) => o.type === "null")) return { inner: { description: schema.description, ...inner }, nullable: true };
    }
    return { inner: schema ?? {}, nullable: false };
  }

  const isLeaf = (s) => ["string", "number", "integer", "boolean"].includes(s.type);

  /** An empty value for a schema: what "Add" puts in a list. */
  function blank(schema) {
    const { inner, nullable } = unwrap(schema);
    if (nullable) return null;
    if (inner.type === "object") {
      const out = {};
      for (const [k, s] of Object.entries(inner.properties ?? {})) if ((inner.required ?? []).includes(k)) out[k] = blank(s);
      return out;
    }
    if (inner.type === "array") return [];
    if (inner.type === "boolean") return false;
    if (inner.type === "number" || inner.type === "integer") return undefined;
    if (inner.enum) return inner.enum[0];
    return "";
  }

  /**
   * Walks the schema with the current value. Each field: { kind, path, label,
   * hint, depth, ... }. Kinds: "group" (an object heading), "toggle" (an
   * optional or nullable part, on or off), "list" (a list's heading, with
   * len), "item" (one list entry), "leaf" (an input), "json" (anything else,
   * edited as raw JSON so nothing is ever dropped).
   */
  function fields(schema, value, path = [], name = "", required = true, depth = 0, out = []) {
    const { inner, nullable } = unwrap(schema);
    const hint = inner.description ?? "";
    const optionalPart = (nullable || !required) && (inner.type === "object" || inner.type === "array") && path.length > 0;
    if (optionalPart && inner.type === "object") {
      const on = value !== null && value !== undefined;
      out.push({ kind: "toggle", path, label: label(name), hint, depth, on, nullable });
      if (!on) return out;
    }
    if (inner.type === "object" && inner.properties) {
      if (path.length && !optionalPart && name !== "") out.push({ kind: "group", path, label: label(name), hint, depth });
      const v = value ?? {};
      for (const [k, s] of Object.entries(inner.properties)) {
        fields(s, v[k], [...path, k], k, (inner.required ?? []).includes(k), depth + (path.length ? 1 : 0), out);
      }
      return out;
    }
    if (inner.type === "array" && inner.items) {
      const items = Array.isArray(value) ? value : [];
      out.push({ kind: "list", path, label: label(name), hint, depth, len: items.length, max: inner.maxItems ?? 100, min: inner.minItems ?? 0, itemSchema: inner.items });
      items.forEach((item, i) => {
        const itemInner = unwrap(inner.items).inner;
        out.push({ kind: "item", path: [...path, i], label: `${i + 1}`, depth: depth + 1, listPath: path, leafItem: isLeaf(itemInner) });
        fields(inner.items, item, [...path, i], "", true, depth + 2, out);
      });
      return out;
    }
    if (isLeaf(inner)) {
      out.push({
        kind: "leaf", path, label: path.length && typeof path[path.length - 1] === "number" ? "" : label(name), hint, depth, required,
        type: inner.type, options: inner.enum ?? null, max: inner.maxLength ?? null, nullable,
        raw: inner.type === "boolean" ? Boolean(value) : value === undefined || value === null ? "" : String(value),
      });
      return out;
    }
    out.push({ kind: "json", path, label: label(name), hint, depth, raw: value === undefined ? "" : JSON.stringify(value, null, 2) });
    return out;
  }

  /** What the inputs hold, keyed by path: the same map the form produces (entries()) and the tests build. */
  function rawMap(list) {
    const map = new Map();
    for (const f of list) {
      if (f.kind === "leaf" || f.kind === "json") map.set(key(f.path), f.raw);
      else if (f.kind === "list") map.set(key(f.path), f.len);
      else if (f.kind === "toggle") map.set(key(f.path), f.on);
    }
    return map;
  }

  /** Builds the value back from the inputs. Empty optional fields are left out. */
  function assemble(schema, map, path = [], required = true, inList = false) {
    const { inner, nullable } = unwrap(schema);
    const k = key(path);
    const optionalPart = (nullable || !required) && (inner.type === "object" || inner.type === "array") && path.length > 0;
    if (optionalPart && inner.type === "object" && map.get(k) === false) return nullable ? null : undefined;
    if (inner.type === "object" && inner.properties) {
      const out = {};
      for (const [name, s] of Object.entries(inner.properties)) {
        const v = assemble(s, map, [...path, name], (inner.required ?? []).includes(name));
        if (v !== undefined) out[name] = v;
      }
      return out;
    }
    if (inner.type === "array" && inner.items) {
      const len = Number(map.get(k) ?? 0);
      // An optional list left empty is left out (or gets its default, e.g. []).
      if (len === 0 && !required && !inList) return inner.default ?? schema.default;
      const items = [];
      for (let i = 0; i < len; i++) {
        const v = assemble(inner.items, map, [...path, i], true, true);
        if (v !== undefined) items.push(v);
      }
      return items;
    }
    if (isLeaf(inner)) {
      const raw = map.get(k);
      if (inner.type === "boolean") return Boolean(raw);
      const text = String(raw ?? "").trim();
      // An empty entry in a list is dropped; an empty required field is sent so
      // the server names it; an empty optional one is left out.
      if (text === "") return inList ? undefined : required && !nullable ? "" : nullable ? null : undefined;
      if (inner.type === "number" || inner.type === "integer") {
        const n = Number(text.replace(/,/g, ""));
        return Number.isFinite(n) ? n : text;
      }
      return text;
    }
    const text = String(map.get(k) ?? "").trim();
    if (!text) return undefined;
    try { return JSON.parse(text); } catch { throw new Error(`${label(path[path.length - 1] ?? "data")}: not valid JSON.`); }
  }

  /* ---------- HTML (browser only) ---------- */

  function input(f) {
    const p = esc(key(f.path));
    const id = `f-${Math.abs(hash(key(f.path)))}`;
    const hint = f.hint ? `<span class="f-hint">${esc(f.hint)}</span>` : "";
    const lab = f.label ? `<span class="f-label">${esc(f.label)}${f.required || f.nullable ? "" : ' <span class="muted">(optional)</span>'}</span>` : "";
    if (f.type === "boolean") {
      return `<label class="f-field inline" for="${id}"><input id="${id}" type="checkbox" data-path="${p}" ${f.raw ? "checked" : ""}> ${lab}${hint}</label>`;
    }
    if (f.options) {
      const none = f.required ? "" : `<option value="">—</option>`;
      return `<label class="f-field" for="${id}">${lab}<select id="${id}" data-path="${p}">${none}${f.options.map((o) => `<option ${String(o) === f.raw ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>${hint}</label>`;
    }
    if (f.type === "number" || f.type === "integer") {
      return `<label class="f-field" for="${id}">${lab}<input id="${id}" type="text" inputmode="decimal" data-path="${p}" value="${esc(f.raw)}">${hint}</label>`;
    }
    // Sentences get a text box; names, links and short values a single line.
    const name = String(f.path[f.path.length - 1] ?? "");
    const linkish = /url|source|domain|value/.test(name) || /^https?:\/\//.test(f.raw);
    const long = !linkish && ((f.max ?? 0) > 300 || f.raw.length > 90);
    const max = f.max ? ` maxlength="${f.max}"` : "";
    return long
      ? `<label class="f-field" for="${id}">${lab}<textarea id="${id}" data-path="${p}" rows="${Math.min(8, Math.max(2, Math.ceil(f.raw.length / 90)))}"${max}>${esc(f.raw)}</textarea>${hint}</label>`
      : `<label class="f-field" for="${id}">${lab}<input id="${id}" type="text" data-path="${p}" value="${esc(f.raw)}"${max}>${hint}</label>`;
  }

  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

  /** The whole form as HTML. Lists and optional parts nest as boxes. */
  function render(schema, value) {
    const list = fields(schema, value);
    let out = "";
    const open = []; // depths of boxes still open
    const close = (depth) => { while (open.length && open[open.length - 1] >= depth) { open.pop(); out += "</div>"; } };
    for (const f of list) {
      close(f.depth);
      const p = esc(key(f.path));
      if (f.kind === "group") {
        out += `<div class="f-group"><p class="f-title">${esc(f.label)}</p>${f.hint ? `<p class="f-hint">${esc(f.hint)}</p>` : ""}`;
        open.push(f.depth);
      } else if (f.kind === "toggle") {
        out += `<div class="f-group"><label class="f-toggle inline"><input type="checkbox" data-path="${p}" data-toggle ${f.on ? "checked" : ""}> <strong>${esc(f.label)}</strong></label>${f.hint ? `<p class="f-hint">${esc(f.hint)}</p>` : ""}`;
        open.push(f.depth);
      } else if (f.kind === "list") {
        const full = f.len >= f.max;
        out += `<div class="f-list" data-list="${p}" data-len="${f.len}"><p class="f-title">${esc(f.label)} <span class="muted small">(${f.len}${f.max < 100 ? ` of up to ${f.max}` : ""})</span></p>${f.hint ? `<p class="f-hint">${esc(f.hint)}</p>` : ""}`;
        out += `<button type="button" class="btn-link f-add" data-form-add="${p}" ${full ? "disabled" : ""}>+ Add ${f.len ? "another" : "one"}</button>`;
        open.push(f.depth);
      } else if (f.kind === "item") {
        out += `<div class="f-item${f.leafItem ? " f-item-leaf" : ""}"><button type="button" class="btn-link f-remove" data-form-remove="${p}" aria-label="Remove item ${esc(f.label)}">Remove</button>`;
        open.push(f.depth);
      } else if (f.kind === "json") {
        out += `<label class="f-field">${f.label ? `<span class="f-label">${esc(f.label)}</span>` : ""}<textarea class="json" data-path="${p}" data-json rows="4">${esc(f.raw)}</textarea>${f.hint ? `<span class="f-hint">${esc(f.hint)}</span>` : ""}</label>`;
      } else {
        out += input(f);
      }
    }
    close(-1);
    return out;
  }

  /** Reads a rendered form back into the map assemble() takes. */
  function entries(form) {
    const map = new Map();
    for (const el of form.querySelectorAll("[data-path]")) {
      map.set(el.dataset.path, el.type === "checkbox" ? el.checked : el.value);
    }
    for (const el of form.querySelectorAll("[data-list]")) map.set(el.dataset.list, Number(el.dataset.len));
    return map;
  }

  function read(form, schema) { return assemble(schema, entries(form)); }

  /** A list's item schema, found by following the path. */
  function at(schema, path) {
    let s = unwrap(schema).inner;
    for (const step of path) {
      s = typeof step === "number" ? unwrap(s.items).inner : unwrap(s.properties?.[step]).inner;
      if (!s) return null;
    }
    return s;
  }

  /** Change the value at a path (copy), for Add and Remove. */
  function update(value, path, fn) {
    if (!path.length) return fn(value);
    const [head, ...rest] = path;
    const copy = Array.isArray(value) ? [...value] : { ...(value ?? {}) };
    copy[head] = update(copy[head], rest, fn);
    return copy;
  }

  /** Add / Remove / turn a part on or off: read the form, change the value, draw it again. */
  function change(value, schema, action, path) {
    if (action === "add") {
      const listSchema = at(schema, path);
      value = update(value, path, (list) => [...(list ?? []), blank(listSchema.items)]);
    } else if (action === "remove") {
      const listPath = path.slice(0, -1);
      const i = path[path.length - 1];
      value = update(value, listPath, (list) => (list ?? []).filter((_, n) => n !== i));
    } else if (action === "toggle-on") {
      value = update(value, path, () => blank(at(schema, path)));
    }
    return value;
  }

  const api = { fields, rawMap, assemble, render, read, change, blank, unwrap };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SchemaForm = api;
})(typeof window !== "undefined" ? window : globalThis);
