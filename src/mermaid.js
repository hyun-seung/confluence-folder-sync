// Layout readiness changes do not change the image format or valid output hashes.
// Keep existing comparison baselines valid for correctly rendered diagrams.
const MERMAID_RENDER_REVISION = "mermaid-tiny-12.3.0-local-v3";
// Only the opaque rendering frame uses this reproducible non-security random stream.
const MERMAID_RANDOM_SCRIPT = "(()=>{let state=305419896;Math.random=()=>{state=(state+1831565813)|0;let t=Math.imul(state^(state>>>15),state|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};})();";
const MERMAID_ERROR = "Mermaid could not be rendered locally. Check the syntax and limits, or select source code mode.";
const mermaidRenderers = new WeakMap();

const MERMAID_MESSAGES = {
  LIMIT: "The diagram exceeds the local rendering limit. Split it into smaller diagrams.",
  SETTINGS: "Mermaid settings support only node spacing (1–200), rank spacing (1–200), padding (0–50), and font size (8–32px) in a leading JSON init block.",
  UNSAFE: "This diagram uses unsupported HTML, links, images, or interactive features.",
  TYPE: "This diagram type is not supported by the local image renderer.",
  SYNTAX: "The diagram could not be rendered. Check its syntax in Obsidian.",
  SIZE: "The rendered diagram is too large. Split it into smaller diagrams.",
  TIMEOUT: "Diagram rendering timed out. Try a smaller diagram.",
};
function mermaidFailure(code) {
  const safe = Object.hasOwn(MERMAID_MESSAGES, code) ? code : "SYNTAX";
  const error = new SyncError(MERMAID_ERROR);
  error.code = "MERMAID_" + safe;
  error.detail = MERMAID_MESSAGES[safe];
  return error;
}
function checkMermaidSource(source) {
  try { return CfsMermaidInput.parseMermaidInput(source); }
  catch (error) { throw mermaidFailure(error.code); }
}

class LocalMermaid {
  constructor() { this.cache = new Map(); this.pending = new Map(); this.bytes = 0; this.jobs = new Set(); this.disposed = false; }
  async render(source) {
    checkMermaidSource(source);
    if (this.disposed || typeof document === "undefined") throw new SyncError(MERMAID_ERROR);
    const key = await digest(MERMAID_RENDER_REVISION + "\n" + source);
    if (this.disposed) throw new SyncError(MERMAID_ERROR);
    if (this.cache.has(key)) return this.cache.get(key);
    if (this.pending.has(key)) return this.pending.get(key);
    const pending = this.renderAsset(source, key);
    this.pending.set(key, pending);
    try { return await pending; }
    finally { if (this.pending.get(key) === pending) this.pending.delete(key); }
  }
  async renderAsset(source, key) {
    const data = await this.renderFrame(source);
    const hash = await digest(data);
    const asset = { data, hash, sourceHash: await digest(source), name: "cfs-" + hash.slice(0, 24) + "-mermaid.png" };
    if (this.disposed) throw new SyncError(MERMAID_ERROR);
    while (this.cache.size >= 32 || this.bytes + data.byteLength > 32 * 1024 * 1024) {
      const first = this.cache.keys().next().value;
      if (first === undefined) break;
      this.bytes -= this.cache.get(first).data.byteLength; this.cache.delete(first);
    }
    this.cache.set(key, asset); this.bytes += data.byteLength;
    return asset;
  }
  renderFrame(source) {
    if (this.disposed) return Promise.reject(new SyncError(MERMAID_ERROR));
    return new Promise((resolve, reject) => {
      const frame = document.createElement("iframe");
      frame.tabIndex = -1;
      frame.setAttribute("sandbox", "allow-scripts"); frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;left:0;top:0;width:1200px;height:800px;opacity:0.001;pointer-events:none;z-index:-1";
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
      const channel = new MessageChannel();
      const cleanup = () => { clearTimeout(timer); channel.port1.close(); channel.port2.close(); frame.remove(); this.jobs.delete(cancel); };
      const cancel = () => { cleanup(); reject(mermaidFailure("SYNTAX")); };
      const timer = setTimeout(() => { cleanup(); reject(mermaidFailure("TIMEOUT")); }, 15_000); this.jobs.add(cancel);
      channel.port1.onmessage = event => {
        const { data, width, height, isolated, code } = event.data ?? {};
        if (typeof code === "string") { cleanup(); reject(mermaidFailure(code)); return; }
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : null;
        if (isolated !== true || !bytes || bytes.length < 24 || bytes.length > 8 * 1024 * 1024 ||
            ![137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n) ||
            !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
            width > 4096 || height > 4096 || width * height > 8_000_000) return cancel();
        cleanup(); resolve(data);
      };
      frame.onload = () => frame.contentWindow?.postMessage({ source }, "*", [channel.port2]);
      frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; script-src &apos;nonce-' + nonce +
        '&apos;; style-src &apos;unsafe-inline&apos;; img-src data: blob:; font-src &apos;none&apos;; connect-src &apos;none&apos;; object-src &apos;none&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;"><body><script nonce="' + nonce + '">' +
        (MERMAID_RANDOM_SCRIPT + MERMAID_FRAME_SOURCE).replace(/<\/script/gi, "<\\/script") + '</script></body>';
      document.body.append(frame);
    });
  }
  dispose() {
    this.disposed = true;
    for (const cancel of [...this.jobs]) cancel();
    this.cache.clear(); this.pending.clear(); this.bytes = 0;
  }
}
function localMermaid(app) {
  if (!mermaidRenderers.has(app)) mermaidRenderers.set(app, new LocalMermaid());
  return mermaidRenderers.get(app);
}
function publicationAssets(note) { return [...note.assets.values(), ...Array.from(note.diagrams?.values() ?? [])]; }
