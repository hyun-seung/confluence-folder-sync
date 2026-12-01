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
    this.queue = [];
    this.blockedUntil = 0;
  }

  defer(milliseconds) {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + milliseconds);
  }

  drain() {
    while (this.active < REQUEST_CONCURRENCY && this.queue.length) {
      this.active++;
      this.queue.shift()();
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
        finally { this.active--; this.drain(); }
      };
      this.queue.push(start); this.drain();
    });
    if (!read) return running;
    return this.watchRead(running, check, deadline, () => {
      abandoned = true;
      if (!started) this.queue = this.queue.filter(item => item !== start);
    });
  }
}
