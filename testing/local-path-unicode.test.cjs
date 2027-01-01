const {test} = require('node:test');
const assert = require('node:assert/strict');
const {lib, fixture, own} = require('./local-paths-fixture.cjs');

const note = 'Docs/notes/안내.md';
const review = f => lib.prepareRootTransfer(f.app, f.client, f.profile, f.data, 'Moved', 'move');
async function example(target, body) {
  const f = fixture(['Docs', 'Docs/notes', 'Docs/docs', 'Docs/한 글']);
  await own(f, note, '201', body);
  await own(f, target, '202', 'Target', '100', '가');
  return f;
}

test('moving a root preserves encoded Korean links, original file names and anchors in both Unicode forms', async () => {
  for (const [target, link] of [
    ['docs/가.md', '../docs/%E1%84%80%E1%85%A1.md'],
    ['docs/가.md'.normalize('NFD'), '../docs/%EA%B0%80.md'],
    ['한 글/가.md', encodeURI('../한 글/가.md'.normalize('NFD'))],
    ['docs/가.md', '../docs/가.md']
  ]) {
    const body = '[link](<' + link + '#원문>)';
    const f = await example('Docs/' + target, body);
    const plan = await review(f);
    assert.deepEqual(plan.blocked, []);
    assert.equal(plan.links.length, 1);
    assert.deepEqual(plan.links[0].slice(2), ['Docs/' + target, 'Moved/notes/안내.md', 'Moved/' + target, '원문']);
    await lib.applyRootTransfer(f.plugin, f.client, f.profile, f.save, plan);
    assert.equal(f.bodies.get('Moved/notes/안내.md'), body);
    assert.equal(f.bodies.get('Moved/' + target), 'Target');
    assert.equal(f.events.length, 1);
  }
});

test('wiki suffix and extensionless links resolve to the original manifest path with equivalent cache spelling', async () => {
  const f = await example('Docs/docs/가.md', '[[가]]\n[[../docs/가]]'.normalize('NFD'));
  f.app.metadataCache.getFirstLinkpathDest = () => ({path:'Docs/docs/가.md'.normalize('NFD')});
  const plan = await review(f);
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(plan.links.map(row => row[2]), ['Docs/docs/가.md', 'Docs/docs/가.md']);
});

test('a collision, ambiguous suffix, stale or missing cache, wrong case or invalid escape still blocks the move', async () => {
  for (const kind of ['collision', 'suffix', 'stale', 'missing', 'case', 'invalid']) {
    const link = {suffix:'[[가]]', case:'[x](../Docs/가.md)', invalid:'[x](../docs/%zz.md)'}[kind] ?? '[x](../docs/가.md)';
    const f = await example('Docs/docs/가.md', link.normalize('NFD'));
    if (kind === 'collision') f.bodies.set('Docs/docs/가.md'.normalize('NFD'), 'Duplicate');
    if (kind === 'suffix') f.bodies.set('Docs/가.md'.normalize('NFD'), 'Other');
    if (kind === 'stale') {
      const resolve = f.app.metadataCache.getFirstLinkpathDest;
      f.app.metadataCache.getFirstLinkpathDest = (t,p) => t === t.normalize('NFC') ? resolve(t,p) : f.vault.getFileByPath(note);
    }
    if (kind === 'missing') f.app.metadataCache.getFirstLinkpathDest = () => null;
    assert.ok((await review(f)).blocked.length, kind);
    assert.deepEqual(f.events, []);
  }
});
