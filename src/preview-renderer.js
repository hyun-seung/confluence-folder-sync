const PUBLICATION_RENDER_LIMITS = Object.freeze({ storage: 400000, nodes: 10000, depth: 40,
  images: 40, imageBytes: 8 * 1024 * 1024, totalImageBytes: 16 * 1024 * 1024, pixels: 16000000, dimension: 16384, assets: 200 });
const PREVIEW_AC = "http://atlassian.com/content", PREVIEW_RI = "http://atlassian.com/resource/identifier";
const PREVIEW_TOO_LARGE = "The converted document is too large for a safe preview.";
const PREVIEW_UNREADABLE = "The converted document could not be read safely.";

function normalizePublicationPreviewStorage(storage) {
  if (typeof storage !== "string") throw new Error(PREVIEW_UNREADABLE);
  if (storage.length > PUBLICATION_RENDER_LIMITS.storage) throw new Error(PREVIEW_TOO_LARGE);
  return storage.split(/(<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>)/g).map(part => {
    if (part.startsWith("<![CDATA[")) return part;
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(part)) throw new Error("Document declarations are not supported in this preview.");
    return part.replace(/&([a-z][a-z0-9]*);/gi, (entity, name) => {
      const decoded = CfsMarkdown.decodeHTMLStrict(entity);
      return decoded === entity ? "&amp;" + name + ";" : Array.from(decoded, char => "&#" + char.codePointAt(0) + ";").join("");
    });
  }).join("");
}

function publicationPreviewImage(data) {
  let bytes;
  try { bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null; } catch { return null; }
  if (!bytes || bytes.byteLength > PUBLICATION_RENDER_LIMITS.imageBytes) return null;
  const text = (start, length) => String.fromCharCode(...bytes.subarray(start, start + length));
  const be = offset => ((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]);
  const le16 = offset => bytes[offset] | bytes[offset + 1] << 8;
  const le24 = offset => bytes[offset] | bytes[offset + 1] << 8 | bytes[offset + 2] << 16;
  let mime, width, height;
  if (bytes.length >= 33 && [137,80,78,71,13,10,26,10].every((value, index) => bytes[index] === value) &&
      be(8) === 13 && text(12, 4) === "IHDR") {
    mime = "image/png"; width = be(16); height = be(20);
  } else if (bytes.length >= 13 && ["GIF87a", "GIF89a"].includes(text(0, 6))) {
    mime = "image/gif"; width = le16(6); height = le16(8);
  } else if (bytes.length >= 20 && text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    const declared = bytes[4] + bytes[5] * 256 + bytes[6] * 65536 + bytes[7] * 16777216;
    if (declared + 8 !== bytes.length) return null;
    const kind = text(12, 4);
    if (kind === "VP8X" && bytes.length >= 30) { width = 1 + le24(24); height = 1 + le24(27); }
    else if (kind === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = bytes[21] + bytes[22] * 256 + bytes[23] * 65536 + bytes[24] * 16777216;
      width = 1 + (bits & 0x3fff); height = 1 + ((bits >>> 14) & 0x3fff);
    } else if (kind === "VP8 " && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
      width = le16(26) & 0x3fff; height = le16(28) & 0x3fff;
    }
    mime = "image/webp";
  } else if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    for (let count = 0; count < 256 && offset + 3 < bytes.length; count++) {
      if (bytes[offset++] !== 0xff) return null;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda || marker === undefined) return null;
      if (marker === 1 || marker >= 0xd0 && marker <= 0xd7) continue;
      const length = bytes[offset] * 256 + bytes[offset + 1];
      if (length < 2 || offset + length > bytes.length) return null;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        if (length < 8) return null;
        mime = "image/jpeg"; height = bytes[offset + 3] * 256 + bytes[offset + 4]; width = bytes[offset + 5] * 256 + bytes[offset + 6]; break;
      }
      offset += length;
    }
  }
  if (!mime || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > PUBLICATION_RENDER_LIMITS.dimension || height > PUBLICATION_RENDER_LIMITS.dimension || width * height > PUBLICATION_RENDER_LIMITS.pixels) return null;
  return { mime, width, height, bytes };
}

