const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const lib = new Function("require", "module", readFileSync(join(__dirname, "../main.js"), "utf8") +
  "\nreturn { newVaultFolderPath, createVaultFolder, ConfluenceFolderSync };")(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

function fixture() {
  const folders = new Set(["Docs"]);
  const files = new Set(["Docs/One.md"]);
  let creates = 0;
  const plugin = { saving: Promise.resolve(), applyRenames: async () => {}, app: { vault: {
    getFolderByPath: path => folders.has(path),
    getAbstractFileByPath: path => folders.has(path) || files.has(path),
    createFolder: async path => { creates++; folders.add(path); },
    read: () => { throw new Error("Folder creation must not read notes"); },
  } } };
  plugin.exclusive = task => lib.ConfluenceFolderSync.prototype.exclusive.call(plugin, task);
  return { plugin, folders, files, creates: () => creates };
}
test("new folder names allow emoji and spaces inside an existing vault-relative parent", () => {
  assert.equal(lib.newVaultFolderPath("Docs", "📥 Confluence"), "Docs/📥 Confluence");
  assert.equal(lib.newVaultFolderPath("", "팀 문서"), "팀 문서");
});
test("new folder names reject traversal, absolute paths and Windows reserved names", () => {
  for (const name of ["", "../outside", ".private", "a/b", "a\\b", "C:", "a?b", "CON", "NUL.txt", "LPT1", "end."]) {
    assert.throws(() => lib.newVaultFolderPath("Docs", name), /folder name/);
  }
});
test("explicit folder creation creates only a folder and preserves document entries", async () => {
  const f = fixture();
  assert.equal(await lib.createVaultFolder(f.plugin, "Docs/📥 Confluence", () => {}, () => {}), "Docs/📥 Confluence");
  assert.equal(f.creates(), 1);
  assert.deepEqual([...f.files], ["Docs/One.md"]);
});
test("folder creation refuses an existing file or folder without overwriting", async () => {
  const f = fixture();
  for (const path of ["Docs", "Docs/One.md"]) await assert.rejects(lib.createVaultFolder(f.plugin, path, () => {}, () => {}), /already uses/);
  assert.equal(f.creates(), 0);
});
test("folder creation refuses a missing parent and an invalid absolute destination", async () => {
  const f = fixture();
  await assert.rejects(lib.createVaultFolder(f.plugin, "Missing/New", () => {}, () => {}), /parent folder/);
  await assert.rejects(lib.createVaultFolder(f.plugin, "/outside", () => {}, () => {}), /relative vault/);
  assert.equal(f.creates(), 0);
});
test("a rejected folder scope performs no filesystem write", async () => {
  const f = fixture();
  await assert.rejects(lib.createVaultFolder(f.plugin, "Docs/New", () => { throw new Error("Scope rejected"); }, () => {}), /Scope rejected/);
  assert.equal(f.creates(), 0);
});
test("a connection changing across asynchronous validation cannot create a folder", async () => {
  const f = fixture();
  let active = true;
  await assert.rejects(lib.createVaultFolder(f.plugin, "Docs/New", async () => { active = false; }, () => {
    if (!active) throw new Error("Stale connection");
  }), /Stale connection/);
  assert.equal(f.creates(), 0);
});
test("an in-flight explicit folder creation is retained when its owner closes", async () => {
  const f = fixture();
  let active = true;
  f.plugin.app.vault.createFolder = async path => { f.folders.add(path); active = false; };
  await assert.rejects(lib.createVaultFolder(f.plugin, "Docs/New", () => {}, () => {
    if (!active) throw new Error("Closed");
  }), /Closed/);
  assert.equal(f.folders.has("Docs/New"), true);
});
test("folder creation respects the existing sync operation lock", async () => {
  const f = fixture();
  f.plugin.running = true;
  await assert.rejects(lib.createVaultFolder(f.plugin, "Docs/New", () => {}, () => {}), /already running/);
  assert.equal(f.creates(), 0);
});
