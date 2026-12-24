const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { fixture, own, remote } = require('./local-paths-fixture.cjs');
const lib = new Function('require', 'module', readFileSync('main.js', 'utf8') + `
fromStorage = async body => body.replace(/<[^>]+>/g, '') + '\\n';
return {freshUnknown, pageNumber, pageOrderTarget, pageOrderMoves, pageOrderMove, preparePageOrder, applyPageOrder,
resumePageOrder, keepCurrentPageOrder, pageOrderAfterUpload, pageOrderChildren, prepareSyncChanges, applySyncChanges,
publicationTarget, rekeySource, ConfluenceCloud, ReviewReads, validatedConfig, RequestQueue, assertNoLocalPathJob, remoteItemsBlocker};
`)(() => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

async function setup(order = ['203', '201', '202']) {
  const f = fixture(); let sequence = order.slice();
  for (const [i, title] of ['00. Overview', '02. 한글', '10. Table'].entries()) await own(f, 'Docs/' + title + '.md', String(201 + i));
  const get = f.client.get;
  f.client.get = async path => path.endsWith('/100') ? { id: '100', type: 'folder', status: 'current', spaceId: '300' } : get(path);
  f.client.directChildren = async (_kind, parent) => {
    f.reads.children++;
    const children = [...f.client.records.values()].filter(item => item.parentId === parent && item.status === 'current');
    for (const child of children) if (!sequence.includes(child.id)) sequence.push(child.id);
    return children.map(item => ({ id: item.id, type: item.type, title: item.title, status: item.status, spaceId: item.spaceId, childPosition: sequence.indexOf(item.id) * 10 }));
  };
  f.client.movePage = async (id, position, anchor) => {
    f.moves.push([id, position, anchor]);
    sequence = lib.pageOrderMove(sequence.map(id => ({ id })), id, position, anchor).map(item => item.id);
  };
  const page = f.client.page, attachments = f.client.attachments;
  f.client.page = async (...args) => { if (args[2]) f.reads.bodies++; return page(...args); };
  f.client.attachments = async (...args) => { f.reads.attachments++; return attachments(...args); };
  f.config.verifyPageOrderPersistence = async expected => { assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)], expected); return true; };
  f.reads = { children: 0, bodies: 0, attachments: 0 }; f.moves = [];
  f.sequence = () => sequence.slice(); f.setOrder = value => { sequence = value.slice(); };
  return f;
}
async function review(f) {
  const notes = [...f.bodies.keys()].filter(path => path.startsWith('Docs/') && path.endsWith('.md')).map(path => ({ path, title: path.split('/').at(-1).slice(0, -3) }));
  return lib.preparePageOrder(f.app, f.client, f.profile, { notes }, { rows: notes.map(note => ({ ...note, status: f.profile.pages['file:' + note.path] ? 'Unchanged' : 'New', parent: f.profile.pages['file:' + note.path]?.parent ?? null })) }, await f.client.catalog());
}
const apply = (f, r, save = f.save) => lib.applyPageOrder(f.app, f.client, f.profile, save, r, r.plans.filter(plan => plan.ready && !plan.reason).map(plan => plan.key));

test('numeric prefixes compare integers without assigning new numbers', () => {
  assert.equal(lib.pageNumber('0002. 한글'), '2'); assert.equal(lib.pageNumber('00. Overview'), '0');
  assert.equal(lib.pageNumber('2.5 schema'), null); assert.equal(lib.pageNumber('TBL_02'), null);
});

