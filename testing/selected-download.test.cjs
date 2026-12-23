const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { fixture, own, remote } = require('./local-paths-fixture.cjs');
const lib = new Function('require', 'module', readFileSync('main.js', 'utf8') + `
fromStorage = async body => body.replace(/<[^>]+>/g, '') + '\\n';
return {reviewWorkingFolder, applyWorkingFolder, prepareSyncChanges, applySyncChanges, IMPORT_FORMAT_REVISION};
`)(() => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

async function setup(count = 60) {
  const f = fixture();
  for (let i = 0; i < count; i++) {
    await own(f, `Docs/Note ${i}.md`, String(201 + i));
    f.profile.pages[`file:Docs/Note ${i}.md`].importFormatRevision = lib.IMPORT_FORMAT_REVISION;
  }
  f.client.records.get('201').version.number++;
  f.client.records.get('201').body.storage.value = '<p>Updated</p>';
  return f;
}

function countReads(f, delay = 0) {
  const counts = { metadata: [], bodies: [], attachments: [], local: [], direct: [] };
  const { currentPages, attachments, page } = f.client, read = f.vault.read;
  f.client.currentPages = async (ids, options = {}) => {
    counts.metadata.push(...ids);
    if (options.readBody) counts.bodies.push(...ids);
    const pages = await currentPages(ids, options);
    if (!options.readBody) for (const page of pages.values()) delete page.body;
    return pages;
  };
  f.client.page = async (...args) => { counts.direct.push(args); return page(...args); };
  f.client.attachments = async id => {
    counts.attachments.push(id);
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    return attachments(id);
  };
  f.vault.read = async file => { counts.local.push(file.path); return read(file); };
  return counts;
}

test('selected download revalidation keeps the same fingerprint and full namespace with scoped content reads', async () => {
  const f = await setup();
  const full = await lib.reviewWorkingFolder(f.app, f.client, f.profile);
  const counts = countReads(f);
  const selected = await lib.reviewWorkingFolder(f.app, f.client, f.profile, false, { pageIds: ['201'], prefetchAttachments: true });
  assert.deepEqual(selected.rows, full.rows.filter(row => row.id === '201'));
  assert.deepEqual(selected.folderRows, full.folderRows);
  assert.equal(new Set(counts.metadata).size, 60);
  assert.deepEqual(counts.bodies, ['201']);
  assert.deepEqual(counts.attachments, ['201']);
  assert.deepEqual(counts.local, ['Docs/Note 0.md']);
});

test('an unselected remote title still reserves its portable destination name', async () => {
  const f = fixture();
  remote(f, '201', 'page', 'Alpha'); remote(f, '202', 'page', 'alpha');
  const full = await lib.reviewWorkingFolder(f.app, f.client, f.profile);
  const scoped = await lib.reviewWorkingFolder(f.app, f.client, f.profile, false, { pageIds: ['202'] });
  assert.equal(scoped.rows[0].status, 'Conflict');
  assert.deepEqual(scoped.rows, full.rows.filter(row => row.id === '202'));
  assert.equal(f.bodies.size, 0);
});

test('folder-only revalidation still checks hierarchy without page content or attachments', async () => {
  const f = await setup(4); remote(f, '400', 'folder', 'Empty');
  const full = await lib.reviewWorkingFolder(f.app, f.client, f.profile);
  const counts = countReads(f);
  const scoped = await lib.reviewWorkingFolder(f.app, f.client, f.profile, false, { pageIds: [], prefetchAttachments: true });
  assert.deepEqual(scoped.rows, []); assert.deepEqual(scoped.folderRows, full.folderRows);
  assert.equal(counts.metadata.length, 4); assert.equal(counts.bodies.length, 0); assert.equal(counts.attachments.length, 0);
  await lib.applyWorkingFolder(f.app, f.client, f.profile, f.save, full, ['folder:400'], async () => {});
  assert.ok(f.vault.getFolderByPath('Docs/Empty'));
  assert.equal(counts.attachments.length, 0);
});

test('selected imports retain parent-page dependencies and can apply a reviewed parent-child batch', async () => {
  const f = fixture(); remote(f, '201', 'page', 'Parent'); remote(f, '202', 'page', 'Child', '201');
  const review = await lib.reviewWorkingFolder(f.app, f.client, f.profile);
  await assert.rejects(lib.applyWorkingFolder(f.app, f.client, f.profile, f.save, review, ['202'], async () => {}), /parent document/);
  assert.equal(f.bodies.size, 0);
  await lib.applyWorkingFolder(f.app, f.client, f.profile, f.save, review, ['201', '202'], async () => {});
  assert.ok(f.bodies.has('Docs/Parent.md')); assert.ok(f.bodies.has('Docs/Parent/Child.md'));
});

test('raw final reads still reject remote drift after selected revalidation', async () => {
  const f = await setup(3), review = await lib.reviewWorkingFolder(f.app, f.client, f.profile);
  countReads(f);
  const page = f.client.page;
  f.client.page = async (...args) => {
    if (args[0] === '201' && args[2]) f.client.records.get('201').version.number++;
    return page(...args);
  };
  await assert.rejects(lib.applyWorkingFolder(f.app, f.client, f.profile, f.save, review, ['201'], async () => {}), /changed/);
  assert.equal(f.bodies.get('Docs/Note 0.md'), 'Base\n');
  assert.deepEqual(f.client.stats, { creates: 0, updates: 0, uploads: 0 });
});

test('unavailable unselected metadata still invalidates the full structure snapshot', async () => {
  const f = await setup(3), currentPages = f.client.currentPages;
  f.client.currentPages = async (ids, options) => { const result = await currentPages(ids, options); result.delete('202'); return result; };
  await assert.rejects(lib.reviewWorkingFolder(f.app, f.client, f.profile, false, { pageIds: ['201'] }), /inaccessible/);
});

test('selected batch failures stay blocked; missing body fallback still verifies its version', async () => {
  for (const kind of ['forbidden', 'missing', 'incomplete', 'stale-fallback']) {
    const f = await setup(2), currentPages = f.client.currentPages, page = f.client.page;
    let direct = 0;
    f.client.currentPages = async (ids, options) => {
      if (options?.readBody && kind === 'forbidden') throw Error('Forbidden fixture response');
      const pages = await currentPages(ids, options);
      if (options?.readBody && kind === 'missing') pages.delete('201');
      if (options?.readBody && ['incomplete', 'stale-fallback'].includes(kind)) delete pages.get('201').body;
      return pages;
    };
    f.client.page = async (...args) => {
      direct++; const result = await page(...args);
      if (kind === 'stale-fallback') result.version.number++;
      return result;
    };
    const run = () => lib.reviewWorkingFolder(f.app, f.client, f.profile, false, { pageIds: ['201'] });
    if (['forbidden', 'missing'].includes(kind)) {
      await assert.rejects(run(), /Forbidden|inaccessible/); assert.equal(direct, 0);
    } else {
      const result = await run(); assert.equal(direct, 1);
      assert.equal(result.rows[0].status, kind === 'incomplete' ? 'Remote changes' : 'Conflict');
    }
  }
});

test('selected write fences preserve local work and mapping after late body, attachment, editor or link changes', async () => {
  for (const kind of ['body', 'attachment', 'local', 'editor', 'mapping']) {
    const f = await setup(2), review = await lib.reviewWorkingFolder(f.app, f.client, f.profile), page = f.client.page;
    const entry = f.profile.pages['file:Docs/Note 0.md'];
    f.client.page = async (...args) => {
      if (args[0] === '201' && args[2]) {
        if (kind === 'body') f.client.records.get('201').body.storage.value = '<p>Another edit at the same version</p>';
        if (kind === 'attachment') f.client.attachments = async () => [{ id: 'att9', title: 'new.png', fileSize: 9, version: { number: 1 } }];
        if (kind === 'local') f.bodies.set('Docs/Note 0.md', 'Late local draft\n');
        if (kind === 'editor') f.app.workspace.getLeavesOfType = () => [{ view: { file: f.vault.getFileByPath('Docs/Note 0.md'), editor: { getValue: () => 'Unsaved local draft\n' } } }];
        if (kind === 'mapping') entry.sourceHash = 'changed-after-review';
      }
      return page(...args);
    };
    await assert.rejects(lib.applyWorkingFolder(f.app, f.client, f.profile, f.save, review, ['201'], async () => {}), undefined, kind);
    assert.equal(f.bodies.get('Docs/Note 0.md'), kind === 'local' ? 'Late local draft\n' : 'Base\n');
    assert.equal(f.bodies.get('Docs/Note 1.md'), 'Base\n');
    assert.deepEqual(f.client.stats, { creates: 0, updates: 0, uploads: 0 });
  }
});

test('cancelled selected attachment prefetch stops before local writes', async () => {
  const f = await setup(4), review = await lib.reviewWorkingFolder(f.app, f.client, f.profile);
  f.client.attachments = async () => { throw Object.assign(Error('Stopped'), { name: 'AbortError' }); };
  await assert.rejects(lib.applyWorkingFolder(f.app, f.client, f.profile, f.save, review, ['201'], async () => {}), { name: 'AbortError' });
  assert.equal(f.bodies.get('Docs/Note 0.md'), 'Base\n');
});

test('integrated one-document import does not repeat inventories for every unselected document', async () => {
  const f = await setup();
  const review = await lib.prepareSyncChanges(f.app, f.client, f.profile, () => {}, undefined, { incomingOnly: true });
  const counts = countReads(f);
  await lib.applySyncChanges(f.app, f.client, f.profile, f.save, review, 'Incoming', ['page:201'], async () => {});
  assert.equal(f.bodies.get('Docs/Note 0.md'), 'Updated\n');
  for (let i = 1; i < 60; i++) assert.equal(f.bodies.get(`Docs/Note ${i}.md`), 'Base\n');
  assert.equal(counts.attachments.filter(id => id !== '201').length, 0);
  assert.equal(new Set(counts.metadata).size, 60, 'all page locations must still be checked');
  assert.ok(counts.attachments.filter(id => id === '201').length >= 3, 'selected content still receives fresh writer guards');
  assert.deepEqual(f.client.stats, { creates: 0, updates: 0, uploads: 0 });
});

test('synthetic final revalidation reports fewer content reads separately from retained metadata reads', async t => {
  const measure = async scoped => {
    const f = await setup(), counts = countReads(f, 8), started = performance.now();
    await lib.reviewWorkingFolder(f.app, f.client, f.profile, false, scoped ? { pageIds: ['201'], prefetchAttachments: true } : {});
    return { milliseconds: Math.round(performance.now() - started), metadataPages: counts.metadata.length,
      bodyPages: counts.bodies.length, attachmentRequests: counts.attachments.length, localNotesRead: counts.local.length };
  };
  const full = await measure(false), selected = await measure(true);
  assert.equal(full.attachmentRequests, 60); assert.equal(selected.attachmentRequests, 1);
  assert.equal(full.metadataPages, selected.metadataPages);
  t.diagnostic(JSON.stringify({ fixture: 'Final content revalidation only: 60 notes, 1 selected, 8 ms synthetic attachment latency; not total import time', full, selected }));
});
