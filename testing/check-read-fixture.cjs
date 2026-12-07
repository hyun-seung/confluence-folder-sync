const { fixtureConfig } = require('./fixtures.cjs');

// Counts real ConfluenceCloud transport calls over synthetic HTTP responses.
async function checkReadFixture(lib, count = 100) {
  const config = lib.validatedConfig({ ...fixtureConfig, language: 'en', mermaidMode: 'code' });
  const files = [], texts = new Map(), records = new Map(), attachments = new Map();
  const profile = { pages: {}, folders: {}, imports: {} };
  for (let index = 0; index < count; index++) {
    const title = 'Document ' + index, path = 'Docs/' + title + '.md', id = String(2000 + index);
    files.push({ path, name: title + '.md', basename: title, extension: 'md', stat: { ctime: 1, mtime: 1, size: title.length } });
    texts.set(path, title);
    records.set(id, { id, type: 'page', title, parentId: '100', spaceId: '300', status: 'current', version: { number: 1 } });
    profile.pages['file:' + path] = { id, title, parent: '100', version: 1, remoteAttachments: [] };
  }
  const root = { path: 'Docs', children: files };
  const app = { vault: {
    getRoot: () => ({ path: '', children: [root] }),
    getFolderByPath: path => path === 'Docs' ? root : null,
    getFileByPath: path => files.find(file => file.path === path),
    getAbstractFileByPath: path => path === 'Docs' ? root : files.find(file => file.path === path),
    read: async file => texts.get(file.path),
  }, workspace: { getLeavesOfType: () => [] }, metadataCache: { getFirstLinkpathDest: () => null } };
  const counts = { total: 0, catalog: 0, batches: 0, bodyBatches: 0, individualBodies: 0, attachments: 0, namespace: 0, writes: 0 };
  let hook = async () => {};
  const client = new lib.ConfluenceCloud(config, 'synthetic-not-a-credential', async options => {
    if (options.method !== 'GET') { counts.writes++; throw new Error('Read benchmark attempted a write'); }
    const url = new URL(options.url), path = url.pathname;
    counts.total++; await hook({ url, counts, records, attachments });
    if (path.endsWith('/descendants')) {
      counts.catalog++; const start = Number(url.searchParams.get('cursor') ?? 0), all = [...records.values()];
      return { status: 200, json: { results: structuredClone(all.slice(start, start + 100)), _links:
        start + 100 < all.length ? { next: path + '?cursor=' + (start + 100) } : {} } };
    }
    if (path === '/wiki/rest/api/content/search') {
      counts.namespace++;
      return { status: 200, json: { results: [...records.values()].map(row => ({ ...row, space: { id: '300' } })) } };
    }
    if (path === '/wiki/api/v2/pages') {
      counts.batches++; const bodies = url.searchParams.get('body-format') === 'storage';
      if (bodies) counts.bodyBatches++;
      const requested = url.searchParams.getAll('id');
      const rows = (requested.length ? requested.map(id => records.get(id)) : [...records.values()]).filter(Boolean)
        .filter(row => !url.searchParams.has('title') || row.title === url.searchParams.get('title'));
      return { status: 200, json: { results: rows.map(row => {
        const copy = structuredClone(row); if (!bodies) delete copy.body; return copy;
      }) } };
    }
    const match = path.match(/\/pages\/(\d+)(\/attachments)?$/);
    if (!match) throw new Error('Unexpected read benchmark endpoint');
    if (match[2]) { counts.attachments++; return { status: 200, json: { results: structuredClone(attachments.get(match[1]) ?? []) } }; }
    counts.individualBodies++; const page = records.get(match[1]);
    return page ? { status: 200, json: structuredClone(page) } : { status: 404, json: {} };
  });
  client.gateway = 'https://example.test'; client.spaceId = '300';
  const tree = await lib.preparedNotes(app, config);
  for (const note of tree.notes) {
    const entry = profile.pages['file:' + note.path], body = lib.resolvedStorage(note, app, client, new Map());
    Object.assign(entry, { sourceHash: note.sourceHash, inputHash: note.inputHash, bodyHash: await lib.digest(body), outputHash: await lib.digest(body) });
    records.get(entry.id).body = { storage: { value: body } };
  }
  return { config, app, client, profile, counts, records, attachments, files, texts,
    set hook(value) { hook = value; } };
}
module.exports = { checkReadFixture };