test('all permutations through six pages reach exact target with n-LIS moves and preserve foreign slots', () => {
  function* permutations(values) { if (!values.length) yield []; else for (const item of values) for (const rest of permutations(values.filter(value => value !== item))) yield [item, ...rest]; }
  for (let n = 2; n <= 6; n++) for (const ids of permutations(Array.from({ length: n }, (_, i) => String(i + 1)))) {
    const notes = ids.map(id => ({ id, title: id + '. Page' }));
    const before = [{ id: '90', title: 'Folder', type: 'folder' }, ...notes.map(note => ({ ...note, type: 'page' })), { id: '91', title: 'Unnumbered', type: 'page' }];
    const target = lib.pageOrderTarget(before, notes), moves = lib.pageOrderMoves(before, target, ids);
    let state = before;
    for (const move of moves) { assert.ok(ids.includes(move.id) && ids.includes(move.anchor)); state = lib.pageOrderMove(state, move.id, move.position, move.anchor); }
    assert.deepEqual(state, target);
    const lengths = ids.map((id, i) => 1 + Math.max(0, ...ids.slice(0, i).map((other, j) => Number(other) < Number(id) ? lengthsAt(j) : 0)));
    function lengthsAt(index) { return 1 + Math.max(0, ...ids.slice(0, index).map((other, j) => Number(other) < Number(ids[index]) ? lengthsAt(j) : 0)); }
    assert.equal(moves.length, n - Math.max(...lengths));
    assert.equal(state[0].id, '90'); assert.equal(state.at(-1).id, '91');
  }
});

test('order-only review and execution retain IDs, local bytes and bodies with no attachment/body reads', async () => {
  const f = await setup(), before = structuredClone([...f.client.records]), local = [...f.bodies];
  const r = await review(f); assert.equal(r.plans[0].moves, 1);
  const result = await apply(f, r);
  assert.deepEqual(f.sequence(), ['201', '202', '203']); assert.equal(result.verified, true); assert.equal(result.moved, 1);
  assert.deepEqual([...f.client.records], before); assert.deepEqual([...f.bodies], local);
  assert.equal(f.reads.bodies, 0); assert.equal(f.reads.attachments, 0); assert.equal(f.profile.pageOrder, undefined);
  assert.equal((await review(f)).plans.length, 0); assert.equal(f.moves.length, 1);
});

for (const kind of ['title', 'order', 'added', 'removed', 'path', 'settings', 'owner']) test('fresh ' + kind + ' drift invalidates a reviewed order before any move', async () => {
  const f = await setup(), r = await review(f);
  if (kind === 'title') f.client.records.get('202').title = 'Other';
  if (kind === 'order') f.setOrder(['202', '201', '203']);
  if (kind === 'added') remote(f, '299', 'page', 'New');
  if (kind === 'removed') f.client.records.delete('202');
  if (kind === 'path') f.bodies.set('Docs/11. Extra.md', 'new');
  if (kind === 'settings') f.config.excludedPaths = 'not-in-review.md';
  if (kind === 'owner') f.config.workingOwners = () => [{ target: 'another-connection', path: 'file:Other.md' }];
  await assert.rejects(apply(f, r)); assert.equal(f.moves.length, 0);
});

test('duplicate numbers and interspersed unmanaged content block instead of moving any foreign item', async () => {
  const f = await setup(); await own(f, 'Docs/2. Duplicate.md', '204');
  let r = await review(f); assert.match(r.plans[0].reason, /Duplicate/); assert.equal(r.plans[0].ready, false);
  f.bodies.delete('Docs/2. Duplicate.md'); f.client.records.delete('204'); delete f.profile.pages['file:Docs/2. Duplicate.md'];
  remote(f, '299', 'folder', 'Other'); f.setOrder(['203', '299', '201', '202']);
  r = await review(f); assert.match(r.plans[0].reason, /Other items/); assert.equal(r.plans[0].ready, false); assert.equal(f.moves.length, 0);
});

test('a lost completed move response resumes from remote witness without sending it twice', async () => {
  const f = await setup(), r = await review(f), move = f.client.movePage;
  f.client.movePage = async (...args) => { await move(...args); throw Error('lost response'); };
  await assert.rejects(apply(f, r), /lost response/); assert.equal(f.profile.pageOrder.parents[0].inFlight, 0);
  f.client.movePage = move;
  const result = await lib.resumePageOrder(f.app, f.client, f.profile, f.save);
  assert.equal(result.verified, true); assert.equal(f.moves.length, 1); assert.deepEqual(f.sequence(), ['201', '202', '203']);
});

