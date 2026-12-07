const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
let source = readFileSync(join(__dirname, '../main.js'), 'utf8');
if (!source.includes('const REMOVED_LINKS_STALE')) source += '\n' + readFileSync(join(__dirname, '../src/remote-link-release.js'), 'utf8');
const lib = new Function('require', 'module', source + '\nreturn {reviewRemovedRemoteLinks,applyRemovedRemoteLinks,restoreRemovedRemoteLinks,reconcileRemovedRemoteLinks,cancelRemovedRemoteLinks,validatedConfig,publicationTarget,preparedNotes,publicationReview,publishSelection,authoritativeReview,publishAuthoritative,digest,automaticCandidates};')(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });
const { authorityFixture } = require('./authoritative-fixture.cjs');

async function fixture() {
  const f = await authorityFixture(lib);
  let disk = null;
  const save = async () => { disk = structuredClone(f.profile); };
  f.config.verifyRemoteLinkPersistence = async expected => {
    if (JSON.stringify(expected) !== JSON.stringify(disk)) throw new Error('saved profile does not match');
  };
  const add = async (group = 'pages', key = 'file:Docs/One.md', id = f.id('Docs/One.md')) => {
    const kind = group === 'pages' ? 'page' : 'folder', job = crypto.randomUUID(), time = '2026-12-07T00:00:00.000Z';
    f.profile[group][key] ??= { id, title: kind === 'folder' ? 'Old' : 'One', parent: '100', remoteKind: kind };
    const snapshot = { id, kind, parent: '100', version: 1, title: f.profile[group][key].title, storage: kind === 'page' ? '<p>Old text</p>' : null };
    const path = 'Incoming/Remote backups/proof-' + id + '.json';
    const text = JSON.stringify({ schema: 'confluence-remote-trash-backup/v1', target: lib.publicationTarget(f.config), snapshot });
    await f.vault.create(path, text);
    const backup = { path, hash: await lib.digest(text) };
    const row = { id, kind, snapshot, state: 'confirmed', evidence: 'delete-success', completedAt: time, backup };
    f.profile.remoteTrashHistory ??= {};
    f.profile.remoteTrashHistory[job] = { target: lib.publicationTarget(f.config), state: 'complete', rows: [row] };
    f.profile[group][key].remoteRemoved = { id, job, evidence: row.evidence, time, backup };
    f.client.records.delete(id);
    await save();
    return { group, key, id, marker: f.profile[group][key].remoteRemoved };
  };
  await add();
  return { ...f, save, add, get disk() { return disk; }, set disk(value) { disk = value; },
    review: () => lib.reviewRemovedRemoteLinks(f.app, f.client, f.profile),
    apply: (review, keys = ['file:Docs/One.md'], saving = save) => lib.applyRemovedRemoteLinks(f.app, f.client, f.profile, saving, review, keys),
  };
}
function noRemoteMutation(f) {
  assert.equal(f.client.stats.creates + f.client.stats.updates + f.client.stats.uploads + (f.client.stats.trashes ?? 0), 0);
}
test('removed-link preview reads confirmed proof without mutation and never infers removal from missing catalog', async () => {
  const f = await fixture(), before = JSON.stringify(f.profile), files = [...f.bodies];
  f.client.records.delete(f.id('Docs/Two.md'));
  const review = await f.review();
  assert.equal(review.rows.length, 1); assert.equal(review.rows[0].selectable, true);
  assert.equal(JSON.stringify(f.profile), before); assert.deepEqual([...f.bodies], files); noRemoteMutation(f);
});
test('explicit release archives original links and keeps source bytes; only later manual publication offers New', async () => {
  const f = await fixture(), original = structuredClone(f.profile.pages['file:Docs/One.md']), text = f.bodies.get('Docs/One.md');
  f.client.readOnly = true;
  const result = await f.apply(await f.review());
  assert.equal(result.released, 1); assert.equal(f.profile.remoteLinkReleasePending, undefined);
  assert.equal(f.profile.pages['file:Docs/One.md'], undefined);
  const archive = Object.values(f.profile.remoteLinkReleases)[0];
  assert.equal(archive.state, 'released'); assert.deepEqual(archive.entries[0].entry, original);
  assert.equal(f.bodies.get('Docs/One.md'), text); assert.equal(f.stats.sourceWrites, 0); noRemoteMutation(f);
  const tree = await lib.preparedNotes(f.app, f.config);
  const normal = await lib.publicationReview(f.app, f.client, f.profile, tree, await f.client.catalog());
  assert.equal(normal.rows.find(row => row.path === 'Docs/One.md').status, 'New');
  assert.deepEqual(lib.automaticCandidates(normal, f.profile, tree, f.config), []);
});
test('changed marker, backup, independent owner, restore, excluded path and pending jobs block release', async () => {
  for (const mutate of [
    f => { f.profile.pages['file:Docs/One.md'].remoteRemoved.evidence = 'assumed-404'; },
    f => { f.bodies.set(f.profile.pages['file:Docs/One.md'].remoteRemoved.backup.path, 'tampered'); },
    f => { f.config.workingOwners = () => [{ target: 'other', path: 'file:Docs/One.md' }]; },
    f => { f.client.records.set(f.id('Docs/One.md'), { id: f.id('Docs/One.md'), status: 'current' }); },
    f => { f.config.excludedPaths = 'One.md'; },
    f => { f.profile.remoteTrash = { state: 'pending' }; },
    f => { f.profile.pages['file:Docs/One.md'].pending = {}; },
  ]) {
    const f = await fixture(), review = await f.review(); mutate(f);
    const before = JSON.stringify(f.profile);
    assert.equal((await f.review()).rows[0].selectable, false);
    await assert.rejects(f.apply(review)); assert.equal(JSON.stringify(f.profile), before); noRemoteMutation(f);
  }
});
test('selection rejects duplicates, unknown keys and parent/child dependency omissions', async () => {
  const f = await fixture();
  await f.add('folders', 'dir:Docs/Old', '700');
  await f.add('pages', 'file:Docs/Old/Note.md', '701');
  const review = await f.review();
  for (const keys of [[], ['file:Docs/One.md', 'file:Docs/One.md'], ['file:Docs/unknown.md'], ['dir:Docs/Old'], ['file:Docs/Old/Note.md']]) await assert.rejects(f.apply(review, keys));
  const result = await f.apply(review, ['dir:Docs/Old', 'file:Docs/Old/Note.md']);
  assert.equal(result.released, 2); assert.ok(f.profile.pages['file:Docs/One.md']); noRemoteMutation(f);
});
test('backup failure leaves active links and no prepared intent', async () => {
  const f = await fixture(), review = await f.review(), before = JSON.stringify(f.profile);
  f.vault.create = async () => { throw new Error('backup disk failure'); };
  await assert.rejects(f.apply(review), /backup disk/);
  assert.equal(JSON.stringify(f.profile), before); noRemoteMutation(f);
});
test('prepared save failure keeps protective links and pending hold; no publication is enabled', async () => {
  const f = await fixture(), review = await f.review();
  await assert.rejects(f.apply(review, ['file:Docs/One.md'], async () => { throw new Error('prepare save failed'); }), /prepare save/);
  assert.ok(f.profile.pages['file:Docs/One.md'].remoteRemoved); assert.ok(f.profile.remoteLinkReleasePending); noRemoteMutation(f);
  assert.equal((await lib.reconcileRemovedRemoteLinks(f.app, f.client, f.profile, async () => { throw new Error('no recovery save expected'); })).released, 0);
  assert.equal(f.profile.remoteLinkReleasePending, undefined); assert.ok(f.profile.pages['file:Docs/One.md']);
});
test('saved prepared intent recovers after final save failure without touching Confluence', async () => {
  const f = await fixture(), review = await f.review(); let writes = 0;
  await assert.rejects(f.apply(review, ['file:Docs/One.md'], async () => {
    if (++writes === 2) throw new Error('final save failed'); await f.save();
  }), /final save/);
  assert.ok(f.profile.remoteLinkReleasePending); assert.ok(f.profile.pages['file:Docs/One.md']);
  assert.equal((await lib.reconcileRemovedRemoteLinks(f.app, f.client, f.profile, f.save)).released, 1);
  assert.equal(f.profile.remoteLinkReleasePending, undefined); assert.equal(f.profile.pages['file:Docs/One.md'], undefined); noRemoteMutation(f);
});
test('final save succeeded but readback response failed: recovery recognizes committed snapshot without another save', async () => {
  const f = await fixture(), review = await f.review(); let reads = 0;
  const verify = f.config.verifyRemoteLinkPersistence;
  f.config.verifyRemoteLinkPersistence = async expected => { if (++reads === 2) throw new Error('readback lost'); return verify(expected); };
  await assert.rejects(f.apply(review), /readback lost/);
  assert.ok(f.profile.remoteLinkReleasePending); assert.ok(f.profile.pages['file:Docs/One.md']);
  f.config.verifyRemoteLinkPersistence = verify;
  assert.equal((await lib.reconcileRemovedRemoteLinks(f.app, f.client, f.profile, async () => { throw new Error('unexpected second save'); })).released, 1);
  assert.equal(f.profile.pages['file:Docs/One.md'], undefined); noRemoteMutation(f);
});
test('restored remote after prepared persistence blocks local commit and permits verified cancellation', async () => {
  const f = await fixture(), review = await f.review(), id = f.id('Docs/One.md');
  await assert.rejects(f.apply(review, ['file:Docs/One.md'], async () => { await f.save(); f.client.records.set(id, { id, status: 'current' }); }));
  assert.ok(f.profile.remoteLinkReleasePending); assert.ok(f.profile.pages['file:Docs/One.md']);
  assert.equal((await lib.cancelRemovedRemoteLinks(f.app, f.client, f.profile, f.save)).released, 0);
  assert.equal(f.profile.remoteLinkReleasePending, undefined); assert.ok(f.profile.pages['file:Docs/One.md']);
  assert.equal(Object.values(f.profile.remoteLinkReleases)[0].state, 'cancelled'); noRemoteMutation(f);
});
test('missing readback hook and drifted context refuse release without dropping links', async () => {
  for (const mode of ['hook', 'context']) {
    const f = await fixture(), review = await f.review(), before = JSON.stringify(f.profile);
    if (mode === 'hook') delete f.config.verifyRemoteLinkPersistence; else f.config.connectionContext = 'new-context';
    await assert.rejects(f.apply(review)); assert.equal(JSON.stringify(f.profile), before); noRemoteMutation(f);
  }
});
test('restored same ID is acknowledged without rebasing or hiding independent edits', async () => {
  const f = await fixture(), entry = structuredClone(f.profile.pages['file:Docs/One.md']), id = entry.id;
  f.client.records.set(id, { id, type: 'page', title: entry.title, parentId: entry.parent, status: 'current', spaceId: f.client.spaceId,
    version: { number: entry.version + 1 }, body: { storage: { value: '<p>Colleague restored and edited this page</p>' } } });
  const review = await f.review(); assert.equal(review.rows[0].action, 'restore'); assert.equal(review.rows[0].selectable, true);
  await assert.rejects(f.apply(review));
  const result = await lib.restoreRemovedRemoteLinks(f.app, f.client, f.profile, f.save, review, ['file:Docs/One.md']);
  assert.equal(result.restored, 1); assert.equal(result.released, 0);
  const next = { ...entry }; delete next.remoteRemoved;
  assert.deepEqual(f.profile.pages['file:Docs/One.md'], next);
  assert.equal(f.bodies.get('Docs/One.md'), 'Local one'); noRemoteMutation(f);
  const normal = await lib.publicationReview(f.app, f.client, f.profile, await lib.preparedNotes(f.app, f.config), await f.client.catalog());
  assert.equal(normal.rows.find(row => row.path === 'Docs/One.md').status, 'Conflict');
});
test('restore acknowledgement is stale if its body/version changes after preview', async () => {
  const f = await fixture(), entry = f.profile.pages['file:Docs/One.md'], id = entry.id;
  f.client.records.set(id, { id, type: 'page', title: entry.title, parentId: entry.parent, status: 'current', spaceId: f.client.spaceId,
    version: { number: entry.version }, body: { storage: { value: '<p>Restored</p>' } } });
  const review = await f.review(), before = JSON.stringify(f.profile);
  f.client.records.get(id).version.number++;
  await assert.rejects(lib.restoreRemovedRemoteLinks(f.app, f.client, f.profile, f.save, review, ['file:Docs/One.md']));
  assert.equal(JSON.stringify(f.profile), before); noRemoteMutation(f);
});
