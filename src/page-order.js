const PAGE_ORDER_STALE = 'Page names, positions or local connections changed. Check changes again before ordering.';
const PAGE_ORDER_PENDING = 'Check the saved page order operation before syncing or changing this connection.';
const PAGE_ORDER_UNKNOWN = 'The last position change is uncertain. No move was repeated. Check its result again or explicitly keep the current order.';

function pageNumber(title) {
  const match = normalized(title).match(/^(\d+)\.\s+\S/);
  return match ? match[1].replace(/^0+(?=\d)/, '') : null;
}
function comparePageNumbers(a, b) { return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); }
function pageOrderEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function pageOrderIndex(app,config,profile,paths) {
  const root=app.vault.getFolderByPath(config.source);
  if(!root)throw new SyncError(PAGE_ORDER_STALE);
  const index=new Map([...paths].map(path=>[path,[]]));
  for(const file of sourceMarkdownFiles(root,config.source,config)){
    const notes=index.get(parentPath(file.path));
    if(!notes)continue;
    const title=normalized(file.basename??file.path.split('/').at(-1).replace(/\.md$/i,''));
    if(pageNumber(title)!==null)notes.push({path:file.path,title,id:profile.pages['file:'+file.path]?.id??null});
  }
  for(const notes of index.values())notes.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return index;
}
function pageOrderLocal(app, config, profile, path) {
  return pageOrderIndex(app,config,profile,[path]).get(path);
}
function pageOrderParent(profile, config, path) {
  if (path === config.source) return { id: config.folderId, type: 'folder' };
  const entry = profile.folders['dir:' + path];
  return entry?.id ? { id: String(entry.id), type: entry.remoteKind === 'page' ? 'page' : 'folder' } : null;
}
function pageOrderTrail(client, catalog, parent) {
  const trail = parent.id === client.config.folderId ? [] : remoteItemsTrail(catalog, parent.id, client.config.folderId);
  return [{ id: client.config.folderId, type: 'folder', parent: null, title: null }, ...trail.map(item => ({ id: String(item.id), type: item.type, parent: String(item.parentId), title: item.title }))];
}
async function checkPageOrderTrail(client, trail) {
  for (const item of trail) {
    const remote = await client.get(API + '/' + item.type + 's/' + numericId(item.id));
    if (String(remote.id) !== item.id || remote.status !== 'current' || String(remote.spaceId) !== String(client.spaceId) ||
        remote.type && remote.type !== item.type || item.parent !== null && (String(remote.parentId) !== item.parent || remote.title !== item.title)) throw new SyncError(PAGE_ORDER_STALE);
  }
}
async function pageOrderChildren(client, parent) {
  const scope = await client.get(API + '/' + parent.type + 's/' + numericId(parent.id));
  if (!scope || String(scope.id) !== parent.id || scope.status !== 'current' || String(scope.spaceId) !== String(client.spaceId) ||
      scope.type && scope.type !== parent.type) throw new SyncError(PAGE_ORDER_STALE);
  const rows = await client.directChildren(parent.type, parent.id);
  if (!Array.isArray(rows)) throw new SyncError(PAGE_ORDER_STALE);
  const seen = new Set(), positions = new Set();
  for (const row of rows) {
    const id = numericId(row.id);
    if (seen.has(id) || !['page', 'folder', 'database', 'embed', 'whiteboard'].includes(row.type) || row.status !== 'current' ||
        typeof row.title !== 'string' || row.spaceId != null && String(row.spaceId) !== String(client.spaceId) ||
        row.parentId != null && String(row.parentId) !== parent.id ||
        row.childPosition != null && (!Number.isSafeInteger(row.childPosition) || row.childPosition < 0 || positions.has(row.childPosition))) throw new SyncError(PAGE_ORDER_STALE);
    seen.add(id); if (row.childPosition != null) positions.add(row.childPosition);
  }
  // Minimal child responses may omit spaceId and parentId. Read authoritative
  // metadata instead of treating omitted fields as a scope mismatch.
  const pageIds = rows.filter(row => row.type === 'page').map(row => String(row.id));
  const pages = pageIds.length && typeof client.currentPages === 'function'
    ? await client.currentPages(pageIds, { readBody: false }) : new Map();
  for (const row of rows) {
    const id = String(row.id);
    const item = row.type === 'page' ? pages.get(id) ?? await client.page(id) :
      await client.get(API + '/' + row.type + 's/' + id);
    if (!item || String(item.id) !== id || item.status !== 'current' || String(item.spaceId) !== String(client.spaceId) ||
        String(item.parentId) !== parent.id || item.title !== row.title || item.type && item.type !== row.type)
      throw new SyncError(PAGE_ORDER_STALE);
  }
  if (rows.every(row => row.childPosition != null))
    return rows.slice().sort((a, b) => a.childPosition - b.childPosition).map(row => ({ id: String(row.id), type: row.type, title: row.title }));
  if (typeof client.orderedChildren !== 'function')
    throw new SyncError('Confluence did not provide sibling positions. The current order cannot be verified.');
  const ordered = await client.orderedChildren(parent.type, parent.id);
  if (!Array.isArray(ordered) || ordered.length !== rows.length) throw new SyncError(PAGE_ORDER_STALE);
  const expected = new Map(rows.map(row => [String(row.id), row])), orderedIds = new Set();
  for (const row of ordered) {
    const id = numericId(row.id), prior = expected.get(id);
    if (!prior || orderedIds.has(id) || String(row.parentId) !== parent.id || row.depth !== 1 ||
        row.status !== 'current' || row.type !== prior.type || row.title !== prior.title ||
        row.spaceId != null && String(row.spaceId) !== String(client.spaceId)) throw new SyncError(PAGE_ORDER_STALE);
    orderedIds.add(id);
  }
  return ordered.map(row => ({ id: String(row.id), type: row.type, title: row.title }));
}

