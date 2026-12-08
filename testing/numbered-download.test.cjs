const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { fixture, remote, own, metadata } = require('./local-paths-fixture.cjs');
const runtime = readFileSync('main.js', 'utf8');
const lib = new Function('require', 'module', runtime + `
fromStorage = async body => body.replace(/<[^>]+>/g, '') + '\\n';
return {prepareSyncChanges, reviewWorkingFolder, applyWorkingFolder, applySyncRecovery, resumeSyncRecovery, publicationTarget, ApiError};
`)(() => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

function setup(dirs = ['Docs'], text = {}) {
  const f = fixture(dirs, text);
  f.config.verifySyncRecoveryPersistence = async expected => {
    assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)], expected);
    return true;
  };
  const page = f.client.page;
  f.client.page = async (id, ...args) => {
    if (!f.client.records.has(id)) throw new lib.ApiError('GET', 404);
    return page(id, ...args);
  };
  return f;
}
function renameRemote(f, id, title, body) {
  const page = f.client.records.get(id);
  page.title = title;
  page.version.number++;
  if (body !== undefined) page.body.storage.value = body;
}
const check = f => lib.prepareSyncChanges(f.app, f.client, f.profile);
const downloadReview = f => lib.reviewWorkingFolder(f.app, f.client, f.profile);
const download = (f, review, ids) => lib.applyWorkingFolder(f.app, f.client, f.profile, f.save, review, ids, () => {});
const recover = (f, review) => lib.applySyncRecovery(f.app, f.client, f.profile, f.save,
  review.recovery, review.recovery.rows.filter(row => row.selectable).map(row => row.key));
const assertNoRemoteWrites = f => assert.deepEqual(f.client.stats, { creates: 0, updates: 0, uploads: 0 });
const sourcePaths = f => [...f.bodies.keys()].filter(path => path.startsWith('Docs/')).sort();

test('number exchange on another PC follows existing IDs and retains unpublished text and links', async () => {
  const a = setup(), b = setup();
  for (const f of [a, b]) {
    await own(f, 'Docs/01. TBL_AUTH_USER.md', '201');
    await own(f, 'Docs/02. TBL_BRAND.md', '202');
  }
  b.client.records = a.client.records;
  b.client.catalog = a.client.catalog;
  b.client.page = a.client.page;
  b.bodies.set('Docs/01. TBL_AUTH_USER.md', 'Base\nPC B unpublished edits\n');
  b.bodies.set('Docs/Index.md', '[[01. TBL_AUTH_USER|User]]\n[Brand](02.%20TBL_BRAND.md)\n');
  const before = structuredClone(b.profile.pages['file:Docs/01. TBL_AUTH_USER.md']);
  renameRemote(a, '201', '02. TBL_AUTH_USER');
  renameRemote(a, '202', '01. TBL_BRAND');
  const review = await check(b);
  assert.equal(review.rows.filter(row => row.group === 'Recovery').length, 2);
  assert.ok(!review.rows.some(row => row.group === 'Incoming' && ['201', '202'].includes(row.id)));
  const result = await recover(b, review);
  assert.equal(result.verified, true);
  assert.equal(result.moved, 2);
  assert.deepEqual(sourcePaths(b), ['Docs/01. TBL_BRAND.md', 'Docs/02. TBL_AUTH_USER.md', 'Docs/Index.md']);
  assert.equal(b.bodies.get('Docs/02. TBL_AUTH_USER.md'), 'Base\nPC B unpublished edits\n');
  assert.equal(b.profile.pages['file:Docs/02. TBL_AUTH_USER.md'].id, '201');
  for (const key of ['sourceHash', 'inputHash', 'bodyHash']) {
    assert.equal(b.profile.pages['file:Docs/02. TBL_AUTH_USER.md'][key], before[key]);
  }
  assert.match(b.bodies.get('Docs/Index.md'), /02\. TBL_AUTH_USER/);
  assert.match(b.bodies.get('Docs/Index.md'), /01\.%20TBL_BRAND\.md/);
  const after = await downloadReview(b);
  assert.equal(after.rows.find(row => row.id === '201').status, 'Local changes');
  assert.equal(after.rows.find(row => row.id === '202').status, 'Unchanged');
  assertNoRemoteWrites(a);
  assertNoRemoteWrites(b);
});

