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
function observeAccess(plugin, session, operation, status, details) {
  if (accessSession(plugin) !== session || !Object.hasOwn(ACCESS_OPERATIONS, operation)) return;
  session.operations[operation] = { status: Number.isInteger(status) ? status : null, at: Date.now() };
  if(['allowed','not-listed','unavailable'].includes(details?.permissionCheck?.state))session.operations[operation].permissionCheck={state:details.permissionCheck.state,...(['page-create','folder-create'].includes(details.permissionCheck.checkType)?{checkType:details.permissionCheck.checkType}:{})};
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
    { operation: translate(language, descriptor[0]), status }) + ' ' + ACCESS_OPERATION_SCOPES[operation].join(', ') +
    (accessNextSteps(operation,status).length ? '\n'+accessNextSteps(operation,status).map(step=>translate(language,step)).join('\n') : '');
}

function accessFailure(error) {
  return error instanceof ApiError && [401,403].includes(error.status) && Object.hasOwn(ACCESS_OPERATIONS,error.operation) ?
    {operation:error.operation,status:error.status,...(['allowed','not-listed','unavailable'].includes(error.permissionCheck?.state)?{permissionCheck:{state:error.permissionCheck.state,...(['page-create','folder-create'].includes(error.permissionCheck.checkType)?{checkType:error.permissionCheck.checkType}:{})}}:{})}:null;
}
const ACCESS_HELP={
  tokens:'https://id.atlassian.com/manage-profile/security/api-tokens',
  space:'https://support.atlassian.com/confluence-cloud/docs/add-change-or-remove-peoples-access-from-your-space/',
  page:'https://support.atlassian.com/confluence-cloud/docs/add-or-remove-page-restrictions/'
};
function accessNextSteps(operation,status) {
  if (!Object.hasOwn(ACCESS_OPERATIONS,operation) || ![401,403].includes(status)) return [];
  if (status===401) return [
    'In Connection settings, check that the Atlassian email matches the account that issued the selected token.',
    'Open Manage Atlassian tokens to check expiration or revocation. Save a replacement in Obsidian SecretStorage and select it in Connection settings.',
    'Check read access, then review the remaining documents before uploading again. Read success does not verify write access.'
  ];
  return [
    'Sign in to Confluence with the token owner account. Ask a space administrator to check access in Space settings under Users or Permissions.',
    ['pageUpdate','attachmentUpload','pageTrash'].includes(operation) ?
      'On the affected page, open Share and check who can edit. Browser sign-in must use the same account as the token.' :
      'Check permission to create content in the destination space and access to its parent folder. Attachments also need permission to add attachments.',
    'Open Manage Atlassian tokens and check the required scopes below. A plugin setting cannot grant Confluence account or token permissions.',
    'After access is corrected, check changes again. Completed uploads are not automatically repeated.'
  ];
}
function manualUploadState(settings) {
  return settings.downloadOnly===true?'Manual uploads are off for this connection.':'Manual uploads are enabled in this plugin. Confluence write access is unverified until an upload succeeds.';
}

function accessRequestText(failure,language) {
  if (!failure || !Object.hasOwn(ACCESS_OPERATIONS,failure.operation) || ![401,403].includes(failure.status)) return '';
  const t=key=>translate(language,key);
  return [t('Please check my Confluence space and page access for this operation.'),
    t(ACCESS_OPERATIONS[failure.operation][0])+' · HTTP '+failure.status,
    t('Please check the permissions of the account that issued my token and these scopes.'),
    ACCESS_OPERATION_SCOPES[failure.operation].join(', '),
    t('I will provide the affected page and account separately. No token is included in this request.')].join('\n');
}

async function inspectPageEditAccess(client,id,createKind) {
  await client.check?.();
  let result;
  try {
    const response=confluenceJson(await client.call('GET',API+(createKind?'/spaces/':'/pages/')+numericId(id)+'/operations',{noRetry:true}));
    const operations=response.operations;
    result=Array.isArray(operations) && operations.every(item=>item && typeof item.operation==='string' && typeof item.targetType==='string') ?
      {state:operations.some(item=>item.operation===(createKind?'create':'update') && item.targetType===(createKind??'page'))?'allowed':'not-listed'} : {state:'unavailable'};
  }catch(error){if(error.name==='AbortError')throw error;result={state:'unavailable'};}
  await client.check?.();if(createKind)result.checkType=createKind+'-create';return result;
}
function pageEditCheckText(check) {
  if (['page-create','folder-create'].includes(check?.checkType)) return check.state==='allowed' ?
    'Automatic check: content creation is listed as permitted in this space. Check the token write scopes and organization API rules next; parent content access may still restrict creation.' : check.state==='not-listed' ?
    'Automatic check: the requested content creation was not listed as permitted in this space. Ask a space administrator to review the account creation permissions.' :
    'Automatic space permission check was inconclusive. The optional check may require read:space:confluence. Do not change token scopes just for this diagnostic; check the requested write scope and account access first.';

  return check?.state==='allowed' ? 'Automatic check: page editing is listed as permitted. Check the token write scope and organization API rules next; this read does not prove that publishing will succeed.' :
    check?.state==='not-listed' ? 'Automatic check: page editing was not listed as permitted. Ask the administrator to review space access and page editing restrictions first.' :
    'Automatic permission check was inconclusive. This does not prove missing token scope, page deletion or missing account permission. Follow the checks below.';
}
