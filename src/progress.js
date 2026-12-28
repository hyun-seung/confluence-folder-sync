// Review telemetry stays in memory, outside settings, history and comparison fingerprints.
class ReviewProgress {
  constructor(now = Date.now) {
    this.now = now; this.started = now(); this.advanced = this.started;
    this.phase = "connection"; this.done = 0; this.total = null; this.current = ""; this.detail = "";
    this.responses = 0; this.pending = 0; this.lastResponse = null; this.pendingSince = null; this.retryUntil = 0;
    this.timingAt = this.started;
    this.phaseMilliseconds = {};
    this.activityMilliseconds = { readWait: 0, retryWait: 0, other: 0 };
  }
  advanceTiming() {
    const now = Math.max(this.timingAt, this.now()), elapsed = now - this.timingAt;
    const phase = Object.hasOwn(REVIEW_PHASES, this.phase) ? this.phase : 'other';
    this.phaseMilliseconds[phase] = (this.phaseMilliseconds[phase] ?? 0) + elapsed;
    // Wall time, not the sum of parallel requests. Retry waiting takes priority
    // when a retry delay overlaps another active read.
    const retry = Math.max(0, Math.min(now, this.retryUntil) - this.timingAt);
    this.activityMilliseconds.retryWait += retry;
    this.activityMilliseconds[this.pending ? 'readWait' : 'other'] += elapsed - retry;
    this.timingAt = now;
  }
  timingSummary() {
    this.advanceTiming();
    // Deliberately exclude current paths, details, bodies and connection fields.
    return { elapsedMilliseconds: this.timingAt - this.started, responses: this.responses,
      phases: { ...this.phaseMilliseconds }, activity: { ...this.activityMilliseconds } };
  }
  report(event) {
    this.advanceTiming();
    // Only completed, sequential saves are attributable to one folder.
    // Do not infer timings from the last path shown during parallel reads.
    if (event.savedFolder && Number.isFinite(event.duration) && event.duration>0) {
      this.folderTimes??=new Map();
      const ms=(this.folderTimes.get(event.savedFolder)??0)+event.duration;
      this.folderTimes.set(event.savedFolder,ms);
      if (ms>(this.slowest?.ms??0)) this.slowest={path:event.savedFolder,ms};
      return;
    }
    if (event.phase!==undefined && event.phase!==this.phase || event.total!==undefined && event.total!==this.total ||
        event.done!==undefined && event.done<this.done || !this.pace) {
      this.pace={time:this.now(),done:event.done??0};
    }
    const changed = ["phase", "done", "total", "current", "detail"].some(key => event[key] !== undefined && event[key] !== this[key]);
    if (event.phase !== undefined && event.phase !== this.phase) { this.done = 0; this.total = null; this.current = ""; this.detail = ""; }
    for (const key of ["phase", "done", "total", "current", "detail"]) if (event[key] !== undefined) this[key] = event[key];
    if (event.fresh) this.fresh = { ...this.fresh, ...structuredClone(event.fresh) };
    if (changed || event.fresh) this.advanced = this.now();
  }
  network(event) {
    this.advanceTiming();
    const now = this.now();
    if (event.type === "start") { if (!this.pending) this.pendingSince = now; this.pending++; }
    if (event.type === "response" || event.type === "error") {
      this.pending = Math.max(0, this.pending - 1);
      if (!this.pending) this.pendingSince = null;
      if (event.type === "response") { this.responses++; this.lastResponse = now; }
    }
    if (event.type === "retry") this.retryUntil = Math.max(this.retryUntil, now + event.milliseconds);
  }
  estimate() {
    if (!this.pace || !this.total || this.done>=this.total || this.now()-this.advanced>15000 ||
        this.retryUntil>this.now()) return null;
    const seconds=(this.now()-this.pace.time)/1000, count=this.done-this.pace.done;
    if (seconds<5 || count<3) return null;
    return {rate:(count/seconds*60).toFixed(1),seconds:Math.ceil((this.total-this.done)*seconds/count)};
  }
  snapshot() {
    const now = this.now(), age = time => Math.max(0, Math.floor((now - time) / 1000));
    return { phase: this.phase, done: this.done, total: this.total, current: this.current, detail: this.detail,
      ...(this.fresh ? {fresh: structuredClone(this.fresh)} : {}),
      elapsed: age(this.started), responses: this.responses, responseAge: this.lastResponse === null ? null : age(this.lastResponse),
      pending: this.pending, retry: Math.max(0, Math.ceil((this.retryUntil - now) / 1000)),
      waiting: this.pending > 0 && age(Math.max(this.pendingSince, this.lastResponse ?? this.pendingSince)) >= 10,
      slow: age(this.advanced) >= 30, timings: this.timingSummary() };
  }
}
const REVIEW_PHASES = {
  connection: "Connecting to Confluence…", catalog: "Reading the Confluence folder list",
  metadata: "Reading Confluence page details", incoming: "Checking Confluence documents",
  pageContent: "Reading page content", attachmentMetadata: "Reading attachment metadata",
  localRead: "Reading Markdown", localAttachments: "Reading a local attachment",
  conversion: "Converting document content", diagrams: "Rendering a Mermaid diagram",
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
  modal.lastFreshProgress = null;
  modal.lastTimingSummary = modal.lastSlowFolder = null;
  modal.progressLocalOnly = false;
  modal.scanProgress = new ReviewProgress();
  startSyncTaskProgress(modal);
  modal.scanTimer = setInterval(() => {
    if (!modal.opened || modal.plugin.unloaded) { stopReviewProgress(modal); return; }
    updateReviewProgress(modal);
  }, 1000);
}
function stopReviewProgress(modal) {
  modal.pausable=false;
  if (modal.syncPause) releaseSyncPause(modal);
  if (modal.scanTimer !== undefined) clearInterval(modal.scanTimer);
  if (modal.scanProgress?.fresh) modal.lastFreshProgress=modal.scanProgress.snapshot();
  if (modal.scanProgress?.timingSummary) {
    modal.lastTimingSummary=modal.scanProgress.timingSummary();
    modal.lastSlowFolder=modal.scanProgress.slowest;
  }
  modal.scanTimer = undefined; modal.scanProgress = null; modal.scanElements = null;
}
function mountReviewProgress(modal, host) {
  modal.scanElements = null;
  if (!modal.scanProgress && !modal.lastFreshProgress) {
    if (modal.lastTimingSummary) renderReviewTimings(modal, host, modal.lastTimingSummary);
    return;
  }
  const box = host.createDiv({ cls: "cfs-scan-progress" });
  const heading = box.createDiv({ cls: "cfs-scan-heading", attr: { role: "status", "aria-live": "polite" } });
  heading.createSpan({ cls: "cfs-scan-indicator", attr: { "aria-hidden": "true" } });
  const state = heading.createSpan();
  const saved = box.createDiv({ cls: "cfs-scan-phase cfs-fresh-counts", attr: { role: "status", "aria-live": "polite" } });
  const validation = box.createDiv({ cls: "cfs-fresh-validation", attr: { role: "status", "aria-live": "polite" } });
  const phase = box.createDiv({ cls: "cfs-scan-phase", attr: { role: "status", "aria-live": "polite" } });
  const bar = box.createEl("progress", { attr: { "aria-label": modal.t("Progress in this step") } });
  const current = box.createDiv({ cls: "cfs-scan-current" });
  const timing = box.createDiv({ cls: "cfs-field-hint", attr: { "aria-live": "off" } });
  const hint = box.createDiv({ cls: "cfs-field-hint", attr: { role: "status", "aria-live": "polite" } });
  const breakdown = renderReviewTimings(modal, box);
  modal.scanElements = { box, state, saved, validation, phase, bar, current, timing, hint, breakdown };
  updateReviewProgress(modal);
}
function updateReviewProgress(modal) {
  updateSyncTaskStatus(modal.plugin);
  const elements = modal.scanElements, tracker = modal.scanProgress;
  if (!elements || !tracker && !modal.lastFreshProgress) return;
  const { t } = modal, state = tracker?.snapshot() ?? modal.lastFreshProgress;
  const set = (element, text) => { if (element.textContent !== text) element.textContent = text; };
  const mode = modal.cancelled ? "Stopping reads; waiting for any active write…" :
    modal.syncPause ? modal.syncPause.waiting ? 'Task paused' : 'Pausing after current work' :
    state.retry ? "Waiting to retry ({seconds}s)" : state.waiting ? "Waiting for a server response" : "Operation in progress";
  set(elements.state, t(!tracker ? state.fresh?.validation === 'complete' ? 'Download complete' : 'Saved files kept; validation incomplete' : mode, { seconds: state.retry }));
  if(state.fresh) {
    const f=state.fresh;
    set(elements.saved,t('Saved documents {done}/{total} · Saved folders {folders}/{folderTotal}',{
      done:f.documents.done,total:f.documents.total,folders:f.folders.done,folderTotal:f.folders.total}));
    set(elements.validation,t(f.validation==='complete'?'Final validation complete':tracker&&f.validation==='running'?'Final validation in progress':'Final validation pending'));
  }
  elements.saved.hidden=!state.fresh;elements.validation.hidden=!state.fresh;
  elements.box.setAttribute('data-fresh',String(Boolean(state.fresh)));
  elements.state.previousElementSibling.hidden=!tracker;
  const pace=!modal.cancelled && !modal.syncPause && !state.waiting && !state.slow && tracker?.estimate?.();
  set(elements.phase, t(REVIEW_PHASES[state.phase] ?? REVIEW_PHASES.connection) + (state.total === null ? "" : " · " + state.done + "/" + state.total) +
    (pace?' · '+t('{rate}/min · About {time} left in this step',{rate:pace.rate,time:Math.floor(pace.seconds/60)+':'+String(pace.seconds%60).padStart(2,'0')}):''));

  if (state.fresh && state.fresh.validation !== 'complete') elements.bar.removeAttribute('value');
  else if (state.total !== null && state.total > 0) { elements.bar.max = state.total; elements.bar.value = Math.min(state.total, state.done); }
  else elements.bar.removeAttribute("value");
  set(elements.current, state.current + (state.detail ? (state.current ? " · " : "") + t(state.detail) : ""));
  elements.current.hidden = !state.current && !state.detail;
  const elapsed = Math.floor(state.elapsed / 60) + ":" + String(state.elapsed % 60).padStart(2, "0");
  set(elements.timing, modal.progressLocalOnly ? t("Elapsed {time}", { time: elapsed }) : t("Elapsed {time} · Read responses {count}", { time: elapsed, count: state.responses }) + " · " +
    t(state.responseAge === null ? "No server response yet" : "Last response {seconds}s ago", { seconds: state.responseAge }));
  set(elements.hint, tracker && state.slow && !modal.cancelled ? t(modal.progressCanCancelReads === false ? "This step is taking longer. Progress and response times update while the operation continues." : state.pending ? "You can stop waiting for reads. Active network requests may continue; late read results are ignored." :
    "This step is taking longer. Check the document or diagram shown above.") : "");
  elements.hint.hidden = !elements.hint.textContent;
  elements.box.setAttribute("data-waiting", String(Boolean(tracker && (state.waiting || state.retry > 0 || modal.cancelled))));
  updateReviewTimings(modal, elements.breakdown, state.timings ?? modal.lastTimingSummary);
}

