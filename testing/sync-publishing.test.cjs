const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..');
const bundle = readFileSync(join(root, 'main.js'), 'utf8');
const lib = new Function('require', 'module', bundle + '\nreturn {prepareSyncPublication,assertSyncIndexReady,Publisher,validatedConfig,preparedNotes,publicationReview,publishSelection,rekeySource,publicationTarget,digest};')(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });
const { authorityFixture } = require('./authoritative-fixture.cjs');

const review = async f => lib.prepareSyncPublication(f.app, f.client, f.profile, await lib.preparedNotes(f.app, f.config), await f.client.catalog());
const publish = (f, plan, paths) => lib.publishSelection(f.app, f.client, f.profile, f.save, plan, paths, { structure: plan.structure === true });

test('ordinary publication review preserves a renamed page ID, remote history and original local bytes', async () => {
  const f = await authorityFixture(lib), id = f.id('Docs/One.md');
  f.bodies.set('Docs/Renamed.md', f.bodies.get('Docs/One.md')); f.bodies.delete('Docs/One.md');
  lib.rekeySource(f.profile, 'Docs/One.md', 'Docs/Renamed.md');
  const before = [...f.bodies], plan = await review(f), row = plan.rows.find(row => row.path === 'Docs/Renamed.md');
  assert.equal(row.id, id); assert.equal(row.move, true); assert.equal(row.from, 'Docs/One.md'); assert.equal(row.status, 'Changed');
  await publish(f, plan, [row.path]);
  assert.equal(f.id(row.path), id); assert.equal(f.client.stats.creates, 0); assert.equal(f.client.stats.updates, 1);
  assert.equal(f.client.records.get(id).title, 'Renamed'); assert.equal(f.client.records.get(id).version.number, 3);
  assert.ok(!f.profile.pages['file:' + row.path].renamedFrom); assert.equal(f.stats.sourceWrites, 0);
  for (const [path, text] of before) assert.equal(f.bodies.get(path), text);
  assert.ok(f.stats.backups > 0);
});

async function parentFixture() {
  const f = await authorityFixture(lib);
  f.folders.add('Docs/Box'); f.folders.add('Docs/Box/Parent');
  f.bodies.set('Docs/Box/Parent.md', '[[Child]]'); f.bodies.set('Docs/Box/Parent/Child.md', 'Child text');
  const folder = await f.client.create('folder', 'Box', '100');
  const parent = await f.client.create('page', 'Parent', folder.id, ''), child = await f.client.create('page', 'Child', parent.id, '');
  f.profile.folders['dir:Docs/Box'] = { id: folder.id, title: 'Box', parent: '100' };
  f.profile.folders['dir:Docs/Box/Parent'] = { id: parent.id, title: 'Parent', parent: folder.id, remoteKind: 'page' };
  for (const [path, remote] of [['Docs/Box/Parent.md', parent], ['Docs/Box/Parent/Child.md', child]]) f.profile.pages['file:' + path] = {
    id: remote.id, title: remote.title, parent: remote.parentId, version: 1, ticket: crypto.randomUUID(), remoteAttachments: [],
  };
  const tree = await lib.preparedNotes(f.app, f.config), ids = new Map(Object.entries(f.profile.pages).map(([key, entry]) => [key.slice(5), entry.id]));
  // Use the actual converter through one normal initial publication to establish
  // source/body/input baselines, then convert the folder pair into an import alias.
  const initial = await lib.publicationReview(f.app, f.client, f.profile, tree, await f.client.catalog());
  await lib.publishSelection(f.app, f.client, f.profile, f.save, initial, ['Docs/Box/Parent.md', 'Docs/Box/Parent/Child.md']);
  Object.assign(f.client.stats, { creates: 0, updates: 0, uploads: 0 });
  const move = () => {
    for (const [path, text] of [...f.bodies]) if (path.startsWith('Docs/Box/')) { f.bodies.delete(path); f.bodies.set('Docs/New/' + path.slice('Docs/Box/'.length), text); }
    for (const path of [...f.folders]) if (path === 'Docs/Box' || path.startsWith('Docs/Box/')) { f.folders.delete(path); f.folders.add('Docs/New' + path.slice('Docs/Box'.length)); }
    lib.rekeySource(f.profile, 'Docs/Box', 'Docs/New');
  };
  return { ...f, parentId: parent.id, childId: child.id, ids, move };
}

