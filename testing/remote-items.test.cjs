const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const bundle = readFileSync(join(__dirname, '../main.js'), 'utf8');
const extra = bundle.includes('async function reviewRemoteItems(') ? '' : readFileSync(join(__dirname, '../src/remote-items.js'), 'utf8');
const lib = new Function('require', 'module', bundle + '\n' + extra + '\nreturn {reviewRemoteItems,prepareRemoteTrash,applyRemoteTrash,reconcileRemoteTrash,finishRemoteTrash,validatedConfig,publicationTarget,digest,ApiError,REMOTE_ITEMS_STALE};')(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });
const { fixtureConfig, memoryCloud } = require('./fixtures.cjs');

test('trash revalidation reads selected ancestry instead of unrelated branch details', async () => {
  const f = fixture(); f.record('201'); f.record('202', 'page', '201');
  for (let index = 0; index < 40; index++) f.record(String(400 + index), 'page');
  const plan = await f.prepare(['202']);
  const reads = [], page = f.client.page;
  f.client.page = async id => { reads.push(String(id)); return page(id); };
  const result = await f.apply(plan);
  assert.equal(result.trashed, 1); assert.equal(f.deletes, 1);
  assert.ok(reads.every(id => ['201', '202'].includes(id)), 'unrelated page metadata/body was fetched again');
  assert.ok(reads.includes('201') && reads.includes('202'));
  assert.ok(reads.length < 25, 'a single selection should have a bounded detail-read count');
  console.log('Single-item trash with 40 unrelated pages: ' + reads.length + ' metadata/body reads');
});

function fixture() {
  const config = lib.validatedConfig({ ...fixtureConfig, language: 'en', connectionMode: 'publisher', allowPublish: false });
  config.connectionContext = { epoch: 1 };
  const client = memoryCloud(config), profile = { pages: {}, folders: {}, imports: {} };
  const text = new Map([['Docs/Original.md', 'Unsaved local original']]), folders = new Set(['Docs']);
  const file = path => text.has(path) ? { path, extension: 'md' } : null;
  const app = { vault: {
    getFileByPath: file, getFolderByPath: path => folders.has(path) ? { path, children: [] } : null,
    getAbstractFileByPath: path => file(path) ?? (folders.has(path) ? { path, children: [] } : null),
    read: async entry => text.get(entry.path), create: async (path, value) => { assert.ok(!path.startsWith('Docs/')); assert.ok(!text.has(path)); text.set(path, value); return file(path); },
    createFolder: async path => folders.add(path),
  } };
  const record = (id, type = 'folder', parentId = '100', title = 'Folder ' + id) => {
    const item = { id, type, parentId, title, status: 'current', spaceId: '300', version: { number: 1 }, body: { storage: { value: '<p>Shared remote body ' + id + '</p>' } } };
    client.records.set(id, item); return item;
  };
  let disk, deletes = 0, saves = 0;
  client.catalog = async () => new Map([...client.records].filter(([, item]) => item.status === 'current').map(([id, item]) => [id, structuredClone(item)]));
  client.directChildren = async (_kind, id) => [...client.records.values()].filter(item => item.status === 'current' && item.parentId === id).map(item => structuredClone(item));
  client.page = async id => {
    const item = client.records.get(id); if (!item) throw new lib.ApiError('GET', 404);
    return structuredClone(item);
  };
  client.get = async route => client.page(route.split('/').at(-1));
  client.trash = async (_kind, id) => { deletes++; client.records.get(id).status = 'trashed'; };
  const save = async () => { saves++; disk = structuredClone(profile); };
  config.verifyRemoteTrashPersistence = async job => assert.deepEqual(disk?.remoteTrash ?? null, job);
  const review = () => lib.reviewRemoteItems(app, client, profile);
  const prepare = async ids => lib.prepareRemoteTrash(app, client, profile, await review(), ids);
  const apply = (plan, control) => lib.applyRemoteTrash(app, client, profile, save, plan, control);
  return { config, client, profile, app, record, text, folders, file, save, review, prepare, apply,
    get disk() { return disk; }, get deletes() { return deletes; }, get saves() { return saves; } };
}

test('read-only remote list shows unlinked folders/pages without writes or imports; manual mode does not require automatic-publish consent', async () => {
  const f = fixture(); f.record('201'); f.record('202', 'page', '201', 'Shared note'); f.client.readOnly = true;
  const before = [...f.text], plan = await f.review();
  assert.equal(plan.rows.length, 2); assert.ok(plan.rows.every(row => row.selectable));
  assert.deepEqual(plan.rows.find(row => row.id === '201').children, ['202']);
  assert.deepEqual([...f.text], before); assert.equal(f.saves, 0); assert.equal(f.deletes, 0);
  assert.deepEqual(f.profile, { pages: {}, folders: {}, imports: {} });
});

