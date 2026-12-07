const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const lib = new Function('require', 'module', readFileSync(join(__dirname, '../main.js'), 'utf8') +
  '\nreturn {prepareSyncPublication,rekeySource,preservePublishedBody,preparePublicationPreview,PublicationPreviewModal,openPublicationPreview,PUBLICATION_PREVIEW_LIMITS,preparedNotes,publicationReview,publishSelection,validatedConfig,digest};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}), {exports:{}});
const { selectionFixture } = require('./fixtures.cjs');
async function fixture() {
  const f = selectionFixture(lib);
  f.config.connectionContext = 'preview-context';
  for (const file of f.files) file.stat = { ctime: 1, mtime: 1, size: f.bodies.get(file.path).length };
  const review = await f.review();
  f.plan = review;
  f.preview = (path = 'Docs/One.md') => lib.preparePublicationPreview(f.app, f.remote, f.profile, f.plan, path);
  return f;
}

test('preview uses the selected publication conversion and reads no other note or remote binary', async () => {
  const f = await fixture(); const read = f.app.vault.read, paths = [];
  f.app.vault.read = async file => { paths.push(file.path); return read(file); };
  f.remote.downloadAttachment = async () => { throw new Error('Unexpected binary download'); };
  const before = JSON.stringify(f.profile), bodies = [...f.bodies];
  const result = await f.preview();
  assert.equal(result.storage, '<h1><ac:structured-macro ac:name="anchor"><ac:parameter ac:name="">one</ac:parameter></ac:structured-macro>One</h1>');
  assert.equal(result.outputHash, f.plan.rows.find(row => row.path === 'Docs/One.md').outputHash);
  assert.deepEqual(new Set(paths), new Set(['Docs/One.md']));
  assert.deepEqual(f.remote.stats, {creates:0,updates:0,uploads:0});
  assert.equal(JSON.stringify(f.profile), before); assert.deepEqual([...f.bodies], bodies); assert.doesNotThrow(result.check);
});

test('preview works for a read-only connection without publishing permission or saving state', async () => {
  const f = await fixture(); f.config.allowPublish = false; f.config.connectionMode = 'read-only';
  assert.ok((await f.preview()).storage); assert.deepEqual(f.remote.stats, {creates:0,updates:0,uploads:0});
});

test('target, context, ambiguous rows and out-of-scope paths are rejected before preparing content', async () => {
  for (const mutate of [f => {f.plan.target='other';}, f=>{f.plan.connectionContext='other';},
    f=>f.plan.rows.push({...f.plan.rows.find(row=>row.path==='Docs/One.md')}), f=>{f.plan.rows.find(row=>row.path==='Docs/One.md').status='Conflict';}]) {
    const f = await fixture(); mutate(f); let reads=0; f.app.vault.read=async()=>{reads++;return '';};
    await assert.rejects(f.preview()); assert.equal(reads,0);
  }
  const f = await fixture(); await assert.rejects(f.preview('Outside/One.md')); assert.equal(f.remote.stats.updates,0);
});

test('stale saved text, unsaved editors and new duplicate titles require a fresh review', async () => {
  for (const mutate of [f=>f.bodies.set('Docs/One.md','Edited'),
    f=>{f.app.workspace.getLeavesOfType=()=>[{view:{file:f.files[0],editor:{getValue:()=> 'Unsaved'}}}];},
    f=>{f.files.push({path:'Docs/Nested/One.md',basename:'One',extension:'md'}); f.bodies.set('Docs/Nested/One.md','Duplicate');}]) {
    const f = await fixture(); mutate(f); await assert.rejects(f.preview()); assert.equal(f.remote.stats.creates,0);
  }
});

test('changed linked pages use the same writer fingerprint and reject later server versions', async () => {
  const f = await fixture(); await f.publish(f.plan,['Docs/One.md']);
  f.bodies.set('Docs/One.md', '# One\n\nLocal edit'); f.plan=await f.review();
  assert.equal(f.plan.rows.find(row=>row.path==='Docs/One.md').status,'Changed');
  const before={...f.remote.stats}; assert.ok((await f.preview()).storage.includes('Local edit')); assert.deepEqual(f.remote.stats,before);
  f.remote.records.get(f.profile.pages['file:Docs/One.md'].id).version.number++;
  await assert.rejects(f.preview(),/changed/); assert.deepEqual(f.remote.stats,before);
});

test('post-preparation identity, revision, editor and connection checks survive the caller await', async () => {
  for (const kind of ['replace','delete','rename','revision','editor','context']) {
    const f=await fixture(), result=await f.preview(), file=f.files[0];
    if(kind==='replace') f.app.vault.getFileByPath=()=>({...file});
    else if(kind==='delete') f.app.vault.getFileByPath=()=>null;
    else if(kind==='rename')file.path='Docs/Renamed.md';
    else if(kind==='revision')file.stat.mtime++;
    else if(kind==='editor')f.app.workspace.getLeavesOfType=()=>[{view:{file,editor:{getValue:()=> 'Unsaved'}}}];
    else f.config.checkPreparation=()=>{throw new Error('connection changed');};
    assert.throws(result.check,undefined,kind);
  }
});

test('last exact source reread catches edits even before revision metadata catches up', async () => {
  const f=await fixture(), read=f.app.vault.read; let reads=0;
  f.app.vault.read=async file=>{const text=await read(file); if(++reads===3)f.bodies.set(file.path,'Concurrent edit without stat update'); return text;};
  await assert.rejects(f.preview(),/changed/); assert.equal(f.bodies.get('Docs/One.md'),'Concurrent edit without stat update');
});

test('preview-only limits stop oversized source before parsing and attachment before reading', async () => {
  let f=await fixture(); f.files[0].stat.size=lib.PUBLICATION_PREVIEW_LIMITS.maxSourceBytes+1;
  let reads=0; f.app.vault.read=async()=>{reads++;return 'text';}; await assert.rejects(f.preview(),/too large/); assert.equal(reads,0);
  f=await fixture(); f.bodies.set('Docs/One.md','x'.repeat(lib.PUBLICATION_PREVIEW_LIMITS.maxSourceChars+1));
  await assert.rejects(f.preview(),/too large/);
  f=await fixture(); f.bodies.set('Docs/One.md','![[large.png]]');
  const image={path:'Docs/large.png',extension:'png',name:'large.png',stat:{size:lib.PUBLICATION_PREVIEW_LIMITS.maxAssetBytes+1}};
  f.app.metadataCache.getFirstLinkpathDest=()=>image; let binaryReads=0;f.app.vault.readBinary=async()=>{binaryReads++;return new ArrayBuffer(0);};
  await assert.rejects(f.preview(),/attachments exceed/); assert.equal(binaryReads,0);
});

test('cancellation stops preparation before remote review and never invokes a writer', async () => {
  const f=await fixture(); let reads=0; f.remote.catalog=async()=>{reads++;return new Map();};
  await assert.rejects(lib.preparePublicationPreview(f.app,f.remote,f.profile,f.plan,'Docs/One.md',()=>{throw new Error('cancelled');}),/cancelled/);
  assert.equal(reads,0); assert.deepEqual(f.remote.stats,{creates:0,updates:0,uploads:0});
});

test('local attachments are validated without remote downloads and changed bytes cannot be previewed', async () => {
  const f=await fixture(), image={path:'Docs/local.png',name:'local.png',basename:'local',extension:'png',stat:{ctime:1,mtime:1,size:4}};
  let bytes=new Uint8Array([1,2,3,4]).buffer, downloads=0;
  f.files.push(image); f.bodies.set('Docs/One.md','# One\n\n![[local.png]]\n\n[File](local.png)');
  f.app.metadataCache.getFirstLinkpathDest=target=>target==='local.png'?image:null;
  f.app.vault.readBinary=async()=>bytes.slice(0);
  f.remote.downloadAttachment=async()=>{downloads++;throw new Error('Forbidden');};
  f.plan=await f.review();const result=await f.preview();
  assert.equal(result.assets.length,1);assert.match(result.storage,/ri:attachment/);assert.equal(downloads,0);
  bytes=new Uint8Array([1,2,3,5]).buffer;
  await assert.rejects(f.preview(),/changed/);assert.equal(downloads,0);assert.equal(f.remote.stats.uploads,0);
});

test('an attachment edit during the last digest is caught by the final binary reread', async () => {
  const f=await fixture(), image={path:'Docs/local.png',name:'local.png',basename:'local',extension:'png',stat:{ctime:1,mtime:1,size:4}};
  let bytes=new Uint8Array([1,2,3,4]).buffer;
  f.files.push(image);f.bodies.set('Docs/One.md','![[local.png]]');f.app.metadataCache.getFirstLinkpathDest=()=>image;f.app.vault.readBinary=async()=>bytes.slice(0);
  f.plan=await f.review();const read=f.app.vault.read;let reads=0;
  f.app.vault.read=async file=>{const text=await read(file);if(++reads===3)bytes=new Uint8Array([9,9,9,9]).buffer;return text;};
  await assert.rejects(f.preview(),/changed/);assert.equal(f.remote.stats.uploads,0);
});

test('preserved imported content preview equals the actual writer PUT during a rename', async () => {
  const f=await fixture();await f.publish(f.plan,['Docs/One.md']);const entry=f.profile.pages['file:Docs/One.md'],id=entry.id;
  const raw='<h1>One</h1><ac:structured-macro ac:name="toc"></ac:structured-macro>';
  const local='---\nconfluence-sync-import: 00000000-0000-4000-8000-000000000001\n---\n\n# One\n\n> Confluence macro: toc\n';
  f.bodies.set('Docs/One.md',local);f.files[0].stat.size=local.length;
  f.remote.records.get(id).body.storage.value=raw;f.remote.records.get(id).version.number++;
  const note=(await lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile)).notes.find(n=>n.path==='Docs/One.md');
  Object.assign(entry,{version:f.remote.records.get(id).version.number,bodyHash:await lib.digest(raw),sourceHash:note.sourceHash,migratedInputHash:note.inputHash,workingCopy:true,requiresReview:true,remoteAttachments:[]});delete entry.outputHash;delete entry.inputHash;
  lib.rekeySource(f.profile,'Docs/One.md','Docs/Renamed.md');f.files[0].path='Docs/Renamed.md';f.files[0].basename='Renamed';f.bodies.delete('Docs/One.md');f.bodies.set('Docs/Renamed.md',local);
  f.plan=await f.review();const preview=await f.preview('Docs/Renamed.md'),stats={...f.remote.stats};
  assert.equal(preview.preservedBody,true);assert.equal(preview.storage,raw);assert.equal(preview.outputHash,await lib.digest(raw));
  // Even a storage read inconsistent with the recorded body/version cannot be displayed.
  f.remote.records.get(id).body.storage.value='<p>Unexpected storage change</p>';
  await assert.rejects(f.preview('Docs/Renamed.md'),/changed/);f.remote.records.get(id).body.storage.value=raw;
  await f.publish(f.plan,['Docs/Renamed.md']);
  assert.equal(preview.storage,f.remote.records.get(id).body.storage.value);
  assert.equal(f.remote.stats.creates,stats.creates);assert.equal(f.remote.stats.updates-stats.updates,1);
});

