module.exports = async function textOnlyScenario(lib, plugin, client, profile) {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const vault = plugin.app.vault;
  const originalFile = vault.getFileByPath("Docs/One.md");
  const original = await vault.read(originalFile);
  const before = JSON.stringify(profile);
  const settings = JSON.stringify(plugin.data.settings);
  let attachmentRequests = 0;
  const blocked = { ...client,
    attachments: async () => { attachmentRequests++; throw new Error("Synthetic internal network blocks attachment metadata"); },
    downloadAttachment: async () => { attachmentRequests++; throw new Error("Synthetic internal network blocks binary downloads"); },
  };
  const remote = await lib.remotePages(blocked, await blocked.catalog());
  const selected = [...remote.pages.keys()].at(-1);
  const body = '<h2>Text-only heading</h2><table><tbody><tr><th>Field</th></tr><tr><td>Value</td></tr></tbody></table>' +
    '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter>' +
    '<ac:plain-text-body><![CDATA[const result = 1;]]></ac:plain-text-body></ac:structured-macro>' +
    '<p><ac:image><ri:attachment ri:filename="diagram.png" /></ac:image></p>' +
    '<p><ac:link><ri:attachment ri:filename="file.pdf" /></ac:link></p>' +
    '<p><img src="https://blocked.invalid/header.png" alt="Remote header" /></p>';
  const originalPage = blocked.page;
  blocked.page = async (...args) => {
    const result = await originalPage(...args);
    if (String(result.id) === selected) result.body = { storage: { value: body } };
    return result;
  };
  const full = await lib.downloadSnapshot(vault, blocked, remote, undefined, "text-only");
  check(full.summary === plugin.t("{count} text-only copies saved", { count: remote.pages.size }), "Text-only summary missing");
  const index = await vault.read(full.file);
  check(index.includes(remote.pages.get(selected).title), "Text-only full snapshot index missing");
  const single = await lib.downloadSnapshot(vault, blocked, remote, selected, "text-only");
  const text = await vault.read(single.file);
  check(text.includes(plugin.t("Text-only copy: images and attachment files were not downloaded. Attachment references link to the source Confluence page.")), "Omission notice missing");
  check(text.includes("## Text-only heading") && text.includes("| Field |") && text.includes("const result = 1;"), "Text formatting lost");
  const sourceUrl = blocked.pageUrl(selected);
  check(text.includes("[diagram.png](<" + sourceUrl + ">)") && text.includes("[file.pdf](<" + sourceUrl + ">)"), "Attachment source-page links lost");
  check(text.includes("[Remote header](<https://blocked.invalid/header.png>)") && !text.includes("!["), "Text-only copy embeds a remote image");
  check(!text.includes("/Attachments/") && !text.includes("Synthetic internal"), "Text-only copy claimed downloaded binaries");
  check(attachmentRequests === 0, "Text-only mode requested attachments");
  check(await vault.read(originalFile) === original && JSON.stringify(profile) === before && JSON.stringify(plugin.data.settings) === settings,
    "Text-only snapshot modified source, mappings or settings");
  let rejected = false;
  try { await lib.downloadSnapshot(vault, blocked, remote, selected, "invalid"); } catch { rejected = true; }
  check(rejected, "Invalid snapshot mode accepted");
  let fullRejected = false;
  try { await lib.downloadSnapshot(vault, blocked, remote, selected); } catch { fullRejected = true; }
  check(fullRejected && attachmentRequests === 1, "Default full mode silently skipped a blocked attachment");
  let cancelled = false;
  let pageReads = 0;
  const cancelClient = {
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
 ...blocked, check: () => { if (cancelled) throw new Error("Synthetic cancellation"); },
    page: async (...args) => { const result = await blocked.page(...args); if (++pageReads === 2) cancelled = true; return result; } };
  let interrupted = false;
  try { await lib.downloadSnapshot(vault, cancelClient, remote, undefined, "text-only"); }
  catch (error) { interrupted = error.message.includes("1") && error.message.includes("Synthetic cancellation"); }
  check(interrupted, "Text-only cancellation did not preserve and report one completed copy");
  const modalPlugin = Object.create(plugin);
  modalPlugin.data = { ...plugin.data, history: [] };
  modalPlugin.persist = async () => {};
  modalPlugin.confirm = async () => true;
  let modalReads = 0;
  let modal;
  const modalClient = {
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
 ...blocked, page: async (...args) => {
    const result = await blocked.page(...args);
    if (++modalReads === 2) modal.close();
    return result;
  } };
  modalPlugin.operation = (title, task) => lib.ConfluenceFolderSync.prototype.recordOperation.call(modalPlugin, title,
    () => task({ client: modalClient, profile, folder: { title: "Synthetic folder" } }));
  modal = new lib.SyncDashboard(modalPlugin);
  modal.open();
  await modal.saveSnapshot(undefined, "text-only");
  check(!modal.opened && modalPlugin.data.history.at(-1)?.status === "Cancelled", "Closing the actual snapshot dialog was not recorded as cancellation");
  check(modal.status.includes("1") && modal.status.includes("/Snapshots/"), "Modal cancellation omitted the saved-copy count and location");
  const writeModal = new lib.SyncDashboard(modalPlugin);
  modalClient.page = blocked.page;
  writeModal.open();
  const create = vault.create;
  vault.create = async function (...args) {
    const file = await create.apply(this, args);
    writeModal.close();
    return file;
  };
  try { await writeModal.saveSnapshot(selected, "text-only"); }
  finally { vault.create = create; }
  check(modalPlugin.data.history.at(-1)?.status === "Cancelled" && writeModal.status.includes("/Snapshots/"),
    "Closing during the final write opened a tab or reported success");
  return { fullTextSnapshot: true, singleTextSnapshot: true, attachmentRequests: 0, sourceAndBaselinesPreserved: true };
};
