const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const lib = new Function('require', 'module', readFileSync(join(__dirname, '../main.js'), 'utf8') +
  '\nreturn {markdownMergeModel,composeMarkdownMerge,markdownMergeBlocks,MARKDOWN_MERGE_LIMITS,textDiffModel,TEXT_DIFF_LIMITS,prepareResolutionPublication,PublicationModal,connectionContext,digest};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}), {exports:{}});
const { fixtureConfig } = require('./fixtures.cjs');
const allRemote = model => new Map(model.segments.filter(segment => segment.type === 'change').map(segment => [segment.index, 'remote']));

async function savedFixture() {
  let body = 'Saved 👩‍💻 text\r\n', reads = 0;
  const file = { path: 'Docs/One.md' };
  const plugin = { app: { secretStorage: { getSecret: id => id === fixtureConfig.secretId ? "synthetic-merge-token" : null }, vault: { getFileByPath: path => path === file.path ? file : null, read: async () => body },
    workspace: { getLeavesOfType: () => [] } }, data: { activeConnectionId: 'fixture', settings: { ...fixtureConfig, allowPublish: true, connectionMode: 'publisher' } } };
  const conflict = { path: file.path, id: '201', target: 'fixture-target' };
  const saved = { path: file.path, afterHash: await lib.digest(body) };
  const review = { target: conflict.target, connectionContext: lib.connectionContext(plugin), source: 'Docs', destination: 'example / 100', rows: [
    { path: file.path, id: '201', status: 'Changed', dependencies: [] },
    { path: 'Docs/Other.md', id: '202', status: 'Changed', dependencies: [] },
  ] };
  plugin.preparePublication = async () => { reads++; return review; };
  const prepare = () => lib.prepareResolutionPublication(plugin, conflict, saved, review.connectionContext);
  return { plugin, conflict, saved, review, file, prepare, reads: () => reads, body: () => body, edit: text => { body = text; } };
}

test('saved-note handoff reads a fresh review without writing files, settings or other notes', async () => {
  const f = await savedFixture(), before = JSON.stringify(f.plugin.data);
  const prepared = await f.prepare();
  assert.equal(prepared.review, f.review); assert.equal(prepared.row, f.review.rows[0]); assert.doesNotThrow(prepared.checkSaved);
  assert.equal(f.reads(), 1); assert.equal(JSON.stringify(f.plugin.data), before);
  assert.equal(f.body(), 'Saved 👩‍💻 text\r\n');
});

test('saved-note handoff rejects local changes before and after preparation, including unsaved editors', async () => {
  let f = await savedFixture(); f.edit('Later edit');
  await assert.rejects(f.prepare(), /saved note changed/); assert.equal(f.reads(), 0); assert.equal(f.body(), 'Later edit');
  f = await savedFixture(); f.plugin.preparePublication = async () => { f.edit('During read'); return f.review; };
  await assert.rejects(f.prepare(), /saved note changed/); assert.equal(f.body(), 'During read');
  f = await savedFixture(); f.plugin.app.workspace.getLeavesOfType = () => [{ view: { file: f.file, editor: { getValue: () => 'Unsaved buffer' } } }];
  await assert.rejects(f.prepare(), /saved note changed/); assert.equal(f.reads(), 0);
});

test('saved-note handoff refuses deleted or relocated files', async () => {
  let f = await savedFixture(); f.plugin.app.vault.getFileByPath = () => null;
  await assert.rejects(f.prepare(), /saved note changed/); assert.equal(f.reads(), 0);
  f = await savedFixture(); const original = f.plugin.app.vault.read;
  f.plugin.app.vault.read = async () => { const text = await original(); f.file.path = 'Docs/Renamed.md'; return text; };
  await assert.rejects(f.prepare(), /saved note changed/); assert.equal(f.reads(), 0);
});

test('final-digest edits, moves, deletes, replacements, revisions and editor changes stop handoff', async () => {
  for (const kind of ['edit', 'rename', 'delete', 'replace', 'revision', 'editor']) {
    const f = await savedFixture();
    f.file.stat = { mtime: 1, ctime: 1, size: f.body().length };
    let present = true, replacement = null, digests = 0;
    const get = f.plugin.app.vault.getFileByPath;
    f.plugin.app.vault.getFileByPath = path => present ? replacement ?? get(path) : null;
    const original = crypto.subtle.digest;
    crypto.subtle.digest = async function (...args) {
      const result = await original.apply(this, args);
      if (++digests === 2) {
        if (kind === 'edit') f.edit('Changed while hashing');
        else if (kind === 'rename') f.file.path = 'Docs/Moved.md';
        else if (kind === 'delete') present = false;
        else if (kind === 'replace') replacement = { ...f.file, stat: { ...f.file.stat } };
        else if (kind === 'revision') f.file.stat.mtime++;
        else f.plugin.app.workspace.getLeavesOfType = () => [{ view: { file: f.file, editor: { getValue: () => 'Unsaved during hash' } } }];
      }
      return result;
    };
    try { await assert.rejects(f.prepare(), /saved note changed/, kind); }
    finally { crypto.subtle.digest = original; }
    if (kind === 'edit') assert.equal(f.body(), 'Changed while hashing');
  }
});

test('the await boundary after final local verification rechecks connection and unload', async () => {
  for (const kind of ['connection', 'unload', 'permission']) {
    const f = await savedFixture(); let editorChecks = 0;
    f.plugin.app.workspace.getLeavesOfType = () => {
      if (++editorChecks === 5) queueMicrotask(() => {
        if (kind === 'connection') f.plugin.data.activeConnectionId = 'other';
        else if (kind === 'unload') f.plugin.unloaded = true;
        else f.plugin.data.settings.allowPublish = false;
      });
      return [];
    };
    await assert.rejects(f.prepare(), undefined, kind);
    assert.equal(f.body(), 'Saved 👩‍💻 text\r\n');
  }
});

test('the caller can synchronously recheck the saved file before opening its upload review', async () => {
  for (const kind of ['connection', 'rename', 'replace', 'revision', 'editor']) {
    const f = await savedFixture(); f.file.stat = { mtime: 1, ctime: 1, size: f.body().length };
    const prepared = await f.prepare();
    if (kind === 'connection') f.plugin.data.activeConnectionId = 'other';
    else if (kind === 'rename') f.file.path = 'Docs/Moved.md';
    else if (kind === 'replace') f.plugin.app.vault.getFileByPath = () => ({ ...f.file });
    else if (kind === 'revision') f.file.stat.size++;
    else f.plugin.app.workspace.getLeavesOfType = () => [{ view: { file: f.file, editor: { getValue: () => 'Later unsaved' } } }];
    assert.throws(prepared.checkSaved, undefined, kind);
  }
});

test('saved-note handoff rechecks publication permissions and connection epoch after the read', async () => {
  for (const setting of [{ allowPublish: false }, { connectionMode: 'read-only' }]) {
    const f = await savedFixture(); Object.assign(f.plugin.data.settings, setting);
    await assert.rejects(f.prepare(), /Enable publishing/); assert.equal(f.reads(), 0);
  }
  for (const change of [f => { f.plugin.connectionEpoch = 1; }, f => { f.plugin.data.settings.allowPublish = false; }, f => { f.plugin.unloaded = true; }]) {
    const f = await savedFixture(); f.plugin.preparePublication = async () => { change(f); return f.review; };
    await assert.rejects(f.prepare()); assert.equal(f.body(), 'Saved 👩‍💻 text\r\n');
  }
});

test('saved-note handoff refuses destination, context, page-link and duplicate-row changes', async () => {
  for (const change of [f => { f.review.target = 'another-target'; }, f => { f.review.connectionContext = 'another-context'; },
    f => { f.review.rows[0].id = '999'; }, f => { f.review.rows.shift(); },
    f => { f.review.rows.push({ ...f.review.rows[0] }); }, f => { f.review.rows[0].recovery = 'create'; }]) {
    const f = await savedFixture(), expected = lib.connectionContext(f.plugin); change(f);
    await assert.rejects(lib.prepareResolutionPublication(f.plugin, f.conflict, f.saved, expected));
  }
});

test('handoff exposes unchanged/conflicting rows for the UI without turning them into upload selections', async () => {
  for (const status of ['Unchanged', 'Conflict']) {
    const f = await savedFixture(); f.review.rows[0].status = status;
    assert.equal((await f.prepare()).row.status, status);
    const panel = new lib.PublicationModal(f.plugin, f.review, { scopePath: f.saved.path, scopeId: '201', selectedPaths: [f.saved.path] });
    assert.equal(panel.noteSelection.size, 0);
  }
});

test('publication scope filters initial selections and survives refresh without broadening consent', async () => {
  const f = await savedFixture();
  const panel = new lib.PublicationModal(f.plugin, f.review, { scopePath: f.saved.path, scopeId: '201', selectedPaths: f.review.rows.map(row => row.path) });
  assert.deepEqual([...panel.noteSelection], [f.saved.path]); assert.equal(panel.scopedRows().length, 1);
  panel.opened = true; panel.render = () => {};
  await panel.refresh();
  assert.equal(panel.scopedRows().length, 1); assert.equal(panel.noteSelection.size, 0);
  f.review.rows[0].id = '999';
  assert.equal(panel.scopedRows().length, 0);
});

test('scoped publication refuses injected unrelated selections before confirmation or remote writes', async () => {
  const f = await savedFixture(); let confirmations = 0, operations = 0;
  f.plugin.t = text => text; f.plugin.confirm = async () => { confirmations++; return true; };
  f.plugin.operation = async () => { operations++; };
  const panel = new lib.PublicationModal(f.plugin, f.review, { scopePath: f.saved.path, scopeId: '201' });
  panel.opened = true; panel.render = () => {}; panel.noteSelection.add('Docs/Other.md');
  await panel.publish();
  assert.equal(confirmations, 0); assert.equal(operations, 0); assert.ok(panel.status);
});

test('scoped publication requires explicit wider review for unpublished dependencies', async () => {
  const f = await savedFixture(); f.review.rows[0].dependencies = ['Docs/Other.md'];
  const panel = new lib.PublicationModal(f.plugin, f.review, { scopePath: f.saved.path, scopeId: '201', selectedPaths: [f.saved.path] });
  assert.equal(panel.eligible(f.review.rows[0]), false); assert.equal(panel.noteSelection.size, 0);
});
function roundTrip(local, remote) {
  const model = lib.markdownMergeModel(local, remote);
  assert.equal(model.supported, true, model.reason);
  assert.equal(lib.composeMarkdownMerge(model), local);
  assert.equal(lib.composeMarkdownMerge(model, allRemote(model)), remote);
  assert.deepEqual(model.segments.filter(segment => segment.type === 'change').map(segment => segment.index), Array.from({length:model.changes}, (_, index) => index));
  for (const segment of model.segments) if (segment.type === 'context') assert.equal(segment.local, segment.remote);
  return model;
}

test('whole-side choices reconstruct exact raw text including CRLF, whitespace, Unicode and missing final newline', () => {
  for (const [local, remote] of [
    ['', ''], ['', 'Only remote'], ['Only local', ''], ['\r\n \t\r\n', '\n\t \n'],
    ['# Heading\r\n\r\nLocal 👩‍💻 cafe\u0301.  \r\n\r\nLast', '# Heading\r\n\r\nRemote 👩‍💻 café. \r\n\r\nLast'],
    ['same\r\n', 'same\n'], ['ending', 'ending\n'], ['a\rb\r\rtext', 'a\nb\n\ntext'],
  ]) roundTrip(local, remote);
});

test('mixed selections combine complete changed paragraphs while preserving exact surrounding separators', () => {
  const local = 'First PC paragraph.  \r\n\r\n# Shared anchor\r\n\r\nLast PC paragraph.';
  const remote = 'First Confluence paragraph.\r\n\r\n# Shared anchor\r\n\r\nLast Confluence paragraph.\r\n';
  const model = roundTrip(local, remote); assert.equal(model.changes, 2);
  assert.equal(lib.composeMarkdownMerge(model, new Map([[0, 'remote']])),
    'First Confluence paragraph.\r\n\r\n# Shared anchor\r\n\r\nLast PC paragraph.');
  assert.equal(lib.composeMarkdownMerge(model, new Map([[1, 'remote']])),
    'First PC paragraph.  \r\n\r\n# Shared anchor\r\n\r\nLast Confluence paragraph.\r\n');
});

test('insertions and deletions have an exact empty side without manufacturing newlines', () => {
  const local = '# Start\n\n# End';
  const remote = '# Start\n\nInserted paragraph.\n\n# End';
  let model = roundTrip(local, remote); assert.equal(model.changes, 1);
  assert.equal(model.segments.find(segment => segment.type === 'change').local, '');
  model = roundTrip(remote, local);
  assert.equal(model.segments.find(segment => segment.type === 'change').remote, '');
});

test('frontmatter, table, Mermaid fence, list, blockquote, HTML and paragraph remain atomic', () => {
  const atoms = [
    '---\nname: PC\nitems:\n  - one\n---\n\n',
    '| Name | Value |\n| --- | --- |\n| PC | 1 |\n\n',
    '```mermaid\nflowchart LR\n A[PC]-->B\n```\n\n',
    '- PC list\n  - nested item\n\n  continuation paragraph\n- second item\n\n',
    '> PC quote\n>\n> continuation\n\n',
    '<div data-source="PC">\n<img src="literal.png" onerror="literal()">\n</div>\n\n',
    'PC paragraph first line\nsecond line with literal whitespace.  \n\n',
  ];
  const anchors = atoms.map((_, index) => '# Shared section ' + index + '\n\n');
  const local = atoms.map((atom, index) => atom + anchors[index]).join('');
  const remoteAtoms = atoms.map(atom => atom.replaceAll('PC', 'REMOTE'));
  const remote = remoteAtoms.map((atom, index) => atom + anchors[index]).join('');
  const parsed = lib.markdownMergeBlocks(local); assert.equal(parsed.supported, true);
  for (const atom of atoms) assert.ok(parsed.blocks.includes(atom), 'Atomic block was split: ' + atom.slice(0, 20));
  const model = roundTrip(local, remote); assert.equal(model.changes, atoms.length);
  const changes = model.segments.filter(segment => segment.type === 'change');
  changes.forEach((segment, index) => { assert.equal(segment.local, atoms[index]); assert.equal(segment.remote, remoteAtoms[index]); });
  const selected = new Map([[0, 'remote'], [2, 'remote'], [4, 'remote'], [6, 'remote']]);
  assert.equal(lib.composeMarkdownMerge(model, selected), atoms.map((atom, index) => (index % 2 === 0 ? remoteAtoms[index] : atom) + anchors[index]).join(''));
});

test('BOM/frontmatter terminator variants and parser-omitted reference definitions are retained verbatim', () => {
  const local = '\uFEFF---\r\nname: local\r\n...\r\n\r\n[reference]: https://example.test/local "Local"\r\n\r\nA [reference] link.\r\n';
  const remote = '\uFEFF---\r\nname: remote\r\n...\r\n\r\n[reference]: https://example.test/remote "Remote"\r\n\r\nA [reference] link.\r\n';
  roundTrip(local, remote);
  assert.equal(lib.markdownMergeBlocks(local).blocks.join(''), local);
  roundTrip('```yaml\n---\nunfinished: value\n```\n', '```yaml\n---\nunfinished: other\n```\n');
});

test('unfinished frontmatter disables selection while the original strings remain untouched', () => {
  const original = '---\r\nname: unfinished\r\n# Heading';
  const model = lib.markdownMergeModel(original, '# Remote');
  assert.equal(model.supported, false); assert.deepEqual(model.segments, []);
  assert.match(model.reason, /frontmatter/); assert.throws(() => lib.composeMarkdownMerge(model));
  assert.equal(original, '---\r\nname: unfinished\r\n# Heading');
});

test('unclosed code fences and literal HTML are opaque raw blocks, never rendered or partially selected', () => {
  const local = '# Shared\n\n```js\nconst html = "<script>literal()</script>";\n';
  const remote = '# Shared\n\n```js\nconst html = "<img onerror=literal()>";\n';
  const model = roundTrip(local, remote);
  assert.equal(model.segments.find(segment => segment.type === 'change').local, '```js\nconst html = "<script>literal()</script>";\n');
});

test('character, line, block and matrix limits fail closed without a truncated selectable model', () => {
  const examples = [
    ['x'.repeat(240001), 'remote', /too large/],
    ['x\n'.repeat(4001), 'remote', /too large/],
    ['# Heading\n'.repeat(2001), '# Heading\n'.repeat(2001), /too many Markdown blocks/],
    [Array.from({length:900}, (_, i) => 'Local ' + i + '\n\n').join(''), Array.from({length:900}, (_, i) => 'Remote ' + i + '\n\n').join(''), /compared safely/],
  ];
  for (const [local, remote, reason] of examples) {
    const model = lib.markdownMergeModel(local, remote);
    assert.equal(model.supported, false); assert.match(model.reason, reason); assert.deepEqual(model.segments, []);
    assert.throws(() => lib.composeMarkdownMerge(model));
  }
});

test('forty changed units and four hundred changed lines are the supported maximum', () => {
  const document = (count, side) => Array.from({length:count}, (_, i) => side + ' ' + i + '\n\n# Shared ' + i + '\n\n').join('');
  assert.equal(roundTrip(document(40, 'Local'), document(40, 'Remote')).changes, 40);
  const tooMany = lib.markdownMergeModel(document(41, 'Local'), document(41, 'Remote'));
  assert.equal(tooMany.supported, false); assert.match(tooMany.reason, /Too many changes/);
  roundTrip('Local\n'.repeat(200), 'Remote\n'.repeat(200));
  const tooLong = lib.markdownMergeModel('Local\n'.repeat(201), 'Remote\n'.repeat(200));
  assert.equal(tooLong.supported, false); assert.match(tooLong.reason, /changed lines/);
});

test('large unchanged prefixes and suffixes do not require a full block matrix', () => {
  const prefix = Array.from({length:999}, (_, i) => '# Prefix ' + i + '\n').join('');
  const suffix = Array.from({length:999}, (_, i) => '# Suffix ' + i + '\n').join('');
  const model = roundTrip(prefix + 'Local\n\n' + suffix, prefix + 'Remote\n\n' + suffix);
  assert.equal(model.changes, 1);
});

test('unsupported inputs and invalid choices are rejected instead of silently changing the draft', () => {
  const model = roundTrip('Local', 'Remote');
  for (const choices of [{}, [], new Map([[-1, 'local']]), new Map([[1, 'remote']]), new Map([['0', 'local']]), new Map([[0, 'other']])]) {
    assert.throws(() => lib.composeMarkdownMerge(model, choices));
  }
  for (const value of [null, {}, 4]) assert.equal(lib.markdownMergeModel(value, '').supported, false);
  assert.throws(() => lib.composeMarkdownMerge({supported:true, changes:1, segments:[{type:'change',index:1,local:'x',remote:'y'}]}));
  assert.throws(() => lib.composeMarkdownMerge({supported:true, changes:0, segments:[{type:'context',local:'x',remote:'y'}]}));
});

test('parser failures and invalid maps return fixed redacted reasons', () => {
  const source = readFileSync(join(__dirname, '../src/merge.js'), 'utf8');
  for (const parse of [() => { throw new Error('private_document_should_not_escape'); }, () => [{level:0,map:[0,99999]}]]) {
    class Parser { constructor() { this.core = {ruler:{disable:()=>{}}}; } parse(text) { return parse(text); } }
    const isolated = new Function('CfsMarkdown', 'textDiffOperations', source + '\nreturn {markdownMergeModel};')({MarkdownIt:Parser}, () => []);
    const model = isolated.markdownMergeModel('Private local', 'Private remote');
    assert.equal(model.supported, false); assert.ok(!model.reason.includes('private_document')); assert.deepEqual(model.segments, []);
  }
});

test('deterministic fuzz reconstructs both documents and independent mixed paragraph choices exactly', () => {
  let seed = 49281;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };
  for (let run = 0; run < 150; run++) {
    const eol = random() % 2 ? '\n' : '\r\n', count = 1 + random() % 8;
    const localAtoms = [], remoteAtoms = [], anchors = [], expected = [], choices = new Map();
    for (let index = 0; index < count; index++) {
      const local = 'PC ' + index + ' 👩‍💻 cafe\u0301 ' + ' '.repeat(random()%3) + eol + eol;
      const remote = 'Confluence ' + index + ' 🧑🏽‍🚀 café\t' + eol + eol;
      const anchor = '# Shared ' + index + eol + eol;
      const side = random() % 2 ? 'local' : 'remote';
      localAtoms.push(local); remoteAtoms.push(remote); anchors.push(anchor); choices.set(index, side);
      expected.push((side === 'local' ? local : remote) + anchor);
    }
    const local = localAtoms.map((atom, index) => atom + anchors[index]).join('');
    const remote = remoteAtoms.map((atom, index) => atom + anchors[index]).join('');
    const model = roundTrip(local, remote);
    assert.equal(model.changes, count); assert.equal(lib.composeMarkdownMerge(model, choices), expected.join(''));
  }
});

test('shared word budgets bound work and highlight fragments across compact segment models', () => {
  const budget = {cells:200, parts:10}; let parts = 0;
  for (let index = 0; index < 20; index++) {
    const model = lib.textDiffModel('Same 👩‍💻 local ' + index, 'Same 👩‍💻 remote ' + index, budget);
    parts += model.blocks.flatMap(block => [...block.left, ...block.right]).reduce((sum, line) => sum + (line.parts?.length ?? 0), 0);
    assert.ok(budget.cells >= 0 && budget.parts >= 0);
  }
  assert.ok(parts <= 10); assert.ok(budget.cells <= 200); assert.ok(budget.parts <= 10);
  const empty = lib.textDiffModel('old', 'new', {cells:0, parts:0}); assert.equal(empty.wordLimited, true);
  assert.equal(empty.blocks[0].left[0].parts, null); assert.equal(empty.blocks[0].left[0].text, 'old');
  assert.throws(() => lib.textDiffModel('a', 'b', {cells:-1, parts:0}));
});
