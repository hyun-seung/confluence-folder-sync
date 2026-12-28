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
  for (const key of movingFolders) {
    const next = 'dir:' + newPath + key.slice(4 + oldPath.length);
    if (profile.retiredFolders?.[key] || profile.folders[next] && !movingFolders.has(next)) blocked();
  }
  // Older versions kept the source on each page, but not the destination on folders.
  const previous = Object.entries(profile.retiredFolders ?? {});
  const returning = previous.filter(([key]) => pathIn(key.slice(4),newPath));
  const exactReturn = returning.length &&
    returning.every(([key,entry]) => entry.id && !profile.folders[key] && !mappingInterrupted(entry) && !entry.nameIntent &&
      (entry.movedTo ? entry.movedTo === oldPath + key.slice(4 + newPath.length) :
        moves.some(move => pathIn(move.next.slice(5),key.slice(4)) && move.entry.renamedFrom === move.next.slice(5))));
  const undo = exactReturn && movingFolders.size === aliasMoves.length &&
    aliasMoves.every(item => item.entry.structureMove?.from === item.next.slice(4)) &&
    moves.every(move => !mappingInterrupted(move.entry) && move.entry.renamedFrom === move.next.slice(5));
  // After a partial upload both folders exist. Only undo pages still linked
  // to their original parent. Published pages need a reviewed move back.
  const stillOriginal = move => Boolean(move.entry.parent) && move.entry.renamedFrom === move.next.slice(5) &&
    profile.retiredFolders?.['dir:' + parentPath(move.next.slice(5))]?.id === move.entry.parent;
  const partialReturn = exactReturn && !aliasMoves.length && movingFolders.has('dir:' + oldPath) &&
    profile.retiredFolders['dir:' + newPath]?.movedTo === oldPath &&
    [...movingFolders].every(key => !mappingInterrupted(profile.folders[key]) && !profile.folders[key].nameIntent) &&
    moves.some(stillOriginal) && moves.every(move => move.entry.id && move.entry.parent && !mappingInterrupted(move.entry) && !move.entry.structureMove &&
      (stillOriginal(move) || !move.entry.renamedFrom && profile.folders['dir:' + parentPath(move.key.slice(5))]?.id === move.entry.parent));
  const moving = new Set(moves.map(item => item.key));
  for (const item of moves) {
    if (profile.pages[item.next] && !moving.has(item.next)) {
      const error = new Error("A moved note already has another page mapping. Resolve its link first.");
      error.code = "RENAME_COLLISION";
      error.from = oldPath;
      throw error;
    }
  }
  const titleMoves=Object.entries(profile.pageTitles??{}).filter(([key])=>pathIn(key.slice(5),oldPath))
    .map(([key,title])=>({key,title,next:'file:'+newPath+key.slice(5+oldPath.length)}));
  for (const {key,next} of titleMoves) if (next!==key && (profile.pageTitles[next] || profile.pages[next])) blocked();
  for (const item of moves) if (profile.pageTitles?.[item.next]) blocked();
  for (const item of moves) delete profile.pages[item.key];
  for (const item of moves) {
    const cancelMove = undo || partialReturn && stillOriginal(item);
    item.entry.renamedFrom ??= item.key.slice(5);
    profile.pages[item.next] = item.entry;
    if (cancelMove) {
      delete item.entry.renamedFrom;
      if (item.entry.structureMove?.from === item.next.slice(5)) delete item.entry.structureMove;
    } else if (aliasMoves.some(alias => alias.entry.id === item.entry.id)) item.entry.structureMove ??= { from: item.key.slice(5) };
  }
  for (const {key,title,next} of titleMoves) {
    delete profile.pageTitles[key];
    if (key.split('/').at(-1)===next.split('/').at(-1)) profile.pageTitles[next]=title;
  }
  if (exactConflict) profile.renameConflicts = profile.renameConflicts.filter(item => item !== conflict);
  for (const item of profile.renameConflicts ?? []) {
    if (pathIn(item.from, oldPath)) item.from = newPath + item.from.slice(oldPath.length);
    if (pathIn(item.to, oldPath)) item.to = newPath + item.to.slice(oldPath.length);
  }
  for (const item of aliasMoves) delete profile.folders[item.key];
  for (const item of aliasMoves) {
    if (undo) delete item.entry.structureMove;
    else item.entry.structureMove ??= { from: item.key.slice(4) };
    profile.folders[item.next] = item.entry;
  }
  // Folder titles cannot be changed through the v2 Folder API. Rebuild only the
  // selected destination branches, reparent pages, and preserve old folders.
  for (const [key,entry] of previous) {
    if ((undo || partialReturn) && pathIn(key.slice(4),newPath)) {
      delete entry.movedTo;
      profile.folders[key] = entry;
      delete profile.retiredFolders[key];
    } else if (entry.movedTo && pathIn(entry.movedTo,oldPath)) {
      entry.movedTo = newPath + entry.movedTo.slice(oldPath.length);
    }
  }
  for (const key of Object.keys(profile.folders)) {
    if (key.startsWith("dir:") && pathIn(key.slice(4), oldPath) && profile.folders[key].remoteKind !== "page") {
      profile.retiredFolders ??= {};
      profile.folders[key].movedTo = newPath + key.slice(4 + oldPath.length);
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