// Only one contiguous run of owned numbered pages may move. All other siblings
// keep their exact slots, including non-page content unsupported by the move API.
function pageOrderTarget(before, notes) {
  const numbers = notes.map(note => pageNumber(note.title));
  if (numbers.some(number => number === null) || new Set(numbers).size !== numbers.length) throw new SyncError('Duplicate document numbers in this folder. Review the filenames before ordering.');
  const ids = notes.map(note => note.id);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new SyncError('Publish the numbered documents and review their connections before ordering.');
  const wanted = new Map(notes.map(note => [note.id, note]));
  const selected = before.filter(item => wanted.has(item.id));
  if (selected.length !== notes.length || selected.some(item => item.type !== 'page')) throw new SyncError(PAGE_ORDER_STALE);
  const start = before.findIndex(item => wanted.has(item.id));
  if (before.slice(start, start + notes.length).some(item => !wanted.has(item.id))) throw new SyncError('Other items separate these numbered documents. Review their positions before ordering.');
  const ordered = [...notes].sort((a, b) => comparePageNumbers(pageNumber(a.title), pageNumber(b.title)));
  const target = before.slice();
  target.splice(start, notes.length, ...ordered.map(note => before.find(item => item.id === note.id)));
  return target;
}

function pageOrderMove(sequence, id, position, target) {
  const next = sequence.filter(item => item.id !== id), item = sequence.find(item => item.id === id);
  if (!item || id === target || !['before', 'after'].includes(position)) throw new SyncError(PAGE_ORDER_STALE);
  const index = next.findIndex(item => item.id === target);
  if (index < 0) throw new SyncError(PAGE_ORDER_STALE);
  next.splice(index + (position === 'after' ? 1 : 0), 0, item);
  return next;
}

