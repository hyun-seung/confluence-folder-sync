// A clock check is PC-local. It never calls the interval upload/download runners.
const CLOCK_FORMAT = 'Use up to 12 times in 24-hour format, for example 09:00, 13:30, 18:00.';
function clockTimes(input) {
  const times = [...new Set(input.trim().split(/[\s,]+/))].sort();
  if (times.length > 12 || times.some(time => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new SyncError(CLOCK_FORMAT);
  return times;
}
function clockDue(schedule, now) {
  if (!Array.isArray(schedule?.times) || typeof schedule.weekdays !== 'boolean' ||
      !Number.isSafeInteger(schedule.since) || schedule.since > now.getTime() ||
      schedule.weekdays && [0,6].includes(now.getDay())) return;
  const date = [now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
  // After sleep or reopening, coalesce missed checks into the latest slot today.
  let latest;
  for (const time of clockTimes(schedule.times.join(','))) {
    const [h,m] = time.split(':').map(Number);
    const due = new Date(now.getFullYear(),now.getMonth(),now.getDate(),h,m);
    const key = date+' '+time;
    if (due.getTime() >= schedule.since && due <= now && (!schedule.last || key > schedule.last)) latest = key;
  }
  return latest;
}
function nextClockSlot(schedule,now=new Date()) {
  const pending=clockDue(schedule,now);
  if (pending) return pending;
  const times=clockTimes(schedule.times.join(','));
  for (let offset=0;offset<=3;offset++) {
    for (const time of times) {
      const [h,m]=time.split(':').map(Number);
      const at=new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset,h,m);
      if (at<=now || at.getTime()<schedule.since || schedule.weekdays && [0,6].includes(at.getDay())) continue;
      const key=clockDue(schedule,at);
      if (key) return key;
    }
  }
}
function clockIdentity(plugin) {
  return JSON.stringify([downloadScheduleScope(plugin),plugin.data.settings.downloadOnly===true,plugin.data.settings.connectionMode]);
}
async function clockStorageKey(plugin) {
  return 'confluence-folder-sync:clock:1:'+await digest(clockIdentity(plugin));
}
const CLOCK_FAILED='Scheduled check failed. Check connection and access.';
function clockMessage(plugin,counts) {
  const incomingOnly=plugin.data.settings.downloadOnly===true;
  const message=plugin.t('Scheduled check · To import {in} · To upload {out} · Moves and links {moves} · Review {review}',
    {in:counts.Incoming,out:incomingOnly?'–':counts.Outgoing,moves:counts.Recovery,review:counts.Conflict});
  return counts.Kept?message+' · '+plugin.t('PC edits kept ({count})',{count:counts.Kept}):message;
}
async function renderCheckSchedule(host, plugin, busy=false) {
  if (!plugin.app?.loadLocalStorage || !plugin.app.saveLocalStorage) return;
  const section=host.createDiv({cls:'cfs-clock'}), context=connectionContext(plugin), identity=clockIdentity(plugin);
  const current=()=>!plugin.unloaded && context===connectionContext(plugin) && identity===clockIdentity(plugin) && host.contains(section);
  const t=(key,values)=>plugin.t(key,values);
  try {
    const key=await clockStorageKey(plugin);
    if (!current()) return;
    const saved=plugin.app.loadLocalStorage(key);
    let text=Array.isArray(saved?.times)?saved.times.join(', '):'', weekdays=saved?.weekdays===true;
    const status=section.createEl('p',{cls:'cfs-field-hint',attr:{role:'status'}});
    const refresh=()=> {
      const active=plugin.app.loadLocalStorage(key);
      status.textContent=active?.times?.length ? t(active.weekdays?'Weekdays · {times}':'Every day · {times}',{times:active.times.join(', ')}) : t('Off');
      const next=active?.times?.length && nextClockSlot(active);
      if (next) status.textContent+=' · '+t('Next scheduled check · {time}',{time:next});
      if(active?.last) status.textContent+=' · '+t('Last scheduled attempt · {time}',{time:active.last});
      if (active?.failed) status.textContent+=' · '+t(CLOCK_FAILED);
      else if (validSyncCheck(active?.result)) status.textContent+=' · '+clockMessage(plugin,active.result);
    };
    const save=disable=>{
      try {
        if (!current() || busy) return;
        const previous=plugin.app.loadLocalStorage(key);
        const times=disable?[]:clockTimes(text);
        const same=previous?.weekdays===weekdays && JSON.stringify(previous.times)===JSON.stringify(times);
        const value=disable?null:same?previous:{times,weekdays,since:Date.now()};
        if (same && !disable) { field.setValue(times.join(', '));refresh();return; }
        plugin.app.saveLocalStorage(key,value);
        text=times.join(', ');field.setValue(text);
        refresh();
        void plugin.automatic?.configureClock?.();
      } catch(error) { status.textContent=localizedError(error,plugin.language); }
    };
    let field;
    new Setting(section).setName(t('Scheduled checks on this PC'))
      .setDesc(t('Check the active connection at local times while Obsidian is open. A missed check runs once later today. No upload, download or cleanup.'))
      .addText(input=>{
        field=input;
        input.setPlaceholder('09:00, 18:00').setValue(text).setDisabled(busy).onChange(value=>{text=value;});
        input.inputEl.setAttribute('aria-label',t('Scheduled checks on this PC'));
      });
    new Setting(section).setName(t('Weekdays only'))
      .addToggle(toggle=>toggle.setValue(weekdays).setDisabled(busy).onChange(value=>{weekdays=value;}))
      .addButton(button=>button.setButtonText(t('Save schedule')).setDisabled(busy).onClick(()=>save(false)))
      .addButton(button=>button.setButtonText(t('Turn off schedule')).setDisabled(busy).onClick(()=>save(true)));
    section.append(status);
    if (host.tagName==='DETAILS') host.addEventListener('toggle',()=>{
      if (host.open && current()) refresh();
    });
    refresh();
  } catch(error) { if(current()) section.createEl('p',{text:localizedError(error,plugin.language)}); }
}

async function runClockCheck(owner, clock, now=new Date()) {
  const plugin=owner.plugin, app=plugin.app;
  const valid=()=>!owner.disposed && !plugin.unloaded && owner.clock===clock &&
    clock.context===connectionContext(plugin) && clock.identity===clockIdentity(plugin);
  if (!valid() || owner.busy || plugin.running || plugin.persistenceHold || automaticSettingsSaving(plugin) ||
      freshPending(plugin.data) || cleanupPending(plugin.data) || plugin.data.folderRebuild ||
      [...(plugin.syncTaskSessions?.values()??[])].some(task=>task.busy || task.pendingTaskConfirmation)) return;
  const profile=activePathProfile(plugin);
  if (profile?.pageOrder || profile?.syncRecovery || profile?.remoteTrash || profile?.remoteLinkReleasePending) return;
  let schedule, due;
  try {
    schedule=app.loadLocalStorage(clock.key);
    due=clockDue(schedule,now);
  } catch { return; }
  if (!due || !connectionReadiness(plugin).ready) return;
  owner.busy=true;
  const record=(result,failed)=>{
    try {
      const current=app.loadLocalStorage(clock.key);
      if (valid() && current?.last===due && current.since===schedule.since)
        app.saveLocalStorage(clock.key,{...current,result,failed});
    } catch { /* The claim still prevents duplicate reads if history is unavailable. */ }
  };
  const check=()=>{ if (!valid() || automaticSettingsSaving(plugin) || plugin.persistenceHold) throw new SyncError(CONNECTION_STALE); };
  try {
    // Claim the slot before any request. A lost response must not cause a polling loop.
    app.saveLocalStorage(clock.key,{...schedule,last:due,result:null,failed:false});
    if (app.loadLocalStorage(clock.key)?.last!==due) throw new SyncError(CONNECTION_STALE);
    const incomingOnly=plugin.data.settings.downloadOnly===true;
    const counts=await plugin.withConnection(async ({client,profile})=>{
      check();
      if (!client.readOnly) throw new SyncError(CONNECTION_STALE);
      const review=await prepareSyncChanges(app,client,profile,check,undefined,{incomingOnly});
      check();
      rememberTeamVersions(plugin,review);
      const watched=plugin.data.connections?.[plugin.data.activeConnectionId]?.watchedFolders;
      if(Array.isArray(watched) && watched.length) {
        const paths=watched.filter(x=>typeof x==='string'&&x.endsWith('/')).map(x=>plugin.data.settings.source+'/'+x.slice(0,-1));
        const changed=review.rows.filter(row=>['Incoming','Both','Recovery'].includes(syncDisplayGroup(row)) &&
          row.recovery?.mode!=='local-move' && paths.some(path=>teamInPath(row,path)));
        if(changed.length)new Notice(plugin.t('Watched folders · {count} team changes',{count:changed.length}),10000);
      }
      const active=plugin.app.workspace?.getActiveFile?.();
      const current=active && review.rows.find(row=>row.path===active.path && row.incoming?.version);
      if (current) alertEditedNote(plugin,profile,new Map([[current.id,{id:current.id,status:incomingVersionInfo.get(current.incoming)?.status,version:{number:current.incoming.version}}]]));
      const counts=syncSummaryCounts(review);
      if (review.pageOrder?.pending) counts.Conflict++;
      return counts;
    },{check,readOnly:true,ephemeralProfile:true});
    check();
    await rememberSyncCheck(plugin,counts,incomingOnly,check);
    check();
    const {Incoming,Outgoing,Recovery,Conflict,Kept=0}=counts;
    record({version:1,time:Date.now(),Incoming,Outgoing:incomingOnly?0:Outgoing,Recovery,Conflict,Kept},false);
    const message=clockMessage(plugin,counts);
    plugin.automaticStatus=now.toLocaleTimeString()+' · '+message;
    const dirty=plugin.syncSummary?.dirty;
    setSyncSummary(plugin,message);
    if (dirty) plugin.syncSummary.dirty=true;
    if (counts.Incoming || counts.Outgoing || counts.Recovery || counts.Conflict) new Notice(message,10000);
  } catch(error) {
    if (valid()) {
      record(null,true);
      plugin.automaticStatus=plugin.t(CLOCK_FAILED);
      new Notice(plugin.automaticStatus,10000);
    }
  } finally { owner.busy=false; }
}
