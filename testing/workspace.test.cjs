const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const lib = new Function("require", "module", readFileSync(join(__dirname, "../main.js"), "utf8") +
  "\nreturn { snapshotNames, workingComponent, Publisher, rekeySource, validatedConfig, prepareMappingChange, automaticCandidates };")(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, Notice: class {} }), { exports: {} });

test("working filenames keep exact emoji titles and reject unsafe Windows or traversal names", () => {
  assert.equal(lib.workingComponent("01. 📄 Overview"), "01. 📄 Overview");
  for (const title of ["../x", "NUL", "a/b", "a?b", "a\\b", "end.", ".hidden", " x", "a".repeat(181)]) assert.throws(() => lib.workingComponent(title));
});
test("parent-page directory mappings are read with the page API and never the folder API", async () => {
  const entry = { id: "201", remoteKind: "page", title: "Parent", parent: "100" };
  const page = { id: "201", parentId: "100", title: "Parent", spaceId: "300", status: "current", type: "page" };
  let reads = 0;
  const publisher = new lib.Publisher({ spaceId: "300", page: async () => { reads++; return page; }, get: () => { throw new Error("Wrong API"); } }, {}, { pages: {}, folders: {} }, () => {});
  assert.equal(await publisher.inspect("folder", { "dir:Docs/Parent": entry }, "dir:Docs/Parent", "Parent", "100", new Map([["201", page]])), page);
  assert.equal(reads, 1);
});
test("interrupted imports cannot be published", async () => {
  const publisher = new lib.Publisher({}, {}, { pages: {}, folders: {} }, () => {});
  await assert.rejects(publisher.inspect("page", { "file:Docs/One.md": { id: "201", workingImport: { ticket: "fixture" } } },
    "file:Docs/One.md", "One", "100", new Map()), /recover the working-folder/);
});
test("parent-page note relocation is blocked before remote writes", async () => {
  const profile = { pages: {}, folders: { "dir:Docs/Parent": { id: "201", remoteKind: "page", parent: "100", title: "Parent" } } };
  const publisher = new lib.Publisher({}, {}, profile, () => {});
  await assert.rejects(publisher.inspect("page", { "file:Docs/Renamed.md": { id: "201" } }, "file:Docs/Renamed.md", "Renamed", "100", new Map()), /cannot be moved/);
});
test("local rename events preserve protected parent-page mappings instead of retiring them", () => {
  const profile = { pages: { "file:Docs/Parent.md": { id: "201" }, "file:Docs/Parent/Child.md": { id: "202" } },
    folders: { "dir:Docs/Parent": { id: "201", remoteKind: "page" } } };
  const original = JSON.stringify(profile);
  assert.throws(() => lib.rekeySource(profile, "Docs/Parent", "Docs/Renamed"), /Move the parent note/);
  assert.equal(JSON.stringify(profile), original);
});
test("unfinished working imports are excluded from automatic publication", () => {
  const profile = { pages: { "file:Docs/One.md": { id: "201", bodyHash: "x", sourceHash: "old", inputHash: "old", workingImport: {} } } };
  assert.deepEqual(lib.automaticCandidates({ rows: [{ path: "Docs/One.md", id: "201", status: "Changed", dependencies: [] }] }, profile,
    { notes: [{ path: "Docs/One.md", inputHash: "new" }] }), []);
});

test("undoing a protected local move clears the original collision instead of trapping the restored path", () => {
  const profile = { pages: { "file:Docs/Parent/Child.md": { id: "202" } },
    folders: { "dir:Docs/Parent": { id: "201", remoteKind: "page" } },
    renameConflicts: [{ from: "Docs/Parent/Child.md", to: "Docs/Parent/Renamed.md" }] };
  assert.equal(lib.rekeySource(profile, "Docs/Parent/Renamed.md", "Docs/Parent/Child.md"), 0);
  assert.deepEqual(profile.renameConflicts, []);
  assert.equal(profile.pages["file:Docs/Parent/Child.md"].id, "202");
});

test("snapshot names remain unique after suffixes, reserved prefixes and file/directory transformations", () => {
  const items = [
    ["201", "Example", "page"], ["202", "example", "page"], ["203", "example -- 202", "page"],
    ["204", "CON", "page"], ["205", "Confluence CON", "page"],
    ["206", "Foo", "page"], ["207", "Foo.md", "folder"], ["208", "Snapshot index", "page"],
    ["209", "Attachments", "folder"],
  ].map(([id, title, type]) => ({ id, title, type, parentId: "100" }));
  const names = lib.snapshotNames(new Map(items.map(item => [item.id, item])));
  const paths = items.map(item => (names.get(item.id) + (item.type === "page" ? ".md" : "")).toLowerCase());
  assert.equal(new Set(paths).size, items.length);
  assert.equal(paths.includes("snapshot index.md"), false);
  assert.equal(paths.includes("attachments"), false);
});

test("renaming a child note preserves the parent-page directory mapping", () => {
  const profile = { pages: { "file:Docs/Parent/Child.md": { id: "202" } },
    folders: { "dir:Docs/Parent": { id: "201", remoteKind: "page" } } };
  assert.equal(lib.rekeySource(profile, "Docs/Parent/Child.md", "Docs/Parent/Renamed.md"), 1);
  assert.equal(profile.pages["file:Docs/Parent/Renamed.md"].id, "202");
  assert.equal(profile.folders["dir:Docs/Parent"].id, "201");
});

test("portable filenames bound UTF-8 bytes as well as Windows character lengths", () => {
  assert.throws(() => lib.workingComponent("가".repeat(100)));
  assert.equal(lib.workingComponent("가".repeat(80)), "가".repeat(80));
  const name = lib.snapshotNames(new Map([["201", { id: "201", parentId: "100", title: "가".repeat(100), type: "page" }]])).get("201");
  assert.ok(new TextEncoder().encode(name + ".md").byteLength <= 255);
  const cut = lib.snapshotNames(new Map([["202", { id: "202", parentId: "100", title: "A".repeat(89) + ".B", type: "folder" }]])).get("202");
  assert.equal(/[. ]$/.test(cut), false);
});