// Keep a longest increasing subsequence; every other numbered page moves once.
function pageOrderMoves(before, target, ids) {
  const wanted = target.filter(item => ids.includes(item.id)).map(item => item.id);
  const current = before.filter(item => ids.includes(item.id)).map(item => item.id);
  const rank = new Map(wanted.map((id, index) => [id, index])), tails = [], tailIndices = [], previous = [];
  for (let i = 0; i < current.length; i++) {
    const value = rank.get(current[i]); let low = 0, high = tails.length;
    while (low < high) { const mid = (low + high) >> 1; if (tails[mid] < value) low = mid + 1; else high = mid; }
    previous[i] = low ? tailIndices[low - 1] : -1; tails[low] = value; tailIndices[low] = i;
  }
  const keep = new Set();
  for (let i = tailIndices.at(-1); i !== undefined && i >= 0; i = previous[i]) keep.add(current[i]);
  const moves = []; let state = before;
  for (let index = wanted.length - 1; index >= 0; index--) {
    const id = wanted[index]; if (keep.has(id)) continue;
    const last = state.filter(item => ids.includes(item.id)).at(-1).id;
    const position = index === wanted.length - 1 ? 'after' : 'before', anchor = index === wanted.length - 1 ? last : wanted[index + 1];
    const after = pageOrderMove(state, id, position, anchor);
    moves.push({ id, position, anchor }); state = after;
  }
  if (!pageOrderEqual(state, target)) throw new SyncError(PAGE_ORDER_STALE);
  return moves;
}

async function preparePageOrder(app, client, profile, tree, publication, catalog) {
  const review = { scope: remoteItemsScope(client.config), plans: [], pending: profile.pageOrder ? structuredClone(profile.pageOrder) : null };
  if (review.pending || typeof client.directChildren !== 'function') return review;
  const paths = [...new Set(tree.notes.filter(note => pageNumber(note.title) !== null).map(note => parentPath(note.path)))];
  if(!paths.length)return review;
  // A single index for the read-only preview. Execution and resume always
  // rebuild their local proof immediately before attempting a move.
  const local=pageOrderIndex(app,client.config,profile,paths);
  const rows=uniqueSyncRows(publication.rows,row=>row.path);
  const mappings=syncMappingsById(profile.pages);
  for (const path of paths) {
    if (teamRestricted(client.config,path,'pull',true)) continue;
    const notes = local.get(path); if (notes.length < 2) continue;
    const parent = pageOrderParent(profile, client.config, path);
    const plan = { key: path, path, parent, notes, before: [], target: [], trail: [], ready: false, reason: null };
    try {
      if (!parent) throw new SyncError('Publish this folder first, then check changes to review its page order.');
      if (profile.syncRecovery || remoteItemsBlocker(profile)) throw new SyncError('Finish pending connection or folder changes before ordering pages.');
      plan.trail = pageOrderTrail(client, catalog, parent);
      pageOrderCheckLocal(app, client, profile, plan,{local,mappings});
      plan.before = await pageOrderChildren(client, parent);
      const numbered = notes.map(note => pageNumber(note.title));
      if (new Set(numbered).size !== numbered.length) throw new SyncError('Duplicate document numbers in this folder. Review the filenames before ordering.');
      for (const note of notes) {
        const row = rows.get(note.path), entry = profile.pages['file:' + note.path];
        if (!row || row.status === 'Conflict' || entry?.syncContentReview || note.id && (row.parent !== parent.id || !plan.before.some(item => item.id === note.id))) throw new SyncError('Review document connections and locations before ordering this folder.');
        if (client.config.pendingRemoteItem?.(note.id)) throw new SyncError(PAGE_ORDER_PENDING);
      }
      plan.waiting = notes.some(note => !note.id || plan.before.find(item => item.id === note.id)?.title !== note.title);
      // New pages use stable local paths as preview keys until publication assigns IDs.
      const projected = plan.before.map(item => ({ ...item, title: notes.find(note => note.id === item.id)?.title ?? item.title }));
      for (const note of notes.filter(note => !note.id)) projected.push({ id: 'new:' + note.path, type: 'page', title: note.title });
      plan.target = pageOrderTarget(projected, notes.map(note => ({ ...note, id: note.id ?? 'new:' + note.path })));
      plan.ready = !plan.waiting;
      plan.moves = plan.ready ? pageOrderMoves(plan.before, plan.target, notes.map(note => note.id)).length : null;
      if (!plan.waiting && !plan.moves) continue;
    } catch (error) { if (error.name === 'AbortError') throw error; plan.reason = localizedError(error, client.config.language); }
    review.plans.push(plan);
  }
  return review;
}