test('closing after a remote page read stops attachments and restores the prior client guard', async () => {
  const f=await fixture();await f.publish(f.plan,['Docs/One.md']);f.bodies.set('Docs/One.md','# One\n\nChanged');f.plan=await f.review();
  let cancelled=false,attachments=0,checks=0;const originalPage=f.remote.page;
  const previous=async()=>{checks++;};f.remote.check=previous;
  f.remote.page=async(...args)=>{const result=await originalPage(...args);cancelled=true;return result;};
  f.remote.attachments=async()=>{attachments++;return [];};
  const guard=()=>{if(cancelled){const error=new Error('closed');error.name='AbortError';throw error;}};
  await assert.rejects(lib.preparePublicationPreview(f.app,f.remote,f.profile,f.plan,'Docs/One.md',guard),{name:'AbortError'});
  assert.equal(attachments,0);assert.equal(f.remote.check,previous);assert.ok(checks>0);
});

test('closing within a paginated catalog stops subsequent requests; successful preparation also restores the guard', async () => {
  let f=await fixture(),cancelled=false,requests=0;
  const previous=async()=>{};f.remote.check=previous;
  f.remote.catalog=async()=>{await f.remote.check();requests++;cancelled=true;await f.remote.check();requests++;return new Map();};
  const guard=()=>{if(cancelled){const error=new Error('closed');error.name='AbortError';throw error;}};
  await assert.rejects(lib.preparePublicationPreview(f.app,f.remote,f.profile,f.plan,'Docs/One.md',guard),{name:'AbortError'});
  assert.equal(requests,1);assert.equal(f.remote.check,previous);
  f=await fixture();f.remote.check=previous;await f.preview();assert.equal(f.remote.check,previous);
});

test('ordinary sync publication previews retain structural review semantics for unmoved notes',async()=>{
 const f=await fixture();f.plan=await lib.prepareSyncPublication(f.app,f.remote,f.profile,await lib.preparedNotes(f.app,f.config),await f.remote.catalog());
 const result=await f.preview();assert.equal(result.outputHash,f.plan.rows.find(row=>row.path==='Docs/One.md').outputHash);assert.equal(f.remote.stats.updates,0);
});
