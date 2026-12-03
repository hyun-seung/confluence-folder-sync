// Shared real browser/native UI scenario. All notes and pages are synthetic.
module.exports = async function previewScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const t = (message, values) => plugin.t(message, values);
  const source = 'PreviewUI-' + plugin.language, path = source + '/Preview Example.md';
  const app = plugin.app;
  await app.vault.createFolder(source);
  const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 32;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#b8d6c8'; ctx.fillRect(0,0,64,32); ctx.fillStyle = '#254d3c'; ctx.fillRect(8,8,48,16);
  const png = await (await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))).arrayBuffer();
  await app.vault.createBinary(source + '/sample.png', png);
  const original = '# Preview Example\n\nService · overview & links.\n\n| Item | State |\n| --- | --- |\n| Document | Ready |\n| Diagram | Local |\n\n> [!tip] Before upload\n> Check the table and diagram below.\n\n```json\n{"status":"ready", "literal":"<script>text</script>"}\n```\n\n![[sample.png]]\n\n```mermaid\nflowchart LR\n A[PC]-->B[Confluence]\n```\n\n![Remote illustration](https://external.example/preview.png)\n\n[Related page](https://example.atlassian.net/wiki/pages/201)\n';
  await app.vault.create(path, original);
  const ui = Object.create(plugin); ui.app = app; ui.connectionEpoch = 200;
  const config = { ...plugin.data.settings, origin:'https://example.atlassian.net', folderId:'100', source, inbox:'Preview backups',
    mermaidMode:'image', allowPublish:false, connectionMode:'read-only', autoCheck:false, autoPublish:false };
  ui.data = { ...plugin.data, settings: config };
  config.connectionContext = JSON.stringify([ui.data.activeConnectionId ?? 'legacy', ui.connectionEpoch]);
  const profile = {pages:{},folders:{},imports:{}};
  let writes=0, saves=0, downloads=0;
  const forbidden = async()=>{writes++; throw new Error('Preview cannot write');};
  const client = {
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config,spaceId:'300',check:async()=>{},catalog:async()=>new Map(),pageTitles:async()=>[],
    pageUrl:id=>config.origin+'/wiki/pages/'+id,create:forbidden,update:forbidden,upload:forbidden,
    downloadAttachment:async()=>{downloads++;throw new Error('Preview cannot download');}};
  const metadata = app.metadataCache ?? {}, lookup = metadata.getFirstLinkpathDest;
  // Browser fixtures have a synthetic metadata cache; native uses the real local lookup.
  const localApp = Object.create(app); localApp.vault = app.vault; localApp.workspace = app.workspace;
  localApp.metadataCache = Object.create(metadata);
  localApp.metadataCache.getFirstLinkpathDest = (target, from) => app.vault.getFileByPath(source+'/'+target) ?? lookup?.call(metadata,target,from);
  ui.app = localApp;
  ui.persist=async()=>{saves++;}; ui.exclusive=async task=>task();
  ui.withConnection=async task=>task({client,profile,config,save:ui.persist});
  ui.preparePublicationPreview=(review,p,guard)=>lib.preparePublicationPreview(localApp,client,profile,review,p,guard);
  const tree=await lib.preparedNotes(localApp,config,undefined,undefined,profile);
  const review=await lib.publicationReview(localApp,client,profile,tree,new Map());
  check(review.rows.length===1 && review.rows[0].status==='New','Synthetic preview review failed: '+JSON.stringify(review.rows));
  const baseline=JSON.stringify(profile), settings=JSON.stringify(ui.data.settings);
  const button=(panel,label)=>[...panel.contentEl.querySelectorAll('button')].find(node=>node.textContent===t(label));
  const panel=new lib.PublicationModal(ui,review,{scopePath:path,selectedPaths:[path]});panel.open();
  const selection=[...panel.noteSelection];
  check(button(panel,'Preview conversion')&&!button(panel,'Preview conversion').disabled,'Read-only scoped review cannot preview');
  check(!button(panel,'Publish selected').disabled,'Deprecated manual flags blocked an explicitly selected upload');
  button(panel,'Preview conversion').click();
  await button(panel,'Preview conversion')?.pending;
  // Native button components do not expose test pending, so wait on bounded state.
  const until=async fn=>{const end=Date.now()+30000;while(!fn()){if(Date.now()>end)throw new Error('Preview readiness timeout: '+panel.status);await new Promise(resolve=>setTimeout(resolve,20));}};
  await until(()=>!panel.busy);
  let preview=panel.previewPanel;
  check(preview?.opened,'Scoped preview modal not opened: '+panel.status); await preview.ready;
  check(preview.paper.querySelector('iframe')&& !preview.statusEl.textContent,'Preview failed: '+preview.statusEl.textContent);
  const frame=preview.renderer.element, doc=frame.contentDocument;
  check(doc.querySelector('table th')?.textContent==='Item','Publication table not rendered');
  check(doc.querySelectorAll('img').length===2,'Local raster and Mermaid PNG not shown');
  check(doc.body.textContent.includes('flowchart LR')&&doc.body.textContent.includes('"literal":"<script>text</script>"'),'Code or Mermaid source lost');
  check(!doc.querySelector('a[href]')&&!doc.querySelector('script'),'Preview created navigation or script');
  check(JSON.stringify([...panel.noteSelection])===JSON.stringify(selection),'Preview changed publication selection');
  await options.onPreview?.(preview.contentEl);
  const disclosure=doc.querySelector('details');check(disclosure&&!disclosure.open,'Mermaid source must start collapsed');disclosure.open=true;
  doc.querySelectorAll('img')[1].scrollIntoView({block:'start'});
  await options.onMedia?.(preview.contentEl);
  // Escape from the isolated document must close its host, rather than trap focus.
  doc.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  check(!preview.opened&&!frame.isConnected,'Escape left the preview or iframe mounted');
  check(panel.opened && panel.noteSelection.has(path),'Preview close changed parent selection');
  panel.close();

  const kept=new lib.PublicationPreviewModal(ui,{path,title:'Preview Example',destination:review.destination,
    storage:'<h1>Retained content</h1><ac:structured-macro ac:name="toc"></ac:structured-macro>',assets:[],preservedBody:true,check:()=>{}});
  kept.open();await kept.ready;
  check(kept.contentEl.textContent.includes(t('Existing Confluence content is kept. External files stay as placeholders; links are inactive.'))&&
    kept.renderer.element.contentDocument.querySelector('.cfs-preview-placeholder'),'Retained-body preview hint or unsupported macro placeholder missing');kept.close();

  const row={key:'file:'+path,title:'Preview Example',path,group:'Outgoing',outgoing:review.rows[0],id:null};
  const sync=new lib.SyncChangesModal(ui);sync.open();sync.review={rows:[row],publication:review};sync.render();
  sync.selected.add(row.key);sync.renderRows();
  button(sync,'Preview conversion').click();await until(()=>!sync.busy);preview=sync.previewPanel;
  check(preview?.opened,'Outgoing preview entrypoint failed: '+sync.status);await preview.ready;
  check(sync.selected.has(row.key),'Sync preview changed selection');preview.close();sync.close();

  let release,reached;
  const pending=new Promise(resolve=>{reached=resolve;});
  ui.preparePublicationPreview=()=>{reached();return new Promise(resolve=>{release=resolve;});};
  const closing=new lib.PublicationModal(ui,review);closing.open();
  const preparing=lib.openPublicationPreview(closing,review,path);await pending;closing.close();
  release({check:()=>{},storage:'<p>Late</p>',assets:[]});await preparing;
  check(!closing.previewPanel,'Closing preparation opened a late modal');
  check(writes===0&&saves===0&&downloads===0&&JSON.stringify(profile)===baseline&&JSON.stringify(ui.data.settings)===settings,'Preview wrote state or downloaded a file');
  check(await app.vault.read(app.vault.getFileByPath(path))===original,'Preview rewrote the note');
  return {samePublicationConversion:true,readonlyPreview:true,scopePreserved:true,bothEntrypoints:true,localAndMermaidImages:true,escapedLiteralCode:true,selectionPreserved:true,closeDuringPreparation:true,noRemoteWrites:true,noDownloads:true};
};