function pageOrderCheckLocal(app, client, profile, plan, preview) {
  if (teamRestricted(client.config,plan.path,'pull',true)) throw new SyncError(TEAM_PROTECTED);
  teamCheckPaths(client.config,profile,plan.notes.map(note=>note.path));
  if (plan.path !== client.config.source && !visibleSourcePath(plan.path, client.config.source)) throw new SyncError(PAGE_ORDER_STALE);
  if (!pageOrderEqual(pageOrderParent(profile, client.config, plan.path), plan.parent) ||
      !pageOrderEqual(preview?.local.get(plan.path)??pageOrderLocal(app, client.config, profile, plan.path), plan.notes)) throw new SyncError(PAGE_ORDER_STALE);
  for (const note of plan.notes) if (note.id) {
    const owners = client.config.workingOwners?.(note.id) ?? [];
    if (owners.some(owner => owner.target !== publicationTarget(client.config) || owner.path !== 'file:' + note.path) ||
        (preview ? (preview.mappings.get(String(note.id))??[]) : Object.entries(profile.pages)).some(([key, entry]) => entry.id === note.id && key !== 'file:' + note.path) ||
        client.config.pendingRemoteItem?.(note.id)) throw new SyncError('Another saved connection owns this Confluence item.');
  }
}
async function pageOrderPhysical(app, client, profile, plans, check) {
  const index = await assertSyncIndexReady(app, client.config, check);
  if (!index.verified) throw syncIndexStale();
  for (const plan of plans) pageOrderCheckLocal(app, client, profile, plan);
}
async function persistPageOrder(client, profile, save) {
  if (typeof client.config.verifyPageOrderPersistence !== 'function') throw new SyncError('The page order record could not be verified. Check the saved result before continuing.');
  client.config.checkLocalPathWrite?.(); await save();
  if (await client.config.verifyPageOrderPersistence(structuredClone(profile)) === false) throw new SyncError('The page order record could not be verified. Check the saved result before continuing.');
}
function pageOrderResult(job) {
  return { ordered: job.parents.filter(parent => parent.done).length, moved: job.parents.reduce((n, parent) => n + parent.completed, 0), verified: job.parents.every(parent => parent.done) };
}
async function applyPageOrder(app, client, profile, save, review, keys, control = {}) {
  assertRemoteWrite(client);
  if (profile.pageOrder) throw new SyncError(PAGE_ORDER_PENDING);
  remoteItemsCheckScope(client.config, review.scope);
  if (profile.syncRecovery || remoteItemsBlocker(profile)) throw new SyncError('Finish pending connection or folder changes before ordering pages.');
  const parents = [];
  for (const key of [...new Set(keys)]) {
    const plan = review.plans.find(plan => plan.key === key);
    if (!plan?.ready || plan.reason) throw new SyncError(PAGE_ORDER_STALE);
    await client.check?.(); await control.check?.(); pageOrderCheckLocal(app, client, profile, plan);
    await checkPageOrderTrail(client, plan.trail);
    const before = await pageOrderChildren(client, plan.parent);
    if (!pageOrderEqual(before, plan.before)) throw new SyncError(PAGE_ORDER_STALE);
    const moves = pageOrderMoves(before, plan.target, plan.notes.map(note => note.id));
    if (moves.length) parents.push({ plan: structuredClone(plan), moves, completed: 0, inFlight: null, done: false });
  }
  if (!parents.length) return { ordered: 0, moved: 0, verified: true };
  await pageOrderPhysical(app, client, profile, parents.map(parent => parent.plan), async () => { await client.check?.(); await control.check?.(); remoteItemsCheckScope(client.config, review.scope); });
  profile.pageOrder = { version: 1, ticket: crypto.randomUUID(), scope: review.scope, parents };
  await persistPageOrder(client, profile, save);
  return resumePageOrder(app, client, profile, save, control);
}