test('an uncertain before-state never retries; explicit keep archives uncertainty and performs only reads', async () => {
  const f = await setup(), r = await review(f);
  f.client.movePage = async (...args) => { f.moves.push(args); throw Error('transport failed'); };
  await assert.rejects(apply(f, r));
  for (let i = 0; i < 2; i++) await assert.rejects(lib.resumePageOrder(f.app, f.client, f.profile, f.save), /uncertain/);
  assert.equal(f.moves.length, 1);
  const receipt = await lib.keepCurrentPageOrder(f.app, f.client, f.profile, f.save);
  assert.equal(receipt.uncertain, true); assert.equal(f.profile.pageOrder, undefined); assert.equal(f.moves.length, 1); assert.equal(receipt.snapshots.length, 1);
});

test('persisted checkpoint is verified before a move, including negative verification responses', async () => {
  for (const mode of ['missing', 'false', 'throw']) {
    const f = await setup(), r = await review(f);
    if (mode === 'missing') delete f.config.verifyPageOrderPersistence;
    if (mode === 'false') f.config.verifyPageOrderPersistence = async () => false;
    if (mode === 'throw') f.config.verifyPageOrderPersistence = async () => { throw Error('disk unavailable'); };
    await assert.rejects(apply(f, r)); assert.equal(f.moves.length, 0);
  }
});

test('a lost final save response can finalize again without repeating completed moves', async () => {
  const f = await setup(), r = await review(f); let lost = false;
  const save = async () => { await f.save(); if (f.profile.lastPageOrder && !f.profile.pageOrder && !lost) { lost = true; throw Error('lost save'); } };
  await assert.rejects(apply(f, r, save), /lost save/); assert.ok(f.profile.pageOrder);
  await lib.resumePageOrder(f.app, f.client, f.profile, f.save); assert.equal(f.moves.length, 1);
});

test('a remote edit during checkpoint save stops the move and preserves the changed sibling', async () => {
  const f = await setup(), r = await review(f);
  const save = async () => { await f.save(); if (f.profile.pageOrder?.parents[0].inFlight === 0) f.client.records.get('202').title = 'Independent edit'; };
  await assert.rejects(apply(f, r, save)); assert.equal(f.moves.length, 0); assert.equal(f.client.records.get('202').title, 'Independent edit');
});

test('pending order blocks ordinary publishing, importing and remote cleanup', async () => {
  const f = await setup(), r = await review(f); f.client.movePage = async () => { throw Error('stop'); };
  await assert.rejects(apply(f, r)); assert.throws(() => lib.assertNoLocalPathJob(f.profile), /saved page order/);
  assert.match(lib.remoteItemsBlocker(f.profile), /saved page order/);
  const normal = await lib.prepareSyncChanges(f.app, f.client, f.profile); assert.equal(normal.rows.length, 0); assert.ok(normal.pageOrder.pending);
});

test('after-upload projection accepts only approved title changes and newly assigned IDs', async () => {
  const f = await setup(); f.bodies.set('Docs/01. New.md', 'New\n');
  let r = await review(f); assert.equal(r.plans[0].waiting, true);
  await own(f, 'Docs/01. New.md', '205');
  const result = await lib.pageOrderAfterUpload(f.app, f.client, f.profile, f.save, r, ['Docs/01. New.md']);
  assert.equal(result.verified, true); assert.deepEqual(f.sequence(), ['201', '205', '202', '203']);
  const g = await setup(); g.bodies.set('Docs/01. New.md', 'New\n'); r = await review(g);
  await own(g, 'Docs/01. New.md', '205'); g.client.records.get('202').title = 'Someone else';
  await assert.rejects(lib.pageOrderAfterUpload(g.app, g.client, g.profile, g.save, r, ['Docs/01. New.md'])); assert.equal(g.moves.length, 0);
});

