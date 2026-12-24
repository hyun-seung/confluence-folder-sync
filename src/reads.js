// Only deterministic conversion output survives a review. Bodies, metadata and
// permissions must still be read afresh; this cache never authorizes a write.
class ReviewTextCache {
  constructor() { this.values = new Map(); this.bytes = 0; this.generation = 0; }
  clear() { this.values.clear(); this.bytes = 0; this.generation++; }
  async convert(body, url, images, convert = workingText) {
    const key = JSON.stringify([IMPORT_FORMAT_REVISION, body, url, images]);
    if (this.values.has(key)) {
      const value = this.values.get(key); this.values.delete(key); this.values.set(key, value); return value;
    }
    const generation = this.generation;
    const value = await convert(body, url, undefined, images);
    const size = (key.length + value.length) * 2, limit = 8 * 1024 * 1024;
    if (size <= limit && generation === this.generation) {
      // A concurrent conversion may already have populated this exact key.
      if (this.values.has(key)) return this.values.get(key);
      while (this.values.size >= 128 || this.bytes + size > limit) {
        const oldest = this.values.keys().next().value;
        this.bytes -= (oldest.length + this.values.get(oldest).length) * 2; this.values.delete(oldest);
      }
      this.values.set(key, value); this.bytes += size;
    }
    return value;
  }
}
function reviewWorkingText(reads, body, url, images) {
  return reads instanceof ReviewReads && reads.client.reviewTextCache ?
    reads.client.reviewTextCache.convert(body, url, images) : workingText(body, url, undefined, images);
}

// One read-only review owns this network cache. Never pass it to a writer or retain it across commands.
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

  async preloadPages(ids, isolate = false, phase = "metadata") {
    const missing = [...new Set(ids)].filter(id => !this.metadata.has(id));
    if (!missing.length || typeof this.client.currentPages !== "function") return;
    const batches = [], retries = [];
    let completed = 0;
    const advance = count => {
      completed += count;
      reportReview(this, { phase, done: completed, total: missing.length });
    };
    advance(0);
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
          { missing: true, error: new Error("A page changed location or became inaccessible. Run the command again.") });
      } catch (error) {
        if (error.name === "AbortError") throw error;
        if (isolate && batch.length>1 && error instanceof ApiError && [403,404].includes(error.status)) {
          for (const id of batch) retries.push({ id, readBody, error });
          return;
        }
        for (const id of batch) this.metadata.set(id, { error });
      }
      advance(batch.length);
    });
    // Share one worker pool across rejected batches. Retry each ID only once
    // in the same scope. An inaccessible or absent ID never proves deletion.
    await mapConcurrent(retries, async ({ id, readBody, error }) => {
      await this.check();
      try {
        const pages = await this.client.currentPages([id], { allowMissing: true, readBody });
        this.metadata.set(id, pages.has(id) ? { page: structuredClone(pages.get(id)) } : { missing: true, error });
      } catch (single) {
        if (single.name === "AbortError") throw single;
        this.metadata.set(id, { error: single });
      }
      advance(1);
    });
  }

  // Hierarchy listings may omit versions. Once metadata reveals several
  // changes, fill only those missing bodies without replacing that snapshot.
  async preloadChangedBodies(ids, isolate) {
    if (ids.length<2 || !this.includeBodies || typeof this.client.currentPages!=='function') return;
    const bodies=new ReviewReads(this.client,{includeBodies:true});
    await bodies.preloadPages(ids,isolate,"pageContent");
    for (const id of ids) {
      const record=this.metadata.get(id), initial=record?.page, result=bodies.metadata.get(id);
      if (!initial || !result) continue;
      if (result.error) { record.bodyError=result.error; continue; }
      const page=result.page;
      if (String(page?.id)!==String(id) || String(page.spaceId)!==this.spaceId ||
          page.status!=='current' || page.title!==initial.title || String(page.parentId)!==String(initial.parentId) ||
          page.version?.number!==initial.version?.number) {
        record.bodyError=new SyncError('A page changed during this run. Run the command again.');
      } else if (typeof page.body?.storage?.value==='string') {
        initial.body=page.body;
      }
    }
  }

  async page(id, version, readBody = false) {
    await this.check();
    if (version === undefined && this.metadata.has(id)) {
      const record = this.metadata.get(id);
      if (record.error) throw record.error;
      if (!readBody) {
        return structuredClone(record.page);
      }
      if (record.bodyError) throw record.bodyError;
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
  orderedChildren(kind, id) { return typeof this.client.orderedChildren === 'function' ? this.read('orderedChildren', [kind, id]) : Promise.reject(new SyncError('Confluence did not provide sibling positions. The current order cannot be verified.')); }
  directChildren(kind, id) { return typeof this.client.directChildren === 'function' ? this.read('directChildren', [kind, id]) : Promise.reject(new SyncError('Direct child verification is unavailable.')); }
  get(path, params = {}) { return this.read("get", [path, params]); }
  contentTitles(titles) { return typeof this.client.contentTitles === "function" ? this.read("contentTitles", [titles]) : Promise.resolve([]); }
  folderNameProperty(id) { return this.read("folderNameProperty", [id]); }
  pageTitles(title) { return this.read("pageTitles", [title]); }
  attachments(id) { return this.read("attachments", [id]); }
  pageUrl(id) { return this.client.pageUrl(id); }
}