async function resumePageOrder(app, client, profile, save, control = {}) {
  assertRemoteWrite(client);
  const job = profile.pageOrder;
  if (!job || job.version !== 1 || !Array.isArray(job.parents)) throw new SyncError(PAGE_ORDER_STALE);
  for (const parent of job.parents) {
    const { plan } = parent;
    if (!plan || !pageOrderEqual(pageOrderTarget(plan.before, plan.notes), plan.target) ||
        !pageOrderEqual(pageOrderMoves(plan.before, plan.target, plan.notes.map(note => note.id)), parent.moves) ||
        !Number.isSafeInteger(parent.completed) || parent.completed < 0 || parent.completed > parent.moves.length ||
        parent.inFlight !== null && parent.inFlight !== parent.completed) throw new SyncError(PAGE_ORDER_STALE);
    if (!plan.trail.length || plan.trail[0].id !== client.config.folderId || plan.trail[0].type !== 'folder' ||
        plan.trail.at(-1).id !== plan.parent.id || plan.trail.at(-1).type !== plan.parent.type ||
        new Set(plan.trail.map(item => item.id)).size !== plan.trail.length ||
        plan.trail.some((item, i) => !['page', 'folder'].includes(item.type) || i > 0 && item.parent !== plan.trail[i - 1].id)) throw new SyncError(PAGE_ORDER_STALE);
  }
  const guard = async () => {
    await client.check?.(); await control.check?.();
    if (profile.pageOrder !== job) throw new SyncError(PAGE_ORDER_STALE);
    remoteItemsCheckScope(client.config, job.scope, true);
    client.config.checkLocalPathWrite?.();
  };
  await pageOrderPhysical(app, client, profile, job.parents.map(parent => parent.plan), guard);
  await guard(); await persistPageOrder(client, profile, save);
  for (const parent of job.parents) {
    const plan = parent.plan;
    await guard(); pageOrderCheckLocal(app, client, profile, plan); await checkPageOrderTrail(client, plan.trail);
    let state = await pageOrderChildren(client, plan.parent);
    let expected = plan.before;
    for (const move of parent.moves.slice(0, parent.completed)) expected = pageOrderMove(expected, move.id, move.position, move.anchor);
    if (parent.inFlight !== null) {
      const move = parent.moves[parent.inFlight];
      const after = move && pageOrderMove(expected, move.id, move.position, move.anchor);
      if (!move || !pageOrderEqual(state, after)) throw new SyncError(pageOrderEqual(state, expected) ? PAGE_ORDER_UNKNOWN : PAGE_ORDER_STALE);
      expected = after;
      parent.completed = parent.inFlight + 1; parent.inFlight = null;
      await persistPageOrder(client, profile, save);
    }
    if (!pageOrderEqual(state, expected)) throw new SyncError(PAGE_ORDER_STALE);
    while (parent.completed < parent.moves.length) {
      const move = parent.moves[parent.completed];
      await pageOrderPhysical(app, client, profile, job.parents.map(parent => parent.plan), guard);
      await guard(); pageOrderCheckLocal(app, client, profile, plan); await checkPageOrderTrail(client, plan.trail);
      state = await pageOrderChildren(client, plan.parent);
      if (!pageOrderEqual(state, expected)) throw new SyncError(PAGE_ORDER_STALE);
      const after = pageOrderMove(expected, move.id, move.position, move.anchor);
      parent.inFlight = parent.completed; await persistPageOrder(client, profile, save);
      await pageOrderPhysical(app, client, profile, job.parents.map(parent => parent.plan), guard);
      await guard(); pageOrderCheckLocal(app, client, profile, plan);
      // The checkpoint save is asynchronous: repeat remote guards after saving it.
      await checkPageOrderTrail(client, plan.trail);
      if (!pageOrderEqual(await pageOrderChildren(client, plan.parent), expected)) { parent.inFlight = null; await persistPageOrder(client, profile, save); throw new SyncError(PAGE_ORDER_STALE); }
      await client.movePage(move.id, move.position, move.anchor);
      await guard();
      if (!pageOrderEqual(await pageOrderChildren(client, plan.parent), after)) throw new SyncError(PAGE_ORDER_STALE);
      expected = after;
      parent.completed++; parent.inFlight = null; await persistPageOrder(client, profile, save);
      control.progress?.(pageOrderResult(job));
    }
    parent.done = true; await persistPageOrder(client, profile, save);
  }
  // Completion is based on current remote order, including earlier parents.
  for (const { plan } of job.parents) {
    await guard(); pageOrderCheckLocal(app, client, profile, plan); await checkPageOrderTrail(client, plan.trail);
    if (!pageOrderEqual(await pageOrderChildren(client, plan.parent), plan.target)) throw new SyncError(PAGE_ORDER_STALE);
  }
  const result = pageOrderResult(job);
  profile.lastPageOrder = { ...structuredClone(job), result };
  delete profile.pageOrder;
  try { await persistPageOrder(client, profile, save); } catch (error) { profile.pageOrder = job; throw error; }
  return result;
}

