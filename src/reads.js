// One read-only review owns this cache. Never pass it to a writer or retain it across commands.
class ReviewReads {
  constructor(client, options = {}) {
    this.client = client;
    this.config = client.config;
    this.spaceId = client.spaceId;
    this.cache = new Map();
    this.metadata = new Map();
    this.includeBodies = options.includeBodies === true;
    this.bodyIds = options.bodyIds ? new Set(options.bodyIds) : null;
    this.reviewProgress = client.reviewProgress;
  }

  async check() { await this.client.check?.(); }

  async read(method, args) {
    await this.check();
    const key = JSON.stringify([method, ...args]);
    if (!this.cache.has(key)) this.cache.set(key, Promise.resolve().then(() => this.client[method](...args)));
    return structuredClone(await this.cache.get(key));
  }

  async preloadPages(ids) {
    const missing = [...new Set(ids)].filter(id => !this.metadata.has(id));
    if (typeof this.client.currentPages !== "function") return;
    const batches = [];
    let completed = 0;
    if (missing.length) reportReview(this, { phase: "metadata", done: 0, total: missing.length });
    const bodyIds = missing.filter(id => this.includeBodies && (!this.bodyIds || this.bodyIds.has(id)));
    const metadataIds = missing.filter(id => !this.includeBodies || this.bodyIds && !this.bodyIds.has(id));
    for (const [ids, readBody] of [[bodyIds, true], [metadataIds, false]]) {
      for (let start = 0; start < ids.length; start += 25) batches.push({ ids: ids.slice(start, start + 25), readBody });
    }
    await mapConcurrent(batches, async ({ ids: batch, readBody }) => {
      await this.check();
      try {
        const pages = await this.client.currentPages(batch, { allowMissing: true, ...(readBody ? { readBody: true } : {}) });
        for (const id of batch) this.metadata.set(id, pages.has(id) ? { page: structuredClone(pages.get(id)) } :
          { error: new Error("A page changed location or became inaccessible. Run the command again.") });
      } catch (error) {
        if (error.name === "AbortError") throw error;
        for (const id of batch) this.metadata.set(id, { error });
      }
      completed += batch.length;
      reportReview(this, { phase: "metadata", done: completed, total: missing.length });
    });
  }

  async page(id, version, readBody = false) {
    await this.check();
    if (version === undefined && this.metadata.has(id)) {
      const record = this.metadata.get(id);
      if (record.error) throw record.error;
      if (!readBody) {
        return structuredClone(record.page);
      }
      // A storage-body batch is a current review snapshot, never historical or
      // writer authority. Incomplete bodies fall back to the direct endpoint.
      if (this.includeBodies && typeof record.page?.body?.storage?.value === 'string') {
        return structuredClone(record.page);
      }
    }
    return this.read("page", [id, version, readBody]);
  }

  async currentPages(ids) {
    await this.preloadPages(ids);
    const pages = await mapConcurrent(ids, async id => [id, await this.page(id)]);
    return new Map(pages);
  }

  catalog() { return this.read("catalog", []); }
  directChildren(kind, id) { return typeof this.client.directChildren === 'function' ? this.read('directChildren', [kind, id]) : Promise.reject(new SyncError('Direct child verification is unavailable.')); }
  get(path, params = {}) { return this.read("get", [path, params]); }
  contentTitles(titles) { return typeof this.client.contentTitles === "function" ? this.read("contentTitles", [titles]) : Promise.resolve([]); }
  folderNameProperty(id) { return this.read("folderNameProperty", [id]); }
  pageTitles(title) { return this.read("pageTitles", [title]); }
  attachments(id) { return this.read("attachments", [id]); }
  pageUrl(id) { return this.client.pageUrl(id); }
}