test('ordinary upload of a renumbered existing page keeps its ID and applies reviewed sibling order', async () => {
  const f = await setup(['201', '202', '203']);
  await f.vault.rename(f.vault.getFileByPath('Docs/10. Table.md'), 'Docs/01. Table.md');
  lib.rekeySource(f.profile, 'Docs/10. Table.md', 'Docs/01. Table.md');
  const r = await lib.prepareSyncChanges(f.app, f.client, f.profile);
  assert.equal(r.pageOrder.plans[0].waiting, true);
  const row = r.rows.find(row => row.path === 'Docs/01. Table.md'); assert.equal(row.group, 'Outgoing');
  let result;
  await lib.applySyncChanges(f.app, f.client, f.profile, f.save, r, 'Outgoing', [row.key], () => {}, { orderResult: value => { result = value; } });
  assert.equal(f.profile.pages['file:Docs/01. Table.md'].id, '203'); assert.equal(f.client.records.get('203').title, '01. Table');
  assert.deepEqual(f.sequence(), ['201', '203', '202']); assert.equal(result.verified, true);
});

test('read-only execution cannot move pages; confirmed manual ordering follows existing manual-upload consent', async () => {
  const f = await setup(), r = await review(f);
  f.client.readOnly = true; await assert.rejects(apply(f, r), /read-only/); delete f.client.readOnly;
  assert.equal(f.moves.length, 0);
  f.config.allowPublish = false; f.config.connectionMode = 'read-only';
  const manual = await review(f); await apply(f, manual); assert.equal(f.moves.length, 1);
  assert.equal(f.config.allowPublish, false); assert.equal(f.config.connectionMode, 'read-only');
});

test('uploads without eligible order work do not acquire order write permissions or save a job', async () => {
  const f = await setup();
  f.config.allowPublish = false;
  // Keep the review scope current: this is the upload's no-op order follow-up.
  const empty = await review(f); empty.plans = [];
  const result = await lib.pageOrderAfterUpload(f.app, f.client, f.profile, () => { throw Error('No save expected'); }, empty, ['Docs/00. Overview.md']);
  assert.equal(result.verified, true); assert.equal(result.moved, 0); assert.equal(f.profile.pageOrder, undefined); assert.equal(f.moves.length, 0);
});

test('ordinary upload still orders pages without an optional result observer', async () => {
  const f = await setup(['201', '202', '203']);
  await f.vault.rename(f.vault.getFileByPath('Docs/10. Table.md'), 'Docs/01. Table.md');
  lib.rekeySource(f.profile, 'Docs/10. Table.md', 'Docs/01. Table.md');
  const r = await lib.prepareSyncChanges(f.app, f.client, f.profile), row = r.rows.find(row => row.path === 'Docs/01. Table.md');
  await lib.applySyncChanges(f.app, f.client, f.profile, f.save, r, 'Outgoing', [row.key], () => {});
  assert.deepEqual(f.sequence(), ['201', '203', '202']); assert.equal(f.moves.length, 1);
});

test('real transport uses the documented same-ID position endpoint with no body update', async () => {
  const f = await setup(), calls = [];
  const client = new lib.ConfluenceCloud(f.config, 'synthetic-not-a-credential', async request => {
    calls.push(request); return { status: 200, headers: {}, json: { pageId: '203' } };
  });
  client.gateway = 'https://api.atlassian.com/ex/confluence/00000000-0000-0000-0000-000000000000';
  await client.movePage('203', 'before', '202');
  assert.equal(calls[0].method, 'PUT'); assert.ok(calls[0].url.endsWith('/wiki/rest/api/content/203/move/before/202'));
  assert.equal(calls[0].body, undefined);
  for (const args of [['203', 'append', '202'], ['203', 'before', '203'], ['../203', 'after', '202']]) await assert.rejects(client.movePage(...args));
  assert.equal(calls.length, 1);
});

