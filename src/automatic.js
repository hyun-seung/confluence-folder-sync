// Legacy manual access fields are retained only as part of existing automatic consent.
function automaticPublicationEnabled(settings) {
  return !settings.downloadOnly && settings.autoCheck === true && settings.autoPublish === true && settings.allowPublish === true && settings.connectionMode !== "read-only";
}
function automaticSettingsSaving(plugin) {
  return plugin.configurationSaving || plugin.connectionSaving || plugin.setupSaving;
}

// Separate consent from shared settings and upload permissions. Changing the
// active connection or any of these inputs invalidates unattended downloads.
function downloadScheduleScope(plugin) {
  const s=plugin.data.settings;
  return JSON.stringify([plugin.data.activeConnectionId,s.folderUrl,s.source,s.inbox,s.email,s.secretId,s.excludedPaths,s.mermaidMode]);
}
function configuredDownloadInterval(plugin) {
  const {settings,downloadSchedule}=plugin.data;
  return settings.downloadOnly===true && [5,15,30,60].includes(downloadSchedule?.minutes) &&
    downloadSchedule.scope===downloadScheduleScope(plugin) ? downloadSchedule.minutes : 0;
}
function downloadInterval(plugin) {
  return plugin.data.downloadSchedule?.paused ? 0 : configuredDownloadInterval(plugin);
}
async function pauseDownloads(plugin,paused,context) {
  const schedule=plugin.data.downloadSchedule;
  await plugin.exclusive(async()=>{
    assertConnection(plugin,context); assertFreshConnectionWrite(plugin);
    if (!configuredDownloadInterval(plugin) || plugin.data.downloadSchedule!==schedule) throw new SyncError(CONNECTION_STALE);
    plugin.data.downloadSchedule={...schedule,paused};
    await plugin.persist();
  },{fresh:true});
  plugin.automatic?.configure();
}

function renderDownloadPause(host,plugin,context,refresh,busy=false) {
  const minutes=configuredDownloadInterval(plugin);
  if (!minutes) return;
  const paused=!downloadInterval(plugin);
  new Setting(host).setName(plugin.t(paused?'Automatic downloads paused':'Automatic downloads every {minutes} minutes',{minutes}))
    .addButton(button=>button.setButtonText(plugin.t(paused?'Resume automatic downloads':'Pause automatic downloads'))
      .setDisabled(busy || Boolean(plugin.running)).onClick(async()=>{
        button.setDisabled(true);
        try { await pauseDownloads(plugin,!paused,context); }
        catch(error){new Notice(localizedError(error,plugin.language));}
        finally {refresh();}
      }));
}
async function setDownloadInterval(plugin,minutes,context) {
  assertConnection(plugin,context);
  if (!plugin.data.settings.downloadOnly || ![0,5,15,30,60].includes(minutes)) throw new SyncError(CONNECTION_STALE);
  const scope=downloadScheduleScope(plugin);
  if (minutes && !await plugin.confirm(plugin.t('Automatic downloads'),
    plugin.t('Every {minutes} minutes while Obsidian is open, download verified changes and moves to {path}. Edited notes and uncertain links wait for review. Nothing is uploaded.',{minutes,path:plugin.data.settings.source}),
    plugin.t('Enable automatic downloads'))) return;
  await plugin.exclusive(async()=>{
    assertConnection(plugin,context); assertFreshConnectionWrite(plugin);
    if (scope!==downloadScheduleScope(plugin)) throw new SyncError(CONNECTION_STALE);
    if (minutes) plugin.data.downloadSchedule={minutes,scope};
    else delete plugin.data.downloadSchedule;
    await plugin.persist();
  },{fresh:true});
  plugin.automatic?.configure();
}

function automaticCandidates(review, profile, tree, config) {
  config ??= review.source ? { source: review.source, excludedPaths: review.exclusionKey ?? "" } : undefined;
  const notes = new Map(tree.notes.map(note => [note.path, note]));
  return review.rows.filter(row => {
    const entry = profile.pages["file:" + row.path];
    const note = notes.get(row.path);
    const baseline = entry?.inputHash ?? entry?.migratedInputHash;
    return !teamRestricted(config,row.path) && ![...(note?.assets?.keys?.()??[])].some(path=>teamRestricted(config,path)) && (!config || !isSyncExcluded(config, row.path)) && row.status === "Changed" && !row.formatReviewRequired && !row.diagramReview && row.id && entry && note && !entry.renamedFrom &&
      entry.bodyHash && entry.sourceHash && !entry.requiresReview && !entry.pending && !entry.creating && !entry.workingImport && !row.dependencies.length &&
      (baseline ? baseline !== note.inputHash : entry.sourceHash !== note.sourceHash);
  }).map(row => row.path);
}

class AutomaticSync {
  constructor(plugin, timers = globalThis) {
    this.plugin = plugin;
    this.timers = timers;
  }

  clearClock() {
    if (this.clock?.timer!=null) this.timers.clearInterval(this.clock.timer);
    this.clock=null;
  }

