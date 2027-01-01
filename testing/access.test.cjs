const {test}=require('node:test');const assert=require('node:assert/strict');const {readFileSync}=require('node:fs');const {join}=require('node:path');
const lib=new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8')+'\nreturn {accessRequestText,manualUploadState,accessFailure,accessNextSteps,accessSession,accessSnapshot,observeAccess,verifyAccess,ACCESS_SCOPES,ConfluenceCloud,ConfluenceFolderSync,validatedConfig,loadConnections,localizedError,ApiError,connectionContext};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const {fixtureConfig}=require('./fixtures.cjs');
function fixture(){let secret='opaque-synthetic-secret';const plugin={connectionEpoch:1,app:{secretStorage:{getSecret:()=>secret}},data:{settings:{...fixtureConfig,connectionMode:'read-only'}}};return{plugin,replace:value=>{secret=value;}};}
test('evidence binds to current connection, every setting and the opaque current secret; same-name replacement invalidates badges',()=>{const f=fixture(),session=lib.accessSession(f.plugin);lib.observeAccess(f.plugin,session,'pageUpdate',200);assert.equal(lib.accessSnapshot(f.plugin).operations.pageUpdate.status,200);f.replace('replaced-value');assert.deepEqual(lib.accessSnapshot(f.plugin).operations,{});lib.observeAccess(f.plugin,session,'pageUpdate',200);assert.deepEqual(lib.accessSnapshot(f.plugin).operations,{});let current=lib.accessSession(f.plugin);lib.observeAccess(f.plugin,current,'folderRead',200);f.plugin.data.settings.folderUrl='https://example.atlassian.net/wiki/spaces/DOC/folder/101';assert.deepEqual(lib.accessSnapshot(f.plugin).operations,{});current=lib.accessSession(f.plugin);lib.observeAccess(f.plugin,current,'pageUpdate',200);f.plugin.connectionEpoch++;assert.deepEqual(lib.accessSnapshot(f.plugin).operations,{});});
test('successful PUT/upload and denied DELETE remain separate, do not claim token scope introspection',()=>{const f=fixture(),state=lib.accessSession(f.plugin);lib.observeAccess(f.plugin,state,'pageUpdate',200);lib.observeAccess(f.plugin,state,'attachmentUpload',200);lib.observeAccess(f.plugin,state,'pageTrash',401);const snapshot=lib.accessSnapshot(f.plugin);assert.equal(snapshot.operations.pageUpdate.status,200);assert.equal(snapshot.operations.attachmentUpload.status,200);assert.equal(snapshot.operations.pageTrash.status,401);assert.equal(snapshot.read,null);const json=JSON.stringify(snapshot);for(const value of ['opaque-synthetic-secret','Authorization','Basic','tokenHash','expiry','actualScopes'])assert.ok(!json.includes(value));});
test('diagnostics connect/read only inside configured descendants and never probe a write/delete',async()=>{const config=lib.validatedConfig({...fixtureConfig,connectionMode:'read-only'}),calls=[];const request=async args=>{calls.push(args);const url=new URL(args.url);let json;if(url.pathname==='/_edge/tenant_info')json={cloudId:'12345678-1234-1234-1234-123456789abc'};else if(url.pathname.endsWith('/folders/100'))json={id:'100',status:'current',spaceId:'300'};else if(url.pathname.endsWith('/folders/100/descendants'))json={results:[{id:'201',parentId:'100',title:'Sample',type:'page',status:'current',spaceId:'300'}]};else if(url.pathname.endsWith('/pages/201'))json={id:'201',body:{storage:{value:'<p>synthetic</p>'}}};else if(url.pathname.endsWith('/pages/201/attachments'))json={results:[]};else throw new Error('out of scope request');return{status:200,json};};const client=new lib.ConfluenceCloud(config,'synthetic',request);await client.connect();const result=await lib.verifyAccess(client);assert.ok(result.complete);assert.ok(calls.every(call=>call.method==='GET'));assert.equal(calls.length,5);assert.ok(!calls.some(call=>/scope|permission|expiry/.test(call.url)));});
test('empty target keeps page and attachment checks explicitly unverified',async()=>{let pageReads=0;const result=await lib.verifyAccess({config:{folderId:'100'},catalog:async()=>new Map(),page:async()=>{pageReads++;},attachments:async()=>{pageReads++;}});assert.equal(result.complete,false);assert.equal(pageReads,0);});
test('actual 401/403 produce sanitized operation-specific guidance with exact scope group',async()=>{for(const status of [401,403]){const config=lib.validatedConfig({...fixtureConfig,connectionMode:'publisher',allowPublish:true});const observed=[];const client=new lib.ConfluenceCloud(config,'synthetic',async()=>({status,json:{message:'private raw response must never be read'}}),{evidence:(...value)=>observed.push(value)});client.gateway='https://api.atlassian.com/ex/confluence/123';await assert.rejects(client.trash('page','201'),error=>{const text=lib.localizedError(error,'en');assert.match(text,/Trash page/);assert.match(text,/delete:page:confluence/);assert.match(text,/status alone does not identify/);assert.ok(!text.includes('private raw'));return true;});assert.deepEqual(observed,[['pageTrash',status]]);}});
test('network errors and invalid JSON do not expose request headers, token or raw response text',async()=>{const config=lib.validatedConfig({...fixtureConfig,connectionMode:'publisher'});let client=new lib.ConfluenceCloud(config,'secret',async()=>{throw new Error('Authorization Basic secret PRIVATE BODY');});client.gateway='https://api.atlassian.com/ex/confluence/123';await assert.rejects(client.get('/wiki/api/v2/pages/201'),error=>{assert.ok(!error.message.includes('PRIVATE'));assert.ok(!error.message.includes('secret'));return true;});client=new lib.ConfluenceCloud(config,'secret',async()=>({status:200,get json(){throw new Error('PRIVATE BODY');}}));client.gateway='https://api.atlassian.com/ex/confluence/123';await assert.rejects(client.get('/wiki/api/v2/pages/201'),error=>!error.message.includes('PRIVATE'));});
test('trash APIs are nonpurging V2 DELETE and mutating requests are never automatically retried',async()=>{const config=lib.validatedConfig({...fixtureConfig,connectionMode:'publisher'}),calls=[];const client=new lib.ConfluenceCloud(config,'synthetic',async args=>{calls.push(args);return{status:503,headers:{'retry-after':'1'}};});client.gateway='https://api.atlassian.com/ex/confluence/123';await assert.rejects(client.trash('folder','401'));assert.equal(calls.length,1);assert.ok(calls[0].url.endsWith('/wiki/api/v2/folders/401'));assert.equal(calls[0].method,'DELETE');assert.ok(!calls[0].url.includes('purge'));});
test('partial cleanup history persists completed counts and bounded remote-backup paths without document bodies',async()=>{const snapshots=[],plugin={data:{history:[],activeConnectionId:'default'},persist:async()=>snapshots.push(structuredClone(plugin.data)),language:'en'};const result={published:4,trashed:0,remaining:[{path:'Docs/Removed.md',reason:'Trash denied'}],backupPaths:['Incoming/Remote backups/batch/page-201.json'],publicationRemaining:[]};const returned=await lib.ConfluenceFolderSync.prototype.recordOperation.call(plugin,'Publish entire folder from this PC',async()=>result);assert.equal(returned,result);const item=snapshots.at(-1).history[0];assert.equal(item.status,'Partial cleanup');assert.equal(item.count,4);assert.equal(item.cleanupRemaining,1);assert.deepEqual(item.remoteBackupPaths,result.backupPaths);assert.ok(!JSON.stringify(item).includes('storage'));});