test('remote-only empty folder can be trashed independently and journal/verified backup survives until finish', async () => {
  const f = fixture(); f.record('201');
  const plan = await f.prepare(['201']), result = await f.apply(plan);
  assert.equal(result.trashed, 1); assert.equal(result.remaining.length, 0); assert.equal(f.deletes, 1);
  assert.equal(f.disk.remoteTrash.rows[0].state, 'confirmed');
  const backup = JSON.parse(f.text.get(result.backupPaths[0])); assert.equal(backup.snapshot.id, '201');
  assert.equal(backup.snapshot.kind, 'folder'); assert.equal(f.text.get('Docs/Original.md'), 'Unsaved local original');
  const id = f.profile.remoteTrash.id;
  await lib.finishRemoteTrash(f.app, f.client, f.profile, f.save);
  assert.ok(!f.profile.remoteTrash); assert.equal(f.profile.remoteTrashHistory[id].state, 'complete');
  assert.equal(f.deletes, 1); assert.deepEqual(f.profile.pages, {});
});

test('content-bearing folders require explicit every-child selection and execute deepest first with all backups before first delete', async () => {
  const f = fixture(); f.record('201'); f.record('202', 'page', '201'); f.record('203', 'folder', '201');
  await assert.rejects(f.prepare(['201']), /every child/);
  await assert.rejects(f.prepare(['201', '202']), /every child/);
  const order = [], trash = f.client.trash;
  f.client.trash = async (kind, id) => { assert.equal([...f.text.keys()].filter(path => path.includes('/Remote backups/')).length, 3); order.push(id); return trash(kind, id); };
  const result = await f.apply(await f.prepare(['201', '202', '203']));
  assert.equal(result.trashed, 3); assert.equal(order.at(-1), '201');
  assert.ok(result.backupPaths.every(path => !path.startsWith('Docs/')));
});

test('trash preserves active mapping IDs and source bytes, marks positive evidence and never recreates remote content', async () => {
  const f = fixture(); f.record('202', 'page');
  f.profile.pages['file:Docs/Original.md'] = { id: '202', version: 1, parent: '100', title: 'Folder 202', bodyHash: 'baseline' };
  const result = await f.apply(await f.prepare(['202'])), entry = f.profile.pages['file:Docs/Original.md'];
  assert.equal(result.trashed, 1); assert.equal(entry.id, '202'); assert.equal(entry.remoteRemoved.evidence, 'delete-success');
  assert.equal(entry.remoteRemoved.id, '202'); assert.equal(f.text.get('Docs/Original.md'), 'Unsaved local original');
  assert.equal(f.client.stats.creates, 0); assert.equal(f.client.stats.updates, 0);
});

test('reviewed version/body/attachment/child/parent/title/mapping/settings changes reject all writes', async () => {
  const mutations = [
    f => f.client.records.get('201').version.number++,
    f => { f.client.records.get('201').body.storage.value = '<p>Someone else edited</p>'; },
    f => { f.client.attachments = async () => [{ id: 'att900', title: 'Added.png', fileSize: 1, version: { number: 1 } }]; },
    f => f.record('202', 'page', '201'),
    f => { f.client.records.get('201').parentId = '999'; },
    f => { f.client.records.get('201').title = 'New title'; },
    f => { f.profile.pages['file:Docs/Original.md'] = { id: '201' }; },
    f => { f.config.email = 'different@example.com'; },
    f => { f.config.connectionContext.epoch++; },
    f => { f.config.excludedPaths = 'Folder 201.md'; },
  ];
  for (const mutate of mutations) {
    const f = fixture(); f.record('201', 'page'); const plan = await f.prepare(['201']); mutate(f);
    await assert.rejects(f.apply(plan)); assert.equal(f.deletes, 0); assert.ok(!f.profile.remoteTrash);
  }
});

test('prepare invalidates stale list version and exact child selection rather than accepting hidden growth', async () => {
  const f = fixture(); f.record('201'); const review = await f.review(); f.record('202', 'page', '201');
  await assert.rejects(lib.prepareRemoteTrash(f.app, f.client, f.profile, review, ['201']));
  assert.equal(f.deletes, 0);
});

test('outside/cyclic/unknown-type/foreign-space/invalid-version content cannot be selected; root never enters list', async () => {
  const mutations = [
    f => { f.client.records.get('201').parentId = '999'; },
    f => { f.client.records.get('201').parentId = '201'; },
    f => { f.client.records.get('201').type = 'whiteboard'; },
    f => { f.client.records.get('201').spaceId = '999'; },
    f => { delete f.client.records.get('201').version; },
  ];
  for (const mutate of mutations) { const f = fixture(); f.record('201'); mutate(f); const review = await f.review(); assert.equal(review.rows[0].selectable, false); await assert.rejects(lib.prepareRemoteTrash(f.app, f.client, f.profile, review, ['201'])); assert.equal(f.deletes, 0); }
  const f = fixture(); f.record('100'); await assert.rejects(f.review());
});

