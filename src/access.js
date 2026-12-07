// Evidence is transient. The opaque secret is compared only in memory, never hashed or serialized.
const accessSessions = new WeakMap();
const ACCESS_SCOPES = {
  read: ['read:folder:confluence', 'read:hierarchical-content:confluence', 'read:page:confluence', 'read:attachment:confluence'],
  publish: ['write:folder:confluence', 'write:page:confluence', 'write:attachment:confluence', 'read:content-details:confluence'],
  trash: ['delete:page:confluence', 'delete:folder:confluence'],
};
const ACCESS_OPERATIONS = {
  folderRead: ['Read folder', 'read'], hierarchyRead: ['Read hierarchy', 'read'], pageRead: ['Read page', 'read'], attachmentRead: ['Read attachment inventory', 'read'],
  folderNameWrite: ['Save folder names', 'publish'],
  namespaceRead: ['Check existing names', 'publish'], folderCreate: ['Create folder', 'publish'], pageCreate: ['Create page', 'publish'], pageUpdate: ['Update page', 'publish'], attachmentUpload: ['Upload attachment', 'publish'],
  pageTrash: ['Trash page', 'trash'], folderTrash: ['Trash folder', 'trash'],
};
const ACCESS_OPERATION_SCOPES = { folderNameWrite: ['read:folder:confluence', 'write:folder:confluence'], namespaceRead: ['read:content-details:confluence'], folderRead: ['read:folder:confluence'], hierarchyRead: ['read:hierarchical-content:confluence'], pageRead: ['read:page:confluence'], attachmentRead: ['read:attachment:confluence'], folderCreate: ['write:folder:confluence'], pageCreate: ['write:page:confluence'], pageUpdate: ['write:page:confluence'], attachmentUpload: ['read:content-details:confluence', 'write:attachment:confluence'], pageTrash: ['delete:page:confluence'], folderTrash: ['delete:folder:confluence'] };
function accessOperation(method, path) {
  const route = path.split('?')[0];
  if (/\/folders\/\d+\/properties(?:\/\d+)?$/.test(route)) return method === 'GET' ? 'folderRead' : 'folderNameWrite';
  if (method === 'DELETE') return route.startsWith(API + '/pages/') ? 'pageTrash' : 'folderTrash';
  if (method === 'PUT') return 'pageUpdate';
  if (method === 'POST') return route.startsWith(REST + '/') ? 'attachmentUpload' : route === API + '/folders' ? 'folderCreate' : 'pageCreate';
  if (route === '/wiki/rest/api/content/search') return 'namespaceRead';
  return /\/(descendants|direct-children)$/.test(route) ? 'hierarchyRead' : /\/attachments$/.test(route) ? 'attachmentRead' : route.startsWith(API + '/folders/') ? 'folderRead' : 'pageRead';
}
function accessSession(plugin) {
  let token = null;
  try { token = plugin.app.secretStorage.getSecret(plugin.data.settings.secretId) ?? null; } catch { /* unavailable */ }
  const context = connectionContext(plugin), settingsKey = JSON.stringify(connectionSettings(plugin.data.settings));
  let state = accessSessions.get(plugin);
  if (!state || state.context !== context || state.settingsKey !== settingsKey || state.token !== token) {
    state = { context, settingsKey, token, operations: {}, read: null };
    accessSessions.set(plugin, state);
  }
  return state;
}
function observeAccess(plugin, session, operation, status) {
  if (accessSession(plugin) !== session || !Object.hasOwn(ACCESS_OPERATIONS, operation)) return;
  session.operations[operation] = { status: Number.isInteger(status) ? status : null, at: Date.now() };
  if (ACCESS_OPERATIONS[operation][1] === 'read' && !(status >= 200 && status < 300)) session.read = null;
}
function accessSnapshot(plugin) {
  const state = accessSession(plugin);
  return { secretId: plugin.data.settings.secretId || '', present: Boolean(state.token), read: state.read ? structuredClone(state.read) : null,
    operations: structuredClone(state.operations) };
}
async function verifyAccess(client, check = () => {}) {
  await check();
  const catalog = await client.catalog();
  await check();
  const sample = [...pageTrails(catalog, client.config.folderId).keys()][0];
  if (sample) { await client.page(sample, undefined, true); await check(); await client.attachments(sample); }
  await check();
  return { checkedAt: Date.now(), complete: Boolean(sample) };
}
function accessDeniedText(operation, status, language) {
  const descriptor = ACCESS_OPERATIONS[operation];
  if (!descriptor) return translate(language, 'Confluence {method} returned HTTP {status}.', { method: 'request', status });
  if (status === 400 && ['folderCreate', 'pageCreate'].includes(operation)) return translate(language, 'Confluence rejected the item name or destination (HTTP 400). Check duplicate document titles or refresh the folder names, then review again. The status alone does not prove a token problem.');
  return translate(language, '{operation} returned HTTP {status}. Check the account, token validity and required scopes; the status alone does not identify the cause.',
    { operation: translate(language, descriptor[0]), status }) + ' ' + ACCESS_OPERATION_SCOPES[operation].join(', ');
}