  async configureClock() {
    this.clearClock();
    const plugin=this.plugin;
    if (this.disposed || !plugin.app?.loadLocalStorage || !plugin.app.saveLocalStorage) return;
    const clock=this.clock={context:connectionContext(plugin),identity:clockIdentity(plugin)};
    try {
      clock.key=await clockStorageKey(plugin);
      if (clock!==this.clock || !plugin.app.loadLocalStorage(clock.key)?.times?.length) return;
      clock.timer=this.timers.setInterval(()=>void runClockCheck(this,clock),30_000);
      await runClockCheck(this,clock);
    } catch { /* Optional per-PC scheduling is unavailable without local storage. */ }
  }

  configure() {
    if (this.disposed) return;
    this.clearTimers();
    void this.configureClock();
    if (this.plugin.persistenceHold || automaticSettingsSaving(this.plugin) || freshPending(this.plugin.data) || cleanupPending(this.plugin.data)) return;
    const download=downloadInterval(this.plugin);
    if (!download && !this.plugin.data.settings.autoCheck) return;
    const minutes = download || ([5, 15, 60].includes(this.plugin.data.settings.autoMinutes) ? this.plugin.data.settings.autoMinutes : 5);
    this.interval = this.timers.setInterval(() => this.schedule(), minutes * 60_000);
    this.schedule();
  }

  changed(file, oldPath) {
    if (this.plugin.data.settings.downloadOnly) return;
    const source = this.plugin.data.settings.source + "/";
    if ((!isSyncExcluded(this.plugin.data.settings, file.path) && file.path.startsWith(source)) || oldPath?.startsWith(source) && !isSyncExcluded(this.plugin.data.settings, oldPath)) this.schedule();
  }