test('unsupported descendants and inconsistent direct child visibility prevent deleting a parent', async () => {
  const f = fixture(); f.record('201'); f.record('202', 'whiteboard', '201');
  await assert.rejects(f.prepare(['201', '202']));
  f.client.records.delete('202'); f.client.directChildren = async () => [{ id: '999', type: 'page', title: 'Hidden child', status: 'current', parentId: '201' }];
  assert.equal((await f.review()).rows[0].selectable, false); assert.equal(f.deletes, 0);
});

test('folder, ancestor and mapped-path exclusions all protect remote-only children', async () => {
  for (const rule of ['Folder 201/', 'Folder 201/Child.md']) {
    const f = fixture(); f.record('201'); f.record('202', 'page', '201', 'Child'); f.config.excludedPaths = rule;
    assert.equal((await f.review()).rows.find(row => row.id === '202').selectable, false); assert.equal(f.deletes, 0);
  }
  const f = fixture(); f.record('201', 'page'); f.profile.pages['file:Docs/Protected.md'] = { id: '201' }; f.config.excludedPaths = 'Protected.md';
  assert.equal((await f.review()).rows[0].selectable, false);
});

test('logical folder alias exclusion protects actual remote distinguished name', async () => {
  const f = fixture(); const folder = f.record('201'); folder.title = 'Folder 201 (Confluence)'; f.config.excludedPaths = 'Logical/';
  f.client.folderNameProperty = async () => ({ id: '900', key: 'confluence-folder-sync.logical-folder-name', version: { number: 1 }, value: { schema: 'confluence-folder-sync/folder-name/v1', rootId: '100', folderId: '201', spaceId: '300', parentId: '100', remoteTitle: folder.title, localName: 'Logical' } });
  assert.equal((await f.review()).rows[0].selectable, false); assert.equal(f.deletes, 0);
});

test('shared owners, pending publication and structural aliases cannot become trash candidates', async () => {
  const mutations = [
    f => { f.config.workingOwners = () => [{ target: 'foreign', path: 'file:Other/Note.md' }]; },
    f => { f.config.folderOwners = () => [{ target: 'foreign', path: 'dir:Other/Note' }]; },
    f => { f.config.pendingRemoteItem = () => true; },
    f => { f.profile.pages['file:Docs/Original.md'] = { id: '201', pending: {} }; },
    f => { f.profile.folders['dir:Docs/Parent'] = { id: '201', remoteKind: 'page' }; },
    f => { f.profile.localPathOperation = {}; },
    f => { f.profile.remoteLinkReleasePending = {}; },
  ];
  for (const mutate of mutations) { const f = fixture(); f.record('201', 'page'); mutate(f); assert.equal((await f.review()).rows[0].selectable, false); assert.equal(f.deletes, 0); }
});

test('backup write/readback failures or missing journal verification never issue DELETE', async () => {
  for (const mode of ['write', 'readback', 'journal-missing', 'journal-false', 'save']) {
    const f = fixture(); f.record('201'); const plan = await f.prepare(['201']);
    let save = f.save;
    if (mode === 'write') f.app.vault.create = async () => { throw new Error('disk full'); };
    if (mode === 'readback') f.app.vault.read = async () => 'corrupt';
    if (mode === 'journal-missing') delete f.config.verifyRemoteTrashPersistence;
    if (mode === 'journal-false') f.config.verifyRemoteTrashPersistence = async () => false;
    if (mode === 'save') save = async () => { throw new Error('save failed'); };
    await assert.rejects(lib.applyRemoteTrash(f.app, f.client, f.profile, save, plan)); assert.equal(f.deletes, 0);
  }
});

test('children or source ownership changed during intent save stop the write with a known-unstarted journal', async () => {
  for (const mutation of [f => f.record('202', 'page', '201'), f => { f.config.workingOwners = () => [{ target: 'other', path: 'file:Other/Note.md' }]; }]) {
    const f = fixture(); f.record('201'); const plan = await f.prepare(['201']);
    const save = async () => { if (f.profile.remoteTrash?.rows.some(row => row.state === 'started')) mutation(f); await f.save(); };
    const result = await lib.applyRemoteTrash(f.app, f.client, f.profile, save, plan);
    assert.equal(f.deletes, 0); assert.equal(result.remaining.length, 1); assert.equal(f.profile.remoteTrash.rows[0].state, 'planned');
    await lib.finishRemoteTrash(f.app, f.client, f.profile, f.save); assert.ok(!f.profile.remoteTrash);
  }
});

