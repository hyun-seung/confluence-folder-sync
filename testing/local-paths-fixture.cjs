const {readFileSync}=require('node:fs');
const {fixtureConfig,memoryCloud}=require('./fixtures.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+'\nfromStorage = async body => body.replace(/<[^>]+>/g, "") + "\\n";\nreturn {ApiError,ConfluenceCloud,nameBoundary,connectionContext,prepareMappingChange,commitSetup,reviewFolderNames,prepareFolderNames,checkFolderNames,finishFolderNames,folderNameUrl,assertNoLocalPathJob,assertLocalPathWritersReady,contentTrails,readFolderName,folderPropertyProof,folderNameComparison,FOLDER_NAME_KEY,prepareStructureRecovery,applyStructureRecovery,prepareRootTransfer,applyRootTransfer,reviewLocalPathResume,reviewWorkingFolder,applyWorkingFolder,prepareSyncChanges,applySyncChanges,validatedConfig,publicationTarget,physicalPathOwners,connectionSettings,publicationInputHash,preparedNotes,digest,Publisher,ConfluenceFolderSync,loadConnections,prepareConfluenceReload,prepareConflict,saveSyncExclusions,changeConnection};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function fixture(paths=['Docs'],text={}) {
 const config=lib.validatedConfig({...fixtureConfig,allowPublish:true,connectionMode:'publisher',mermaidMode:'code',autoCheck:false,autoPublish:false}),dirs=new Set(paths),bodies=new Map(Object.entries(text)),profile={pages:{},folders:{},imports:{}},files=new Map(),events=[];
 // Fixture edits model a completed Vault/index update. Tests for external-only
 // mutations override adapter listings/stat separately to retain stale evidence.
 const setBody=bodies.set.bind(bodies);bodies.set=(path,value)=>{const result=setBody(path,value),cached=files.get(path);if(cached)cached.stat.size=typeof value==='string'?value.length:value.byteLength;return result;};
 const file=path=>{if(!bodies.has(path))return null;if(!files.has(path))files.set(path,{path,name:path.split('/').at(-1),basename:path.split('/').at(-1).replace(/\.[^.]+$/,''),extension:path.split('.').at(-1),stat:{ctime:1,mtime:1,size:bodies.get(path).length}});return files.get(path);};
 const folder=path=>dirs.has(path)?{path,children:[...dirs].filter(p=>p!==path&&p.slice(0,p.lastIndexOf('/'))===path).map(folder).concat([...bodies.keys()].filter(p=>p.slice(0,p.lastIndexOf('/'))===path).map(file))}:null;
 const vault={getFolderByPath:folder,getFileByPath:file,getAbstractFileByPath:p=>file(p)??folder(p),getRoot:()=>({path:'',children:[...dirs].filter(p=>!p.includes('/')).map(folder)}),read:async f=>bodies.get(f.path),readBinary:async f=>new TextEncoder().encode(bodies.get(f.path)).buffer,
  createFolder:async p=>{if(vault.getAbstractFileByPath(p))throw Error('exists');dirs.add(p);},create:async(p,t)=>{if(vault.getAbstractFileByPath(p))throw Error('exists');bodies.set(p,t);return file(p);},process:async(f,fn)=>bodies.set(f.path,fn(bodies.get(f.path))),rename:async(f,to)=>{
   if(vault.getAbstractFileByPath(to))throw Error('exists');const from=f.path;events.push([from,to]);
   for(const path of [...bodies.keys()])if(path===from||path.startsWith(from+'/')){const next=to+path.slice(from.length),item=file(path);bodies.set(next,bodies.get(path));bodies.delete(path);files.delete(path);Object.assign(item,{path:next,name:next.split('/').at(-1),basename:next.split('/').at(-1).replace(/\.[^.]+$/,'')});files.set(next,item);}
   for(const path of [...dirs])if(path===from||path.startsWith(from+'/')){dirs.delete(path);dirs.add(to+path.slice(from.length));}
  }};
 vault.adapter={stat:async p=>dirs.has(p)?{type:'folder'}:bodies.has(p)?{type:'file',mtime:file(p).stat.mtime,size:bodies.get(p).length}:null,list:async p=>({folders:[...dirs].filter(x=>x!==p&&x.slice(0,x.lastIndexOf('/'))===p),files:[...bodies.keys()].filter(x=>x.slice(0,x.lastIndexOf('/'))===p)}),readBinary:async p=>new TextEncoder().encode(bodies.get(p)).buffer};
 const app={vault,workspace:{getLeavesOfType:()=>[]},metadataCache:{getFirstLinkpathDest:(target,from)=>{const relative=require('node:path').posix.normalize(from.slice(0,from.lastIndexOf('/'))+'/'+target);return file(relative)??file(relative+'.md')??file(target)??file(target+'.md')??[...bodies.keys()].map(file).find(f=>f.name===target||f.basename===target||f.path.endsWith('/'+target+'.md'));}}},client=memoryCloud(config);
 client.currentPages=async ids=>new Map(ids.filter(id=>client.records.get(id)?.status==='current').map(id=>[id,structuredClone(client.records.get(id))]));
 client.catalog=async()=>new Map([...client.records].filter(([,r])=>r.status==='current').map(([id,r])=>[id,structuredClone(r)]));client.check=async()=>{};
 const data={settings:{...fixtureConfig,source:config.source,inbox:config.inbox,allowPublish:true,connectionMode:'publisher',mermaidMode:'code',language:'en',autoCheck:false,autoPublish:false},profiles:{[lib.publicationTarget(config)]:profile},activeConnectionId:'default',connections:{default:{name:'Docs',settings:{}}}};data.connections.default.settings=lib.connectionSettings(data.settings);
 config.connectionId='default';let disk=structuredClone(data);const plugin={app,data,connectionEpoch:0,automatic:{clearTimers(){},configure(){}},persist:async()=>{disk=structuredClone(data);},saveData:async d=>{disk=structuredClone(d);}};
 const save=()=>plugin.persist();
 config.localPathOwners=(path,kind)=>lib.physicalPathOwners(data.profiles,path,kind);
 config.localPathConnections=path=>Object.entries(data.connections).filter(([id,c])=>id!==config.connectionId&&[c.settings.source,c.settings.inbox].some(root=>path===root||path.startsWith(root+'/')||root.startsWith(path+'/'))).map(([id])=>({id}));
 config.workingOwners=id=>Object.entries(data.profiles).flatMap(([target,p])=>Object.entries(p.pages??{}).filter(([,e])=>e.id===id).map(([path])=>({target,path})));
 config.folderOwners=id=>Object.entries(data.profiles).flatMap(([target,p])=>Object.entries(p.folders??{}).filter(([,e])=>e.id===id).map(([path])=>({target,path})));
 config.folderNameOwner=id=>{const owners=config.folderOwners(id),owner=owners[0];return owner&&{...owner,unique:owners.length===1,entry:data.profiles[owner.target].folders[owner.path]};};
 return {lib,config,dirs,bodies,profile,vault,app,client,data,plugin,save,events,get disk(){return disk;}};
}
function remote(f,id,type,title,parentId='100',body='<p>Remote text</p>') {f.client.records.set(id,{id,type,title,parentId,status:'current',spaceId:'300',version:{number:1},body:{storage:{value:body}}});}
async function own(f,path,id,body='Base\n',parent='100',title=path.split('/').at(-1).replace(/\.md$/,'')) {
 remote(f,id,'page',title,parent,'<p>Base</p>');f.bodies.set(path,body);
 const sourceHash=await lib.digest(body),inputHash=await lib.publicationInputHash(sourceHash,[],new Map());
 f.profile.pages['file:'+path]={id,title,parent,version:1,sourceHash,inputHash,bodyHash:await lib.digest('<p>Base</p>'),remoteAttachments:[],workingCopy:true,importFormatRevision:2};
}
function metadata(f,id,name) {const r=f.client.records.get(id);const property={id:String(70000+Number(id)),key:lib.FOLDER_NAME_KEY,version:{number:1},value:{schema:'confluence-folder-sync/folder-name/v1',rootId:'100',folderId:id,spaceId:'300',parentId:r.parentId,remoteTitle:r.title,localName:name}};f.client.properties.set(id,property);return property;}
module.exports={lib,fixture,remote,own,metadata};
