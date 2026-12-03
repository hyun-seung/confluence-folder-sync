// Review telemetry stays in memory, outside settings, history and comparison fingerprints.
class ReviewProgress {
  constructor(now = Date.now) {
    this.now = now; this.started = now(); this.advanced = this.started;
    this.phase = "connection"; this.done = 0; this.total = null; this.current = ""; this.detail = "";
    this.responses = 0; this.pending = 0; this.lastResponse = null; this.pendingSince = null; this.retryUntil = 0;
  }
  report(event) {
    const changed = ["phase", "done", "total", "current", "detail"].some(key => event[key] !== undefined && event[key] !== this[key]);
    if (event.phase !== undefined && event.phase !== this.phase) { this.done = 0; this.total = null; this.current = ""; this.detail = ""; }
    for (const key of ["phase", "done", "total", "current", "detail"]) if (event[key] !== undefined) this[key] = event[key];
    if (changed) this.advanced = this.now();
  }
  network(event) {
    const now = this.now();
    if (event.type === "start") { if (!this.pending) this.pendingSince = now; this.pending++; }
    if (event.type === "response" || event.type === "error") {
      this.pending = Math.max(0, this.pending - 1);
      if (!this.pending) this.pendingSince = null;
      if (event.type === "response") { this.responses++; this.lastResponse = now; }
    }
    if (event.type === "retry") this.retryUntil = Math.max(this.retryUntil, now + event.milliseconds);
  }
  snapshot() {
    const now = this.now(), age = time => Math.max(0, Math.floor((now - time) / 1000));
    return { phase: this.phase, done: this.done, total: this.total, current: this.current, detail: this.detail,
      elapsed: age(this.started), responses: this.responses, responseAge: this.lastResponse === null ? null : age(this.lastResponse),
      pending: this.pending, retry: Math.max(0, Math.ceil((this.retryUntil - now) / 1000)),
      waiting: this.pending > 0 && age(Math.max(this.pendingSince, this.lastResponse ?? this.pendingSince)) >= 10,
      slow: age(this.advanced) >= 30 };
  }
}
const REVIEW_PHASES = {
  connection: "Connecting to Confluence…", catalog: "Reading the Confluence folder list",
  metadata: "Reading Confluence page details", incoming: "Checking Confluence documents",
  local: "Checking PC documents", folders: "Checking folder links", outgoing: "Checking documents to upload",
  cleanup: "Checking missing local links", merging: "Organizing the results",
  preparingPublication: "Preparing publication links",
  imports: "Saving imported documents",
  revalidation: "Rechecking selected changes", backups: "Saving verified remote backups", attachments: "Uploading attachments",
  updates: "Updating Confluence documents", finalChecks: "Checking saved results",
  pathMetadata: "Checking folder and document connections", pathBackup: "Saving connection recovery records",
  pathChange: "Applying PC folder changes", pathCommit: "Saving folder connections", snapshots: "Saving backup copies",
};
function startReviewProgress(modal) {
  stopReviewProgress(modal);
  modal.progressLocalOnly = false;
  modal.scanProgress = new ReviewProgress();
  modal.scanTimer = setInterval(() => {
    if (!modal.opened || modal.plugin.unloaded) { stopReviewProgress(modal); return; }
    updateReviewProgress(modal);
  }, 1000);
}
function stopReviewProgress(modal) {
  if (modal.scanTimer !== undefined) clearInterval(modal.scanTimer);
  modal.scanTimer = undefined; modal.scanProgress = null; modal.scanElements = null;
}
function mountReviewProgress(modal, host) {
  modal.scanElements = null;
  if (!modal.scanProgress) return;
  const box = host.createDiv({ cls: "cfs-scan-progress" });
  const heading = box.createDiv({ cls: "cfs-scan-heading", attr: { role: "status", "aria-live": "polite" } });
  heading.createSpan({ cls: "cfs-scan-indicator", attr: { "aria-hidden": "true" } });
  const state = heading.createSpan();
  const phase = box.createDiv({ cls: "cfs-scan-phase", attr: { role: "status", "aria-live": "polite" } });
  const bar = box.createEl("progress", { attr: { "aria-label": modal.t("Progress in this step") } });
  const current = box.createDiv({ cls: "cfs-scan-current" });
  const timing = box.createDiv({ cls: "cfs-field-hint", attr: { "aria-live": "off" } });
  const hint = box.createDiv({ cls: "cfs-field-hint", attr: { role: "status", "aria-live": "polite" } });
  modal.scanElements = { box, state, phase, bar, current, timing, hint };
  updateReviewProgress(modal);
}
function updateReviewProgress(modal) {
  const elements = modal.scanElements, tracker = modal.scanProgress;
  if (!elements || !tracker) return;
  const { t } = modal, state = tracker.snapshot();
  const set = (element, text) => { if (element.textContent !== text) element.textContent = text; };
  const mode = modal.cancelled ? "Stopping reads; waiting for any active write…" : state.retry ? "Waiting to retry ({seconds}s)" : state.waiting ? "Waiting for a server response" : "Operation in progress";
  set(elements.state, t(mode, { seconds: state.retry }));
  set(elements.phase, t(REVIEW_PHASES[state.phase] ?? REVIEW_PHASES.connection) + (state.total === null ? "" : " · " + state.done + "/" + state.total));
  if (state.total !== null && state.total > 0) { elements.bar.max = state.total; elements.bar.value = Math.min(state.total, state.done); }
  else elements.bar.removeAttribute("value");
  set(elements.current, state.current + (state.detail ? (state.current ? " · " : "") + t(state.detail) : ""));
  elements.current.hidden = !state.current && !state.detail;
  const elapsed = Math.floor(state.elapsed / 60) + ":" + String(state.elapsed % 60).padStart(2, "0");
  set(elements.timing, modal.progressLocalOnly ? t("Elapsed {time}", { time: elapsed }) : t("Elapsed {time} · Read responses {count}", { time: elapsed, count: state.responses }) + " · " +
    t(state.responseAge === null ? "No server response yet" : "Last response {seconds}s ago", { seconds: state.responseAge }));
  set(elements.hint, state.slow && !modal.cancelled ? t(modal.progressCanCancelReads === false ? "This step is taking longer. Progress and response times update while the operation continues." : state.pending ? "You can stop waiting for reads. Active network requests may continue; late read results are ignored." :
    "This step is taking longer. Check the document or diagram shown above.") : "");
  elements.hint.hidden = !elements.hint.textContent;
  elements.box.setAttribute("data-waiting", String(state.waiting || state.retry > 0 || modal.cancelled));
}
function reportReview(client, event) { client.reviewProgress?.(event); }

function uploadPermissionReason(settings) {
  return settings.connectionMode === "read-only" ? "This connection allows imports only. Choose Import and upload in settings." :
    "Manual uploads are off. Choose Import and upload in settings to select upload documents.";
}

// Scope UI observers to one existing task; preserve its result, guards and prior observer.
function modalProgressTask(modal, task) {
  return async context => {
    const client = context.client, previous = client.reviewProgress;
    client.reviewProgress = event => { previous?.(event); modal.scanProgress?.report(event); updateReviewProgress(modal); };
    try { return await task(context); }
    finally { client.reviewProgress = previous; }
  };
}
function modalProgressOptions(modal, options = {}) {
  modal.progressCanCancelReads = false;
  return { ...options, onProgress: event => { options.onProgress?.(event); modal.scanProgress?.report(event); updateReviewProgress(modal); }, onActivity: event => { options.onActivity?.(event); modal.scanProgress?.network(event); updateReviewProgress(modal); } };
}