test('setup legacy flags do not misreport manual upload state or grant server permissions',()=>{
 for(const connectionMode of ['publisher','read-only'])for(const allowPublish of [true,false]){
  assert.match(lib.manualUploadState({connectionMode,allowPublish}),/enabled in this plugin/);
  assert.match(lib.manualUploadState({connectionMode,allowPublish,downloadOnly:true}),/off for this connection/);
 }
});
test('authentication and permission recovery uses operation-specific steps without exposing response data',()=>{
 const config=lib.validatedConfig({...fixtureConfig,allowPublish:true});
 for(const status of [401,403])for(const operation of ['pageUpdate','attachmentUpload','folderCreate']){
  const error=new lib.ApiError('POST',status);error.operation=operation;
  assert.deepEqual(lib.accessFailure(error),{operation,status});
  const steps=lib.accessNextSteps(operation,status).join(' ');
  assert.match(steps,status===401?/expiration/:/space administrator/);
  assert.match(lib.localizedError(error,'ko'),/토큰/);
 }
 assert.equal(lib.accessFailure(Object.assign(new lib.ApiError('GET',404),{operation:'pageRead'})),null);
 assert.equal(lib.accessFailure(Object.assign(new lib.ApiError('GET',403),{operation:'unknown'})),null);
 assert.deepEqual(lib.accessNextSteps('unknown',403),[]);
});

