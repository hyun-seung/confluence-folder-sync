const { Plugin, PluginSettingTab, Setting, SecretComponent, Notice, Modal, ItemView, setIcon, requestUrl, getLanguage, apiVersion, Platform, FileSystemAdapter } = require("obsidian");

const DESCENDANTS_DEPTH = 10;
const API = "/wiki/api/v2";
const REST = "/wiki/rest/api";
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

function confluenceJson(response) {
  try { return response.json; } catch { throw new SyncError("Confluence returned unreadable JSON. Review the operation before retrying a mutation."); }
}

class ApiError extends Error {
  constructor(method, status) {
    super(`Confluence ${method} returned HTTP ${status}.`);
    this.status = status;
    this.method = method;
  }
}

function numericId(value) {
  const id = String(value);
  if (!/^[0-9]+$/.test(id)) throw new Error("Confluence returned an invalid content ID.");
  return id;
}

function normalized(value) {
  return value.normalize("NFC");
}

function pathIn(path, folder) {
  return path === folder || path.startsWith(folder + "/");
}

function vaultPath(input) {
  const parts = normalized(input.trim()).split("/");
  if (parts.some(part => !part || part.startsWith(".") || /[\\:\x00-\x1f]/.test(part))) {
    throw new Error("Use a visible, relative vault folder path.");
  }
  return parts.join("/");
}

function confluenceTarget(folderUrl) {
  let url;
  try {
    url = new URL(folderUrl.trim());
  } catch {
    throw new Error("Enter a Confluence Cloud folder URL.");
  }
  const match = url.pathname.match(/^\/wiki\/spaces\/[~a-zA-Z0-9_-]+\/folder\/([0-9]+)(?:\/[^/]*)?\/?$/);
  if (url.protocol !== "https:" || !/^[a-z0-9-]+\.atlassian\.net$/.test(url.host)
      || url.username || url.password || !match) {
    throw new Error("Enter the HTTPS URL of a Confluence Cloud folder.");
  }

  return { origin: url.origin, folderId: match[1] };
}

function configuredFolders(sourceInput, inboxInput) {
  const source = vaultPath(sourceInput);
  const inbox = vaultPath(inboxInput);
  if (pathIn(source.toLowerCase(), inbox.toLowerCase()) || pathIn(inbox.toLowerCase(), source.toLowerCase())) {
    throw new Error("Choose separate source and import folders that do not overlap.");
  }
  return { source, inbox };
}

function atlassianAccount(emailInput, secretId) {
  const email = emailInput.trim();
  if (!/^[^\s:@]+@[^\s:@]+$/.test(email) || typeof secretId !== "string" || !secretId.trim()) {
    throw new Error("Set an Atlassian email and select a token in the plugin settings.");
  }
  return { email, secretId };
}

function validatedConfig(settings) {
  if (settings.connectionMode !== undefined && !["publisher", "read-only"].includes(settings.connectionMode)) {
    throw new SyncError("Choose a valid Confluence access mode.");
  }
  return { ...settings, excludedPaths: canonicalSyncExclusions(settings.excludedPaths ?? ""), ...confluenceTarget(settings.folderUrl), ...configuredFolders(settings.source, settings.inbox),
    ...atlassianAccount(settings.email, settings.secretId), allowPublish: !settings.downloadOnly && settings.connectionMode !== "read-only" && settings.allowPublish === true };
}

async function digest(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function attachmentEntry(file) {
  const id = String(file.id).replace(/^att/, "");
  const size = file.fileSize;
  const version = file.version?.number;
  if (!/^[0-9]+$/.test(id) || !Number.isSafeInteger(size) || size < 0 ||
      !Number.isInteger(version) || version < 1 || typeof file.title !== "string") {
    throw new Error("Confluence returned invalid attachment metadata.");
  }
  return { id, title: file.title, version, size };
}

function orderedAttachments(items) {
  return Array.from(items).sort((left,right)=>left.id.localeCompare(right.id));
}

// Compare earlier releases' insertion-ordered inventories without editing their journals.
function sameAttachmentInventory(stored,current) {
  return Array.isArray(stored) && Array.isArray(current) && stored.length===current.length &&
    !attachmentDiff(stored,current).length && new Set(stored.map(item=>item.id)).size===stored.length;
}

function mergePublishedAttachments(entry,inventory,managed) {
  if (!entry.remoteAttachments) return inventory;
  const merged=new Map(entry.remoteAttachments.map(item=>[item.id,item]));
  for (const item of inventory) if (managed.has(item.title)) merged.set(item.id,item);
  return orderedAttachments(merged.values());
}

function attachmentInventory(files) {
  const entries = orderedAttachments(files.map(attachmentEntry));
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) {
    throw new Error("Confluence returned duplicate attachment IDs.");
  }
  return entries;
}

