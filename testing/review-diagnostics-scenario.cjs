module.exports = async function reviewDiagnostics(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw Error(message); };
  const owner = options.nativeStorage ? plugin : Object.assign(Object.create(lib.ConfluenceFolderSync.prototype), {
    app:plugin.app, data:lib.loadPluginData({settings:plugin.data.settings}), saving:Promise.resolve(),
    renameEvents:[], expectedPathRenames:[], connectionEpoch:0,
  });
  if (!options.nativeStorage) {
    let disk=structuredClone(owner.data);
    owner.loadData=async()=>structuredClone(disk);owner.saveData=async data=>{disk=structuredClone(data);};
  }
  const before=JSON.stringify(owner.data.settings);
  await owner.rememberSyncReviewMode(true);
  const restored={data:lib.loadPluginData(await owner.loadData())};
  check(lib.syncReviewMode(restored)===true,'Stored download review preference did not survive reload');
  restored.data.settings.source+=' changed';
  check(lib.syncReviewMode(restored)===false,'Review preference leaked to another target');
  await owner.rememberSyncReviewMode(false);
  check(lib.syncReviewMode({data:lib.loadPluginData(await owner.loadData())})===false,'Full review preference did not survive reload');
  check(JSON.stringify(owner.data.settings)===before,'Review preference changed connection settings');

  const host=new lib.SyncChangesModal(plugin).contentEl.createDiv();document.body.append(host);
  let copied;const original=lib.fixtureActions.clipboard.writeText;
  lib.fixtureActions.clipboard.writeText=async text=>{copied=text;};
  const panel={t:(key,values)=>lib.translate(options.language??plugin.language,key,values)};
  try {
    lib.renderReviewTimings(panel,host,{elapsedMilliseconds:2000,responses:8,current:'Private/Note.md',
      phases:{localRead:500,conversion:1500},activity:{readWait:300,retryWait:0,other:1700},secret:'private-token'});
    host.querySelector('details').open=true;
    const button=host.querySelector('button');check(button?.textContent===panel.t('Copy timing report'),'Timing copy control missing');
    button.click();await new Promise(resolve=>setTimeout(resolve,0));
    const report=JSON.parse(copied);check(report.elapsedMilliseconds===2000&&report.readResponses===8,'Copied timing counters changed');
    check(!/Private|private-token|current|secret/.test(copied),'Private diagnostic details escaped');
    const bounds=button.getBoundingClientRect();check(bounds.width>0&&bounds.left>=0&&bounds.right<=innerWidth,'Timing copy button overflowed');
    lib.fixtureActions.clipboard.writeText=async()=>{throw Error('Synthetic clipboard denial');};button.click();
    await new Promise(resolve=>setTimeout(resolve,0));
  } finally {lib.fixtureActions.clipboard.writeText=original;host.remove();}
  return {storedModeReload:true,targetScoped:true,settingsPreserved:true,numericTimingCopy:true,clipboardDenialHandled:true};
};
