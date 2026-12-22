const fs=require('node:fs');
const {fixture,remote,own,metadata}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',fs.readFileSync('main.js','utf8')+'\nfromStorage = async body => body.replace(/<[^>]+>/g, "") + "\\n"; return {prepareSyncChanges,applySyncChanges,confirmAliasLinks,ApiError,mappedFolderOwners,folderNameOwnerFor,folderMoveGroups,folderMoveSummary,visibleSyncRows,structureReview,usesCurrentFolderTitles,rebuildCurrentTitleSummary,translate,pauseDownloads,configuredDownloadInterval,downloadInterval,setDownloadInterval,stoppedDownloadFiles,trashStoppedDownloads,prepareSyncRecovery,applySyncRecovery,runRebuild,restoreRebuild,syncDownloadOnly,renderDownloadControls,ReviewReads,verifySetup,commitSetup,saveSyncExclusions,localSyncExclusionPreview,loadPluginData,freshValidateBase,freshPending,assertFreshConnectionWrite,ConfluenceCloud,prepareFreshFolder,startFreshFolder,resumeFreshFolder,finishFreshFolder,freshPersist,freshReconcile,freshOutputProof,freshAdmission,ConfluenceFolderSync,AutomaticSync,FreshFolderModal,freshVerifyIntent};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function freshFixture(paths=['Docs'],text={}) {
 const f=fixture(paths,text);Object.assign(f.data,lib.loadPluginData({...f.data,connectionSchema:1}));let disk=structuredClone(f.data);const plugin=f.plugin;
 plugin.saving=Promise.resolve();plugin.renameEvents=[];plugin.expectedPathRenames=[];plugin.loadData=async()=>structuredClone(disk);plugin.saveData=async next=>{disk=structuredClone(next);};
 plugin.persist=lib.ConfluenceFolderSync.prototype.persist;
 plugin.exclusive=lib.ConfluenceFolderSync.prototype.exclusive;
 plugin.applyRenames=lib.ConfluenceFolderSync.prototype.applyRenames;
 plugin.t=s=>s;Object.defineProperty(plugin,'language',{value:'en'});
 const rawGet=f.client.get;
 f.client.get=async (route,params={})=>route.endsWith('/folders/100')?{id:'100',type:'folder',title:'Root',parentId:'99',status:'current',spaceId:'300'}:
   route.endsWith('/folders/100/descendants')?{results:structuredClone([...f.client.records.values()].slice(0,params.limit??100))}:rawGet(route,params);
 const syncDisk=()=>{disk=structuredClone(plugin.data);};
 const rebind=()=>{
  const config=f.lib.validatedConfig({...plugin.data.settings,language:'en'});config.connectionId='default';config.connectionContext=f.lib.connectionContext(plugin);
  Object.assign(f.config,config);f.client.config=f.config;
  f.config.folderOwners=id=>lib.mappedFolderOwners(plugin.data.profiles,f.config,id);
  f.config.folderNameOwner=id=>lib.folderNameOwnerFor(plugin.data.profiles,f.config,id);
  f.config.checkLocalPathWrite=()=>{};
 };
 rebind();
 return {...f,lib:{...f.lib,...lib},plugin,syncDisk,rebind,get disk(){return disk;},set disk(v){disk=structuredClone(v);}};
}
async function begin(f,destination='Fresh') {f.syncDisk();const preview=await lib.prepareFreshFolder(f.plugin,f.client,destination);await lib.startFreshFolder(f.plugin,f.client,preview,true);f.rebind();return preview;}
module.exports={freshFixture,begin,lib,remote,own,metadata};