// Only digest-shaped comments participate in derivative image verification.
function conversionImageRecords(files) {
  return files.map(file => ({ ...attachmentEntry(file), comment:
    [file.comment, file.version?.message, file.metadata?.comment].find(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) ?? null,
  })).sort((left, right) => left.id.localeCompare(right.id));
}

function attachmentDiff(before, after) {
  const prior = new Map(before.map(entry => [entry.id, entry]));
  const changes = [];
  for (const entry of after) {
    const old = prior.get(entry.id);
    if (!old) changes.push({ kind: "Added", title: entry.title, version: entry.version });
    else if (entry.version !== old.version || entry.title !== old.title || entry.size !== old.size) {
      changes.push({ kind: "Changed", title: entry.title, version: entry.version, before: old.version });
    }
    prior.delete(entry.id);
  }
  for (const entry of prior.values()) changes.push({ kind: "Removed", title: entry.title, version: entry.version });
  return changes;
}

function binaryGet(url, headers, expectedBytes) {
  // Node's desktop HTTPS client never follows redirects automatically.
  const { get } = require("node:https");
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("Could not read the Confluence attachment over HTTPS."));
    const request = get(url, { headers, timeout: 30_000 }, response => {
      const status = response.statusCode;
      if (status !== 200 || expectedBytes === undefined) {
        response.destroy();
        resolve({ status, location: response.headers.location });
        return;
      }
      const bytes = new Uint8Array(expectedBytes);
      let read = 0;
      response.on("data", chunk => {
        if (read + chunk.length > bytes.length) {
          reject(new Error("Attachment exceeded the size reported by Confluence."));
          response.destroy();
          return;
        }
        bytes.set(chunk, read);
        read += chunk.length;
      });
      response.on("end", () => read === bytes.length ? resolve({ status, data: bytes.buffer }) :
        reject(new Error("Attachment size did not match the Confluence metadata.")));
      response.on("error", fail);
      response.on("aborted", fail);
    });
    request.on("error", fail);
    request.on("timeout", () => {
      reject(new Error("Confluence attachment download timed out."));
      request.destroy();
    });
  });
}

function assertRemoteWrite(client) {
  if (client.readOnly === true) throw new SyncError(client.readOnlyReason ?? "This check is read-only. Return to the document review to upload.");
}

class ConfluenceCloud {
  constructor(config, token, request = requestUrl, timing = {}) {
    this.config = config;
    // Execution capability only: legacy saved access flags remain recovery-proof data.
    Object.defineProperty(this, "readOnly", { value: timing.readOnly === true || config.downloadOnly === true });
    this.readOnlyReason = timing.readOnlyReason;
    this.request = request;
    this.requests = timing.requests ?? new RequestQueue(timing);
    this.random = timing.random ?? Math.random;
    this.check = timing.check;
    this.onWait = timing.onWait;
    this.evidence = timing.evidence;
    this.activity = timing.activity;
    this.auth = "Basic " + btoa(String.fromCharCode(...new TextEncoder().encode(config.email + ":" + token)));
  }