test('normal reviewed parent-page moves require the parent selection and retain both page IDs', async () => {
  const f = await parentFixture(); f.move();
  const plan = await review(f), parentPath = 'Docs/New/Parent.md', childPath = 'Docs/New/Parent/Child.md';
  const child = plan.rows.find(row => row.path === childPath);
  assert.equal(child.status, 'Changed'); assert.ok(child.dependencies.includes(parentPath));
  await assert.rejects(publish(f, plan, [childPath]), /Also select/);
  assert.equal(f.client.stats.creates + f.client.stats.updates, 0);
  const pageIds = [...f.client.records.values()].filter(row => row.type === 'page').map(row => row.id).sort();
  await publish(f, plan, [parentPath, childPath]);
  assert.deepEqual([...f.client.records.values()].filter(row => row.type === 'page').map(row => row.id).sort(), pageIds);
  assert.equal(f.id(parentPath), f.parentId); assert.equal(f.id(childPath), f.childId);
  assert.ok(!f.profile.pages['file:' + parentPath].structureMove);
  assert.ok(!f.profile.folders['dir:Docs/New/Parent'].structureMove);
  assert.ok(f.client.records.get(f.parentId).body.storage.value.includes('pageId=' + f.childId));
  assert.equal(f.client.records.get(f.childId).parentId, f.parentId);
  assert.equal(f.stats.sourceWrites, 0);
});

test('an independent moved-page edit and a stale source invalidate ordinary structural publication', async () => {
  const f = await authorityFixture(lib);
  f.bodies.set('Docs/Renamed.md', f.bodies.get('Docs/One.md')); f.bodies.delete('Docs/One.md'); lib.rekeySource(f.profile, 'Docs/One.md', 'Docs/Renamed.md');
  const plan = await review(f); f.client.records.get(f.id('Docs/Renamed.md')).version.number++;
  await assert.rejects(publish(f, plan, ['Docs/Renamed.md']));
  assert.equal(f.client.stats.updates, 0); assert.equal((await review(f)).rows.find(row => row.path === 'Docs/Renamed.md').status, 'Conflict');
});

test('same-version body drift after a new destination folder is created stops the moved page update', async () => {
  const f = await parentFixture(); f.move(); const plan = await review(f), create = f.client.create;
  f.client.create = async (...args) => { const result = await create(...args); f.client.records.get(f.parentId).body.storage.value = '<p>Independent late edit</p>'; return result; };
  await assert.rejects(publish(f, plan, ['Docs/New/Parent.md', 'Docs/New/Parent/Child.md']));
  assert.equal(f.client.stats.updates, 0); assert.equal(f.client.records.get(f.parentId).body.storage.value, '<p>Independent late edit</p>');
});

test('replacement content review blocks a direct publisher until explicit content resolution', async () => {
  const f = await authorityFixture(lib); f.profile.pages['file:Docs/One.md'].syncContentReview = { baseText: null };
  const plan = await review(f); const row = plan.rows.find(row => row.path === 'Docs/One.md');
  assert.equal(row.status, 'Conflict'); assert.equal(row.blocker, 'sync-content-review');
  await assert.rejects(publish(f, plan, ['Docs/One.md'])); assert.equal(f.client.stats.updates, 0);
});

function indexFixture() {
  const file = { path: 'Docs/한글.md', extension: 'md', stat: { mtime: 1, size: 10 } }, root = { path: 'Docs', children: [file] };
  const disk = new Map([['Docs', { type: 'folder' }], [file.path, { type: 'file', mtime: 1, size: 10 }]]);
  const vault = { getFolderByPath: path => path === 'Docs' ? root : null, getFileByPath: path => root.children.find(item => item.path === path),
    adapter: { stat: async path => disk.get(path) ?? null, list: async path => ({ files: [...disk].filter(([key, value]) => value.type === 'file' && key.slice(0, key.lastIndexOf('/')) === path).map(([key]) => key),
      folders: [...disk].filter(([key, value]) => value.type === 'folder' && key.slice(0, key.lastIndexOf('/')) === path).map(([key]) => key) }) } };
  return { app: { vault }, config: { source: 'Docs', excludedPaths: '' }, root, file, disk };
}