test('a direct download identifies a numbered rename as connection recovery before reading its body', async () => {
  const f = setup(['Docs', 'Docs/DB']);
  remote(f, '301', 'folder', 'DB');
  metadata(f, '301', 'DB');
  f.profile.folders['dir:Docs/DB'] = { id: '301', title: 'DB', parent: '100', remoteKind: 'folder', localName: 'DB' };
  await own(f, 'Docs/DB/15. TBL_CONTRACT.md', '201', 'Base\n', '301');
  renameRemote(f, '201', '01. TBL_CONTRACT');
  let attachmentReads = 0;
  f.client.attachments = async () => { attachmentReads++; return []; };
  const review = await downloadReview(f), row = review.rows.find(row => row.id === '201');
  assert.equal(row.blocker, 'remote-structure');
  assert.equal(row.path, 'Docs/DB/15. TBL_CONTRACT.md');
  assert.equal(row.proposedPath, 'Docs/DB/01. TBL_CONTRACT.md');
  assert.match(row.reason, /Review connection and location changes/);
  assert.doesNotMatch(row.reason, /Reload|already uses/);
  assert.equal(attachmentReads, 0);
  await assert.rejects(download(f, review, ['201']));
  assert.deepEqual(sourcePaths(f), ['Docs/DB/15. TBL_CONTRACT.md']);
  assertNoRemoteWrites(f);
});

test('new numbered documents download beside existing notes and repeated download cannot duplicate them', async () => {
  const f = setup(['Docs'], { 'Docs/00. Overview.md': 'Existing local overview\n' });
  remote(f, '201', 'page', '01. TBL_AUTH_USER', '100', '<p>User</p>');
  remote(f, '202', 'page', '02. TBL_BRAND', '100', '<p>Brand</p>');
  const review = await downloadReview(f);
  assert.equal(review.rows.filter(row => row.status === 'New remote page').length, 2);
  assert.equal(await download(f, review, ['201', '202']), 2);
  assert.equal(f.bodies.get('Docs/00. Overview.md'), 'Existing local overview\n');
  assert.equal(f.profile.pages['file:Docs/01. TBL_AUTH_USER.md'].id, '201');
  assert.equal(f.profile.pages['file:Docs/02. TBL_BRAND.md'].id, '202');
  const again = await downloadReview(f);
  assert.ok(again.rows.every(row => row.status === 'Unchanged'));
  await assert.rejects(download(f, again, ['201']));
  assert.equal(sourcePaths(f).length, 3);
  assertNoRemoteWrites(f);
});

test('a remote display-order change offers no duplicate imports and preserves existing numbered documents', async () => {
  const f = setup();
  await own(f, 'Docs/01. TBL_AUTH_USER.md', '201');
  await own(f, 'Docs/02. TBL_BRAND.md', '202');
  const before = structuredClone(f.profile.pages);
  f.client.records.get('201').childPosition = 20;
  f.client.records.get('202').childPosition = 10;
  const review = await downloadReview(f);
  assert.ok(review.rows.every(row => row.status === 'Unchanged'));
  assert.deepEqual(f.profile.pages, before);
  assert.deepEqual(sourcePaths(f), ['Docs/01. TBL_AUTH_USER.md', 'Docs/02. TBL_BRAND.md']);
  assert.equal(f.events.length, 0);
  assert.equal(f.bodies.get('Docs/01. TBL_AUTH_USER.md'), 'Base\n');
  assert.equal(f.bodies.get('Docs/02. TBL_BRAND.md'), 'Base\n');
  assertNoRemoteWrites(f);
});