test('administrator access request copies only the denied operation and scopes',()=>{
 const text=lib.accessRequestText({operation:'pageUpdate',status:403,token:'PRIVATE',email:'private@example.com',body:'PRIVATE PAGE',url:'https://private.example.com'},'ko');
 assert.match(text,/write:page:confluence/);assert.match(text,/403/);assert.match(text,/관리|확인/);
 assert.ok(!/PRIVATE|private@example|private.example/.test(text));
 assert.equal(lib.accessRequestText({operation:'unknown',status:403},'ko'),'');
});

test('denied page updates automatically inspect permitted operations with GET and never retry the write',async()=>{
 for(const state of ['allowed','not-listed','unavailable','malformed','limited']){
  const calls=[],config=lib.validatedConfig({...fixtureConfig});
  const client=new lib.ConfluenceCloud(config,'synthetic',async args=>{
   calls.push(args);
   if(args.method==='PUT')return {status:403,json:{message:'PRIVATE'}};
   assert.equal(args.method,'GET');assert.match(args.url,/pages\/201\/operations$/);
   return state==='limited'?{status:429,headers:{'retry-after':'1'},json:{}}:state==='unavailable'?{status:403,json:{}}:{status:200,json:state==='malformed'?{}:{operations:state==='allowed'?[{operation:'update',targetType:'page'}]:[{operation:'read',targetType:'page'}]}};
  });client.gateway='https://api.atlassian.com/ex/confluence/123';
  await assert.rejects(client.call('PUT','/wiki/api/v2/pages/201',{json:{body:'synthetic'}}),error=>{
   assert.equal(error.status,403);assert.equal(error.permissionCheck.state,['malformed','limited'].includes(state)?'unavailable':state);
   const text=lib.localizedError(error,'ko');assert.match(text,/자동/);assert.ok(!text.includes('PRIVATE'));return true;
  });assert.deepEqual(calls.map(item=>item.method),['PUT','GET']);
 }
});

test('denied page and folder creation inspect the current space with GET and never repeat POST',async()=>{
 for(const type of ['page','folder']){
  const calls=[],client=new lib.ConfluenceCloud(lib.validatedConfig(fixtureConfig),'synthetic',async args=>{
   calls.push(args);return args.method==='POST'?{status:403,json:{}}:{status:200,json:{operations:[{operation:'create',targetType:type}]}};
  });client.gateway='https://api.atlassian.com/ex/confluence/123';client.spaceId='300';
  await assert.rejects(client.call('POST','/wiki/api/v2/'+type+'s',{json:{title:'synthetic'}}),error=>{
   assert.equal(error.permissionCheck.checkType,type+'-create');assert.equal(error.permissionCheck.state,'allowed');return true;
  });assert.deepEqual(calls.map(call=>call.method),['POST','GET']);assert.match(calls[1].url,/spaces\/300\/operations$/);
 }
});