test('physical/index comparison accepts current Unicode paths and ignores hidden/excluded content', async () => {
  const f = indexFixture(); f.disk.set('Docs/.hidden', { type: 'file' }); f.disk.set('Docs/Excluded.md', { type: 'file' }); f.config.excludedPaths = 'Excluded.md';
  assert.equal((await lib.assertSyncIndexReady(f.app, f.config)).verified, true);
  assert.deepEqual(await lib.assertSyncIndexReady({ vault: {} }, f.config), { verified: false, reason: 'adapter-unavailable' });
});

for (const type of ['external-move', 'extra-file', 'mtime', 'case-collision', 'normalization-collision']) test('physical stale index blocks publication: ' + type, async () => {
  const f = indexFixture();
  if (type === 'external-move') { f.disk.set('Docs/New.md', f.disk.get(f.file.path)); f.disk.delete(f.file.path); }
  if (type === 'extra-file') f.disk.set('Docs/New.md', { type: 'file' });
  if (type === 'mtime') f.disk.get(f.file.path).mtime++;
  if (type === 'case-collision') { f.root.children.push({ path: 'Docs/X.md', stat: {} }, { path: 'Docs/x.md', stat: {} }); f.disk.set('Docs/X.md', { type: 'file' }); f.disk.set('Docs/x.md', { type: 'file' }); }
  if (type === 'normalization-collision') { const path = f.file.path.normalize('NFD'); f.root.children.push({ path, stat: {} }); f.disk.set(path, { type: 'file' }); }
  await assert.rejects(lib.assertSyncIndexReady(f.app, f.config), error => error.code === 'sync-index-stale');
});

test('normal preparation checks the real adapter before reading stale indexed notes', async () => {
  const f = indexFixture(); let reads = 0;
  f.app.vault.read = async () => { reads++; return 'local'; };
  f.disk.set('Docs/Moved.md', f.disk.get(f.file.path)); f.disk.delete(f.file.path);
  await assert.rejects(lib.preparedNotes(f.app, f.config), error => error.code === 'sync-index-stale');
  assert.equal(reads, 0);
  f.app.vault.getFolderByPath = () => null;
  await assert.rejects(lib.preparedNotes(f.app, f.config), error => error.code === 'sync-index-stale');
});

test('explicit opt-outs stop selected and direct publication before mutation', async()=>{
  const f=await authorityFixture(lib), path='Docs/One.md';
  for(const text of [
    '---\nconfluence-sync-publish: false\n---\nDraft',
    'Shared?\n<!-- cfs:local-only -->\nPrivate',
    '---\nconfluence-sync-publish: false\nPrivate',
  ]) {
    f.bodies.set(path,text);
    const plan=await review(f),row=plan.rows.find(item=>item.path===path);
    assert.equal(row.status,'Conflict');
    assert.doesNotMatch(row.reason,/Private/);
    await assert.rejects(publish(f,plan,[path]));
    const tree=await lib.preparedNotes(f.app,f.config);
    assert.equal(tree.notes.find(n=>n.path===path).original,text);
    const writer=new lib.Publisher(f.client,f.app,f.profile,f.save);
    await assert.rejects(writer.publish(tree,await f.client.catalog()),/local only/);
    assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  }
});

test('ordinary paths, headings and property examples do not opt a note out of publication',async()=>{
  const f=await authorityFixture(lib), path='Docs/One.md';
  const text=[
    '## 개발 진행 사항', 'AI 작업 진행 상황: test', '## 개인 작업 메모',
    '[note](obsidian://open?vault=Example)', '[draft](file:///Users/Example/Documents)',
    'C:\\Users\\Example\\notes', '/home/example/files', '/Users/Example/Notes',
    'Example configuration', 'confluence-sync-publish: false',
  ].join('\n');
  f.bodies.set(path,text);
  const plan=await review(f);
  assert.equal(plan.rows.find(row=>row.path===path).status,'Changed');
  await publish(f,plan,[path]);
  assert.equal(f.client.stats.updates,1);
  assert.equal(f.bodies.get(path),text);
});
