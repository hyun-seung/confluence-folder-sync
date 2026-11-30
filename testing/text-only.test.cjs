const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const lib = new Function("require", "module", readFileSync(join(__dirname, "../main.js"), "utf8") +
  "\nreturn { visibleVaultFolders, vaultFolderLocation, vaultPath, downloadSnapshot };")(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

test("folder picker includes existing emoji folders and excludes hidden paths, files and vault root", () => {
  const folders = ["", "📁 업무", "📁 업무/기존 문서", ".private", "Work/.private/Nested"].map(path => ({ path, children: [] }));
  const vault = { getAllLoadedFiles: () => [...folders, { path: "Doc.md", extension: "md" }], getFolderByPath: () => null };
  assert.deepEqual(new Set(lib.visibleVaultFolders(vault, "")), new Set(["📁 업무", "📁 업무/기존 문서"]));
});
test("folder picker falls back to the current existing folder when a lightweight adapter has no folder list", () => {
  const vault = { getFolderByPath: path => path === "Docs" ? { children: [] } : null };
  assert.deepEqual(lib.visibleVaultFolders(vault, "Docs"), ["Docs"]);
});
for (const [base, expected] of [["D:\\Notes\\Team", "D:\\Notes\\Team\\📁 업무\\기존 문서"],
  ["/Users/example/Vault/", "/Users/example/Vault/📁 업무/기존 문서"], ["/", "/📁 업무/기존 문서"]]) {
  test("folder location preview resolves a local base without reading documents: " + base, () => {
    assert.equal(lib.vaultFolderLocation({ adapter: { getBasePath: () => base } }, "📁 업무/기존 문서"), expected);
  });
}
test("folder preview works with adapters that do not expose a filesystem path", () => {
  assert.equal(lib.vaultFolderLocation({ getName: () => "Team vault", adapter: { getBasePath: () => { throw new Error(); } } }, "Work/Inbox"), "Team vault/Work/Inbox");
});
test("absolute, hidden and empty folder inputs remain rejected", () => {
  for (const path of ["C:\\Work", "/Work", ".private/Inbox", "", "Work//Inbox"]) assert.throws(() => lib.vaultPath(path));
});
test("an invalid snapshot mode fails before any vault or network access", async () => {
  await assert.rejects(lib.downloadSnapshot({}, {}, {}, undefined, "invalid"), /valid snapshot mode/);
});
test("an empty text-only snapshot fails before creating files or requesting attachments", async () => {
  await assert.rejects(lib.downloadSnapshot({}, { config: {} }, { pages: new Map() }, undefined, "text-only"), /contains no pages/);
});
