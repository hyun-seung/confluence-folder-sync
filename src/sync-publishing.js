const SYNC_INDEX_STALE = 'The PC file list is out of date. Wait for Obsidian to refresh its files, then check changes again before publishing.';
function syncIndexStale() {
  const error = new SyncError(SYNC_INDEX_STALE);
  error.publicationBlocker = 'sync-index-stale'; error.code = 'sync-index-stale'; error.reason = 'sync-index-stale';
  return error;
}

// This compares the configured visible branch only. Hidden and excluded content
// is neither synchronized nor used as a reason to move or delete anything.
async function assertSyncIndexReady(app, config, check = () => {}) {
  const vault = app.vault, adapter = vault.adapter;
  if (!adapter?.list || !adapter?.stat) return { verified: false, reason: 'adapter-unavailable' };
  const exclusionKey = syncExclusionKey(config), source = config.source;
  const guard = async () => { assertSyncExclusionKey(config, exclusionKey); await check?.(); assertSyncExclusionKey(config, exclusionKey); };
  const included = (path, kind) => path === source || visibleSourcePath(path, source) && !isSyncExcluded(config, path + (kind === 'folder' ? '/' : ''));
  const indexed = new Map(), physical = new Map(), folded = new Set();
  const add = (items, path, kind) => {
    if (typeof path !== 'string' || path !== source && (!visibleSourcePath(path, source) || !pathIn(path, source))) throw syncIndexStale();
    if (items.has(path)) throw syncIndexStale();
    items.set(path, kind);
  };
  const root = vault.getFolderByPath(source), rootStat = await adapter.stat(source); await guard();
  if (!root && !rootStat) return { verified: true, missing: true };
  if (!root || rootStat?.type !== 'folder') throw syncIndexStale();
  const indexedVisit = directory => {
    add(indexed, directory.path, 'folder');
    if (!Array.isArray(directory.children)) throw syncIndexStale();
    for (const item of directory.children) {
      const kind = Array.isArray(item?.children) ? 'folder' : 'file';
      if (typeof item?.path !== 'string' || parentPath(item.path) !== directory.path) throw syncIndexStale();
      if (!included(item.path, kind)) continue;
      if (kind === 'folder') indexedVisit(item); else add(indexed, item.path, kind);
    }
  };
  indexedVisit(root);
  const physicalVisit = async path => {
    await guard(); add(physical, path, 'folder');
    const list = await adapter.list(path); await guard();
    if (!Array.isArray(list?.files) || !Array.isArray(list?.folders)) throw syncIndexStale();
    for (const [child, kind] of [...list.folders.map(value => [value, 'folder']), ...list.files.map(value => [value, 'file'])]) {
      if (typeof child !== 'string' || parentPath(child) !== path) throw syncIndexStale();
      if (!included(child, kind)) continue;
      if (indexed.get(child) !== kind) throw syncIndexStale();
      const stat = await adapter.stat(child); await guard();
      if (!stat || stat.type !== kind) throw syncIndexStale();
      if (kind === 'folder') await physicalVisit(child); else {
        add(physical, child, 'file');
        const item = vault.getFileByPath(child);
        if (!item || item.path !== child || Array.isArray(item.children)) throw syncIndexStale();
        if (Number.isFinite(item.stat?.mtime) && Number.isFinite(stat.mtime) && item.stat.mtime !== stat.mtime ||
            Number.isFinite(item.stat?.size) && Number.isFinite(stat.size) && item.stat.size !== stat.size) throw syncIndexStale();
      }
    }
    const after = await adapter.list(path); await guard();
    const entries = value => JSON.stringify([value.folders.filter(item => included(item, 'folder')).slice().sort(), value.files.filter(item => included(item, 'file')).slice().sort()]);
    if (!Array.isArray(after?.files) || !Array.isArray(after?.folders) || entries(list) !== entries(after)) throw syncIndexStale();
  };
  await physicalVisit(source);
  for (const path of physical.keys()) { const key = syncPathFold(path); if (folded.has(key)) throw syncIndexStale(); folded.add(key); }
  const proof = items => JSON.stringify([...items].sort(([a], [b]) => a.localeCompare(b)));
  if (proof(indexed) !== proof(physical)) throw syncIndexStale();
  // Re-read the live index after the asynchronous filesystem walk as well.
  indexed.clear(); const latest = vault.getFolderByPath(source); if (!latest) throw syncIndexStale(); indexedVisit(latest);
  if (proof(indexed) !== proof(physical)) throw syncIndexStale();
  return { verified: true, source, entries: physical.size };
}

async function prepareSyncPublication(app, client, profile, tree, catalog, deferredContent) {
  const review = await publicationReview(app, client, profile, tree, catalog, { structure: true, deferredContent });
  review.structure = true;
  return review;
}
