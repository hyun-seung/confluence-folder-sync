const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { fixture, own, remote, metadata } = require('./local-paths-fixture.cjs');
const lib = new Function('require', 'module', readFileSync('main.js', 'utf8') + `
return {preparePageOrder,applyPageOrder,resumePageOrder,keepCurrentPageOrder,pageOrderMove,publicationTarget,ApiError};
`)(() => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

async function setup(count = 2) {
  const f = fixture(['Docs', 'Docs/Box']);
  remote(f, '301', 'folder', 'Box'); metadata(f, '301', 'Box');
  f.profile.folders['dir:Docs/Box'] = { id: '301', title: 'Box', parent: '100', remoteKind: 'folder' };
  for (let index = 1; index <= count; index++) await own(f, 'Docs/Box/0' + index + '. Note' + index + '.md', String(200 + index), 'Base\n', '301');
  let sequence = Array.from({ length: count }, (_, i) => String(201 + i)).reverse();
  const get = f.client.get;
  f.client.get = async path => path.endsWith('/100') ? { id: '100', type: 'folder', status: 'current', spaceId: '300' } : get(path);
  f.client.directChildren = async (_kind, parent) => sequence.map((id, index) => ({ ...f.client.records.get(id), childPosition: index })).filter(row => row.parentId === parent);
  f.moves = [];
  f.client.movePage = async (id, position, target) => {
    f.moves.push([id, position, target]);
    sequence = lib.pageOrderMove(sequence.map(id => ({ id })), id, position, target).map(item => item.id);
  };
  f.config.verifyPageOrderPersistence = async expected => {
    assert.deepEqual(expected, f.disk.profiles[lib.publicationTarget(f.config)]); return true;
  };
  const notes = [...f.bodies.keys()].map(path => ({ path, title: path.split('/').at(-1).slice(0, -3) }));
  f.review = await lib.preparePageOrder(f.app, f.client, f.profile, { notes }, { rows: notes.map(note => ({ ...note, status: 'Unchanged', parent: '301' })) }, await f.client.catalog());
  assert.equal(f.review.plans[0].ready, true);
  f.apply = (save = f.save, control = {}) => lib.applyPageOrder(f.app, f.client, f.profile, save, f.review, ['Docs/Box'], control);
  f.externalRename = () => {
    const list = f.vault.adapter.list;
    f.vault.adapter.list = async path => {
      const entries = await list(path);
      return { ...entries, files: entries.files.map(file => file === 'Docs/Box/01. Note1.md' ? 'Docs/Box/09. Note1.md' : file) };
    };
  };
  return f;
}

for (const change of ['title', 'move-within-root', 'move-outside-root', 'removed', 'forbidden']) {
  test('explicit current-order acknowledgement can archive a stale ' + change + ' parent without another remote write', async () => {
    const f = await setup();
    f.client.movePage = async (...args) => { f.moves.push(args); throw Error('lost response'); };
    await assert.rejects(f.apply(), /lost response/);
    if (change === 'title') f.client.records.get('301').title = 'Renamed elsewhere';
    if (change === 'move-within-root') { remote(f, '302', 'folder', 'New parent'); f.client.records.get('301').parentId = '302'; }
    if (change === 'move-outside-root') f.client.records.get('301').parentId = '999';
    if (change === 'removed') f.client.records.delete('301');
    if (change === 'forbidden') {
      const get = f.client.get;
      f.client.get = async path => { if (path.endsWith('/301')) throw new lib.ApiError('GET', 403); return get(path); };
    }
    await assert.rejects(lib.resumePageOrder(f.app, f.client, f.profile, f.save));
    const receipt = await lib.keepCurrentPageOrder(f.app, f.client, f.profile, f.save);
    assert.equal(f.moves.length, 1); assert.equal(f.profile.pageOrder, undefined);
    assert.equal(receipt.uncertain, true); assert.equal(receipt.acknowledged, true);
    assert.ok(receipt.parents[0].plan.before.length === 2);
    assert.equal(receipt.snapshots[0].unavailable === true, ['move-outside-root', 'removed', 'forbidden'].includes(change));
    if (receipt.snapshots[0].unavailable) assert.ok(receipt.snapshots[0].reason);
    else assert.equal(receipt.snapshots[0].children.length, 2);
    assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)].lastPageOrder, receipt);
  });
}

test('an external filename change after review stops ordering while Obsidian still lists the old name', async () => {
  const f = await setup(); f.externalRename();
  await assert.rejects(f.apply()); assert.equal(f.moves.length, 0);
  assert.ok(f.vault.getFileByPath('Docs/Box/01. Note1.md'), 'the fixture intentionally retains the stale index');
  assert.equal(f.bodies.get('Docs/Box/01. Note1.md'), 'Base\n');
});

test('an external filename change during checkpoint persistence stops the move before sending it', async () => {
  const f = await setup(); let changed = false;
  const save = async () => {
    await f.save();
    if (!changed && f.profile.pageOrder?.parents[0].inFlight === 0) { changed = true; f.externalRename(); }
  };
  await assert.rejects(f.apply(save)); assert.equal(changed, true); assert.equal(f.moves.length, 0);
});

test('a filename change before resuming known unstarted moves preserves completed moves without continuing', async () => {
  const f = await setup(3);
  await assert.rejects(f.apply(f.save, { progress: () => { throw Error('app stopped after verified move'); } }), /app stopped/);
  assert.equal(f.moves.length, 1); assert.equal(f.profile.pageOrder.parents[0].completed, 1);
  f.externalRename();
  await assert.rejects(lib.resumePageOrder(f.app, f.client, f.profile, f.save));
  assert.equal(f.moves.length, 1); assert.ok(f.profile.pageOrder);
});

for (const change of ['settings', 'cancel']) test('acknowledgement does not swallow ' + change + ' guards', async () => {
  const f = await setup(); f.client.movePage = async () => { throw Error('lost response'); };
  await assert.rejects(f.apply());
  if (change === 'settings') f.config.excludedPaths = 'Different.md';
  else f.client.check = async () => { const error = Error('cancelled'); error.name = 'AbortError'; throw error; };
  await assert.rejects(lib.keepCurrentPageOrder(f.app, f.client, f.profile, f.save));
  assert.ok(f.profile.pageOrder); assert.equal(f.profile.lastPageOrder, undefined);
});
