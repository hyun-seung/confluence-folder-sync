const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { checkReadFixture } = require('./check-read-fixture.cjs');
const lib = new Function('require', 'module', readFileSync(join(__dirname, '../main.js'), 'utf8') +
  // These tests measure transport and change detection; real DOM conversion is
  // exercised by the browser fixture, not replaced in the shipped runtime.
  '\nfromStorage = async body => body.replace(/<[^>]+>/g, "") + "\\n"; return {ConfluenceCloud,ReviewReads,validatedConfig,preparedNotes,resolvedStorage,digest,prepareSyncChanges,ApiError};')(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

test('unchanged 100-page check batches actual storage bodies while still inspecting each attachment list', async () => {
  const f = await checkReadFixture(lib), before = JSON.stringify(f.profile);
  const review = await lib.prepareSyncChanges(f.app, f.client, f.profile);
  assert.equal(review.rows.length, 100);
  assert.ok(review.rows.every(row => row.group === 'Unchanged'));
  assert.equal(f.counts.bodyBatches, 4); assert.equal(f.counts.individualBodies, 0);
  assert.equal(f.counts.attachments, 100); assert.equal(f.counts.writes, 0);
  assert.equal(JSON.stringify(f.profile), before);
  console.log('100-page unchanged check actual GET categories: ' + JSON.stringify(f.counts));
});

test('same-version body differences and attachment-only changes remain visible after batched reads', async () => {
  for (const kind of ['body', 'attachment']) {
    const f = await checkReadFixture(lib, 2);
    if (kind === 'body') f.records.get('2000').body.storage.value = '<p>Independent same-version body</p>';
    else f.attachments.set('2000', [{ id: '900', title: 'changed.png', fileSize: 8, version: { number: 2 } }]);
    const review = await lib.prepareSyncChanges(f.app, f.client, f.profile);
    assert.ok(review.rows.some(row => row.id === '2000' && ['Incoming', 'Conflict'].includes(row.group)));
    assert.equal(review.rows.find(row => row.id === '2001').group, 'Unchanged');
    assert.equal(f.counts.attachments, 2); assert.equal(f.counts.writes, 0);
  }
});

test('incomplete bulk bodies fall back to checked individual storage reads, without reusing historical bodies', async () => {
  let singles = 0, requested;
  const page = { id: '2000', spaceId: '300', parentId: '100', title: 'Test', status: 'current', version: { number: 1 } };
  const reads = new lib.ReviewReads({ config: {}, spaceId: '300',
    currentPages: async (ids, options) => { requested = options; return new Map([[ids[0], structuredClone(page)]]); },
    page: async (id, version) => { singles++; return { ...page, version: { number: version ?? 1 }, body: { storage: { value: 'version' + (version ?? 1) } } }; },
  }, { includeBodies: true });
  await reads.currentPages(['2000']);
  assert.equal(requested.readBody, true);
  assert.equal((await reads.page('2000', undefined, true)).body.storage.value, 'version1');
  assert.equal((await reads.page('2000', 2, true)).body.storage.value, 'version2');
  assert.equal(singles, 2);
});

test('body batches are isolated by review, and access denial does not fall back around permissions', async () => {
  const f = await checkReadFixture(lib, 1);
  await lib.prepareSyncChanges(f.app, f.client, f.profile);
  f.records.get('2000').version.number++; f.records.get('2000').body.storage.value = '<p>Later edit</p>';
  const next = await lib.prepareSyncChanges(f.app, f.client, f.profile);
  assert.notEqual(next.rows[0].group, 'Unchanged');
  assert.equal(f.counts.bodyBatches, 2);
  let direct = 0;
  const denied = new lib.ReviewReads({ config: {}, currentPages: async () => { throw new lib.ApiError('GET', 403); },
    page: async () => { direct++; throw new Error('must not bypass denied bulk metadata'); } }, { includeBodies: true });
  await assert.rejects(denied.currentPages(['2000']), /403/);
  await assert.rejects(denied.page('2000', undefined, true), /403/);
  assert.equal(direct, 0);
});

test('partial review counts completed IDs individually during access checks and limits concurrent retries', async () => {
  const ids = Array.from({length: 50}, (_, i) => String(2000+i)), retries = [], progress = [];
  let active = 0, peak = 0;
  const reads = new lib.ReviewReads({
    reviewProgress: event => progress.push(event.done),
    currentPages: async (batch, options) => {
      if (batch.length > 1) throw new lib.ApiError('GET', 403);
      const id = batch[0];
      retries.push([id, options.readBody]);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      if (id === '2002') throw new lib.ApiError('GET', 404);
      return new Map([[id, {id}]]);
    }
  }, {includeBodies: true, bodyIds: ids.slice(0,25)});
  await reads.preloadPages(ids, true);
  assert.equal(peak, 4);
  assert.deepEqual(retries.sort(), ids.map((id,i) => [id, i<25]));
  assert.deepEqual(progress, Array.from({length: 51}, (_, i) => i));
  await assert.rejects(reads.page('2002'), /404/);
  assert.equal((await reads.page('2028')).id, '2028');
});

test('cancelling a denied batch drains pending checks without starting the remaining retries', async () => {
  const abort = Object.assign(new Error('cancelled'), {name: 'AbortError'});
  let active = 0, started = 0;
  const reads = new lib.ReviewReads({
    currentPages: async batch => {
      if (batch.length > 1) throw new lib.ApiError('GET', 404);
      started++;
      if (started === 1) throw abort;
      active++;
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return new Map();
    }
  });
  await assert.rejects(reads.preloadPages(Array.from({length: 50}, (_,i) => String(2000+i)), true), abort);
  assert.ok(started > 1 && started <= 4);
  assert.equal(active, 0);
});

test('bulk-body transport rejects foreign and duplicate IDs instead of caching ambiguous results', async () => {
  for (const mode of ['foreign', 'duplicate', 'space']) {
    const page = { id: mode === 'foreign' ? '999' : '2000', spaceId: mode === 'space' ? '999' : '300', status: 'current',
      version: { number: 1 }, body: { storage: { value: 'test' } } };
    const client = new lib.ConfluenceCloud(lib.validatedConfig(require('./fixtures.cjs').fixtureConfig), 'synthetic', async () => ({
      status: 200, json: { results: mode === 'duplicate' ? [page, page] : [page] },
    }));
    client.gateway = 'https://example.test'; client.spaceId = '300';
    await assert.rejects(client.currentPages(['2000'], { readBody: true }), /outside the requested scope/);
  }
});
