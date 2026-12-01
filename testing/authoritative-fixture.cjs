const assert = require('node:assert/strict');
const {fixtureConfig, memoryCloud, fixtureFolder} = require('./fixtures.cjs');
async function authorityFixture(lib) {
  const config = lib.validatedConfig({...fixtureConfig, allowPublish:true, connectionMode:'publisher', mermaidMode:'code', language:'en'});
  const bodies = new Map([['Docs/One.md', 'Local one'], ['Docs/Two.md', 'Local two']]), folders = new Set(['Docs']), files = new Map();
  const stats = {sourceWrites:0, backups:0, binaryDownloads:0};
  const file = path => { if (!bodies.has(path)) return null; if (!files.has(path)) files.set(path, {path, name:path.split('/').at(-1), basename:path.split('/').at(-1).replace(/\.[^.]+$/, ''), extension:path.split('.').at(-1), stat:{ctime:1,mtime:1,size:bodies.get(path).length}}); return files.get(path); };
  const vault = {
    getFolderByPath:path => folders.has(path) ? fixtureFolder(path,[...bodies.keys()].map(file).filter(Boolean)) : null,
    getAbstractFileByPath:path => file(path) ?? (folders.has(path) ? {path,children:[]} : null), getFileByPath:file,
    read:async entry => bodies.get(entry.path), readBinary:async entry => bodies.get(entry.path),
    createFolder:async path => { folders.add(path); },
    create:async(path,text) => { assert.ok(!path.startsWith('Docs/'), 'source write'); assert.ok(!bodies.has(path)); bodies.set(path,text);stats.backups++;return file(path); },
    process:async()=>{stats.sourceWrites++;throw new Error('original notes must not be processed');},
  };
  const app = {vault,workspace:{getLeavesOfType:()=>[]},metadataCache:{getFirstLinkpathDest:target=>[...bodies.keys()].map(file).find(item=>item.name===target||item.basename===target)}};
  const client = memoryCloud(config), profile = {folders:{},pages:{},imports:{}};
  client.trash = async(kind,id) => { const item = client.records.get(id); item.status='trashed';client.records.delete(id);client.stats.trashes=(client.stats.trashes??0)+1; };
  client.downloadAttachment=async()=>{stats.binaryDownloads++;throw new Error('binary download forbidden');};
  let disk = null; const save = async()=>{disk=structuredClone(profile);};
  const normal = await lib.publicationReview(app,client,profile,await lib.preparedNotes(app,config),await client.catalog());
  await lib.publishSelection(app,client,profile,save,normal,['Docs/One.md','Docs/Two.md']);
  Object.assign(client.stats,{creates:0,updates:0,uploads:0});
  const id = path => profile.pages['file:'+path].id;
  const edit = (path,text) => {const page=client.records.get(id(path));page.version.number++;page.body.storage.value=text;};
  const review = ()=>lib.authoritativeReview(app,client,profile);
  const publish = (plan,paths=['Docs/One.md','Docs/Two.md'],cleanup=[],control={})=>lib.publishAuthoritative(app,client,profile,save,plan,paths,cleanup,control);
  return {config,app,vault,bodies,folders,client,profile,save,id,edit,review,publish,stats,get disk(){return disk;}};
}
module.exports={authorityFixture};