test('real direct-child pagination collects and validates numeric positions across the complete visible list', async () => {
  const f = await setup(), calls = [];
  const client = new lib.ConfluenceCloud(f.config, 'synthetic-not-a-credential', async request => {
    calls.push(request);
    if (request.url.endsWith('/folders/100')) return {status:200,headers:{},json:{id:'100',type:'folder',status:'current',spaceId:'300'}};
    if (new URL(request.url).pathname.endsWith('/pages')) return {status:200,headers:{},json:{results:['201','202'].map(id=>({id,title:id,parentId:'100',spaceId:'300',status:'current'})),_links:{}}};
    const last = request.url.includes('cursor='), id = last ? '201' : '202';
    return { status: 200, headers: {}, json: { results: [{ id, type: 'page', title: id, status: 'current', spaceId: '300', childPosition: last ? 1 : 2 }],
      _links: last ? {} : { next: '/wiki/api/v2/folders/100/direct-children?cursor=next' } } };
  });
  client.gateway = 'https://api.atlassian.com/ex/confluence/00000000-0000-0000-0000-000000000000'; client.spaceId = '300';
  assert.deepEqual((await lib.pageOrderChildren(client, { id: '100', type: 'folder' })).map(item => item.id), ['201', '202']);
  assert.equal(calls.length, 4); assert.equal(calls.filter(call => call.url.includes('/direct-children')).length, 2); assert.ok(calls.every(call => call.method === 'GET'));
});

test('the transport never retries a throttled page-position mutation', async () => {
  const f = await setup(); let calls = 0;
  const client = new lib.ConfluenceCloud(f.config, 'synthetic-not-a-credential', async () => { calls++; return { status: 429, headers: { 'Retry-After': '1' }, json: {} }; });
  client.gateway = 'https://api.atlassian.com/ex/confluence/00000000-0000-0000-0000-000000000000';
  await assert.rejects(client.movePage('203', 'after', '202'), /429/); assert.equal(calls, 1);
});

test('a verified order receipt can be archived on reset, pending or unverified orders cannot',async()=>{
  const f=await setup();
  await apply(f,await review(f));
  const receipt=structuredClone(f.profile.lastPageOrder);
  assert.doesNotThrow(()=>lib.freshUnknown(f.profile));
  assert.deepEqual(f.profile.lastPageOrder,receipt);
  assert.throws(()=>lib.freshUnknown({...f.profile,pageOrder:receipt}));
  for(const change of [{done:false},{inFlight:0},{completed:0},{pending:true}]) {
    const profile=structuredClone(f.profile);
    Object.assign(profile.lastPageOrder.parents[0],change);
    assert.throws(()=>lib.freshUnknown(profile));
  }
});

test('minimal child responses without spaceId still verify same-space parent and every page', async () => {
  const f=await setup(), list=f.client.directChildren;
  f.client.directChildren=async(...args)=>(await list(...args)).map(({spaceId,...row})=>row);
  const r=await review(f);assert.equal(r.plans[0].reason,null);await apply(f,r);assert.deepEqual(f.sequence(),['201','202','203']);
});
test('missing child positions use documented depth-one tree order, never unordered direct-child array order',async()=>{
 const f=await setup(),list=f.client.directChildren;
 f.client.directChildren=async(...args)=>(await list(...args)).map(({spaceId,...row})=>({...row,childPosition:null})).sort((a,b)=>a.id.localeCompare(b.id));
 f.client.orderedChildren=async()=>f.sequence().map(id=>({...structuredClone(f.client.records.get(id)),depth:1}));
 const r=await review(f);assert.equal(r.plans[0].moves,1);await apply(f,r);assert.deepEqual(f.sequence(),['201','202','203']);
});
for(const drift of ['space','parent','title','foreign-descendant','duplicate-descendant'])test('minimal child order proof refuses '+drift,async()=>{
 const f=await setup(),list=f.client.directChildren;
 f.client.directChildren=async(...args)=>(await list(...args)).map(({spaceId,...row})=>({...row,childPosition:null}));
 f.client.orderedChildren=async()=>{const a=f.sequence().map(id=>({...structuredClone(f.client.records.get(id)),depth:1}));if(drift==='foreign-descendant')a[0].parentId='999';if(drift==='duplicate-descendant')a[0]=a[1];return a;};
 if(drift==='space')f.client.records.get('201').spaceId='999';if(drift==='parent')f.client.currentPages=async ids=>new Map(ids.map(id=>[id,{...structuredClone(f.client.records.get(id)),parentId:'999'}]));if(drift==='title')f.client.currentPages=async ids=>new Map(ids.map(id=>[id,{...structuredClone(f.client.records.get(id)),title:'Concurrent edit'}]));
 const r=await review(f);assert.ok(r.plans.some(p=>p.reason));assert.equal(f.moves.length,0);
});

