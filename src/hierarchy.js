// The selected branch is the entire publication boundary, including empty folders.
function sourceFolderPaths(folder, source, config) {
  sourceMarkdownFiles(folder, source, config); // validate the same bounded tree first
  const result = [], stack = [folder];
  while (stack.length) {
    const current = stack.pop();
    for (const child of current.children) {
      if (!visibleSourcePath(child.path, source) || isSyncExcluded(config, child.path + "/") || !Array.isArray(child.children)) continue;
      result.push(child.path); stack.push(child);
    }
  }
  return result.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
}

function publicationNameError(tree, catalog = new Map(), profile = { pages: {}, folders: {} }) {
  const names = new Map(), issues = [];
  const add = (paths, template, values) => issues.push({ paths, template, values });
  for (const [kind, path, title] of [...tree.folders.map(path => ['folder', path, tree.folderNames?.[path]?.title ?? normalized(path.split('/').at(-1))]),
    ...tree.notes.map(note => ['page', note.path, note.title])]) {
    const key = title.toLowerCase(), previous = names.get(key);
    const owned = (kind === 'page' ? profile.pages : profile.folders)[(kind === 'page' ? 'file:' : 'dir:') + path] ?? (kind === 'folder' ? profile.retiredFolders?.['dir:' + path] : null);
    const established = owned?.id && catalog.has(owned.id) && normalized(catalog.get(owned.id).title).toLowerCase() === key;
    // Existing duplicate-page diagnostics remain attached to their note rows.
    if (previous && !(established && previous.established) && (kind === 'folder' || previous.kind === 'folder') && !(profile.folders['dir:' + (kind === 'folder' ? path : previous.path)]?.remoteKind === 'page' && profile.folders['dir:' + (kind === 'folder' ? path : previous.path)]?.id === profile.pages['file:' + (kind === 'page' ? path : previous.path)]?.id)) add([previous.path, path],
      'Confluence requires unique names within a space, even in different folders. Duplicate name: {title}\n{paths}\nAdd a short topic or module name to the duplicate document titles, then review again. Nothing was uploaded.',
      { title, paths: previous.path + '\n' + path });
    names.set(key, { kind, path, established });
    if (!established) for (const remote of catalog.values()) if (normalized(remote.title).toLowerCase() === key && String(remote.id) !== owned?.id && !(kind === 'page' && owned?.creating && owned.ticket && remote.type === 'page')) {
      add([path], 'A Confluence item already uses the name {title}.\nLocal path: {path}\nGive the document a distinct topic name, or review its existing connection. Nothing was uploaded.', { title, path });
    }
  }
  return publicationNamespaceError(issues);
}

function publicationNamespaceError(issues) {
  if (!issues.length) return null;
  const error = new SyncError(issues[0].template, issues[0].values);
  error.namespaceIssues = issues;
  return error;
}

// Warnings describe the whole review; eligibility belongs to the affected item
// and its descendants only. A healthy sibling remains independently selectable.
function publicationNamespaceForPath(error, path) {
  if (!error) return null;
  if (!error.namespaceIssues) return error;
  const issue = error.namespaceIssues.find(issue => issue.paths.some(affected => affected === path || path.startsWith(affected + '/')));
  return issue ? new SyncError(issue.template, issue.values) : null;
}

