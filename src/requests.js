const REQUEST_CONCURRENCY = 4;
const RETRY_WAIT_BUDGET = 60_000;

async function mapConcurrent(items, visit, limit = REQUEST_CONCURRENCY) {
  const results = new Array(items.length);
  let next = 0;
  let failed = false;
  let failure;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try { results[index] = await visit(items[index], index); }
      catch (error) { if (!failed) { failed = true; failure = error; } }
    }
  }));
  if (failed) throw failure;
  return results;
}

function retryAfterMilliseconds(headers, now) {
  const value = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === "retry-after")?.[1];
  if (value === undefined || String(value).trim() === "") return null;
  const text = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const milliseconds = Number(text) * 1000;
    return Number.isFinite(milliseconds) ? milliseconds : null;
  }
  if (!/^[A-Za-z]{3}, /.test(text)) return null;
  const date = Date.parse(text);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

class RetryWaitError extends SyncError {
  constructor(milliseconds) {
    super("Confluence is temporarily limiting requests. Retry this command in at least {seconds} seconds.",
      { seconds: Math.ceil(milliseconds / 1000) });
  }
}

class ReadWaitError extends SyncError {
  constructor() { super("Confluence request waiting timed out. Run the command again."); this.name = "AbortError"; }
}

class RequestQueue {
  constructor(timing = {}) {
    this.now = timing.now ?? Date.now;
    this.sleep = timing.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.setTimer = timing.setTimeout ?? ((callback, milliseconds) => setTimeout(callback, milliseconds));
    this.clearTimer = timing.clearTimeout ?? (timer => clearTimeout(timer));
    this.active = 0;
    this.activeReads = 0;
    this.readLimit = REQUEST_CONCURRENCY;
    this.fastReads = 0; this.slowReads = 0; this.transientReads = 0;
    this.readLatencies = []; this.latencyBaseline = 0;
    this.queue = [];
    this.blockedUntil = 0;
  }

  defer(milliseconds) {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + milliseconds);
  }

  observeRead(status, milliseconds, retryAfter) {
    const warming = this.readLatencies.length < 4, previousBaseline = this.latencyBaseline;
    if (status >= 200 && status < 300) {
      // Relearn after a network/response-size change, even while admission is
      // reduced. A frozen fast baseline would otherwise prevent recovery.
      this.readLatencies.push(milliseconds);
      if (this.readLatencies.length > 8) this.readLatencies.shift();
      const ordered = [...this.readLatencies].sort((a,b)=>a-b), middle = Math.floor(ordered.length / 2);
      this.latencyBaseline = ordered.length % 2 ? ordered[middle] : (ordered[middle-1]+ordered[middle])/2;
    }
    // A single gateway error can be page-specific. Back off on consecutive
    // failures even when the upstream does not supply a retry interval.
    const transient = status === 502 || status === 503 || status === 504;
    this.transientReads = transient ? this.transientReads + 1 : 0;
    if (status === 429 || status === 503 && retryAfter !== null || this.transientReads >= 2) {
      this.transientReads = 0;
      this.readLimit = Math.max(1, Math.floor(this.readLimit / 2));
      this.fastReads = 0; this.slowReads = 0;
    } else if (status < 200 || status >= 300) {
      this.fastReads = 0; this.slowReads = 0;
    } else if (warming) {
      this.fastReads = 0; this.slowReads = 0;
    } else if (milliseconds > Math.max(2000, previousBaseline * 2)) {
      this.fastReads = 0;
      if (++this.slowReads >= 2) { this.readLimit = Math.max(1, this.readLimit - 1); this.slowReads = 0; }
    } else if (milliseconds <= Math.max(1000, this.latencyBaseline * 1.5)) {
      // A consistently slow connection is not evidence of overload. Compare
      // against observed successful reads, rather than serializing by timeout.
      this.slowReads = 0;
      if (++this.fastReads >= 8) { this.readLimit = Math.min(REQUEST_CONCURRENCY, this.readLimit + 1); this.fastReads = 0; }
    } else { this.fastReads = 0; this.slowReads = 0; }
    // Active transports keep their slots, including abandoned reads. Only the
    // admission of later reads changes; mutations retain their existing policy.
  }

  drain() {
    while (this.active < REQUEST_CONCURRENCY && this.queue.length) {
      const index = this.queue.findIndex(start => !start.read || this.activeReads < this.readLimit);
      if (index === -1) return;
      const [start] = this.queue.splice(index, 1);
      this.active++;
      if (start.read) this.activeReads++;
      start();
    }
  }

  async watchRead(promise, check, deadline, abandon) {
    // requestUrl cannot abort transport. Stop waiting/accepting results promptly,
    // but the transport keeps its slot until it actually settles.
    let timer, finished = false;
    const stopped = new Promise((_, reject) => {
      const poll = async () => {
        try {
          await check?.();
          if (this.now() >= deadline) throw new ReadWaitError();
        } catch (error) { if (!finished) { abandon(); reject(error); } return; }
        if (!finished) timer = this.setTimer(poll, 100);
      };
      timer = this.setTimer(poll, 100);
    });
    try { return await Promise.race([promise, stopped]); }
    finally { finished = true; if (timer !== undefined) this.clearTimer(timer); }
  }

  async run(task, check, deadline, { read = false } = {}) {
    let started = false, abandoned = false, start;
    const running = new Promise((resolve, reject) => {
      start = async () => {
        started = true;
        try {
          for (;;) {
            await check?.();
            if (abandoned) throw new SyncError("The operation was cancelled. Completed changes are preserved.");
            if (this.now() >= deadline) throw new ReadWaitError();
            const remaining = this.blockedUntil - this.now();
            if (remaining <= 0) break;
            if (this.now() + remaining > deadline) throw new RetryWaitError(remaining);
            await this.sleep(Math.min(250, remaining));
          }
          await check?.();
          if (abandoned) throw new SyncError("The operation was cancelled. Completed changes are preserved.");
          if (this.now() >= deadline) throw new ReadWaitError();
          const result = await task(() => !abandoned && this.now() < deadline);
          if (read) {
            await check?.();
            if (abandoned || this.now() >= deadline) throw new ReadWaitError();
          }
          resolve(result);
        } catch (error) { reject(error); }
        finally { this.active--; if (read) this.activeReads--; this.drain(); }
      };
      start.read = read;
      this.queue.push(start); this.drain();
    });
    if (!read) return running;
    return this.watchRead(running, check, deadline, () => {
      abandoned = true;
      if (!started) this.queue = this.queue.filter(item => item !== start);
    });
  }
}