const PUBLICATION_PREVIEW_SHELL = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'; script-src \'none\'; img-src blob:; style-src \'unsafe-inline\'; font-src \'none\'; object-src \'none\'; frame-src \'none\'; media-src \'none\'; base-uri \'none\'; form-action \'none\'"><style>' +
  ':root{color-scheme:light dark;--bg:#fff;--fg:#202124;--muted:#62676c;--border:#d7dade;--panel:#f3f4f6;--accent:#3263ae}'+
  '@media(prefers-color-scheme:dark){:root{--bg:#242424;--fg:#e1e1e1;--muted:#aaa;--border:#4b4b4b;--panel:#303030;--accent:#9dbbf0}}'+
  ':root[data-theme=dark]{--bg:#242424;--fg:#e1e1e1;--muted:#aaa;--border:#4b4b4b;--panel:#303030;--accent:#9dbbf0}'+
  ':root[data-theme=light]{--bg:#fff;--fg:#202124;--muted:#62676c;--border:#d7dade;--panel:#f3f4f6;--accent:#3263ae}'+
  '*{box-sizing:border-box}body{margin:0;padding:24px;background:var(--bg);color:var(--fg);font:15px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}main{max-width:1000px;margin:auto}h1,h2,h3,h4,h5,h6{line-height:1.3;margin:1.3em 0 .6em}h1:first-child,h2:first-child{margin-top:0}p{margin:.7em 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;background:var(--panel);padding:14px;border:1px solid var(--border);border-radius:6px;line-height:1.5}code{font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}p code,li code{background:var(--panel);padding:2px 4px;border-radius:3px}table{width:100%;border-collapse:collapse;margin:1em 0}th,td{border:1px solid var(--border);padding:8px 10px;text-align:left;vertical-align:top}th{background:var(--panel)}blockquote{margin:1em 0;padding:4px 16px;border-left:3px solid var(--border);color:var(--muted)}img{display:block;max-width:100%;max-height:1600px;width:auto;height:auto;object-fit:contain;margin:1em 0}a,.cfs-preview-link{color:var(--accent);text-decoration:underline;cursor:default}.cfs-preview-placeholder{display:block;border:1px dashed var(--border);border-radius:5px;padding:9px 12px;margin:.7em 0;color:var(--muted);font-size:13px}.cfs-preview-callout,details{border:1px solid var(--border);border-radius:6px;padding:12px 16px;margin:1em 0;background:var(--panel)}.cfs-preview-callout strong{display:block;margin-bottom:6px}.cfs-preview-warning{border-left:4px solid #ae842f}summary{font-weight:600;cursor:pointer}hr{border:0;border-top:1px solid var(--border);margin:1.4em 0}ul,ol{padding-left:1.7em}li>p{margin:.35em 0}</style></head><body><main id="cfs-preview-root" tabindex="0"></main></body></html>';

