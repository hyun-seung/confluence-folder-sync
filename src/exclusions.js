const SYNC_EXCLUSIONS_INVALID = "Use up to 100 exact relative paths. End folder paths with /; absolute, hidden, wildcard and parent paths are not allowed.";
const SYNC_EXCLUSIONS_STALE = "Sync exclusions changed. Check changes again before continuing.";
function syncPathFold(path) { return path.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC"); }
function canonicalSyncExclusions(text = "") {
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > 16384) throw new SyncError(SYNC_EXCLUSIONS_INVALID);
  const rules = new Map();
  for (const input of text.replace(/\r\n/g, "\n").split("\n")) {
    if (/[\x00-\x1f\x7f-\x9f]/.test(input)) throw new SyncError(SYNC_EXCLUSIONS_INVALID);
    const rule = input.trim().normalize("NFC");
    if (!rule) continue;
    const folder = rule.endsWith("/"), path = folder ? rule.slice(0, -1) : rule;
    if (rule.length > 512 || !path || /^[\/!~]/.test(path) || /[\\:*?\[\]{}]/.test(path) ||
        path.split("/").some(part => !part || part.startsWith("."))) throw new SyncError(SYNC_EXCLUSIONS_INVALID);
    const folded = syncPathFold(path) + (folder ? "/" : "");
    if (folded.length > 512) throw new SyncError(SYNC_EXCLUSIONS_INVALID);
    if (!rules.has(folded)) rules.set(folded, rule);
    if (rules.size > 100) throw new SyncError(SYNC_EXCLUSIONS_INVALID);
  }
  return [...rules].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([, rule]) => rule).join("\n");
}
function syncExclusionKey(config) { return canonicalSyncExclusions(config?.excludedPaths ?? "").split("\n").filter(Boolean).map(syncPathFold).sort().join("\n"); }
function syncExclusionRules(config) { const rules = canonicalSyncExclusions(config?.excludedPaths ?? ""); return rules ? rules.split("\n") : []; }
function isSyncExcluded(config, fullVaultPath) {
  if (typeof fullVaultPath !== "string" || typeof config?.source !== "string") return false;
  const folder = fullVaultPath.endsWith("/");
  const source = syncPathFold(config.source), path = syncPathFold(fullVaultPath).replace(/\/$/, "");
  if (!path.startsWith(source + "/")) return false;
  const relative = path.slice(source.length + 1);
  return syncExclusionRules(config).map(syncPathFold).some(rule => rule.endsWith("/") ? relative === rule.slice(0, -1) || relative.startsWith(rule) : !folder && relative === rule);
}

// A picker can list thousands of entries. Compile its immutable rule draft
// once per render, never cache it across edits or reuse it for a write guard.
function exclusionPreviewMatcher(source,rules) {
  const prefix=syncPathFold(source)+'/';
  const folders=[],files=new Set();
  for (const rule of syncExclusionRules({excludedPaths:rules}).map(syncPathFold)) {
    if (rule.endsWith('/')) folders.push(rule);
    else files.add(rule);
  }
  return path=>{
    const folded=syncPathFold(path);
    if (!folded.startsWith(prefix)) return false;
    const relative=folded.slice(prefix.length).replace(/\/$/,'');
    return !path.endsWith('/') && files.has(relative) ||
      folders.some(folder=>relative===folder.slice(0,-1) || relative.startsWith(folder));
  };
}
function assertSyncIncluded(config, path) {
  if (isSyncExcluded(config, path)) throw new SyncError("This path is excluded from sync: {path}", { path });
}
function assertSyncExclusionKey(config, expected = "") {
  if (syncExclusionKey(config) !== expected) {
    const error = new SyncError(SYNC_EXCLUSIONS_STALE); error.name = "AbortError"; throw error;
  }
}
function syncExclusionGuard(config, expected = syncExclusionKey(config), path) {
  return () => { assertSyncExclusionKey(config, expected); if (path !== undefined) assertSyncIncluded(config, path); };
}
function syncMappedExclusionPaths(config, id, profile) {
  const paths = Object.entries(profile?.pages ?? {}).filter(([key, entry]) => key.startsWith("file:") && String(entry.id) === String(id)).map(([key]) => key.slice(5));
  for (const path of config.exclusionMappedPaths?.(String(id)) ?? []) if (typeof path === "string") paths.push(path.startsWith("file:") ? path.slice(5) : path);
  return paths;
}
function remoteSyncExcluded(config, id, trail, profile, names) {
  if (!syncExclusionKey(config)) return false;
  if (syncMappedExclusionPaths(config, id, profile).some(path => isSyncExcluded(config, path))) return true;
  if (!Array.isArray(trail) || !trail.length) return false;
  if (names && remoteSyncExcluded(config, id, namedLogicalTrail(trail, names), profile)) return true;
  const titles = trail.map(item => item?.title);
  if (titles.some(title => typeof title !== "string")) return false;
  return isSyncExcluded(config, config.source + "/" + titles.join("/") + (trail.at(-1).type === 'folder' ? '/' : '.md'));
}
function assertRemoteSyncIncluded(config, id, trail, profile, names) {
  if (remoteSyncExcluded(config, id, trail, profile, names)) throw new SyncError("This Confluence page is excluded from sync.");
}