test('an unrelated existing numbered filename is never linked or overwritten even with equal text', async () => {
  const path = 'Docs/01. TBL_AUTH_USER.md', f = setup(['Docs'], { [path]: 'Base\n' });
  remote(f, '201', 'page', '01. TBL_AUTH_USER', '100', '<p>Base</p>');
  const review = await downloadReview(f), row = review.rows.find(row => row.id === '201');
  assert.equal(row.status, 'Conflict');
  assert.equal(row.blocker, 'occupied-local-path');
  await assert.rejects(download(f, review, ['201']));
  assert.equal(f.bodies.get(path), 'Base\n');
  assert.deepEqual(f.profile.pages, {});
  assertNoRemoteWrites(f);
});

test('numbered rename cannot displace an unrelated local document at its destination', async () => {
  const f = setup();
  await own(f, 'Docs/15. TBL_CONTRACT.md', '201');
  f.bodies.set('Docs/01. TBL_CONTRACT.md', 'Independent note\n');
  renameRemote(f, '201', '01. TBL_CONTRACT');
  const review = await check(f), row = review.recovery.rows.find(row => row.oldId === '201');
  assert.equal(row.selectable, false);
  assert.match(row.reason, /Both old and new paths exist/);
  await assert.rejects(lib.applySyncRecovery(f.app, f.client, f.profile, f.save, review.recovery, [row.key]));
  assert.equal(f.bodies.get('Docs/01. TBL_CONTRACT.md'), 'Independent note\n');
  assert.equal(f.bodies.get('Docs/15. TBL_CONTRACT.md'), 'Base\n');
  assert.equal(f.profile.pages['file:Docs/15. TBL_CONTRACT.md'].id, '201');
  assert.equal(f.events.length, 0);
  assertNoRemoteWrites(f);
});

test('renumbering plus a remote body edit keeps a local draft for separate content conflict review', async () => {
  const f = setup();
  await own(f, 'Docs/15. TBL_CONTRACT.md', '201');
  f.bodies.set('Docs/15. TBL_CONTRACT.md', 'Base\nUnpublished draft\n');
  renameRemote(f, '201', '01. TBL_CONTRACT', '<p>Different remote content</p>');
  const review = await check(f);
  await recover(f, review);
  const path = 'Docs/01. TBL_CONTRACT.md';
  assert.equal(f.bodies.get(path), 'Base\nUnpublished draft\n');
  const after = await downloadReview(f), row = after.rows.find(row => row.id === '201');
  assert.equal(row.path, path);
  assert.equal(row.status, 'Conflict');
  assert.equal(row.blocker, 'both-changed');
  await assert.rejects(download(f, after, ['201']));
  assert.equal(f.bodies.get(path), 'Base\nUnpublished draft\n');
  assert.equal(sourcePaths(f).length, 1);
  assertNoRemoteWrites(f);
});

test('a numbered download stops when its destination appears after review', async () => {
  const f = setup();
  remote(f, '201', 'page', '01. TBL_AUTH_USER');
  const review = await downloadReview(f);
  f.bodies.set('Docs/01. TBL_AUTH_USER.md', 'New local work after review\n');
  await assert.rejects(download(f, review, ['201']));
  assert.equal(f.bodies.get('Docs/01. TBL_AUTH_USER.md'), 'New local work after review\n');
  assert.deepEqual(f.profile.pages, {});
  assertNoRemoteWrites(f);
});

test('a renumbering response loss resumes without another rename or duplicate local document', async () => {
  const f = setup();
  await own(f, 'Docs/15. TBL_CONTRACT.md', '201');
  renameRemote(f, '201', '01. TBL_CONTRACT');
  const review = await check(f), rename = f.vault.rename;
  let calls = 0;
  f.vault.rename = async (...args) => { calls++; await rename(...args); throw Error('Lost numbered rename response'); };
  await assert.rejects(recover(f, review), /Lost numbered rename response/);
  assert.ok(f.profile.syncRecovery);
  f.vault.rename = async (...args) => { calls++; return rename(...args); };
  const result = await lib.resumeSyncRecovery(f.app, f.client, f.profile, f.save);
  assert.equal(result.verified, true);
  assert.equal(calls, 1);
  assert.deepEqual(sourcePaths(f), ['Docs/01. TBL_CONTRACT.md']);
  assert.equal(f.profile.pages['file:Docs/01. TBL_CONTRACT.md'].id, '201');
  assertNoRemoteWrites(f);
});