function mountPublicationPreview(parent, snapshot, { t = message => message, signal, onEscape } = {}) {
  const abortError = () => { const error = new Error("Preview cancelled."); error.name = "AbortError"; return error; };
  if (signal?.aborted) throw abortError();
  const storage = normalizePublicationPreviewStorage(snapshot?.storage);
  const doc = new DOMParser().parseFromString('<cfs-preview-storage xmlns:ac="' + PREVIEW_AC + '" xmlns:ri="' + PREVIEW_RI + '">' + storage + '</cfs-preview-storage>', "application/xml");
  if (doc.documentElement?.localName !== "cfs-preview-storage" || doc.getElementsByTagName("parsererror").length) throw new Error(PREVIEW_UNREADABLE);
  const stack = [[doc.documentElement, 0]];
  let nodes = 0;
  while (stack.length) {
    const [node, depth] = stack.pop();
    if (++nodes > PUBLICATION_RENDER_LIMITS.nodes || depth > PUBLICATION_RENDER_LIMITS.depth) throw new Error(PREVIEW_TOO_LARGE);
    for (let child = node.lastChild; child; child = child.previousSibling) stack.push([child, depth + 1]);
  }
  const owner = parent.ownerDocument ?? document, view = owner.defaultView ?? window;
  const frame = owner.createElement("iframe");
  frame.className = "cfs-publication-preview-frame"; frame.title = t("Confluence conversion preview");
  frame.setAttribute("sandbox", "allow-same-origin"); frame.setAttribute("referrerpolicy", "no-referrer");
  const summary = { images: 0, omittedImages: 0, links: 0, attachments: 0, unsupported: 0, limited: false };
  const urls = new Set(), listeners = [], timers = new Set(), imageCancels = new Set();
  let disposed = false, settled = false, observer, resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {});
  const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); listeners.push(() => target.removeEventListener(type, fn, options)); };
  const timer = (fn, delay) => { const id = setTimeout(() => { timers.delete(id); fn(); }, delay); timers.add(id); return id; };
  const clearTimer = id => { clearTimeout(id); timers.delete(id); };
  const cleanup = () => {
    observer?.disconnect();
    for (const remove of listeners.splice(0)) remove();
    for (const id of timers) clearTimeout(id); timers.clear();
    for (const cancel of [...imageCancels]) cancel(); imageCancels.clear();
    for (const url of urls) view.URL.revokeObjectURL(url); urls.clear();
    frame.remove();
  };
  const fail = error => { if (disposed) return; disposed = true; cleanup(); if (!settled) { settled = true; rejectReady(error); } };
  const dispose = () => fail(abortError());
  const escape = event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onEscape?.(); } };
  if (onEscape) listen(owner, "keydown", escape, true);
  if (signal) listen(signal, "abort", dispose, { once: true });
  const loadTimeout = timer(() => fail(new Error("Preview loading timed out.")), 6000);
  const assets = new Map();
  for (const asset of (Array.isArray(snapshot?.assets) ? snapshot.assets : []).slice(0, PUBLICATION_RENDER_LIMITS.assets)) {
    if (typeof asset?.name !== "string" || !asset.name || asset.name.length > 255) continue;
    assets.set(asset.name, assets.has(asset.name) ? null : asset);
  }
  if (Array.isArray(snapshot?.assets) && snapshot.assets.length > PUBLICATION_RENDER_LIMITS.assets) summary.limited = true;
  const imageCache = new Map();
  let imageBytes = 0, imagePixels = 0, imageCount = 0;
  const pendingImages = [];
  const onLoad = () => {
    if (disposed) return;
    const target = frame.contentDocument, root = target?.getElementById("cfs-preview-root");
    if (!root) return;
    frame.removeEventListener("load", onLoad); clearTimer(loadTimeout);
    target.documentElement.dataset.theme = owner.body.classList.contains("theme-dark") ? "dark" : owner.body.classList.contains("theme-light") ? "light" : "system";
    const create = (tag, text) => { const element = target.createElement(tag); if (text !== undefined) element.textContent = text; return element; };
    const placeholder = (container, message) => { const element = create("span", t(message)); element.className = "cfs-preview-placeholder"; container.append(element); return element; };
    const unsupported = container => { summary.unsupported++; summary.limited = true; placeholder(container, "Unsupported content omitted."); };
    const attr = (node, ns, name) => node.getAttributeNS(ns, name) ?? "";
    const children = node => Array.from(node.childNodes);
    const named = (node, ns, name) => children(node).filter(child => child.nodeType === 1 && child.namespaceURI === ns && child.localName === name);
    const inertLink = () => { const link = create("a"); link.className = "cfs-preview-link"; link.setAttribute("role", "link"); link.setAttribute("aria-disabled", "true"); link.title = t("Links are disabled in this preview."); summary.links++; return link; };
    const attachment = (container, name) => { summary.attachments++; summary.limited = true; const item = placeholder(container, "Attachment files are not loaded in this preview."); if (name) item.append(target.createTextNode(" " + name)); };
    const image = (node, container) => {
      const omitted = message => { summary.omittedImages++; summary.limited = true; return placeholder(container, message); };
      if (++imageCount > PUBLICATION_RENDER_LIMITS.images) { omitted("Image omitted: local preview limits exceeded."); return; }
      const refs = named(node, PREVIEW_RI, "attachment");
      if (refs.length !== 1) { omitted("External or unsupported image omitted."); return; }
      const name = attr(refs[0], PREVIEW_RI, "filename");
      let cached = imageCache.get(name);
      if (!cached) {
        const asset = assets.get(name), info = asset ? publicationPreviewImage(asset.data) : null;
        if (!info) { omitted("Image unavailable in this local preview."); return; }
        if (imageBytes + info.bytes.byteLength > PUBLICATION_RENDER_LIMITS.totalImageBytes ||
            imagePixels + info.width * info.height > PUBLICATION_RENDER_LIMITS.pixels) { omitted("Image omitted: local preview limits exceeded."); return; }
        const copy = new Uint8Array(info.bytes); // Never retain a mutable supplied buffer after sniffing.
        const url = view.URL.createObjectURL(new view.Blob([copy], { type: info.mime }));
        urls.add(url); imageBytes += copy.byteLength; imagePixels += info.width * info.height; cached = { url, info }; imageCache.set(name, cached);
      }
      const element = create("img"); element.alt = attr(node, PREVIEW_AC, "alt") || t("Local image");
      element.setAttribute("referrerpolicy", "no-referrer");
      pendingImages.push(new Promise(resolve => {
        let done = false;
        const finish = (success, show = true) => {
          if (done) return; done = true; clearTimer(timeout); element.removeEventListener("load", loaded); element.removeEventListener("error", failed); imageCancels.delete(cancel);
          if (show && !disposed) {
            if (success) summary.images++;
            else { summary.omittedImages++; summary.limited = true; const item = create("span", t("Image unavailable in this local preview.")); item.className = "cfs-preview-placeholder"; element.replaceWith(item); }
          }
          resolve();
        };
        const loaded = () => finish(element.naturalWidth > 0 && element.naturalHeight > 0 && element.naturalWidth <= PUBLICATION_RENDER_LIMITS.dimension &&
          element.naturalHeight <= PUBLICATION_RENDER_LIMITS.dimension && element.naturalWidth * element.naturalHeight <= PUBLICATION_RENDER_LIMITS.pixels);
        const failed = () => finish(false), cancel = () => finish(false, false);
        const timeout = timer(failed, 3000); imageCancels.add(cancel);
        element.addEventListener("load", loaded); element.addEventListener("error", failed);
        container.append(element); element.src = cached.url;
      }));
    };
    const allowed = new Set(["p","div","span","h1","h2","h3","h4","h5","h6","strong","b","em","i","u","s","del","strike","code","pre","blockquote","ul","ol","li","table","thead","tbody","tfoot","tr","th","td","caption","br","hr","sub","sup","dl","dt","dd"]);
    const appendChildren = (node, container) => { for (const child of children(node)) append(child, container); };
    const append = (node, container) => {
      if (node.nodeType === 3 || node.nodeType === 4) { container.append(target.createTextNode(node.nodeValue)); return; }
      if (node.nodeType !== 1) return;
      const name = node.localName, ns = node.namespaceURI;
      if (ns === PREVIEW_AC && name === "image") { image(node, container); return; }
      if (ns === PREVIEW_AC && name === "structured-macro") {
        const macro = attr(node, PREVIEW_AC, "name");
        if (macro === "anchor") return;
        const parameter = key => named(node, PREVIEW_AC, "parameter").find(item => attr(item, PREVIEW_AC, "name") === key)?.textContent ?? "";
        if (macro === "code" || macro === "noformat") {
          const pre = create("pre"), code = create("code", named(node, PREVIEW_AC, "plain-text-body")[0]?.textContent ?? "");
          const language = parameter("language"); if (/^[a-z0-9+_-]{1,30}$/i.test(language)) code.dataset.language = language;
          pre.append(code); container.append(pre); return;
        }
        const body = named(node, PREVIEW_AC, "rich-text-body")[0];
        if (["expand", "info", "note", "warning", "tip"].includes(macro) && body) {
          const block = create(macro === "expand" ? "details" : "aside");
          block.className = macro === "expand" ? "cfs-preview-expand" : "cfs-preview-callout cfs-preview-" + macro;
          block.append(create(macro === "expand" ? "summary" : "strong", parameter("title") || t(macro === "expand" ? "Details" : "Note")));
          appendChildren(body, block); container.append(block); return;
        }
        unsupported(container); return;
      }
      if (ns === PREVIEW_AC && name === "link") {
        const file = named(node, PREVIEW_RI, "attachment")[0];
        if (file) { attachment(container, attr(file, PREVIEW_RI, "filename")); return; }
        const link = inertLink(), body = named(node, PREVIEW_AC, "link-body")[0] ?? named(node, PREVIEW_AC, "plain-text-link-body")[0];
        if (body) appendChildren(body, link); else link.textContent = t("Link"); container.append(link); return;
      }
      if (ns === PREVIEW_RI && name === "attachment") { attachment(container, attr(node, PREVIEW_RI, "filename")); return; }
      if (ns && ns !== "http://www.w3.org/1999/xhtml") { unsupported(container); return; }
      if (name === "a") { const link = inertLink(); appendChildren(node, link); container.append(link); return; }
      if (name === "img") { summary.omittedImages++; summary.limited = true; placeholder(container, "External or unsupported image omitted."); return; }
      if (!allowed.has(name)) { unsupported(container); return; }
      const element = create(name);
      for (const key of name === "td" || name === "th" ? ["colspan", "rowspan"] : name === "ol" ? ["start"] : []) {
        const value = Number(node.getAttribute(key)); if (Number.isInteger(value) && value >= 1 && value <= (key === "start" ? 1000000 : 20)) element.setAttribute(key, String(value));
      }
      appendChildren(node, element); container.append(element);
    };
    try {
      if (onEscape) listen(target, "keydown", escape, true);
      listen(target, "click", event => { if (event.target?.closest?.("a")) event.preventDefault(); }, true);
      listen(target, "auxclick", event => event.preventDefault(), true);
      listen(target, "submit", event => event.preventDefault(), true);
      appendChildren(doc.documentElement, root);
      Promise.all(pendingImages).then(() => { if (!disposed && !settled) { settled = true; resolveReady(summary); } });
    } catch { fail(new Error(PREVIEW_UNREADABLE)); }
  };
  listen(frame, "load", onLoad);
  frame.srcdoc = PUBLICATION_PREVIEW_SHELL;
  parent.append(frame);
  if (view.MutationObserver && owner.body) {
    observer = new view.MutationObserver(() => { if (!frame.isConnected) dispose(); });
    observer.observe(owner.body, { childList: true, subtree: true });
  }
  return { element: frame, ready, dispose, summary };
}
