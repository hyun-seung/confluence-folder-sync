// Actual native controls + real DOM, synthetic remote only. Never uses real clipboard/browser.
module.exports=async function folderNameAlignmentScenario(lib,plugin,options={}){
 const check=(ok,message)=>{if(!ok)throw Error('Folder names: '+message);},app=plugin.app,width=options.width??innerWidth,language=plugin.language;
 const source='Names-'+language+'-'+width+'/📁 Team',local=source+'/01. Child',inbox='Name backups-'+language+'-'+width;
 const ensure=async path=>{let p='';for(const part of path.split('/')){p=p?p+'/'+part:part;if(!app.vault.getFolderByPath(p))await app.vault.createFolder(p);}};await ensure(local);
 await app.vault.create(local+'/Draft.md','Independent local draft\n');
 const config={...lib.validatedConfig({...plugin.data.settings,folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',source,inbox,email:'fixture@example.com',secretId:'synthetic',allowPublish:true,connectionMode:'publisher',mermaidMode:'code',excludedPaths:''}),connectionId:'default',language};
 const oldTitle='02-01. Child',records=new Map([['100',{id:'100',type:'folder',title:'Root',parentId:'1',spaceId:'300',status:'current'}],['701',{id:'701',type:'folder',title:oldTitle,parentId:'100',spaceId:'300',status:'current'}]]);
 const property={id:'70701',key:'confluence-folder-sync.logical-folder-name',version:{number:1},value:{schema:'confluence-folder-sync/folder-name/v1',rootId:'100',folderId:'701',spaceId:'300',parentId:'100',remoteTitle:oldTitle,localName:'01. Child'}};
 const profile={folders:{['dir:'+local]:{id:'701',title:oldTitle,parent:'100',localName:'01. Child',nameProof:{id:property.id,version:1,value:structuredClone(property.value)}}},pages:{['file:'+local+'/Draft.md']:{id:'702',title:'Draft',parent:'701',version:5,sourceHash:'preserved-source',bodyHash:'preserved-body',inputHash:'preserved-input',remoteAttachments:[{id:'900',title:'image.png',version:2}]}},imports:{}};
 let prop=structuredClone(property),writes=0,accepted=true,disk,release,started,lose=false;
 const client={config,spaceId:'300',check:async()=>{},get:async route=>structuredClone(records.get(route.split('/').at(-1))),catalog:async()=>new Map([...records].map(([id,item])=>[id,structuredClone(item)])),folderNameProperty:async()=>structuredClone(prop),contentTitles:async titles=>[...records.values()].filter(item=>titles.includes(item.title)),writeFolderName:async(id,before,value)=>{await client.check();check(id==='701'&&before.id===property.id&&before.version===1,'Unexpected metadata PUT');writes++;started?.();if(release)await new Promise(resolve=>{release.resolve=resolve;});prop={id:property.id,key:property.key,version:{number:2},value:structuredClone(value)};if(lose)throw Error('Synthetic property response lost');},create:async()=>{throw Error('Folder creation forbidden');},update:async()=>{throw Error('Page rewrite forbidden');}};
 const ui=Object.create(plugin);ui.app=app;ui.connectionEpoch=0;ui.data={...plugin.data,activeConnectionId:'default',settings:{...config,autoCheck:false,autoPublish:false},connections:{default:{name:'Synthetic names',settings:lib.connectionSettings(config)}},profiles:{[lib.publicationTarget(config)]:profile}};
 ui.persist=async()=>{disk=structuredClone(ui.data);};ui.confirm=async()=>accepted;ui.withConnection=async(task,options={})=>{options.check?.();return task({client,profile,save:()=>ui.persist()});};ui.automatic={clearTimers(){}};
 const bindings=lib.externalBindings();check(bindings.clipboard===lib.fixtureActions.clipboard&&bindings.open===lib.fixtureActions.boundOpen,'Runtime external actions are not lexically isolated');
 const beforePages=JSON.stringify(profile.pages),originalOpen=lib.fixtureActions.open,clipboard=lib.fixtureActions.clipboard,originalWrite=clipboard.writeText;let opened,copied;
 lib.fixtureActions.open=(...args)=>{opened=args;return null;};clipboard.writeText=async text=>{copied=text;};
 let modal;
 const capture=async kind=>{await options.capture?.(kind,modal);};
 const click=async key=>{
  const button=[...modal.contentEl.querySelectorAll('button')].find(button=>button.textContent===ui.t(key));check(button&&!button.disabled,'Unavailable button '+key);
  const method={'Back up and prepare changes':'prepare','Copy new name':'copy','Open Confluence':'openFolder','Finish name changes':'finish'}[key];check(method,'Missing action observer '+key);
  const original=modal[method];let invoked,timer;
  modal[method]=function(...args){invoked=Promise.resolve(original.apply(this,args));return invoked;};
  try{button.click();check(invoked,'Native button did not invoke '+method);await Promise.race([invoked,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Folder action timed out: '+key)),5000);})]);check(!modal.busy,'Button stayed busy '+key);}
  finally{modal[method]=original;clearTimeout(timer);}
 };
 try{
  modal=new lib.FolderNameAlignmentModal(ui);modal.open();await modal.load();check(modal.review?.rows[0].plannedTitle==='01. Child','Review failed '+modal.status);check(modal.selected.size===1,'Eligible count differs');await capture('review');
  prop=null;await modal.load();check(modal.review.rows[0].blocked&&!modal.selected.size,'Missing proof not actionable blocked');await capture('blocked');prop=structuredClone(property);
  records.get('701').title='01. Child';prop.value.remoteTitle='01. Child';profile.folders['dir:'+local].title='01. Child';profile.folders['dir:'+local].nameProof.value.remoteTitle='01. Child';await modal.load();check(!modal.review.rows[0].selectable&&!modal.contentEl.textContent.includes(ui.t('Back up and prepare changes')),'Empty has start');await capture('empty');
  records.get('701').title=oldTitle;prop=structuredClone(property);profile.folders['dir:'+local].title=oldTitle;profile.folders['dir:'+local].nameProof.value.remoteTitle=oldTitle;await modal.load();
  accepted=false;await modal.prepare();check(!profile.folderNameOperation,'Decline prepared plan');accepted=true;await click('Back up and prepare changes');check(modal.verified&&profile.folderNameOperation,'Prepare failed '+modal.status);await capture('awaiting');
  check(lib.fixtureActions.clipboard===clipboard,'Clipboard interceptor is not stable');await click('Copy new name');check(copied==='01. Child','Clipboard contains wrong title; action status: '+modal.status);await click('Open Confluence');check(opened?.[0]==='https://example.atlassian.net/wiki/spaces/DOC/folder/701','Open wrong URL');check(writes===0,'Manual step issued metadata write');
  records.get('701').title='01. Child';await modal.load(false);check(profile.folderNameOperation.rows[0].state==='ready-to-confirm','Changed title not observed');await capture('ready');
  lose=true;release={};const start=new Promise(resolve=>started=resolve),pending=modal.load(true);await start;await capture('progress');release.resolve();release=null;await pending;check(writes===1&&profile.folderNameOperation.rows[0].state==='unknown','Unknown result lost');check(modal.status===ui.t('The connection save could not be confirmed. Verify the saved plan before changing this folder again.')&&!modal.contentEl.textContent.includes('Synthetic property response lost'),'Unknown result lacks actionable guidance');await capture('unknown');modal.close();
  // Deserialize the durable journal as a restart would, with the same profile object.
  const saved=disk.profiles[lib.publicationTarget(config)];for(const key of Object.keys(profile))delete profile[key];Object.assign(profile,structuredClone(saved));
  modal=new lib.FolderNameAlignmentModal(ui);modal.open();await capture('resume');await modal.load(false);check(profile.folderNameOperation.rows[0].receipt&&writes===1,'Reopen repeated PUT');await capture('reconciled');await click('Finish name changes');check(modal.completed&&!profile.folderNameOperation,'Finish failed '+modal.status);await capture('completed');
  check(JSON.stringify(profile.pages)===beforePages,'Comparison baselines changed');check(await app.vault.read(app.vault.getFileByPath(local+'/Draft.md'))==='Independent local draft\n','Note text changed');
  check(profile.folders['dir:'+local].nameProof.version===2,'Property proof not recorded');check(disk.profiles[lib.publicationTarget(config)].lastFolderNameOperation.completed===1,'Receipt not durable');
  return {reviewSelection:true,missingProofBlocked:true,emptyState:true,manualOnly:true,isolatedClipboardAndOpen:true,progress:true,unknownRecovery:true,oneExistingPropertyPut:true,baselineAndBytesPreserved:true};
 }finally{modal?.close();lib.fixtureActions.open=originalOpen;clipboard.writeText=originalWrite;}
};
