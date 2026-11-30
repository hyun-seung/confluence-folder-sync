module.exports = async function workspaceScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const app = plugin.app;
  const source = "Docs/📁 Workspace-" + plugin.language;
  if (!app.vault.getFolderByPath(source)) await app.vault.createFolder(source);
  const originalSource = await app.vault.read(app.vault.getFileByPath("Docs/One.md"));
  const config = { ...plugin.data.settings, source, inbox: "Working backups", origin: "https://example.atlassian.net",
    folderId: "100", language: plugin.language, allowPublish: true, connectionMode: "publisher", mermaidMode: "code" };
  const records = new Map();
  const page = (id, title, parentId, type = "page") => ({ id, title, parentId, type, status: "current", spaceId: "300",
    version: { number: 1 }, body: { storage: { value: "<p>Initial working text</p>" } } });
  for (const item of [page("301", "Working parent", "100"), page("302", "01. Working overview", "100", "folder"),
    page("303", "Working child", "301"), page("304", "Working procedure", "302")]) records.set(item.id, item);
  let writes = 0;
  let binaries = 0;
  const client = { config, spaceId: "300", catalog: async () => new Map(records),
    currentPages: async ids => new Map(ids.map(id => [id, structuredClone(records.get(id))])),
    page: async (id, version) => { const item = structuredClone(records.get(id)); if (version) item.version.number = version; return item; },
    get: async route => structuredClone(records.get(route.split("/").at(-1))),
    attachments: async () => [], downloadAttachment: async () => { binaries++; throw new Error("No binary traffic allowed"); },
    pageUrl: id => config.origin + "/wiki/pages/viewpage.action?pageId=" + id,
    pageTitles: async title => [...records.values()].filter(item => item.type === "page" && item.title === title),
    create: async () => { throw new Error("Working copy publication tried to create a duplicate page or folder"); },
    update: async (item, body, message, destination) => {
      writes++;
      const current = records.get(item.id);
      current.body.storage.value = body;
      current.version = { number: current.version.number + 1, message };
      if (destination) { current.title = destination.title; current.parentId = destination.parent; }
      return structuredClone(current);
    },
  };
  const profile = { pages: {}, folders: {}, imports: {} };
  let disk;
  const save = async () => { disk = structuredClone(profile); };
  const initial = await lib.reviewWorkingFolder(app, client, profile);
  check(initial.rows.every(row => row.status === "New remote page"), "Working preview could not plan a new hierarchy: " + JSON.stringify(initial.rows.map(row => [row.title, row.reason])));
  const uiPlugin = Object.create(plugin);
  uiPlugin.data = { ...plugin.data, settings: config };
  uiPlugin.confirm = async () => true;
  uiPlugin.withConnection = async task => task({ client, config, profile, save });
  uiPlugin.operation = async (_title, task) => task({ client, config, profile, save });
  const panel = new lib.WorkingFolderModal(uiPlugin);
  panel.open();
  options.onPreview?.(panel.contentEl);
  await panel.load();
  options.onLoaded?.(panel.contentEl);
  panel.selected.add("304");
  panel.render();
  await panel.apply();
  check(!app.vault.getFileByPath(source + "/Working parent.md"), "Selecting a child implicitly imported the parent body");
  check(app.vault.getFileByPath(source + "/01. Working overview/Working procedure.md") && !panel.review, "Working-folder modal failed to apply a selected note");
  panel.close();
  const children = await lib.reviewWorkingFolder(app, client, profile);
  await lib.applyWorkingFolder(app, client, profile, save, children, ["303"], () => {});
  check(app.vault.getFileByPath(source + "/01. Working overview/Working procedure.md") && app.vault.getFileByPath(source + "/Working parent/Working child.md"), "Working documents were stored as version folders rather than titled Markdown files");
  check(profile.folders["dir:" + source + "/Working parent"].remoteKind === "page", "Page-as-parent identity missing");
  const tree = await lib.preparedNotes(app, config);
  const publication = await lib.publicationReview(app, client, profile, tree, await client.catalog());
  const child = publication.rows.find(row => row.id === "303");
  check(child?.status === "Unchanged", "Unedited working copy did not preserve remote storage: " + JSON.stringify(child));
  check(await new lib.Publisher(client, app, profile, save).publish(lib.selectionTree(tree, [child.path]), await client.catalog()) === 0 && writes === 0,
    "Unedited working copy was republished");
  const file = app.vault.getFileByPath(child.path);
  const original = await app.vault.read(file);
  await app.vault.process(file, text => text + "\n\nLocal edit\n");
  const changed = await lib.publicationReview(app, client, profile, await lib.preparedNotes(app, config), await client.catalog());
  check(changed.rows.find(row => row.id === "303")?.status === "Changed", "Local edit was not detected");
  await lib.publishSelection(app, client, profile, save, changed, [file.path]);
  check(writes === 1 && records.get("303").body.storage.value.includes("Local edit") && records.get("303").parentId === "301", "Edited working copy did not PUT the same page under its original parent");
  check(!records.get("303").body.storage.value.includes("confluence-sync-import"), "Local import ticket leaked into publication");
  records.get("303").version.number++;
  records.get("303").body.storage.value = "<p>Remote only edit</p>";
  const incoming = await lib.reviewWorkingFolder(app, client, profile);
  check(incoming.rows.find(row => row.id === "303")?.status === "Remote changes", "Remote-only edit was not detected");
  let backups = 0;
  await lib.applyWorkingFolder(app, client, profile, save, incoming, ["303"], () => { backups++; });
  check(backups === 1 && (await app.vault.read(file)).includes("Remote only edit"), "Remote edit did not update the same file after backup");
  await app.vault.process(file, text => text + "\nLocal conflict");
  records.get("303").version.number++;
  records.get("303").body.storage.value = "<p>Remote conflict</p>";
  const conflict = await lib.reviewWorkingFolder(app, client, profile);
  check(conflict.rows.find(row => row.id === "303")?.status === "Conflict", "Independent edits were not protected");
  let refused = false;
  try { await lib.applyWorkingFolder(app, client, profile, save, conflict, ["303"], () => {}); } catch { refused = true; }
  check(refused && (await app.vault.read(file)).includes("Local conflict"), "Conflict was overwritten");
  // A mapping save acknowledgement can be lost after a local create. Keep a durable ticket and retry it.
  records.set("305", page("305", "Working interrupted", "100"));
  const pending = await lib.reviewWorkingFolder(app, client, profile);
  let saves = 0;
  try {
    await lib.applyWorkingFolder(app, client, profile, async () => {
      saves++;
      if (saves === 2) throw new Error("Synthetic final mapping save failure");
      disk = structuredClone(profile);
    }, pending, ["305"], () => {});
  } catch { /* Expected failure leaves the persisted pre-create journal. */ }
  check(profile.pages["file:" + source + "/Working interrupted.md"]?.workingImport && disk.pages["file:" + source + "/Working interrupted.md"]?.workingImport,
    "Interrupted create lost its durable ownership ticket");
  const retry = await lib.reviewWorkingFolder(app, client, profile);
  check(retry.rows.find(row => row.id === "305")?.status === "Resume download", "Interrupted download was not resumable");
  await lib.applyWorkingFolder(app, client, profile, save, retry, ["305"], () => {});
  check(!profile.pages["file:" + source + "/Working interrupted.md"].workingImport, "Retry did not finalize the existing file mapping");
  records.set("309", page("309", "Working recovery edit", "100"));
  const recoveryReview = await lib.reviewWorkingFolder(app, client, profile);
  let recoverySaves = 0;
  try { await lib.applyWorkingFolder(app, client, profile, async () => { if (++recoverySaves === 2) throw new Error("Synthetic final save failure"); },
    recoveryReview, ["309"], () => {}); } catch {}
  const editedImport = app.vault.getFileByPath(source + "/Working recovery edit.md");
  await app.vault.process(editedImport, text => text + "\nPreserve this local recovery edit");
  const interrupted = await lib.reviewWorkingFolder(app, client, profile);
  check(interrupted.rows.find(row => row.id === "309")?.status === "Interrupted working download", "Edited interrupted import has no recovery action");
  await lib.recoverWorkingImport(app, client, profile, save, "309");
  check(!profile.pages["file:" + editedImport.path].workingImport && (await app.vault.read(editedImport)).includes("Preserve this local recovery edit"),
    "Recovery changed the note or failed to finalize its original baseline");
  check((await lib.reviewWorkingFolder(app, client, profile)).rows.find(row => row.id === "309")?.status === "Local changes", "Recovered local edit was silently accepted as remote content");
  records.set("306", page("306", "Working unsaved", "100"));
  const noSave = await lib.reviewWorkingFolder(app, client, profile);
  try { await lib.applyWorkingFolder(app, client, profile, async () => { throw new Error("Synthetic journal failure"); }, noSave, ["306"], () => {}); } catch {}
  check(!app.vault.getFileByPath(source + "/Working unsaved.md"), "A failed journal save still created a note");
  const unpersistedRetry = await lib.reviewWorkingFolder(app, client, profile);
  let retrySaveCalls = 0;
  try { await lib.applyWorkingFolder(app, client, profile, async () => { retrySaveCalls++; throw new Error("Journal still cannot be persisted"); },
    unpersistedRetry, ["306"], () => {}); } catch {}
  check(retrySaveCalls === 1 && !app.vault.getFileByPath(source + "/Working unsaved.md"), "Retry bypassed a previously failed journal persistence");
  delete profile.pages["file:" + source + "/Working unsaved.md"];
  records.set("307", page("307", "Working occupied", "100"));
  await app.vault.create(source + "/Working occupied.md", "Keep this existing note");
  const occupied = await lib.reviewWorkingFolder(app, client, profile);
  check(occupied.rows.find(row => row.id === "307")?.status === "Conflict" &&
    await app.vault.read(app.vault.getFileByPath(source + "/Working occupied.md")) === "Keep this existing note", "Unowned existing file was adopted");
  records.set("308", page("308", "Working stale", "100"));
  const staleReview = await lib.reviewWorkingFolder(app, client, profile);
  records.get("308").body.storage.value = "<p>Changed after review</p>";
  let staleRejected = false;
  try { await lib.applyWorkingFolder(app, client, profile, save, staleReview, ["308"], () => {}); } catch { staleRejected = true; }
  check(staleRejected && !app.vault.getFileByPath(source + "/Working stale.md"), "Stale remote review created a file");
  check(await app.vault.read(app.vault.getFileByPath("Docs/One.md")) === originalSource, "Working import changed an unrelated original note");
  check(binaries === 0, "Working import requested a binary attachment");
  return { sameFileRoundTrip: true, parentPages: true, backup: true, conflictProtected: true, journalRecovery: true, binaryRequests: 0 };
};