async function reviewFolderCreation(app, client, profile, tree, catalog) {
  const rows = [], publisher = new Publisher(client, app, profile, async () => {});
  const parents = new Map([[client.config.source, client.config.folderId]]);
  let nameError;
  try { nameError = await publicationNamespace(client, tree, catalog, profile); } catch (error) { if (error.name === "AbortError") throw error; nameError = error; }
  for (const path of tree.folders) {
    const row = { path, localName: folderLocalName(path), title: tree.folderNames?.[path]?.title ?? normalized(path.split('/').at(-1)), status: 'Conflict' };
    try {
      const scopedNameError = publicationNamespaceForPath(nameError, path);
      if (scopedNameError) throw scopedNameError;
      const parent = parents.get(parentPath(path));
      const remote = await publisher.inspect('folder', profile.folders, 'dir:' + path, row.title, parent ?? null, catalog);
      row.id = remote?.id ?? null;
      const entry = profile.folders['dir:' + path] ?? profile.retiredFolders?.['dir:' + path];
      const metadata = remote ? await reviewFolderName(client, remote, entry, row.localName) : { proof: null, needsWrite: true };
      row.nameProof = metadata.proof; row.needsWrite = metadata.needsWrite;
      row.status = remote ? metadata.needsWrite ? 'Metadata update' : 'Unchanged' : 'New';
      parents.set(path, row.id);
    } catch (error) { if (error.name === 'AbortError') throw error; row.reason = localizedError(error, client.config.language); }
    row.fingerprint = await digest(JSON.stringify(row)); rows.push(row);
  }
  return rows;
}

async function publishFolderStructure(app, client, profile, save, review, check = () => {}) {
  if (!client.config.allowPublish || client.config.connectionMode === 'read-only') throw new SyncError('Enable publishing in the plugin settings first.');
  await client.check?.(); await check();
  const tree = await preparedNotes(app, client.config, check, undefined, profile);
  const catalog = await client.catalog(), rows = await reviewFolderCreation(app, client, profile, tree, catalog);
  if (review.target !== publicationTarget(client.config) || review.connectionContext !== (client.config.connectionContext ?? null) ||
      review.exclusionKey !== syncExclusionKey(client.config) || JSON.stringify(rows) !== JSON.stringify(review.folderRows)) throw new SyncError(AUTHORITY_STALE);
  if (rows.some(row => row.status === 'Conflict') || !rows.some(row => row.needsWrite)) throw new SyncError('Review the folder conflicts before creating folders.');
  const root = app.vault.getFolderByPath(client.config.source), approved = JSON.stringify(tree.folders);
  const guard = async () => {
    await client.check?.(); await check(); assertSyncExclusionKey(client.config, review.exclusionKey);
    const currentRoot = app.vault.getFolderByPath(client.config.source);
    if (!currentRoot || JSON.stringify(sourceFolderPaths(currentRoot, client.config.source, client.config)) !== approved) throw new SyncError(AUTHORITY_STALE);
  };
  const publisher = new Publisher(client, app, profile, save);
  const subset = { ...tree, notes: [] };
  await publisher.plan(subset, catalog); await guard();
  await publisher.publish(subset, catalog, { check: guard });
  return rows.filter(row => row.needsWrite).length;
}

function publicationNamespaceForTree(error, tree) {
  for (const path of [...tree.folders, ...tree.notes.map(note => note.path)]) {
    const scoped = publicationNamespaceForPath(error, path); if (scoped) return scoped;
  }
  return null;
}
async function publicationNamespace(client, tree, catalog, profile) {
  const issues = [];
  try { await folderNamingPlan(null, client, profile, tree, catalog); }
  catch (error) {
    if (error.name === 'AbortError') throw error;
    if (error.namespaceIssues) issues.push(...error.namespaceIssues);
    else issues.push({ paths: tree.folders, template: 'Existing names could not be checked for {paths}. {reason}', values: { paths: tree.folders.join('\n'), reason: localizedError(error, client.config.language) } });
  }
  const all = new Map(catalog);
  const pendingNotes = tree.notes.filter(note => { const entry = profile.pages['file:' + note.path]; return !entry?.id || entry.title !== note.title; });
  if (client.config.allowPublish && client.config.connectionMode !== 'read-only' && pendingNotes.length) {
    try { for (const item of await client.contentTitles(pendingNotes.map(note => note.title))) all.set(String(item.id), item); }
    catch (error) { if (error.name === 'AbortError') throw error; issues.push({ paths: pendingNotes.map(note => note.path), template: 'Existing names could not be checked for {paths}. {reason}', values: { paths: pendingNotes.map(note => note.path).join('\n'), reason: localizedError(error, client.config.language) } }); }
  }
  issues.push(...(publicationNameError(tree, all, profile)?.namespaceIssues ?? []));
  return publicationNamespaceError(issues);
}
