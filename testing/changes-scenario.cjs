module.exports = async function changesScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const source = 'Docs/🔄 Unified-' + plugin.language;
  const app = Object.create(plugin.app);
  app.metadataCache={getFirstLinkpathDest:target=>{
    if(target!=='asset.png')return null;
    const file=plugin.app.vault.getFileByPath(source+'/asset.png');
    return file?{...file,name:'asset.png',extension:'png',stat:file.stat??{size:2}}:null;
  }};
  await app.vault.createFolder(source);
  const config = {...plugin.data.settings,origin:'https://example.atlassian.net',folderId:'100',source,inbox:'Unified backups',
    allowPublish:true,connectionMode:'publisher',mermaidMode:'code',language:plugin.language};
  const records = new Map();
  for(const [id,title] of [['501','01. 📄 Local changes'],['502','02. Remote changes'],['503','03. Both changed'],['504','04. New remote']]) {
    records.set(id,{id,title,type:'page',status:'current',spaceId:'300',parentId:'100',version:{number:1},body:{storage:{value:'<p>Original '+id+'</p>'}}});
  }
  let writes=0,binaries=0,uploads=0,accept=true,remoteReads=0;
  const assets=new Map();
  const client={
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config,spaceId:'300',catalog:async()=>new Map(records),
    currentPages:async ids=>{remoteReads++;return new Map(ids.map(id=>[id,structuredClone(records.get(id))]));},
    page:async id=>{remoteReads++;return structuredClone(records.get(id));},pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,
    pageTitles:async title=>[...records.values()].filter(row=>row.title===title),attachments:async id=>structuredClone(assets.get(id)??[]),
    create:async()=>{throw new Error('Unified sync created a duplicate');},downloadAttachment:async()=>{binaries++;throw new Error('No binary download permitted');},
    upload:async(id,asset)=>{uploads++;const files=assets.get(id)??[];files.push({id:'att'+(900+uploads),title:asset.name,comment:asset.hash,fileSize:asset.data.byteLength,version:{number:1}});assets.set(id,files);},
    update:async(page,body,message)=>{writes++;const row=records.get(page.id);row.version={number:row.version.number+1,message};row.body.storage.value=body;return structuredClone(row);},
  };
  const profile={pages:{},folders:{},imports:{}};
  const save=async()=>{};
  await lib.applyWorkingFolder(app,client,profile,save,await lib.reviewWorkingFolder(app,client,profile),['501','502','503'],()=>{});
  const paths=id=>Object.entries(profile.pages).find(([,entry])=>entry.id===id)[0].slice(5);
  const file=id=>app.vault.getFileByPath(paths(id));
  await app.vault.process(file('501'),text=>text+'\nLocal edit\n');
  await app.vault.process(file('503'),text=>text+'\nLocal conflict\n');
  for(const id of ['502','503']){records.get(id).version.number++;records.get(id).body.storage.value='<p>Remote edit '+id+'</p>';}
  const uiPlugin=Object.create(plugin);
  uiPlugin.app=app;uiPlugin.data={...plugin.data,activeConnectionId:plugin.data.activeConnectionId??'default',settings:config};
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  uiPlugin.rememberSyncReviewMode=async (_mode,check)=>check();
  uiPlugin.withConnection=async task=>task({client,config,profile,save});
  uiPlugin.operation=async(_action,task)=>task({client,config,profile,save});
  let approval='';
  uiPlugin.confirm=async(_title,message)=>{approval=message;return accept;};uiPlugin.recordBackup=async()=>{};
  const panel=new lib.SyncChangesModal(uiPlugin);panel.open();
  // Hold a synthetic connection response to observe the actual busy UI without real network access.
  const regularConnection=uiPlugin.withConnection, readsBeforeWait=remoteReads;
  let releaseConnection;const waiting=new Promise(resolve=>{releaseConnection=resolve;});
  let heldRequests=0;
  uiPlugin.withConnection=async(task,control={})=>{
    const heldClient=new lib.ConfluenceCloud({...config,email:'synthetic@example.com'},'synthetic-not-a-credential',async()=>{heldRequests++;return waiting;},
      {activity:control.onActivity,check:control.check});
    await heldClient.connect();return regularConnection(task);
  };
  const pendingReview=panel.load();await new Promise(resolve=>setTimeout(resolve,0));
  check(panel.busy && panel.scanProgress && panel.contentEl.querySelector('.cfs-scan-progress'),'Review has no live progress panel: '+panel.status);
  check(!panel.contentEl.querySelector('.cfs-scan-progress progress').hasAttribute('value'),'Unknown review total has a fabricated percentage');
  panel.scanProgress.started-=32000;panel.scanProgress.advanced-=32000;panel.scanProgress.pendingSince-=32000;panel.render();
  check(panel.contentEl.textContent.includes(plugin.t('Waiting for a server response')) && panel.contentEl.textContent.includes(plugin.t('No server response yet')),'A held request pretends that server progress was received');
  check(panel.scanElements.timing.textContent.includes(plugin.t('Elapsed {time} · Read responses {count}',{time:'0:32',count:0})),'GET-only counter does not identify read responses');
  await options.onProgress?.(panel.contentEl);
  const cancel=[...panel.contentEl.querySelectorAll('button')].find(button=>button.textContent===plugin.t('Cancel'));
  check(cancel,'Busy review has no cancel button');cancel.click();
  check(panel.contentEl.textContent.includes(plugin.t('Stopping reads; waiting for any active write…')),'Cancellation acknowledgement missing');
  let stopTimer;try{await Promise.race([pendingReview,new Promise((_,reject)=>{stopTimer=setTimeout(()=>reject(Error('Read cancellation did not stop promptly')),1500);})]);}finally{clearTimeout(stopTimer);}
  check(heldRequests===1,'Cancelled read scheduled another request');releaseConnection({status:200,json:{cloudId:'12345678-1234-1234-1234-123456789abc'}});await new Promise(resolve=>setTimeout(resolve,0));uiPlugin.withConnection=regularConnection;
  check(!panel.busy && !panel.scanProgress && panel.scanTimer===undefined && !panel.contentEl.querySelector('.cfs-scan-progress') && remoteReads===readsBeforeWait,'Cancelled connection leaked a timer or continued document reads');
  {
    const current=client.currentPages;
    client.currentPages=async ids=>current(ids.filter(id=>id!=='504'));
    try {await panel.load(true);} finally {client.currentPages=current;}
    check(panel.review?.rows.some(row=>row.id==='504' && row.blocker==='unavailable'),'Missing unavailable page');
    panel.selected.add('page:502');panel.showGroup('Unavailable');
    const retry=[...panel.inspector.querySelectorAll('button')].find(b=>b.textContent===plugin.t('Recheck access'));
    check(retry,'Missing access check button');
    retry.click();
    for(let i=0;i<1000 && panel.busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
    check(!panel.busy && panel.review && !approval && !writes && panel.group==='Incoming' &&
      panel.inspectedKey==='page:504' && panel.selected.size===1 && panel.selected.has('page:502'),
      'Access recheck lost its focus or existing selection: '+panel.status+' '+panel.group+' '+panel.inspectedKey);
    panel.initialGroupChosen=panel.userGroupChosen=false;panel.group='All';
  }
  await panel.load(false);
  check(panel.review?.rows.length===4,'Unified review did not merge page IDs into four rows: '+panel.status);
  check(panel.review.rows.filter(row=>row.group==='Incoming').length===2 && panel.review.rows.some(row=>row.group==='Outgoing') && panel.review.rows.some(row=>row.group==='Conflict'),'Mixed directions were misclassified');
  await options.onLoaded?.(panel.contentEl);
  // Exercise the actual inspector using temporary display strings. Restore
  // the original row before continuing the selected-transfer round trip.
  {
    const row=panel.review.rows.find(item=>item.id==='502');
    const incoming=row.incoming, profiles=uiPlugin.data.profiles, oldKey=panel.inspectedKey;
    const reads=remoteReads, selected=panel.selected.size;
    const url=id=>'https://example.atlassian.net/wiki/pages/viewpage.action?pageId='+id;
    const ref=(name,target)=>'['+name+'](<'+target+'>)';
    const ko=plugin.language==='ko', name=ko?'서비스 개요':'Overview', label=ko?'운영 가이드':'Operations';
    const target='./'+paths('501').split('/').pop();
    const intro=ref(name,target), published=ref(name,url('501'));
    const original=[intro,ref(label,target),intro+(ko?'를 매일 확인합니다.':' every day.'),ref(label,target)].join('\n');
    const remote=[published,ref(label,url('501')),published+(ko?'를 매주 확인합니다.':' every week.'),ref(label,url('503'))].join('\n');
    const key=JSON.stringify([new URL(config.folderUrl).origin,'100',source]);
    uiPlugin.data.profiles={[key]:profile};
    try {
      row.incoming={...incoming,original,remote};
      panel.inspectedKey=row.key;panel.renderRows();
      const view=panel.inspector, fold=view.querySelector('.cfs-folded-diff');
      check(fold && !fold.open && !view.textContent.includes('viewpage.action') &&
        fold.textContent.includes(plugin.t('{count} links use different addresses for the same pages',{count:2})),
        'Saved link owners did not fold in the inspector');
      check(view.querySelector('.cfs-link-delta')?.textContent.includes(plugin.t('Link destination changed')) &&
        view.querySelector('.cfs-diff-word-added')?.textContent.includes(ko?'매주':'week'),'Body or link edit disappeared');
      await options.onLinks?.();
      const tabs=view.querySelectorAll('.cfs-version-tabs button');
      for (const [index,word] of [[1,ko?'매일':'day'],[2,ko?'매주':'week']]) {
        tabs[index].click();
        const preview=view.querySelector('.cfs-resolution-preview');
        check(!preview.hidden && preview.textContent.includes(word) && !writes,'Version reader mixed snapshots');
      }
      tabs[0].click();
      fold.open=true;fold.dispatchEvent(new Event('toggle'));
      check(fold.textContent.includes(url('501')),'Folded source missing');
      const buttons=view.querySelectorAll('.cfs-reading-modes button');
      buttons[1].click();
      check(view.textContent.includes(url('503')) && !view.querySelector('.cfs-folded-diff'),'Source comparison unavailable');
      buttons[0].click();
      check(!view.textContent.includes('viewpage.action') && row.incoming.remote===remote && row.incoming.original===original &&
        panel.selected.size===selected && remoteReads===reads,'Switching comparison changed data or issued a remote read');
      const headers=ko?'| 문서 | 담당 | 상태 | 간격 | 재시도 | 비고 |':'| Document | Owner | Status | Interval | Retries | Notes |';
      const table=headers+'\n| --- | --- | --- | --- | --- | --- |\n';
      const old=table+(ko?'| 작업 목록 | 운영팀 | 사용 | 30분 | 2 | 정기 |':'| Jobs | Ops | On | 30 min | 2 | Daily |');
      row.incoming={...incoming,original:old,remote:old.replace('30','15').replace(' 2 ',' 4 ')};
      panel.renderRows();
      const fields=view.querySelector('.cfs-table-fields'), details=view.querySelector('.cfs-table-change details');
      check(fields?.querySelectorAll('tbody tr').length===2 && fields.textContent.includes(ko?'재시도':'Retries') &&
        !fields.textContent.includes(ko?'운영팀':'Ops') && !details?.open,'Wide table did not isolate changed columns');
      check(view.querySelector('.cfs-table-key').textContent.includes(plugin.t('Line {number}',{number:3})) &&
        view.querySelector('.cfs-table-key').textContent.indexOf('→')===-1,'Identical line numbers repeated');
      await options.onTable?.();
      details.open=true;details.dispatchEvent(new Event('toggle'));
      check(details.querySelectorAll('td').length===12 && details.textContent.includes(ko?'담당':'Owner'),'Expanded table lost headers or cells');
      check(fields.querySelector('thead th:nth-child(2)').textContent===plugin.t('PC note') &&
        fields.querySelector('td.cfs-diff-added').textContent.includes('15'),'Import comparison reversed the reviewed values');
      const tableInputs=row.incoming;
      const docText=ko?'## 점검 일정\n\n- **담당** 운영팀\n\n> 매주 월요일에 확인합니다.':'## Review schedule\n\n- **Owner** Operations\n\n> Check every Monday.';
      row.incoming={...incoming,original:docText,remote:docText.replace('점검','배포').replace('운영팀','개발팀').replace('월요일','수요일')
        .replace('Review','Release').replace('Operations','Development').replace('Monday','Wednesday')};
      panel.comparisonMode=undefined;panel.renderRows();
      const mode=label=>[...view.querySelectorAll('.cfs-reading-modes button')].find(button=>button.textContent===plugin.t(label));
      check(view.querySelector('.cfs-doc-heading') && view.querySelector('.cfs-doc-bullet') &&
        view.querySelector('.cfs-doc-quote') && view.querySelector('.cfs-diff-text strong'),'Structured document view missing');
      await options.onDocument?.();
      mode('Compare source').click();
      check(view.textContent.includes('## ') && view.textContent.includes('**') && !view.querySelector('.cfs-doc-heading'),'Source view lost syntax');
      panel.renderRows();
      check(mode('Compare source').getAttribute('aria-pressed')==='true','Comparison mode was lost');
      mode('Content view').click();
      row.incoming=tableInputs;
      const upload=panel.review.rows.find(item=>item.id==='501'), prior=upload.incoming;
      try {
        panel.inspectedKey=upload.key;
        upload.incoming={...prior,original:row.incoming.original,remote:row.incoming.remote};
        panel.renderRows();
        const reversed=view.querySelector('.cfs-table-fields');
        check(reversed.querySelector('thead th:nth-child(2)').textContent===plugin.t('Current Confluence') &&
          reversed.querySelector('thead th:last-child').textContent===plugin.t('PC note to upload') &&
          reversed.querySelector('td.cfs-diff-removed').textContent.includes('15') &&
          reversed.querySelector('td.cfs-diff-added').textContent.includes('30'),'Upload table points in the wrong direction');
        upload.incoming={...prior,original,remote};
        panel.renderRows();
        check(view.querySelector('.cfs-link-delta .cfs-diff-added').textContent.includes('Local changes') &&
          view.querySelector('.cfs-link-delta .cfs-diff-removed').textContent.includes('Both changed') &&
          view.querySelector('.cfs-diff-word-added').textContent.includes(ko?'매일':'day'),'Upload link or text direction changed');
        view.querySelectorAll('.cfs-reading-modes button')[1].click();
        check(view.querySelector('.cfs-diff-removed .cfs-diff-text').textContent.includes(url('501')) &&
          view.querySelector('.cfs-diff-added .cfs-diff-text').textContent.includes(target),'Upload source comparison reversed');
        upload.incoming={...prior,original:'First line',remote:''};
        panel.renderRows();
        check(!view.querySelector('.cfs-diff-removed') && view.querySelector('.cfs-diff-added')?.textContent.includes('First line'),
          'First upload showed a phantom deletion');
      } finally { upload.incoming=prior; }
      check(panel.selected.size===selected && remoteReads===reads,'Reading the table changed selection or issued a request');
    } finally {
      row.incoming=incoming;uiPlugin.data.profiles=profiles;panel.inspectedKey=oldKey;panel.renderRows();
    }
  }
  config.allowPublish=false;config.connectionMode='read-only';panel.render();
  check(!panel.contentEl.querySelector('.cfs-upload-gate'),'Manual permission banner remains');
  check(panel.contentEl.querySelector('.cfs-advanced-entry button'),'Recovery tools disappeared');
  check(panel.contentEl.querySelector('.cfs-advanced-entry').open===false,'Healthy recovery tools are expanded by default');
  const hostSelection=panel.selection;
  const toggle=panel.contentEl.querySelector('[data-direction=Outgoing] input[type=checkbox], [data-direction=Outgoing] .checkbox-container');
  check(toggle,'Outgoing selection control missing');toggle.click();
  check(panel.selected.has('page:501') && panel.selection===hostSelection,'Unified selection overwrote host selection');
  panel.selected.add('page:504');
  const direction=panel.contentEl.querySelector('[role=tab][data-group=Outgoing]');
  check(direction && direction.textContent.includes('1'),'Directional tab/count missing');
  const kind=panel.kindSelect;
  kind.value='Added';kind.dispatchEvent(new Event('change',{bubbles:true}));
  check(panel.reviewPage.rows.length===1 && panel.reviewPage.rows[0].id==='504' && panel.selected.size===2,'Kind filter changed the selection or showed unrelated rows');
  panel.clearPathButton.click();
  const divider=panel.contentEl.querySelector('.cfs-review-divider');
  divider.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  check(panel.listWidth===41,'Divider keyboard resize failed');
  direction.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,bubbles:true,cancelable:true}));
  check(panel.group==='Both' && panel.inspectedKey==='page:503','Conflict shortcut did not isolate the conflicting page');
  {
    const before=await app.vault.read(file('503')), prior=client.page, open=lib.ConflictModal.prototype.onOpen;
    let editor;
    try {
      client.page=async(id,version)=>version===1 && id==='503'?
        {...records.get(id),version:{number:1},body:{storage:{value:'<p>Original 503</p>'}}}:prior(id);
      lib.ConflictModal.prototype.onOpen=function(){editor=this;return open.call(this);};
      const pick=async label=>{
        editor=null;
        const button=[...panel.inspector.querySelectorAll('button')].find(b=>b.textContent===plugin.t(label));
        check(button,'No resolution action '+label);
        button.click();
        for(let i=0;i<300 && panel.busy;i++) await new Promise(resolve=>setTimeout(resolve,10));
        check(editor?.opened,'Cannot review a two-sided edit: '+panel.inspector.querySelector('.cfs-resolution-options')?.textContent);
      };
      await pick('Compare and merge');
      check(editor.saveButton.buttonEl.disabled && editor.pendingChoices()>0,'An untouched draft implied a PC choice');
      check(!editor.editor.value.includes('confluence-sync-import:') && !editor.contentEl.textContent.includes('confluence-sync-import:'),'Internal ticket in comparison');
      options.onResolution?.(editor.contentEl);
      check(editor.nextPending && !editor.nextPending.hidden,'Cannot locate the next undecided section');
      editor.nextPending.click();
      for (const b of editor.contentEl.querySelectorAll('[data-merge-side=remote]')) b.click();
      check(editor.nextPending.hidden,'Unresolved section remains after choosing all');
      check(editor.text===editor.review.remote && !editor.saveButton.buttonEl.disabled,'Section picks did not unlock the chosen result');
      editor.close();
      await pick('Compare and merge');editor.chooseWhole('local');
      check(editor.text===before && !editor.saveButton.buttonEl.disabled && editor.reviewUploadButton,'Cannot keep the PC version');
      editor.editor.value+='Manual edit';editor.editor.dispatchEvent(new Event('input',{bubbles:true}));
      check(editor.text===before+'Manual edit','Manual edit dropped the local ticket');
      editor.close();
      await pick('Compare and merge');editor.chooseWhole('remote');
      check(editor.text===editor.review.remote && editor.reviewUploadButton.buttonEl.disabled,'Remote choice needs no upload');
      accept=false;await editor.apply();accept=true;
      check(editor.opened && panel.opened && panel.selected.size===2 && !writes && await app.vault.read(file('503'))===before,'Declining changed the selection or a document');
    } finally { editor?.close();client.page=prior;lib.ConflictModal.prototype.onOpen=open; }
  }
  direction.click();
  check(direction.getAttribute('aria-selected')==='true' && direction.tabIndex===0,'Selected tab state missing');
  direction.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  check(panel.group==='Both' && panel.visibleRows().length===1 && panel.visibleRows()[0].incoming?.blocker==='both-changed','Keyboard direction navigation failed');
  direction.click();
  check(panel.rowsEl.querySelectorAll('.cfs-sync-row').length===1 && panel.selectionEl.textContent.includes('1'),'Hidden selection or filter count missing');
  const search=panel.contentEl.querySelector('[aria-label="'+plugin.t('Search documents')+'"]');
  const beforeSearch=remoteReads;
  const query=value=>{search.value=value;search.dispatchEvent(new Event('input',{bubbles:true}));};
  query(config.origin+'/wiki/pages/viewpage.action?pageId=502');
  check(!panel.reviewPage.rows.length && panel.tabButtons.get('Incoming').querySelector('.cfs-tab-count').textContent==='1' &&
    panel.tabButtons.get('Outgoing').querySelector('.cfs-tab-count').textContent==='0','URL search did not update tab counts');
  panel.rowsEl.querySelector('.cfs-other-results').click();
  check(panel.group==='All' && panel.reviewPage.rows[0].id==='502','Other-group result did not preserve search');
  panel.clearPathButton.click();
  check(!panel.query && !search.value && panel.reviewPage.rows.length>1,'Clear search did not restore the list');
  direction.click();
  query('📄');
  panel.reviewSelectionButton.click();
  check(panel.group==='Selected' && panel.selected.size===2 && !panel.query && panel.reviewPage.rows.length===2 &&
    remoteReads===beforeSearch,'Selected did not reveal all selections locally');
  direction.click();
  search.value='📄';search.dispatchEvent(new Event('input',{bubbles:true}));
  check(panel.visibleRows().length===1,'Emoji search failed');
  const added=panel.inspector.querySelector('.cfs-diff-added');
  check(added?.textContent.includes('Local edit') && added.getAttribute('aria-label').includes(plugin.t('PC note to upload')) &&
    !panel.inspector.querySelector('.cfs-diff-toolbar'),'A local upload appeared as a deletion or had redundant navigation');
  await options.onFooter?.(panel.contentEl);
  query('no matching item');
  accept=false;await panel.applyDirection('Outgoing');check(writes===0 && panel.review && panel.selected.size===2,'Declining confirmation changed documents or dropped the review');
  check(approval.includes(plugin.t('Includes {count} selections outside this page.',{count:1})) &&
    approval.includes(plugin.t('{count} selections for other actions are excluded. Only unchanged import or upload selections can be restored.',{count:1})),
    'Confirmation omitted selections outside search or counted a different direction');
  panel.searchInput.setValue('');panel.query='';panel.renderRows();
  accept=true;await app.vault.process(file('501'),text=>text+'\nLate local edit\n');
  await panel.applyDirection('Outgoing');
  check(writes===0 && !panel.review && panel.selected.size===0,'Stale outgoing review wrote or retained old selections');
  panel.group='All';panel.query='';await panel.load();
  panel.selected.add('page:501');panel.selected.add('page:502');
  panel.inspectedKey='page:504';panel.renderRows();
  const appliedReview=panel.review;
  const local=await app.vault.read(file('501')),other=await app.vault.read(file('502'));
  const single=async()=>{
    const button=panel.inspector.querySelector('.cfs-import-one');
    check(button && !button.disabled,'Missing single import action');
    button.click();
    for(let i=0;i<1000 && panel.busy;i++) await new Promise(resolve=>setTimeout(resolve,10));
    check(!panel.busy,'Single import did not finish');
  };
  accept=false;await single();
  check(panel.review===appliedReview && panel.selected.size===2 && !app.vault.getFileByPath(source+'/04. New remote.md'),'Declined single import changed review');
  accept=true;await single();
  check(panel.selected.size===2 && panel.selected.has('page:502') && other===await app.vault.read(file('502')),
    'Single import changed other import or lost selection '+panel.status);
  panel.selected.delete('page:502');
  check(writes===0 && profile.pages['file:'+source+'/04. New remote.md'] && await app.vault.read(file('501'))===local,'Incoming action applied the opposite direction');
  check(panel.review && panel.review!==appliedReview && panel.selected.size===1 && panel.selected.has('page:501') &&
    panel.group==='Selected' && panel.review.rows.find(row=>row.id==='504')?.group==='Unchanged',
    'Refresh lost verified upload or reused completed import '+panel.status);
  panel.selected.add('page:502');
  const connected=uiPlugin.withConnection;
  uiPlugin.withConnection=async()=>{throw new Error('Synthetic post-transfer read failure');};
  await panel.applyDirection('Outgoing');
  uiPlugin.withConnection=connected;
  check(!panel.review && !panel.selected.size && panel.status.includes(plugin.t('Processed {count} upload selections',{count:1})) &&
    panel.status.includes(plugin.t('Refresh incomplete. Check remaining changes before retrying.')),
    'A refresh failure lost the completed transfer or left an actionable stale selection');
  const retryCheck=[...panel.contentEl.querySelectorAll('button')].find(b=>b.textContent===plugin.t('Retry selection check'));
  check(retryCheck && panel.retrySelection && !panel.selected.size,'Missing read-only retry after a completed upload');
  retryCheck.click();
  for(let i=0;i<1000 && panel.busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
  check(panel.review && panel.selected.size===1 && panel.selected.has('page:502') && !panel.retrySelection &&
    await app.vault.read(file('502'))===other,'Retry did not restore only the remaining import: '+panel.status);
  check(writes===1 && records.get('501').body.storage.value.includes('Late local edit'),'Unified outgoing did not use the existing same-ID writer');
  await app.vault.createBinary(source+'/asset.png',new Uint8Array([1,2]).buffer);
  await app.vault.process(file('501'),text=>text+'\n![[asset.png]]\n');
  await panel.load();panel.selected.add('page:501');await panel.applyDirection('Outgoing');
  check(writes===2 && uploads===1,'Attachment fixture publication failed: '+panel.status);
  records.get('501').version.number++;records.get('501').body.storage.value='<p>Remote attachment review</p>';
  const beforeAttachment=await lib.prepareSyncChanges(app,client,profile);
  check(beforeAttachment.rows.find(row=>row.id==='501').group==='Incoming','Unchanged attachment baseline blocked a remote-only edit');
  const asset=app.vault.getFileByPath(source+'/asset.png');
  if(app.vault.modifyBinary)await app.vault.modifyBinary(asset,new Uint8Array([3,4]).buffer);
  else await app.vault.process(asset,()=>new Uint8Array([3,4]).buffer);
  const afterAttachment=await lib.prepareSyncChanges(app,client,profile);
  check(afterAttachment.rows.find(row=>row.id==='501').group==='Conflict','Binary-only local change was not classified as a conflict');
  let rejected=false;const sourceBefore=await app.vault.read(file('501'));
  try{await lib.applySyncChanges(app,client,profile,save,beforeAttachment,'Incoming',['page:501'],()=>{});}catch{rejected=true;}
  check(rejected && await app.vault.read(file('501'))===sourceBefore && writes===2,'Late binary change allowed an incoming overwrite');
  // Cancel after the first actual PUT: keep its journal, discard both selections, and resume without another PUT.
  await panel.load();panel.selected.add('page:502');await panel.applyDirection('Incoming');
  await app.vault.process(file('502'),text=>text+'\nNext local edit\n');
  await app.vault.process(file('504'),text=>text+'\nUnselected-after-cancel edit\n');
  await panel.load();panel.selected.add('page:502');panel.selected.add('page:504');
  const baseUpdate=client.update;
  client.update=async(...args)=>{const result=await baseUpdate(...args);panel.cancelled=true;return result;};
  await panel.applyDirection('Outgoing');client.update=baseUpdate;
  check(writes===3 && profile.pages['file:'+paths('502')].pending && records.get('504').version.number===1 && !panel.review && !panel.selected.size,
    'Partial cancellation lost the journal or continued the other selection');
  await panel.load();
  check(panel.review.rows.find(row=>row.id==='502').group==='Outgoing','Interrupted publication cannot resume in unified review');
  panel.selected.add('page:502');await panel.applyDirection('Outgoing');
  check(writes===3 && !profile.pages['file:'+paths('502')].pending,'Resuming a confirmed PUT sent a duplicate update');
  config.allowPublish=false;await panel.load();
  const blocked=panel.review.rows.find(row=>row.id==='504');
  check(blocked.group==='Outgoing' && panel.eligible(blocked),'Deprecated permission flag blocked outgoing selection');
  accept=false;panel.selected.add(blocked.key);await panel.applyDirection('Outgoing');
  check(writes===3,'Cancelled final confirmation wrote a page');accept=true;
  {
    const open=lib.ConflictModal.prototype.onOpen, prior=client.page;
    let editor;
    try {
      client.page=async(id,version)=>version===1 && id==='503'?
        {...records.get(id),version:{number:1},body:{storage:{value:'<p>Original 503</p>'}}}:prior(id);
      lib.ConflictModal.prototype.onOpen=function(){editor=this;return open.call(this);};
      panel.query=panel.kindFilter='';panel.restoreInspection='page:503';panel.showGroup('Both');
      const pick=[...panel.inspector.querySelectorAll('button')].find(b=>b.textContent===plugin.t('Compare and merge'));
      check(pick,'Remote resolution unavailable');
      pick.click();
      for(let i=0;i<300 && panel.busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
      check(editor?.opened,'Second comparison failed');
      const snapshot=editor.review, live=records.get('503'), before=await app.vault.read(file('503'));
      editor.editor.value='My draft during concurrent editing';
      editor.editor.dispatchEvent(new Event('input',{bubbles:true}));
      await editor.refreshComparison();
      check(editor.review===snapshot && editor.text.includes('My draft'),'Unchanged version reset the draft');
      live.version.number++;
      live.version.createdAt='2026-05-02T03:04:05Z';
      live.body.storage.value='<p>Latest teammate text</p>';
      await editor.apply();
      check(editor.opened && editor.outdated && editor.saveButton.buttonEl.disabled && editor.text.includes('My draft') &&
        await app.vault.read(file('503'))===before && writes===3,'Late publication lost a draft or wrote a file');
      editor.refreshButton.click();
      for(let i=0;i<500 && editor.busy;i++) await new Promise(resolve=>setTimeout(resolve,10));
      check(!editor.busy && editor.review.version===live.version.number && editor.review.updatedAt &&
        editor.pendingChoices() && editor.saveButton.buttonEl.disabled && !editor.outdated,
        'Old choice carried to a newer version '+editor.status);
      const history=editor.contentEl.querySelector('.cfs-last-comparison');
      history.open=true;history.dispatchEvent(new Event('toggle'));
      check(history.textContent.includes('Latest') && history.textContent.includes('Remote'),'Missing delta since opening');
      history.querySelectorAll('.cfs-version-tabs button')[1].click();
      const reference=history.querySelector('textarea');
      check(reference.readOnly && reference.value.includes('My draft') && !reference.value.includes('confluence-sync-import:'),
        'Cannot recover earlier manual text');
      editor.close();
      const retry=[...panel.inspector.querySelectorAll('button')].find(b=>b.textContent===plugin.t('Upload my PC version'));
      retry.click();
      for(let i=0;i<500 && panel.busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
      const latest=[...panel.inspector.querySelectorAll('button')].find(b=>b.textContent===plugin.t('Compare latest version'));
      check(latest && !editor.opened,'Stale list accepted an obsolete whole-note action');
      latest.click();
      for(let i=0;i<500 && panel.busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
      check(editor.opened && editor.pendingChoices() && editor.review.version===live.version.number &&
        editor.lastComparison?.draft.text.includes('My draft') && await app.vault.read(file('503'))===before,
        'Fresh comparison lost the prior reference or did not require a new decision');
      editor.chooseWhole('remote');
      await editor.apply();
      for(let i=0;i<500 && panel.busy;i++) await new Promise(resolve=>setTimeout(resolve,10));
      check(!editor.opened && panel.opened && !panel.busy && panel.selected.has('page:504') &&
        panel.review?.rows.find(row=>row.id==='503')?.group==='Unchanged' && writes===3 &&
        await app.vault.read(file('503'))===editor.review.remote,'Recheck lost the other selections or left an outdated conflict: '+(editor.status||panel.status));
    } finally {editor?.close();client.page=prior;lib.ConflictModal.prototype.onOpen=open;}
  }
  // Two linked notes changed on both sides. Exercise navigation, preview,
  // undo, dismissal, one final list refresh, and selected-only restoration.
  {
    const previousPage=client.page, previousOpen=lib.ConflictModal.prototype.onOpen;
    const previousBatch=lib.ResolutionBatchModal.prototype.onOpen,oldLoad=panel.load;
    const receipts=[],history=new Map();
    let editor,batch,loads=0;
    const button=(host,label)=>[...host.querySelectorAll('button')].find(node=>node.textContent===plugin.t(label));
    const idle=async()=>{
      for(let i=0;i<600 && (panel.busy || editor?.busy || batch?.busy);i++) await new Promise(r=>setTimeout(r,10));
      check(!panel.busy && !editor?.busy && !batch?.busy,'Resolution did not settle');
    };
    const setup=async suffix=>{
      for(const id of ['503','504']) {
        const row=records.get(id);
        history.set(id,structuredClone(row));
        await app.vault.process(file(id),text=>text+'\nMy edit '+suffix+'\n');
        row.version.number++;row.body.storage.value='<p>Server '+suffix+' '+id+'</p>';
      }
      await panel.load(true);
      panel.showGroup('Both');
      check(panel.visibleRows().length===2,'Expected two conflicting notes: '+panel.status);
    };
    try {
      lib.ConflictModal.prototype.onOpen=function(){editor=this;return previousOpen.call(this);};
      lib.ResolutionBatchModal.prototype.onOpen=function(){batch=this;return previousBatch.call(this);};
      client.page=async(id,version)=>version && history.has(id)?structuredClone(history.get(id)):previousPage(id,version);
      uiPlugin.data.profiles={[lib.publicationTarget(config)]:profile};
      uiPlugin.data.backups=receipts;
      uiPlugin.recordBackup=async r=>receipts.push(r);
      await setup('queue');
      panel.load=async function(...args){loads++;return oldLoad.apply(this,args);};
      button(panel.inspector,'Compare and merge').click();await idle();
      check(editor?.flow?.next && editor.flow.index===0,'Missing queue navigation: '+panel.inspector.textContent);
      const first=editor.review.id;
      for (const [code,side] of [['Digit2','remote'],['Digit1','local']]) {
        editor.contentEl.dispatchEvent(new KeyboardEvent('keydown',{altKey:true,code,bubbles:true}));
        check(editor.mergeChoices.get(0)===side && !receipts.length,'Shortcut did not choose a section safely');
      }
      const draft='## Local merge\n\n**bold** ![alt](https://example.invalid/a.png) <script>blocked</script>';
      editor.editor.value=draft;editor.editor.dispatchEvent(new Event('input',{bubbles:true}));
      editor.preview.parentElement.open=true;
      editor.preview.parentElement.dispatchEvent(new Event('toggle'));
      check(editor.preview.querySelector('h2') && editor.preview.querySelector('strong') &&
        !editor.preview.querySelector('img,script,iframe,a'),'Unsafe or unformatted preview');
      editor.chooseWhole('remote');editor.undoDraft.click();
      check(editor.editor.value===draft,'Lost manual edits on filling with another version');
      button(editor.contentEl,'Skip for now').click();await idle();
      check(editor.review.id!==first && editor.flow.previous,'Skip did not go to the next note');
      editor.contentEl.dispatchEvent(new KeyboardEvent('keydown',{altKey:true,key:'ArrowUp',bubbles:true}));
      await idle();
      check(editor.review.id===first,'Keyboard previous note failed');
      button(editor.contentEl,'Resume unsaved draft').click();
      check(editor.editor.value===draft && !receipts.length,'Draft did not survive switching notes');
      editor.chooseWhole('remote');editor.nextSave.buttonEl.click();await idle();
      check(editor.opened && editor.review.id!==first && !loads && receipts.length===1,'Save and next rescanned the whole folder or lost the queue: '+editor.status);
      editor.chooseWhole('remote');await editor.apply();await idle();
      check(loads===1 && receipts.length===2 && writes===3 && !panel.review.rows.some(r=>r.incoming?.blocker==='both-changed'),
        'Expected a single final recheck for two saves');
      await setup('batch');
      button(panel.inspector,'Restore several from Confluence').click();
      const stale=batch.items[1].id;
      batch.contentEl.querySelectorAll('input[type=checkbox]')[1].click();
      records.get(stale).version.number++;
      batch.contentEl.querySelector('.mod-cta').click();await idle();
      check(!batch.opened && panel.inspectedKey==='page:'+stale && receipts.length===2 &&
        (await app.vault.read(file(stale))).includes('My edit batch'),'Stale restore lost its place or wrote content: '+panel.status);
      button(panel.inspector,'Restore several from Confluence').click();
      const inputs=batch.contentEl.querySelectorAll('input[type=checkbox]');
      check(inputs.length===2 && ![...inputs].some(node=>node.checked),'Unexpected batch selection');
      const selected=batch.items[0].id,other=batch.items[1].id,original=await app.vault.read(file(other));
      const search=batch.contentEl.querySelector('input[type=search]');
      const find=value=>{search.value=value;search.dispatchEvent(new Event('input',{bubbles:true}));};
      const visible=i=>!inputs[i].parentElement.hidden;
      find(paths(selected).toUpperCase().replaceAll('/','\\'));
      check(visible(0) && !visible(1),'Windows-style search did not isolate the selected note');
      batch.contentEl.querySelector('.cfs-restore-filters + div + div button').click();
      find(other);
      check(!visible(0) && visible(1) && inputs[0].checked && !inputs[1].checked,'Filtering lost or expanded the selection');
      batch.contentEl.querySelector('.mod-cta').click();await idle();
      check(batch.opened && visible(0) && !visible(1) && !search.value && receipts.length===2,
        'Hidden notes were not shown for review before writing');
      accept=false;batch.contentEl.querySelector('.mod-cta').click();await idle();
      check(receipts.length===2 && batch.opened,'Cancelled restore wrote content');
      accept=true;batch.contentEl.querySelector('.mod-cta').click();await idle();
      check(!batch.opened && receipts.length===3 && writes===3 &&
        (await app.vault.read(file(selected))).includes('Server batch') && await app.vault.read(file(other))===original,
        'Selected-only restore failed: '+panel.status);
      const undo=panel.contentEl.querySelector('.cfs-resolution-undo button');
      check(undo?.textContent===paths(selected),'Undo did not identify the exact selected note');
      const oldHistory=lib.HistoryModal.prototype.onOpen;
      let restore;
      try {
        lib.HistoryModal.prototype.onOpen=function(){restore=this;return oldHistory.call(this);};
        uiPlugin.exclusive=async task=>task();
        uiPlugin.recordOperation=async (_action,task)=>task();
        undo.click();
        for(let i=0;i<500 && restore?.busy;i++) await new Promise(resolve=>setTimeout(resolve,10));
        check(restore?.opened && !restore.busy && receipts.length===4 && !panel.review &&
          (await app.vault.read(file(selected))).includes('My edit batch') && await app.vault.read(file(other))===original &&
          writes===3,'Undo failed to restore the pre-batch note: '+restore?.status);
      } finally {
        restore?.close();lib.HistoryModal.prototype.onOpen=oldHistory;
      }
      await panel.load(true);
      const pending=panel.review.rows.filter(row=>['503','504'].includes(row.id));
      config.downloadOnly=true;
      try {
        uiPlugin.downloadReport=lib.downloadReport(uiPlugin,{pending,counts:{created:0,updated:0,folders:0,matched:0},locations:0,failed:0,elapsed:1},client);
        panel.render();
        const restoreAll=button(panel.contentEl,'Restore several from Confluence');
        check(restoreAll,'No combined restore for download-only local and two-sided edits');
        restoreAll.click();
        const category=batch.contentEl.querySelector('select');
        category.value='Kept';category.dispatchEvent(new Event('change'));
        check(batch.contentEl.querySelectorAll('label:not([hidden])').length===1,'Download-only category filter failed');
        category.value='all';category.dispatchEvent(new Event('change'));
        button(batch.contentEl,'Select all listed notes').click();
        batch.contentEl.querySelector('.mod-cta').click();await idle();
        check(!batch.opened && !panel.downloadRemaining.length && receipts.length===6 && writes===3 &&
          (await app.vault.read(file(other))).includes('Server batch'),'Download-only restore failed: '+panel.status);
      } finally {delete config.downloadOnly;uiPlugin.downloadReport=null;}
      // The quick buttons should walk the same filtered list without a fresh
      // folder comparison between two decisions. The last one checks it once.
      await setup('quick');
      const quickQuery='path:'+source;
      panel.searchInput.setValue(quickQuery);panel.query=quickQuery;panel.renderRows();
      const picks=panel.rowsEl.querySelectorAll('.cfs-sync-row[data-direction=Both] input[type=checkbox]');
      check(picks.length===2,'Missing conflict checkboxes');
      picks[0].click();
      check(!panel.selected.size,'Conflict selection leaked into upload choices');
      button(panel.rowsEl.querySelector('.cfs-conflict-select'),'Take Confluence version').click();
      check(batch.items.length===1 && batch.contentEl.querySelector('input[type=checkbox]').checked,'Wrong conflict selection');
      batch.close();
      const start=loads, before=receipts.length;
      const key=panel.inspectedKey;
      button(panel.inspector,'Take Confluence version').click();await idle();
      check(loads===start && panel.query===quickQuery && panel.visibleRows().length===1 &&
        panel.inspectedKey!==key && panel.contentEl.querySelector('.cfs-resolution-progress') &&
        receipts.length===before+1,'Quick download lost queue or reloaded early: '+panel.status);
      button(panel.inspector,'Take Confluence version').click();await idle();
      check(loads===start+1 && panel.resolutionReceipts.items.length===2 &&
        !panel.review.rows.some(r=>r.incoming?.blocker==='both-changed'),'Quick download missed final recheck or undo');
      panel.query='';
      const savedConnections=uiPlugin.data.connections;
      const active=uiPlugin.data.activeConnectionId;
      uiPlugin.data.connections={...savedConnections,[active]:{...savedConnections?.[active],settings:lib.connectionSettings(config),pcBackupMode:'manual'}};
      try {
        config.allowPublish=true;
        const old=await app.vault.read(file('503'));
        await app.vault.process(file('503'),text=>text+'\nDiscard this PC edit\n');
        await panel.load(false);
        panel.selected.add('page:503');
        panel.restoreInspection='page:503';panel.showGroup('Outgoing');
        check(panel.inspector,'No inspector after edit: '+panel.status+' '+panel.contentEl.textContent.slice(-180));
        const revert=button(panel.inspector,'Revert to Confluence version');
        check(revert,'No text rollback from Outgoing: '+panel.inspector.textContent.slice(0,220));
        const count=receipts.length;
        const previousConfirm=uiPlugin.confirm;
        let checkedOptions=false;
        uiPlugin.confirm=async (_title,_message,initial,renderOptions)=>{
          const host=document.createElement('div'),buttonEl=document.createElement('button');
          panel.contentEl.appendChild(host);
          renderOptions(host,{buttonEl,setButtonText(value){buttonEl.textContent=value;}});
          const toggle=host.querySelector('.checkbox-container, input[type=checkbox]');
          const noCopy=plugin.t('Replace without backup ({count})',{count:1});
          check(toggle && initial===noCopy && buttonEl.textContent===noCopy && buttonEl.classList.contains('mod-warning'),
            'Manual download did not warn about losing the PC version');
          toggle.click();
          check(buttonEl.textContent===plugin.t('Back up and download') && !buttonEl.classList.contains('mod-warning'),
            'Could not opt back into a restore copy');
          toggle.click();
          host.remove();
          checkedOptions=buttonEl.textContent===noCopy;
          return checkedOptions;
        };
        try {revert.click();await idle();} finally {uiPlugin.confirm=previousConfirm;}
        check(checkedOptions,'No per-operation backup toggle: '+panel.inspector?.textContent.slice(-290));
        check(!panel.selected.has('page:503') && writes===3 && receipts.length===count &&
          await app.vault.read(file('503'))===old,'Rollback published, created a copy or failed: '+panel.status);
        const snap=new lib.HistoryModal(uiPlugin,paths('503'));
        snap.open();
        try {
          await snap.backUpNow();
          const manual=receipts.at(-1);
          check(manual?.manual,'Missing manual backup: '+snap.status);
          await snap.backUpNow();
          check(receipts.length===count+1 && receipts.at(-1)===manual,'Duplicate manual backup');
          check(snap.list.children.length===1 && button(snap.contentEl,'Manual backups')?.disabled,
            'Manual history did not isolate the saved copy');
          button(snap.contentEl,'All restore copies').click();
          check(snap.list.children.length>1,'Automatic copies disappeared from history');
          button(snap.contentEl,'Manual backups').click();
          check(snap.list.children.length===1,'Manual backup filter leaked automatic copies');
          await app.vault.process(file('503'),text=>text+'\nLocal after snapshot\n');
          const row=snap.list.firstElementChild, apply=button(row,'Restore backup');
          check(apply?.disabled,'Manual restore available before comparison');
          button(row,'Compare backup').click();
          for(let i=0;i<200 && apply.disabled;i++) await new Promise(resolve=>setTimeout(resolve,10));
          check(!apply.disabled,'Manual restore unavailable after comparison: '+row.textContent.slice(-160));
          apply.click();
          for(let i=0;i<500 && snap.busy;i++) await new Promise(resolve=>setTimeout(resolve,10));
          check(!snap.busy && receipts.length===count+1 && writes===3 && await app.vault.read(file('503'))===old,
            'Manual restore failed or created another copy: '+snap.status);
        } finally {snap.close();}
      } finally {uiPlugin.data.connections=savedConnections;}
    } finally {
      editor?.close();if(batch?.opened)batch.close();
      panel.load=oldLoad;lib.ConflictModal.prototype.onOpen=previousOpen;lib.ResolutionBatchModal.prototype.onOpen=previousBatch;client.page=previousPage;
    }
  }
  // A teammate publishes between selecting Upload and the final safety read.
  // Never retry the write. Reopen this note with fresh versions, even if hidden.
  config.allowPublish=true;
  await app.vault.process(file('503'),text=>text+'\nMy unpublished edit\n');
  await app.vault.process(file('504'),text=>text+'\nSeparate edit\n');
  await panel.load(false);
  panel.selected.add('page:503'); panel.selected.add('page:504');
  await app.vault.process(file('503'),text=>text+'Another draft edit\n');
  await panel.applyDirection('Outgoing');
  check(panel.review && panel.group==='Recheck' && panel.inspectedKey==='page:503' && panel.visibleRows().length===1 &&
    panel.selected.size===1 && panel.selected.has('page:504') && writes===3 &&
    (await app.vault.read(file('503'))).includes('Another draft edit'),
    'A late local edit was not isolated before writing: '+panel.status);
  const previous=await app.vault.read(file('503')), current=records.get('503');
  panel.selected.add('page:503');panel.selected.add('page:504');
  panel.query='deliberately hidden';panel.renderRows();
  current.version.number++;current.body.storage.value='<p>Concurrent publication</p>';
  await panel.applyDirection('Outgoing');
  check(panel.review && panel.inspectedKey==='page:503' && panel.group==='Recheck' &&
    panel.visibleRows().length===1 && panel.visibleRows()[0].incoming?.blocker==='both-changed' && panel.tabButtons.has('Both') &&
    panel.inspector.querySelector('.cfs-resolution-options') && panel.inspector.querySelector('.cfs-selection-reason')?.textContent.includes('v'+current.version.number) &&
    panel.contentEl.querySelector('.cfs-outcome-actions') && panel.selected.size===1 && panel.selected.has('page:504') &&
    writes===3 && current.body.storage.value==='<p>Concurrent publication</p>' && await app.vault.read(file('503'))===previous,
    'Late remote edit did not return to the affected note safely '+panel.status+' '+panel.group+' '+panel.inspectedKey);
  const direct=async label=>{
    const action=[...panel.inspector.querySelectorAll('button')].find(b=>b.textContent===plugin.t(label));
    check(action && !action.disabled,'No direct action: '+label);
    action.click();
    for(let i=0;i<1000 && panel.busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
    check(!panel.busy,'Direct resolution did not settle');
  };
  const otherBefore=await app.vault.read(file('504')),otherRemote=records.get('504'),otherVersion=otherRemote.version.number;
  approval='';accept=false;
  await direct('Upload my PC version');
  check(writes===3 && approval.includes(paths('503')) && approval.includes('v'+current.version.number),
    'Direct upload did not confirm reviewed version '+panel.inspector.querySelector('.cfs-resolution-options')?.textContent);
  const confirmDirect=uiPlugin.confirm;
  uiPlugin.confirm=async()=>{
    current.version.number++;
    current.body.storage.value='<p>Another edit during confirmation</p>';
    return true;
  };
  try { await direct('Upload my PC version'); } finally { uiPlugin.confirm=confirmDirect; }
  check(writes===3 && panel.inspectedKey==='page:503' && panel.inspector.textContent.includes('Another edit') &&
    panel.selected.has('page:504') && !panel.contentEl.querySelector('.cfs-remote-backup'),
    'An edit during confirmation was overwritten or the new version stayed hidden '+panel.status);
  const replacedVersion=current.version.number;
  accept=true;
  await direct('Upload my PC version');
  check(writes===4 && current.body.storage.value.includes('My unpublished edit') && await app.vault.read(file('503'))===previous &&
    otherRemote.version.number===otherVersion && panel.selected.has('page:504'),
    'Direct upload scope or result '+panel.status+' '+panel.inspector?.querySelector('.cfs-resolution-options')?.textContent);
  const backup=panel.contentEl.querySelector('.cfs-remote-backup');
  check(backup?.querySelector('summary').textContent.includes('v'+replacedVersion) &&
    JSON.parse(await app.vault.read(app.vault.getFileByPath(backup.querySelector('code').textContent))).storage==='<p>Another edit during confirmation</p>',
    'Direct upload did not identify the exact pre-upload backup');
  otherRemote.version.number++;otherRemote.body.storage.value='<p>Use team version</p>';
  await panel.load(false);
  panel.restoreInspection='page:504';panel.showGroup('Both');
  accept=false;await direct('Take Confluence version');
  check(await app.vault.read(file('504'))===otherBefore,'Cancelled restore changed note');
  accept=true;await direct('Take Confluence version');
  check(writes===4 && (await app.vault.read(file('504'))).includes('Use team version') && panel.resolutionReceipts?.items.length===1 &&
    await app.vault.read(app.vault.getFileByPath(panel.resolutionReceipts.items[0].backup))===otherBefore,
    'Direct download missing restore copy '+panel.status);
  {
    const current=client.currentPages;
    client.currentPages=async ids=>current(ids.filter(id=>id!=='503'));
    try {await panel.load(true);} finally {client.currentPages=current;}
    panel.restoreInspection='page:503';panel.showGroup('Unavailable');
    await direct('Recheck access');
    check(panel.review?.accessSkipped?.has('504') && panel.contentEl.querySelector('.cfs-access-scope') &&
      !panel.contentEl.querySelector('.cfs-quiet-summary') && writes===4,'Partial review appeared complete '+panel.status);
    const full=[...panel.contentEl.querySelectorAll('.cfs-team-tools button')].find(b=>b.textContent===plugin.t('Check entire folder'));
    check(full,'No way back to full review');
    full.click();
    for(let i=0;i<1000 && panel.busy;i++)await new Promise(resolve=>setTimeout(resolve,10));
    check(!panel.busy && !panel.review?.accessSkipped && panel.review?.rows.some(row=>row.id==='504') && panel.incomingOnly && writes===4,
      'Full review failed to restore scope or changed mode '+panel.status);
  }
  panel.close();
  for(const close of [true,false]) {
    const pending=new lib.SyncChangesModal(uiPlugin);pending.open();
    const baseCatalog=client.catalog;let release;
    client.catalog=()=>new Promise(resolve=>{release=()=>resolve(new Map(records));});
    const beforeReads=remoteReads,previousCheck=client.check;
    const loading=pending.load();
    // Real adapter checks need filesystem callbacks; a microtask spin would
    // starve those callbacks even though the browser memory fixture can finish.
    const deadline=Date.now()+10000;
    while(!release){if(Date.now()>deadline)throw Error('Pending catalog fixture did not start: '+pending.status);await new Promise(resolve=>setTimeout(resolve,5));}
    if(close)pending.close();else pending.cancelled=true;
    release();await loading;client.catalog=baseCatalog;
    check(!pending.review && remoteReads===beforeReads && client.check===previousCheck && writes===4 && binaries===0,
      'Cancelled scan continued reads or failed to restore its guard');
    if(!close)pending.close();
  }
  for(const mode of ['unknown-id','known-id']) {
    const recoverySource='Docs/🔄 Recovery-'+mode+'-'+plugin.language;
    await app.vault.createFolder(recoverySource);
    const recoveryPath=recoverySource+'/Recoverable.md';
    await app.vault.create(recoveryPath,'# Recoverable\nOriginal local content\n');
    const recoveryProfile={pages:{},folders:{},imports:{}};
    const recoveryConfig={...config,source:recoverySource,allowPublish:true};
    const remote=new Map();let creates=0,updates=0,fail=true;
    const recoveryClient={
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config:recoveryConfig,spaceId:'300',catalog:async()=>new Map(remote),
      currentPages:async ids=>new Map(ids.map(id=>[id,structuredClone(remote.get(id))])),
      page:async id=>structuredClone(remote.get(id)),attachments:async()=>[],pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,
      pageTitles:async title=>[...remote.values()].filter(row=>row.title===title),
      create:async(_kind,title,parentId,value)=>{
        creates++;const row={id:'601',title,parentId,type:'page',spaceId:'300',status:'current',version:{number:1},body:{storage:{value}}};
        remote.set('601',row);if(mode==='unknown-id'&&fail){fail=false;throw new Error('Synthetic lost create response');}return structuredClone(row);
      },
      update:async(page,value,message)=>{updates++;const row=remote.get(page.id);row.version={number:row.version.number+1,message};row.body.storage.value=value;return structuredClone(row);},
    };
    const recoverySave=async()=>{
      const entry=recoveryProfile.pages['file:'+recoveryPath];
      if(mode==='known-id'&&fail&&entry?.id&&!entry.bodyHash&&!entry.pending){fail=false;throw new Error('Synthetic interruption after ID save');}
    };
    const initialPublication=await lib.publicationReview(app,recoveryClient,recoveryProfile,await lib.preparedNotes(app,recoveryConfig),await recoveryClient.catalog());
    let interrupted=false;
    try{await lib.publishSelection(app,recoveryClient,recoveryProfile,recoverySave,initialPublication,[recoveryPath]);}catch{interrupted=true;}
    check(interrupted&&creates===1&&updates===0,'Create interruption fixture was not reached');
    const ownPlaceholder=remote.get('601').body.storage.value;
    remote.get('601').body.storage.value='<p>Independent placeholder replacement</p>';
    const blocked=await lib.prepareSyncChanges(app,recoveryClient,recoveryProfile);
    check(blocked.rows.find(row=>row.path===recoveryPath)?.group==='Conflict','Unproven missing-baseline page bypassed conflict checks');
    remote.get('601').body.storage.value=ownPlaceholder;
    const review=await lib.prepareSyncChanges(app,recoveryClient,recoveryProfile);
    const row=review.rows.find(row=>row.path===recoveryPath);
    check(row?.group==='Outgoing'&&row.outgoing.recovery==='create','Owned interrupted create cannot resume: '+mode+' '+JSON.stringify(row));
    await lib.applySyncChanges(app,recoveryClient,recoveryProfile,recoverySave,review,'Outgoing',[row.key],()=>{});
    check(creates===1&&updates===1&&recoveryProfile.pages['file:'+recoveryPath].id==='601'&&
      await app.vault.read(app.vault.getFileByPath(recoveryPath))==='# Recoverable\nOriginal local content\n','Create recovery duplicated a page or changed the source');
  }
  // Independent two-PC team scenario. The simulated server rejects creation.
  {
    const root='Docs/Team-'+plugin.language;
    await app.vault.createFolder(root);
    const settings={...config,source:root,downloadOnly:false,connectionMode:'publisher',allowPublish:true};
    const entries=new Map(['701','702','703','704'].map(id=>[id,{id,title:'Team '+id,type:'page',status:'current',spaceId:'300',parentId:'100',
      version:{number:1},body:{storage:{value:'<p>Before '+id+'</p>'}}}]));
    const state={pages:{},folders:{},imports:{}},copies=[],published=[],seen=[],memory=new Map();
    const session={...client,config:settings,catalog:async()=>structuredClone(entries),
      page:async id=>structuredClone(entries.get(id)),currentPages:async ids=>new Map(ids.map(id=>[id,structuredClone(entries.get(id))])),
      pageTitles:async title=>[...entries.values()].filter(row=>row.title===title),attachments:async id=>{seen.push(id);return [];},
      update:async(page,body,message)=>{published.push(page.id);const row=entries.get(page.id);row.version={number:row.version.number+1,message};row.body.storage.value=body;return structuredClone(row);}};
    await lib.applyWorkingFolder(app,session,state,save,await lib.reviewWorkingFolder(app,session,state),[...entries.keys()],()=>{});
    const path=id=>root+'/Team '+id+'.md',note=id=>app.vault.getFileByPath(path(id));
    const peer=Object.create(uiPlugin);
    const isolated=Object.create(app);
    isolated.loadLocalStorage=key=>memory.get(key);isolated.saveLocalStorage=(key,value)=>memory.set(key,structuredClone(value));
    peer.app=isolated;
    peer.data={...uiPlugin.data,settings,profiles:{[lib.publicationTarget(settings)]:state},backups:copies};
    peer.withConnection=async task=>task({client:session,config:settings,profile:state,save});
    peer.operation=async(action,task)=>peer.withConnection(task);
    peer.recordBackup=async receipt=>copies.push(receipt);
    const approvals=[];
    peer.confirm=async(title)=>{approvals.push(title);return true;};
    const team=new lib.SyncChangesModal(peer);team.open();
    try {
      await app.vault.process(note('701'),text=>text+'\nPC edit\n');
      const changed=entries.get('702');
      changed.version={number:2,author:{displayName:'Demo Editor'},createdAt:'2026-11-05T01:00:00Z'};
      changed.body.storage.value='<p>Team edit</p>';
      const other=entries.get('704');
      other.version.number++;
      seen.length=0;
      const scoped=await lib.prepareSyncChanges(isolated,session,state,()=>{},undefined,{reviewPath:path('702')});
      check(scoped.rows.length===1 && scoped.rows[0].id==='702' && !seen.includes('704'),'Scoped review read an unrelated inventory: '+seen);
      other.version.number--;
      await team.load(false);
      check(team.review?.rows && team.contentEl.querySelector('.cfs-team-tools'),'Missing collaboration tools '+team.status);
      const plan=lib.teamPlan(team);
      check(plan.incoming.length===1 && plan.outgoing.length===1 && !plan.held.length,'Wrong sync plan');
      const dialog=new lib.TeamPlanModal(team);dialog.open();
      check(dialog.contentEl.textContent.includes('Team 701') && dialog.contentEl.textContent.includes('Team 702'),'Missing paths in plan');
      dialog.close();
      const updates=new lib.TeamUpdatesModal(team);updates.open();
      check(updates.contentEl.textContent.includes('Demo Editor'),'Missing editor from page version');updates.close();
      team.selected.add('page:701');
      const sets=new lib.TeamSetsModal(team);sets.open();
      const wait=async()=>{for(let i=0;i<300 && sets.running;i++)await new Promise(r=>setTimeout(r,10));};
      await wait();
      const name=sets.contentEl.querySelector('input');
      check(name,'Cannot create work set '+sets.status.textContent);name.value='Demo';
      sets.contentEl.querySelector('button').click();await wait();
      const again=[...sets.contentEl.querySelectorAll('button')].find(b=>b.textContent===plugin.t('Add to selection'));
      check(again && !JSON.stringify([...memory]).includes('PC edit'),'Work set missing or stored content '+sets.status.textContent);
      team.selected.clear();again.click();await wait();
      check(team.selected.has('page:701') && !published.length,'Work set failed to restore a selection');
      team.selected.clear();team.showGroup('Changes');
      await lib.runTeamPlan(team,team.review,lib.teamPlan(team));
      check(approvals.length===2 && published.join(',')==='701' && entries.get('701').body.storage.value.includes('PC edit') &&
        (await app.vault.read(note('702'))).includes('Team edit') && team.review,'Team transfer failed '+team.status);
      await app.vault.process(note('703'),text=>text+'\nPrivate draft\n');await team.load(false);
      team.showGroup('Outgoing');
      const stash=[...team.inspector.querySelectorAll('button')].find(button=>button.textContent===plugin.t('Stash and pull'));
      check(stash,'Missing stash action '+team.inspector.textContent);stash.click();
      for(let i=0;i<600 && team.busy;i++)await new Promise(r=>setTimeout(r,10));
      check(copies.at(-1)?.stash && (await app.vault.read(app.vault.getFileByPath(copies.at(-1).backup))).includes('Private draft') &&
        !(await app.vault.read(note('703'))).includes('Private draft') && published.length===1,'Stash failed '+team.status);
      for(const id of ['703','704']) {
        await app.vault.process(note(id),text=>text+'\nReviewed PC '+id+'\n');
        const row=entries.get(id);row.version.number++;row.body.storage.value='<p>Reviewed team '+id+'</p>';
      }
      await team.load(false);team.showGroup('Both');
      const openBatch=lib.ResolutionBatchModal.prototype.onOpen;
      let batch;
      try {
        lib.ResolutionBatchModal.prototype.onOpen=function(){batch=this;return openBatch.call(this);};
        const open=()=>{
          const action=[...team.inspector.querySelectorAll('button')].find(b=>b.textContent===plugin.t('Publish several PC versions'));
          check(action,'Missing batch publication '+team.status);action.click();
          check(batch.upload && batch.items.length===2 && batch.contentEl.querySelector('.mod-cta').disabled,'Unsafe initial batch selection');
        };
        open();
        const second=batch.items[1].id;
        peer.confirm=async()=>{entries.get(second).version.number++;return true;};
        await batch.apply(batch.items);
        check(published.length===2 && published.at(-1)!==second && entries.get(second).body.storage.value.includes('Reviewed team') &&
          team.inspectedKey==='page:'+second && team.contentEl.querySelector('.cfs-remote-backup'),'Late batch edit was lost '+team.status);
        check(team.review.rows.filter(row=>row.group==='Conflict').length===1,'Unexpected remaining conflicts');
        peer.confirm=async()=>true;
        await app.vault.process(note('702'),text=>text+'\nSecond PC edit\n');
        entries.get('702').version.number++;entries.get('702').body.storage.value='<p>New server edit</p>';
        await team.load(false);team.showGroup('Both');
        const diagnosis=new lib.TeamDiagnosticsModal(team);diagnosis.open();
        check(diagnosis.contentEl.textContent.includes('Team 702'),'Diagnostics omitted a conflict');
        diagnosis.close();
        const mixed=new lib.MixedResolutionModal(team,lib.resolutionItems(team).filter(item=>item.proof));
        mixed.open();
        try {
          const controls=[...mixed.contentEl.querySelectorAll('.cfs-team-decision select')];
          check(controls.length===2 && controls.every(select=>select.value==='skip'),'Mixed batch must start unselected');
          for(const select of controls) {
            select.value=select.getAttribute('aria-label')===path('702')?'push':'pull';
            select.dispatchEvent(new Event('change'));
          }
          await mixed.run(false);
          check(entries.get('702').body.storage.value.includes('Second PC edit') &&
            (await app.vault.read(note(second))).includes('Reviewed team') && published.length===3 &&
            team.review && !team.review.rows.some(row=>row.group==='Conflict'),'Mixed batch failed '+team.status+' '+mixed.status.textContent);
        } finally {if(mixed.opened)mixed.close();}
        entries.get('702').version.number++;entries.get('702').body.storage.value='<p>Scoped follow-up</p>';
        await team.load(false,false,null,null,null,path('702'));
        team.selected.add('page:702');
        await team.applyDirection('Incoming');
        check(team.review?.reviewPath===path('702') && (await app.vault.read(note('702'))).includes('Scoped follow-up'),
          'Scope lost after pull '+team.status);
      } finally {
        if (batch?.opened)batch.close();lib.ResolutionBatchModal.prototype.onOpen=openBatch;
      }
    } finally {team.close();}
  }
  return {mixedDirections:true,selectionIsolation:true,staleReview:true,binaryConflict:true,closedScan:true,cancelStopsReads:true,initialCreateRecovery:true,partialCancellation:true,pendingResume:true,binaryDownloads:0};
};