test('missing position proof does not guess the order when the ordered endpoint is unavailable', async () => {
  const f = await setup(), list = f.client.directChildren;
  f.client.directChildren = async (...args) => (await list(...args)).map(({childPosition, ...row}) => row);
  const r = await review(f);
  assert.match(r.plans[0].reason, /current order cannot be verified/);
  assert.equal(f.moves.length, 0);
});

for (const drift of ['space', 'depth', 'type', 'title', 'missing-child']) {
  test('ordered fallback refuses inconsistent ' + drift + ' proof', async () => {
    const f = await setup(), list = f.client.directChildren;
    f.client.directChildren = async (...args) => (await list(...args)).map(({childPosition, ...row}) => row);
    f.client.orderedChildren = async () => {
      const rows = f.sequence().map(id => ({...structuredClone(f.client.records.get(id)), depth: 1}));
      if (drift === 'space') rows[0].spaceId = '999';
      if (drift === 'depth') rows[0].depth = 2;
      if (drift === 'type') rows[0].type = 'folder';
      if (drift === 'title') rows[0].title = 'Concurrent edit';
      if (drift === 'missing-child') rows.pop();
      return rows;
    };
    const r = await review(f);
    assert.ok(r.plans[0].reason);
    assert.equal(f.moves.length, 0);
  });
}

test('real minimal children and paginated descendants retain documented tree order', async () => {
  const f = await setup(), calls = [];
  const rows = ['203', '201', '202'].map(id => ({id, type: 'page', title: id, status: 'current', parentId: '100', spaceId: '300'}));
  const client = new lib.ConfluenceCloud(f.config, 'synthetic-not-a-credential', async request => {
    const url = new URL(request.url); calls.push(url);
    if (url.pathname.endsWith('/folders/100')) return {status: 200, headers: {}, json: {id:'100', type:'folder', status:'current', spaceId:'300'}};
    if (url.pathname.endsWith('/pages')) return {status:200, headers:{}, json:{results:rows, _links:{}}};
    if (url.pathname.endsWith('/direct-children')) return {status:200, headers:{}, json:{results:[...rows].reverse().map(({spaceId,parentId,...row}) => row), _links:{}}};
    assert.ok(url.pathname.endsWith('/descendants')); assert.equal(url.searchParams.get('depth'), '1');
    const last = url.searchParams.has('cursor');
    return {status:200, headers:{}, json:{results:(last ? rows.slice(2) : rows.slice(0,2)).map(({spaceId,...row}) => ({...row,depth:1})),
      _links:last ? {} : {next:'/wiki/api/v2/folders/100/descendants?depth=1&limit=100&cursor=next'}}};
  });
  client.gateway = 'https://api.atlassian.com/ex/confluence/00000000-0000-0000-0000-000000000000'; client.spaceId = '300';
  assert.deepEqual((await lib.pageOrderChildren(client, {id:'100', type:'folder'})).map(row => row.id), ['203','201','202']);
  assert.equal(calls.filter(url => url.pathname.endsWith('/descendants')).length, 2);
});

test('review read cache delegates ordered children and never substitutes direct-child array order', async () => {
  const f = await setup(), list = f.client.directChildren;
  let orderedReads = 0;
  f.client.directChildren = async (...args) => (await list(...args)).map(({childPosition, ...row}) => row).reverse();
  f.client.orderedChildren = async () => { orderedReads++; return f.sequence().map(id => ({...structuredClone(f.client.records.get(id)),depth:1})); };
  const reads = new lib.ReviewReads(f.client);
  for (let i = 0; i < 2; i++) assert.deepEqual((await lib.pageOrderChildren(reads, {id:'100',type:'folder'})).map(row => row.id), ['203','201','202']);
  assert.equal(orderedReads, 1); assert.equal(f.moves.length, 0);
});