  async connect() {
    const check = this.check?.bind(this);
    const response = await this.requests.run(isCurrent => this.observedRequest({
      url: this.config.origin + "/_edge/tenant_info", method: "GET", throw: false,
    }, isCurrent, check), check, this.requests.now() + RETRY_WAIT_BUDGET, { read: true });
    if (response.status !== 200) throw new ApiError("tenant lookup", response.status);
    const id = confluenceJson(response).cloudId;
    if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error("The Confluence site did not return a Cloud ID.");
    }
    this.gateway = `https://api.atlassian.com/ex/confluence/${id}`;
    this.folder = await this.get(API + "/folders/" + this.config.folderId);
    if (numericId(this.folder.id) !== this.config.folderId || this.folder.status !== "current") {
      throw new Error("The configured Confluence folder is unavailable.");
    }
    this.spaceId = numericId(this.folder.spaceId);
    return this.folder;
  }

  async observedRequest(params, isCurrent = () => true, check, transportFailure) {
    // Settlement must check the original read guard, not just the monitor's
    // 100 ms abandonment flag. Do this before telemetry or failure evidence.
    const read = params.method === "GET";
    const settled = async () => {
      if (!read) return;
      await check?.();
      if (!isCurrent()) throw new ReadWaitError();
    };
    // Never expose URLs, headers, tokens or response bodies to progress observers.
    const notify = type => { if (read && isCurrent()) { try { this.activity?.({ type }); } catch { /* Telemetry cannot affect a request. */ } } };
    notify("start");
    let result, duration;
    const started = this.requests.now();
    try { result = await this.request(params); duration = Math.max(0, this.requests.now() - started); }
    catch (error) {
      await settled();
      notify("error");
      if (transportFailure) return transportFailure();
      throw error;
    }
    await settled();
    if (read) this.requests.observeRead(result.status, duration, retryAfterMilliseconds(result.headers, this.requests.now()));
    notify("response");
    return result;
  }

  async call(method, path, options = {}) {
    if (method !== "GET") assertRemoteWrite(this);
    if (!path.startsWith(API + "/") && !path.startsWith(REST + "/")) {
      throw new Error("Refusing a request outside the Confluence API.");
    }
    const headers = { Accept: "application/json", Authorization: this.auth, ...options.headers };
    let body = options.body;
    if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.json);
    }
    let response;
    const deadline = this.requests.now() + RETRY_WAIT_BUDGET;
    const check = this.check?.bind(this);
    for (let attempt = 0; attempt < 4; attempt++) {
      let retry = false;
      response = await this.requests.run(async isCurrent => {
        const result = await this.observedRequest({ url: this.gateway + path, method, headers, body, throw: false }, isCurrent, check, () => {
          this.evidence?.(accessOperation(method, path), null);
          throw new SyncError("The Confluence request failed. Its result may be unknown; review before retrying a mutation.");
        });
        if (method === "GET") {
          await check?.();
          if (!isCurrent()) throw new ReadWaitError();
        }
        const retryAfter = retryAfterMilliseconds(result.headers, this.requests.now());
        if (result.status === 429 || result.status === 503 && retryAfter !== null) {
          const backoff = Math.min(30_000, 1000 * 2 ** attempt);
          const delay = Math.max(backoff, retryAfter ?? 0) + Math.floor(this.random() * backoff * 0.2);
          this.requests.defer(delay);
          retry = method === "GET" && options.noRetry !== true && attempt < 3;
          if (retry && this.requests.now() + delay <= deadline) {
            try { this.activity?.({ type: "retry", milliseconds: delay }); } catch { /* Progress cannot affect retry policy. */ }
          }
          if (retry && this.requests.now() + delay <= deadline &&
              (this.waitNoticeAt === undefined || this.requests.now() - this.waitNoticeAt >= 5000)) {
            this.waitNoticeAt = this.requests.now();
            this.onWait?.(delay);
          }
        }
        return result;
      }, check, deadline, { read: method === "GET" });
      if (!retry) break;
    }
    const operation = accessOperation(method, path);
    this.evidence?.(operation, response.status);
    if (response.status < 200 || response.status >= 300) {
      const error = new ApiError(method, response.status); error.operation = operation;
      const pageUpdate=method==='PUT' && [401,403].includes(response.status) && new RegExp('^'+API+'/pages/(\\d+)(?:/title)?$').exec(path);
      const createKind=method==='POST' && [401,403].includes(response.status) ?
        operation==='pageCreate'?'page':operation==='folderCreate'?'folder':null : null;
      if (pageUpdate || createKind && /^\d+$/.test(this.spaceId)) {
        error.permissionCheck=await inspectPageEditAccess(this,pageUpdate?pageUpdate[1]:this.spaceId,createKind);
        this.evidence?.(operation,response.status,{permissionCheck:error.permissionCheck});
      }
      throw error;
    }
    return response;
  }

  async get(path, params = {}) {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      for (const item of Array.isArray(value) ? value : [value]) qs.append(key, item);
    }
    return confluenceJson(await this.call("GET", path + (qs.size ? "?" + qs : "")));
  }

  async list(path, params) {
    const items = [];
    const visited = new Set();
    let current = await this.get(path, params);
    for (;;) {
      if (!Array.isArray(current.results)) throw new Error("Confluence returned an invalid list.");
      items.push(...current.results);
      if (!current._links?.next) return items;
      const next = new URL(current._links.next, this.gateway);
      if (next.origin !== new URL(this.gateway).origin && next.origin !== this.config.origin) {
        throw new Error("Confluence returned an unexpected pagination host.");
      }
      const endpoint = next.pathname.replace(/^\/ex\/confluence\/[a-f0-9-]+/i, "").replace(/^\/api\/v2\//, "/wiki/api/v2/").replace(/^\/rest\/api\//, "/wiki/rest/api/");
      if (endpoint.replace(/\/$/, "") !== path.replace(/\/$/, "") || visited.has(next.search)) {
        throw new Error("Confluence returned an unexpected pagination cursor.");
      }
      visited.add(next.search);
      current = confluenceJson(await this.call("GET", endpoint + next.search));
    }
  }

  async catalog() {
    const root = this.config.folderId;
    const roots = [{ id: root, kind: "folder" }];
    const queried = new Set();
    const entries = new Map();
    while (roots.length) {
      const { id, kind } = roots.pop();
      if (queried.has(id)) throw new Error("Confluence returned a repeated folder ID.");
      queried.add(id);
      const results = await this.list(API + `/${kind}s/${id}/descendants`, { limit: 100, depth: DESCENDANTS_DEPTH });
      for (const item of results) {
        const childId = numericId(item.id);
        entries.set(childId, item);
        if (item.depth === DESCENDANTS_DEPTH && (item.type === "folder" || item.type === "page")) {
          roots.push({ id: childId, kind: item.type });
        }
      }
    }
    return entries;
  }

  directChildren(kind, id) {
    if (!["page", "folder"].includes(kind)) throw new Error("Invalid content type.");
    return this.list(API + `/${kind}s/${numericId(id)}/direct-children`, { limit: 100 });
  }

  orderedChildren(kind, id) {
    if (!["page", "folder"].includes(kind)) throw new Error("Invalid content type.");
    // Descendants documents top-to-bottom order; direct-children does not.
    return this.list(API + `/${kind}s/${numericId(id)}/descendants`, { depth: 1, limit: 100 });
  }

  async movePage(id, position, targetId) {
    assertRemoteWrite(this);
    if (!['before', 'after'].includes(position) || numericId(id) === numericId(targetId)) throw new SyncError('Invalid page order move.');
    return confluenceJson(await this.call('PUT', REST + '/content/' + numericId(id) + '/move/' + position + '/' + numericId(targetId)));
  }

  page(id, version, readBody = false) {
    const query = readBody ? { "body-format": "storage" } : {};
    if (version !== undefined) query.version = version;
    return this.get(API + "/pages/" + numericId(id), query);
  }

  pageVersions(id) {
    return this.list(API + "/pages/" + numericId(id) + "/versions", { limit: 50 });
  }

  async currentPages(ids, { allowMissing = false, readBody = false } = {}) {
    const mapped = new Map();
    for (let i = 0; i < ids.length; i += 25) {
      const group = ids.slice(i, i + 25);
      const batch = await this.list(API + "/pages", { id: group, "space-id": this.spaceId, status: "current", limit: 100,
        ...(readBody ? { "body-format": "storage" } : {}) });
      for (const page of batch) {
        const id = numericId(page.id);
        if (!group.includes(id) || mapped.has(id) || String(page.spaceId) !== this.spaceId) {
          throw new Error("Confluence returned a page outside the requested scope.");
        }
        mapped.set(id, page);
      }
    }
    if (!allowMissing && mapped.size !== ids.length) throw new Error("A page changed location or became inaccessible. Run the command again.");
    return mapped;
  }

  pageTitles(title) {
    return this.list(API + "/pages", { "space-id": this.spaceId, status: ["current", "archived"], title, limit: 100 });
  }

  async contentTitles(titles) {
    const found = new Map();
    const names = [...new Set(titles)];
    const wanted=new Set(names.map(title=>normalized(title).toLowerCase()));
    for (let i = 0; i < names.length; i += 10) {
      const cql = 'type in (page,folder) AND (' + names.slice(i, i + 10).map(title => 'title = ' + JSON.stringify(title)).join(' OR ') + ')';
      const entries = await this.list('/wiki/rest/api/content/search', { cql, expand: 'space', limit: 100 });
      for (const item of entries) if (String(item.space?.id) === this.spaceId && ['page', 'folder'].includes(item.type) &&
          wanted.has(normalized(item.title).toLowerCase())) found.set(numericId(item.id), item);
    }
    return [...found.values()];
  }

  async folderNameProperty(id) {
    id = numericId(id);
    const matches = await this.list(API + '/folders/' + id + '/properties', { key: FOLDER_NAME_KEY, limit: 100 });
    if (matches.some(item => item.key !== FOLDER_NAME_KEY) || matches.length > 1) throw new SyncError(FOLDER_NAME_STALE);
    if (!matches.length) return null;
    const item = matches[0];
    const detail = Object.hasOwn(item, 'value') ? item : await this.get(API + '/folders/' + id + '/properties/' + numericId(item.id));
    if (String(detail.id) !== String(item.id) || detail.key !== FOLDER_NAME_KEY) throw new SyncError(FOLDER_NAME_STALE);
    return detail;
  }

  async writeFolderName(id, proof, value) {
    const path = API + '/folders/' + numericId(id) + '/properties';
    return confluenceJson(await this.call(proof ? 'PUT' : 'POST', path + (proof ? '/' + numericId(proof.id) : ''), {
      json: { key: FOLDER_NAME_KEY, value, ...(proof ? { version: { number: proof.version + 1 } } : {}) },
    }));
  }

  async create(kind, title, parent, storage) {
    const json = { title, spaceId: this.spaceId, parentId: numericId(parent) };
    if (kind === "page") {
      json.status = "current";
      json.body = { representation: "storage", value: storage };
    }
    return confluenceJson(await this.call("POST", API + `/${kind}s`, { json }));
  }

  async update(page, body, message, destination) {
    const id = numericId(page.id);
    const json = {
      id, title: page.title, status: "current",
      body: { representation: "storage", value: body },
      version: { number: page.version.number + 1, message, minorEdit: true },
    };
    if (destination) {
      json.title = destination.title;
      json.parentId = numericId(destination.parent);
    }
    return confluenceJson(await this.call("PUT", API + "/pages/" + id, { json }));
  }

  async trash(kind, id) {
    if (!["page", "folder"].includes(kind)) throw new Error("Invalid trash item type.");
    await this.call("DELETE", API + `/${kind}s/${numericId(id)}`);
  }

  trashStatus(kind, id) {
    if (!["page", "folder"].includes(kind)) throw new Error("Invalid trash item type.");
    return this.get(API + `/${kind}s/${numericId(id)}`, kind === 'page' ? { status: ['current', 'trashed'] } : {});
  }

  attachments(id) {
    return this.list(API + `/pages/${numericId(id)}/attachments`, { limit: 100 });
  }

  async downloadAttachment(pageId, file, get = binaryGet) {
    const entry = attachmentEntry(file);
    if (entry.size > MAX_ATTACHMENT_BYTES) throw new SyncError("Attachment exceeds the 25 MiB limit: {title}", { title: entry.title });
    const path = REST + "/content/" + numericId(pageId) + "/child/attachment/" +
      encodeURIComponent(file.id) + "/download?version=" + entry.version;
    const response = await get(this.gateway + path, { Authorization: this.auth });
    if (response.status !== 302 || typeof response.location !== "string") {
      throw new ApiError("attachment lookup", response.status);
    }
    const target = new URL(response.location);
    if (target.origin !== "https://api.media.atlassian.com" || target.username || target.password) {
      throw new Error("Confluence returned an unexpected attachment download host.");
    }
    const media = await get(target.href, {}, entry.size);
    if (media.status !== 200) throw new ApiError("attachment download", media.status);
    if (media.data?.byteLength !== entry.size) throw new Error("Confluence returned a truncated attachment.");
    return media.data;
  }

  async upload(id, asset) {
    const boundary = "confluence-folder-sync-" + crypto.randomUUID();
    const encode = new TextEncoder();
    const segments = [
      encode.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${asset.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      asset.data,
      encode.encode(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="minorEdit"\r\n\r\ntrue\r\n--${boundary}\r\nContent-Disposition: form-data; name="comment"\r\n\r\n${asset.hash}\r\n--${boundary}--\r\n`),
    ];
    const body = await new Blob(segments).arrayBuffer();
    await this.call("POST", REST + `/content/${numericId(id)}/child/attachment`, {
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}`, "X-Atlassian-Token": "no-check",
        "User-Agent": "ConfluenceFolderSync" },
      body,
    });
  }

  pageUrl(id) {
    return `${this.config.origin}/wiki/pages/viewpage.action?pageId=${numericId(id)}`;
  }
}