test('lost DELETE response survives restart; 404/current never prove trash or allow retry/finish', async () => {
  const f = fixture(); f.record('201'); let attempts = 0;
  f.client.trash = async () => { attempts++; throw new Error('lost response'); };
  const result = await f.apply(await f.prepare(['201'])); assert.equal(result.remaining.length, 1);
  assert.equal(f.disk.remoteTrash.rows[0].state, 'started');
  Object.assign(f.profile, structuredClone(f.disk)); f.config.connectionContext = { epoch: 99 };
  await lib.reconcileRemoteTrash(f.app, f.client, f.profile, f.save); assert.equal(f.profile.remoteTrash.rows[0].state, 'started');
  f.client.page = async () => { throw new lib.ApiError('GET', 404); }; f.client.get = async () => { throw new lib.ApiError('GET', 404); };
  await lib.reconcileRemoteTrash(f.app, f.client, f.profile, f.save);
  await assert.rejects(lib.finishRemoteTrash(f.app, f.client, f.profile, f.save), /uncertain/);
  await assert.rejects(async () => f.apply(await f.prepare(['201']))); assert.equal(attempts, 1);
});

test('positive trashed read reconciles a lost response without another DELETE and marks retained mapping', async () => {
  const f = fixture(); f.record('201', 'page'); f.profile.pages['file:Docs/Original.md'] = { id: '201' };
  let attempts = 0; f.client.trash = async () => { attempts++; f.client.records.get('201').status = 'trashed'; throw new Error('lost response'); };
  await f.apply(await f.prepare(['201'])); assert.equal(f.profile.remoteTrash.rows[0].state, 'started');
  const result = await lib.reconcileRemoteTrash(f.app, f.client, f.profile, f.save);
  assert.equal(result.trashed, 1); assert.equal(attempts, 1); assert.equal(f.profile.pages['file:Docs/Original.md'].remoteRemoved.evidence, 'explicit-trashed-read');
  await lib.finishRemoteTrash(f.app, f.client, f.profile, f.save); assert.equal(attempts, 1);
});

test('401/403 denial preserves successful earlier trash, does not retry, and can finish remaining work', async () => {
  for (const status of [401, 403]) {
    const f = fixture(); f.record('201'); f.record('202'); const trash = f.client.trash; let calls = 0;
    f.client.trash = async (kind, id) => { calls++; if (id === '202') throw new lib.ApiError('DELETE', status); return trash(kind, id); };
    const result = await f.apply(await f.prepare(['201', '202'])); assert.equal(result.trashed, 1); assert.equal(result.remaining.length, 1); assert.equal(calls, 2);
    assert.equal(f.profile.remoteTrash.rows[1].state, 'denied');
    await lib.reconcileRemoteTrash(f.app, f.client, f.profile, f.save); assert.equal(calls, 2);
    await lib.finishRemoteTrash(f.app, f.client, f.profile, f.save); assert.equal(calls, 2);
  }
});

test('DELETE404 is uncertain rather than rejected or retried', async () => {
  const f = fixture(); f.record('201'); let attempts = 0; f.client.trash = async () => { attempts++; throw new lib.ApiError('DELETE', 404); };
  await f.apply(await f.prepare(['201'])); assert.equal(f.profile.remoteTrash.rows[0].state, 'started');
  await assert.rejects(lib.finishRemoteTrash(f.app, f.client, f.profile, f.save)); assert.equal(attempts, 1);
});

test('cancellation after DELETE awaits successful completion and durably records it before stopping next item', async () => {
  const f = fixture(); f.record('201'); f.record('202'); const trash = f.client.trash; let cancelled = false;
  f.client.trash = async (...args) => { await trash(...args); cancelled = true; };
  const check = () => { if (cancelled) { const error = new Error('cancelled'); error.name = 'AbortError'; throw error; } };
  const result = await f.apply(await f.prepare(['201', '202']), { check });
  assert.equal(result.trashed, 1); assert.equal(result.remaining.length, 1); assert.equal(f.deletes, 1); assert.equal(f.disk.remoteTrash.rows[0].state, 'confirmed');
});

test('read-only connections can browse and select for import but cannot trash', async () => {
  const f = fixture(); f.record('201'); f.config.connectionMode = 'read-only';
  assert.ok((await f.review()).rows[0].selectable); const plan = await f.prepare(['201']);
  await assert.rejects(f.apply(plan), /read-only/); assert.equal(f.deletes, 0);
});

test('display titles cannot escape backup root, even when they resemble path traversal', async () => {
  const f = fixture(); f.record('201', 'folder', '100', '../../Docs/Original.md');
  const result = await f.apply(await f.prepare(['201'])); assert.equal(result.trashed, 1);
  assert.ok(result.backupPaths[0].startsWith('Incoming/Remote backups/')); assert.ok(result.backupPaths[0].endsWith('/folder-201.json'));
  assert.equal(f.text.get('Docs/Original.md'), 'Unsaved local original');
});
