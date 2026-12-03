function rekeySource(profile, oldPath, newPath) {
  const nameSource = profile.folderNameOperation?.source;
  if (nameSource && [oldPath,newPath].some(path => pathIn(path,nameSource) || pathIn(nameSource,path))) throw new SyncError(FOLDER_NAMES_PENDING);
  const conflict = profile.renameConflicts?.filter(item => pathIn(oldPath, item.to))
    .sort((a, b) => b.to.length - a.to.length)[0];
  const exactConflict = conflict && conflict.to === oldPath;
  if (exactConflict && newPath === conflict.from) {
    profile.renameConflicts = profile.renameConflicts.filter(item => item !== conflict);
    return 0;
  }
  if (conflict) {
    oldPath = conflict.from + oldPath.slice(conflict.to.length);
    if (pathIn(newPath, conflict.to)) newPath = conflict.from + newPath.slice(conflict.to.length);
  }
  const blocked = () => {
    const error = new SyncError("Move the parent note and its child folder together inside the same containing folder. Restore an unmatched move before publishing.");
    error.code = "RENAME_COLLISION"; error.from = oldPath; throw error;
  };
  const aliases = Object.entries(profile.folders).filter(([, entry]) => entry.remoteKind === "page");
  const aliasMoves = [];
  for (const [key, entry] of aliases) {
    const path = key.slice(4), noteKey = "file:" + path + ".md";
    const owners = Object.entries(profile.pages).filter(([, page]) => page.id === entry.id);
    const folderMoves = pathIn(path, oldPath), noteMoves = owners.some(([owner]) => pathIn(owner.slice(5), oldPath));
    if (!folderMoves && !noteMoves) continue;
    if (!folderMoves || !noteMoves || owners.length !== 1 || owners[0][0] !== noteKey ||
        owners[0][1].workingImport || owners[0][1].pending || owners[0][1].authoritative || entry.trashPending) blocked();
    aliasMoves.push({ key, entry, next: "dir:" + newPath + key.slice(4 + oldPath.length) });
  }
  for (const [key, entry] of Object.entries(profile.pages)) if (entry.workingImport && pathIn(key.slice(5), oldPath)) blocked();
  const moves = Object.entries(profile.pages).filter(([key]) => key.startsWith("file:") &&
    pathIn(key.slice(5), oldPath)).map(([key, entry]) => ({
      key, entry, next: "file:" + newPath + key.slice(5 + oldPath.length),
    }));
  const movingFolders = new Set(Object.keys(profile.folders).filter(key => pathIn(key.slice(4), oldPath)));
  for (const item of aliasMoves) if (profile.folders[item.next] && !movingFolders.has(item.next)) blocked();
  const moving = new Set(moves.map(item => item.key));
  for (const item of moves) {
    if (profile.pages[item.next] && !moving.has(item.next)) {
      const error = new Error("A moved note already has another page mapping. Resolve its link first.");
      error.code = "RENAME_COLLISION";
      error.from = oldPath;
      throw error;
    }
  }
  for (const item of moves) delete profile.pages[item.key];
  for (const item of moves) {
    item.entry.renamedFrom ??= item.key.slice(5);
    profile.pages[item.next] = item.entry;
    if (aliasMoves.some(alias => alias.entry.id === item.entry.id)) item.entry.structureMove ??= { from: item.key.slice(5) };
  }
  if (exactConflict) profile.renameConflicts = profile.renameConflicts.filter(item => item !== conflict);
  for (const item of profile.renameConflicts ?? []) {
    if (pathIn(item.from, oldPath)) item.from = newPath + item.from.slice(oldPath.length);
    if (pathIn(item.to, oldPath)) item.to = newPath + item.to.slice(oldPath.length);
  }
  for (const item of aliasMoves) delete profile.folders[item.key];
  for (const item of aliasMoves) {
    item.entry.structureMove ??= { from: item.key.slice(4) };
    profile.folders[item.next] = item.entry;
  }
  // Folder titles cannot be changed through the v2 Folder API. Rebuild only the
  // selected destination branches, reparent pages, and preserve old folders.
  for (const key of Object.keys(profile.folders)) {
    if (key.startsWith("dir:") && pathIn(key.slice(4), oldPath) && profile.folders[key].remoteKind !== "page") {
      profile.retiredFolders ??= {};
      profile.retiredFolders[key] = profile.folders[key];
      delete profile.folders[key];
    }
  }
  return moves.length;
}

function guardMappedPath(profile, path) {
  if (profile.renameConflicts?.some(item => pathIn(path, item.from) || pathIn(path, item.to))) {
    throw new Error("A local rename has a conflicting page mapping. Undo the move or choose a new path.");
  }
}