// Only explicitly reviewed uploads may explain a changed child list. Do not
// replace the old review with a new snapshot that silently accepts others' edits.
async function pageOrderAfterUpload(app, client, profile, save, review, paths, control = {}) {
  const selected = new Set(paths), plans = []; let deferred = 0;
  remoteItemsCheckScope(client.config, review.scope);
  for (const old of review.plans) {
    if (old.reason || !old.parent || !old.notes.some(note => selected.has(note.path))) continue;
    const notes = pageOrderLocal(app, client.config, profile, old.path);
    if (notes.length !== old.notes.length || old.notes.some((note, i) => note.path !== notes[i].path || note.title !== notes[i].title ||
        note.id !== notes[i].id && !(note.id === null && selected.has(note.path)))) throw new SyncError(PAGE_ORDER_STALE);
    if (!pageOrderEqual(pageOrderParent(profile, client.config, old.path), old.parent)) throw new SyncError(PAGE_ORDER_STALE);
    await checkPageOrderTrail(client, old.trail);
    const before = await pageOrderChildren(client, old.parent), added = notes.filter(note => !old.notes.find(prior => prior.path === note.path)?.id && selected.has(note.path));
    const expected = old.before.map(item => ({ ...item, title: notes.find(note => note.id === item.id && selected.has(note.path))?.title ?? item.title }));
    if (!pageOrderEqual(before.filter(item => !added.some(note => note.id === item.id)), expected) ||
        before.length !== expected.length + added.length || added.some(note => !before.some(item => item.id === note.id && item.title === note.title && item.type === 'page'))) throw new SyncError(PAGE_ORDER_STALE);
    if (notes.some(note => !note.id || before.find(item => item.id === note.id)?.title !== note.title)) { deferred++; continue; }
    const target = pageOrderTarget(before, notes);
    if (!pageOrderEqual(before, target)) plans.push({ ...old, notes, before, target, ready: true, waiting: false, reason: null });
  }
  if (!plans.length) return { ordered: 0, moved: 0, verified: true, deferred };
  const result = await applyPageOrder(app, client, profile, save, { ...review, plans }, plans.map(plan => plan.key), control);
  return { ...result, deferred };
}

// Explicitly acknowledging a failed job only archives its witnesses. It never
// performs a move, and an unresolved response remains labelled in the receipt.
async function keepCurrentPageOrder(app, client, profile, save, control = {}) {
  const job = profile.pageOrder; if (!job) throw new SyncError(PAGE_ORDER_STALE);
  remoteItemsCheckScope(client.config, job.scope, true);
  const snapshots = [];
  for (const parent of job.parents) {
    await client.check?.(); await control.check?.();
    // Archiving never writes to Confluence. A renamed, moved, removed or now
    // inaccessible parent must not lock the whole connection indefinitely.
    try {
      const catalog = await client.catalog(), trail = pageOrderTrail(client, catalog, parent.plan.parent);
      await checkPageOrderTrail(client, trail);
      snapshots.push({ parent: parent.plan.parent, trail, children: await pageOrderChildren(client, parent.plan.parent) });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      snapshots.push({ parent: parent.plan.parent, unavailable: true, reason: localizedError(error, client.config.language) });
    }
  }
  await client.check?.(); await control.check?.(); remoteItemsCheckScope(client.config, job.scope, true);
  const receipt = { ...structuredClone(job), acknowledged: true, uncertain: job.parents.some(parent => parent.inFlight !== null), snapshots };
  profile.lastPageOrder = receipt; delete profile.pageOrder;
  try { await persistPageOrder(client, profile, save); } catch (error) { profile.pageOrder = job; throw error; }
  return receipt;
}
