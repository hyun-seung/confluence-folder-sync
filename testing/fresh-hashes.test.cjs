const test = require('node:test'), assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { freshFixture } = require('./fresh-folder-fixture.cjs');
const lib = new Function('require', 'module', readFileSync('main.js', 'utf8') + '\nreturn {freshProofHasher,freshOutputProof,freshArchiveProof,digest};')(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

test('fresh hash memo shares exact full strings only and each invocation starts empty', async () => {
  let calls = 0; const raw = async text => { calls++; return lib.digest(text); }, hash = lib.freshProofHasher(raw);
  const [a,b] = await Promise.all([hash('same text'),hash('same text')]);
  assert.equal(a,b); assert.equal(calls,1);
  assert.notEqual(await hash('same texT'),a); assert.equal(calls,2);
  await lib.freshProofHasher(raw)('same text'); assert.equal(calls,3);
});

test('failed hashes retry and an evicted late failure cannot remove a newer entry', async () => {
  let fail, calls = 0;
  const hash = lib.freshProofHasher(async text => {
    if(text === 'pending' && ++calls === 1) return new Promise((_,reject) => { fail = reject; });
    return text;
  });
  const first = hash('pending'); const rejection = assert.rejects(first,/failed/); await Promise.resolve();
  for(let i=0;i<256;i++) await hash('evict '+i);
  assert.equal(await hash('pending'),'pending'); fail(Error('failed')); await rejection;
  assert.equal(await hash('pending'),'pending'); assert.equal(calls,2);
  let tries = 0; const retry = lib.freshProofHasher(async () => { if(++tries===1) throw Error('first'); return 'ok'; });
  await assert.rejects(retry('same'),/first/); assert.equal(await retry('same'),'ok'); assert.equal(tries,2);
});

test('fresh hash memo enforces entry and text-byte limits and bypasses oversized input', async () => {
  const calls = new Map();
  const hash = lib.freshProofHasher(async text => { calls.set(text,(calls.get(text)??0)+1); return text.length; });
  for(let i=0;i<257;i++) await hash(String(i));
  await hash('0'); assert.equal(calls.get('0'),2);
  const large = 'a'.repeat(5*1024*1024), another = 'b'.repeat(5*1024*1024);
  await hash(large); await hash(another); await hash(large); assert.equal(calls.get(large),2);
  const oversized = 'c'.repeat(8*1024*1024+1);
  await hash(oversized); await hash(oversized); assert.equal(calls.get(oversized),2);
});

test('cached digests keep fresh file reads and reject equal-size text, editor, mapping and namespace drift', async () => {
  for(const kind of ['text','editor','mapping','new-file','new-folder']) {
    const f = freshFixture(['Docs','Fresh']), text = 'Saved'; f.bodies.set('Fresh/One.md',text);
    const expected = await lib.digest(text), entry = {sourceHash:expected};
    f.plugin.data.profiles.proof = {pages:{'file:Fresh/One.md':entry},folders:{}};
    const intent = {destination:'Fresh',newTarget:'proof',rootReady:true,connectionId:'default',remote:{pages:[['201','Fresh/One.md']],folders:[]}};
    let reads = 0, hashes = 0; const read = f.vault.read;
    f.vault.read = async file => { reads++; return read(file); };
    const hash = lib.freshProofHasher(async value => { hashes++; return lib.digest(value); });
    await lib.freshOutputProof(f.plugin,intent,hash); await lib.freshOutputProof(f.plugin,intent,hash);
    assert.equal(reads,2); assert.equal(hashes,1);
    if(kind==='text') f.bodies.set('Fresh/One.md','Other');
    if(kind==='editor') f.app.workspace.getLeavesOfType = () => [{view:{file:f.vault.getFileByPath('Fresh/One.md'),editor:{getValue:()=> 'Unsaved'}}}];
    if(kind==='mapping') entry.sourceHash = 'changed-baseline';
    if(kind==='new-file') f.bodies.set('Fresh/Unknown.md','Foreign');
    if(kind==='new-folder') f.dirs.add('Fresh/Unknown');
    await assert.rejects(lib.freshOutputProof(f.plugin,intent,hash),undefined,kind);
    assert.ok(reads>2);
  }
});

test('a cached archive hash never replaces a fresh backup-file read', async () => {
  const f = freshFixture(), intent = {archivePath:'Docs/backup.json',archiveText:'original'};
  intent.archiveHash = await lib.digest(intent.archiveText); f.bodies.set(intent.archivePath,intent.archiveText);
  const hash = lib.freshProofHasher(); await lib.freshArchiveProof(f.plugin,intent,hash);
  f.bodies.set(intent.archivePath,'modified'); await assert.rejects(lib.freshArchiveProof(f.plugin,intent,hash),/backup/);
});

test('disposed proof hashes release pending keys and never retain later calculations', async () => {
  let calls = 0, release;
  const hash = lib.freshProofHasher(async text => {
    calls++; if(calls===1) await new Promise(resolve=>{release=resolve;}); return lib.digest(text);
  });
  const pending = hash('same'); await Promise.resolve(); hash.dispose(); release(); await pending;
  await hash('same'); await hash('same'); assert.equal(calls,3);
});

test('every fresh resume disposes its hasher on handoff, completion and invalid input', async () => {
  const {performanceFixture}=require('./fresh-performance-fixture.cjs');
  const runtime=new Function('require','module',readFileSync('main.js','utf8')+`
    fromStorage=async body=>body.replace(/<[^>]+>/g,'')+'\\n';
    let disposed=0;const factory=freshProofHasher;
    freshProofHasher=()=>{const hash=factory(),close=hash.dispose;hash.dispose=()=>{disposed++;close();};return hash;};
    return {prepareFreshFolder,startFreshFolder,resumeFreshFolder,disposed:()=>disposed};
  `)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
  const f=performanceFixture({pages:1,folders:0,shape:'flat'});
  const result=await f.run(runtime);assert.equal(result.receipt.outcome,'complete');assert.equal(runtime.disposed(),2);
  await assert.rejects(runtime.resumeFreshFolder(f.plugin,f.api));assert.equal(runtime.disposed(),3);
});