  schedule(delay = 5000) {
    if (this.plugin.persistenceHold || automaticSettingsSaving(this.plugin) || (freshPending(this.plugin.data) || cleanupPending(this.plugin.data)) || this.disposed || !(downloadInterval(this.plugin)||this.plugin.data.settings.autoCheck) || this.timer) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  async run() {
    const plugin = this.plugin;
    const context = connectionContext(plugin);
    const download=downloadInterval(plugin);
    if (activePathProfile(plugin)?.pageOrder || activePathProfile(plugin)?.syncRecovery || activePathProfile(plugin)?.remoteTrash || activePathProfile(plugin)?.remoteLinkReleasePending || plugin.persistenceHold || automaticSettingsSaving(plugin) || (freshPending(plugin.data) || cleanupPending(plugin.data)) || this.disposed || !(download||plugin.data.settings.autoCheck) || !connectionReadiness(plugin).ready) return;
    if (this.busy || plugin.running || Date.now() - (this.lastAttempt ?? 0) < 60_000) {
      this.schedule(60_000);
      return;
    }
    this.busy = true;
    this.lastAttempt = Date.now();
    const tracker=new ReviewProgress(), stage=event=>tracker.report(event), onActivity=event=>tracker.network(event);
    const rememberTiming=()=>{
      if(!plugin.unloaded && !this.disposed && context===connectionContext(plugin))
        plugin.lastAutoTiming={context,summary:tracker.timingSummary(),folder:tracker.slowest,time:new Date().toLocaleTimeString()};
    };
    try {
      if (download) {
        const check=()=>{
          assertConnection(plugin,context);
          if (this.disposed || downloadInterval(plugin)!==download || plugin.persistenceHold ||
              automaticSettingsSaving(plugin) || freshPending(plugin.data)) throw new SyncError(CONNECTION_STALE);
        };
        const result=await plugin.withConnection(async ctx=>{
          check();
          if (!ctx.client.readOnly || !ctx.client.config.downloadOnly) throw new SyncError(CONNECTION_STALE);
          return syncDownloadOnly(plugin,ctx,{check,stage,automatic:true,confirm:async()=>false,record:true});
        },{fresh:true,readOnly:true,check,onActivity});
        check();
        rememberTiming();
        const message=plugin.t('Locations updated {locations} · Imported {imported} · Remaining {remaining}',result);
        plugin.automaticStatus=new Date().toLocaleTimeString()+' · '+message;
        setSyncSummary(plugin,message);
        const view=plugin.syncTaskSessions?.get('changes');
        if (view?.opened && !view.busy && !view.backgrounded) view.render();
        if (result.remaining && message!==this.lastMessage) new Notice(message,10000);
        this.lastMessage=message;
        return;
      }
      const result = await plugin.operation("Automatic check", async ({ client, profile, save }) => {
        stage({phase:'local'});
        const tree = await preparedNotes(plugin.app, client.config, () => client.check?.(), undefined, profile,undefined,stage);
        stage({phase:'catalog'});
        const catalog = await client.catalog();
        stage({phase:'outgoing'});
        const reads = new ReviewReads(client);
        // Only advisory automatic checks can defer an empty inventory. A
        // skipped read never extends the deadline or becomes a write proof.
        const scope=syncCheckIdentity(plugin);
        const fast=plugin.data.connections?.[plugin.data.activeConnectionId]?.quickChecks===true &&
          !automaticPublicationEnabled(plugin.data.settings);
        const now=Date.now(),last=this.emptyChecks;
        const reuse=fast && last?.context===context && last.scope===scope &&
          now>=last.time && now-last.time<15*60*1000;
        const deferred=new Set();
        const review = await publicationReview(plugin.app, reads, profile, tree, catalog,{
          deferEmptyInventory:(page,entry,note)=>{
            if(!reuse || last.versions.get(entry.id)!==page.version.number ||
               entry.version!==page.version.number || entry.title!==page.title || entry.parent!==String(page.parentId) ||
               !Array.isArray(entry.remoteAttachments) || entry.remoteAttachments.length ||
               note.inputHash!==entry.inputHash || note.assets.size || note.diagrams.size || mappingInterrupted(entry))return false;
            deferred.add(entry.id);return true;
          }
        });
        stage({phase:'incoming'});
        const remote = await remotePages(reads, catalog, profile);
        if (context===connectionContext(plugin) && !this.disposed) {
          rememberTeamPages(plugin,remote.pages);alertEditedNote(plugin,profile,remote.pages);
        }
        const linked = new Map(Object.values(profile.pages).map(entry => [entry.id, entry]));
        const remoteChanges = new Set();
        const tracked = [];
        for (const [id, page] of remote.pages) {
          const entry = linked.get(id) ?? profile.imports[id];
          if (!entry || entry.version !== page.version.number || entry.title !== page.title ||
              entry?.parent !== String(page.parentId)) remoteChanges.add(id);
          if (entry?.remoteAttachments && !deferred.has(id)) tracked.push([id, entry]);
        }
        const versions=new Map();
        stage({phase:'attachmentMetadata'});
        await mapConcurrent(tracked, async ([id, entry]) => {
          const inventory = attachmentInventory(await reads.attachments(id));
          if (attachmentDiff(entry.remoteAttachments, inventory).length) remoteChanges.add(id);
          else if(!inventory.length && !remoteChanges.has(id) && entry.version) versions.set(id,entry.version);
        });
        let published = 0;
        if(!fast) this.emptyChecks=null;
        else if(!reuse) this.emptyChecks={context,scope,time:now,versions};
        if (!deferred.size && automaticPublicationEnabled(plugin.data.settings) && !automaticSettingsSaving(plugin)) {
          const paths = automaticCandidates(review, profile, tree, client.config);
          if (paths.length) {
            stage({phase:"updates"});
            published = await plugin.recordOperation("Automatic publish", () =>
              publishSelection(plugin.app, client, profile, save, review, paths, {
                check: () => {
                  if (plugin.persistenceHold || automaticSettingsSaving(plugin) || (freshPending(plugin.data) || cleanupPending(plugin.data)) || this.disposed || !plugin.data.settings.autoCheck || !plugin.data.settings.autoPublish ||
                      !automaticPublicationEnabled(plugin.data.settings) || automaticSettingsSaving(plugin) || publicationTarget(validatedConfig(plugin.data.settings)) !== review.target || syncExclusionKey(plugin.data.settings) !== (review.exclusionKey ?? "")) {
                    const error = new Error("The operation was cancelled. Completed changes are preserved.");
                    error.name = "AbortError";
                    throw error;
                  }
                },
              }));
          }
        }
        return { review, remoteChanges: remoteChanges.size, published, deferred:deferred.size };
      },{onActivity});
      rememberTiming();
      if (context !== connectionContext(plugin) || plugin.unloaded) return;
      const counts = Object.fromEntries(["New", "Changed", "Conflict"].map(status =>
        [status, result.review.rows.filter(row => row.status === status).length]));
      const message = plugin.t("Automatic review: {new} new, {changed} changed, {conflicts} conflicts, {remote} remote changes, {published} published.",
        { new: counts.New, changed: counts.Changed, conflicts: counts.Conflict, remote: result.remoteChanges, published: result.published })+
        (result.deferred?' · '+plugin.t('Quick check · {count} empty attachment lists deferred up to 15 min',{count:result.deferred}):'');
      plugin.automaticStatus = new Date().toLocaleTimeString() + " · " + message;
      setSyncSummary(plugin,message);
      if ((counts.New || counts.Changed || counts.Conflict || result.remoteChanges || result.published) && message !== this.lastMessage) {
        new Notice(message, 10000);
      }
      this.lastMessage = message;
    } catch (error) {
      if (context !== connectionContext(plugin) || plugin.unloaded) return;
      const message = localizedError(error, plugin.language);
      plugin.automaticStatus = message;
      setSyncSummary(plugin,plugin.t('Check connection and remaining tasks'));
      if (message !== this.lastMessage) new Notice(message, 12000);
      this.lastMessage = message;
    } finally {
      this.busy = false;
    }
  }

  clearTimers() {
    this.clearClock();
    if (this.timer) this.timers.clearTimeout(this.timer);
    if (this.interval) this.timers.clearInterval(this.interval);
    this.timer = null;
    this.interval = null;
  }

  dispose() {
    this.disposed = true;
    this.clearTimers();
  }
}