function renderReviewTimings(modal, host, summary) {
  const details = host.createEl('details', { cls: 'cfs-timing-details' });
  details.open = modal.timingDetailsOpen === true;
  details.addEventListener('toggle', () => { modal.timingDetailsOpen = details.open; });
  details.createEl('summary', { text: modal.t('Time breakdown') });
  const activity = details.createDiv({ cls: 'cfs-field-hint' });
  details.createEl('p', { cls: 'cfs-field-hint', text: modal.t('Activity times do not overlap. Phase times describe the same elapsed time; do not add the two breakdowns.') });
  const phases = new Map(Object.entries({ ...REVIEW_PHASES, other: 'Other processing' }).map(([key, label]) =>
    [key, { label, element: details.createDiv({ cls: 'cfs-field-hint' }) }]));
  const elements = { activity, phases, longest:details.createDiv({cls:'cfs-field-hint'}) };
  details.createEl('p', { cls: 'cfs-field-hint', text: modal.t('Timing reports contain only durations, stage names and read counts. Document names and connection details are excluded.') });
  new Setting(details).addButton(button => button.setButtonText(modal.t('Copy timing report')).onClick(async () => {
    try {
      const current = modal.scanProgress?.timingSummary() ?? elements.summary;
      if (!current) return;
      await navigator.clipboard.writeText(reviewTimingReport(current));
      new Notice(modal.t('Timing report copied.'));
    } catch { new Notice(modal.t('Could not copy the timing report. Try again.')); }
  }));
  updateReviewTimings(modal, elements, summary);
  return elements;
}
function updateReviewTimings(modal, elements, summary) {
  if (!elements || !summary) return;
  elements.summary = summary;
  const seconds = value => (value / 1000).toFixed(1);
  elements.activity.textContent = modal.t('Read wait {read}s · Retry wait {retry}s · Other processing {other}s', {
    read: seconds(summary.activity.readWait), retry: seconds(summary.activity.retryWait), other: seconds(summary.activity.other),
  });
  const folder=modal.scanProgress?.slowest??modal.lastSlowFolder;
  elements.longest.textContent=timingHighlights(modal.t,summary,folder);
  for (const [key, { label, element }] of elements.phases) {
    const value = summary.phases[key] ?? 0; element.hidden = value === 0;
    if (value) element.textContent = modal.t(label) + ' · ' + seconds(value) + 's';
  }
}
function timingHighlights(t,summary,folder) {
  const top=Object.entries(summary.phases).filter(([key,ms])=>ms>0 && Object.hasOwn(REVIEW_PHASES,key))
    .sort((a,b)=>b[1]-a[1])[0];
  const seconds=ms=>(ms/1000).toFixed(1);
  return [top?t('Longest stage · {stage} ({seconds}s)',{stage:t(REVIEW_PHASES[top[0]]),seconds:seconds(top[1])}):'',
    folder?t('Most time saving · {path} ({seconds}s)',{path:folder.path,seconds:seconds(folder.ms)}):''].filter(Boolean).join(' · ');
}
function reviewTimingReport(summary) {
  const number = value => Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
  return JSON.stringify({ schema: 'confluence-folder-sync/timing', version: 1,
    elapsedMilliseconds: number(summary.elapsedMilliseconds), readResponses: number(summary.responses),
    phases: Object.fromEntries([...Object.keys(REVIEW_PHASES), 'other'].filter(key => number(summary.phases?.[key]) > 0)
      .map(key => [key, number(summary.phases[key])])),
    activity: Object.fromEntries(['readWait', 'retryWait', 'other'].map(key => [key, number(summary.activity?.[key])])),
  }, null, 2);
}
function reportReview(client, event) { client.reviewProgress?.(event); }

// Scope UI observers to one existing task; preserve its result, guards and prior observer.
function modalProgressTask(modal, task) {
  return async context => {
    const client = context.client, previous = client.reviewProgress, tracker=modal.scanProgress;
    client.reviewProgress = event => { previous?.(event); if(modal.scanProgress!==tracker||modal.opened===false)return; tracker?.report(event); updateReviewProgress(modal); };
    try { return await task(context); }
    finally { client.reviewProgress = previous; }
  };
}
function modalProgressOptions(modal, options = {}) {
  modal.progressCanCancelReads = false;
  const tracker=modal.scanProgress;
  return { ...options, onProgress: event => { options.onProgress?.(event); if(modal.scanProgress!==tracker||modal.opened===false)return; tracker?.report(event); updateReviewProgress(modal); }, onActivity: event => { options.onActivity?.(event); if(modal.scanProgress!==tracker||modal.opened===false)return; tracker?.network(event); updateReviewProgress(modal); } };
}
