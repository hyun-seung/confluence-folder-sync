// Synthetic HTTP only. Root metadata is outside the descendant catalog; no credentials or cloud calls.
const {freshFixture,remote,lib}=require('./fresh-folder-fixture.cjs');
function performanceFixture({pages=58,folders=43,shape='reference',destination='Fresh'}={}) {
 const f=freshFixture(); f.client.records.clear();
 for(let i=0;i<folders;i++) remote(f,String(1000+i),'folder','Folder '+i,shape==='deep'&&i?String(999+i):shape==='reference'?(i<7?'100':i<28?String(1000+i%7):String(1007+i%21)):'100');
 for(let i=0;i<pages;i++) remote(f,String(2000+i),'page','Document '+i,shape==='page-parent'&&i?String(1999+i):folders?String(1000+i%folders):'100');
 const root={id:'100',type:'folder',title:'Root',parentId:'99',status:'current',spaceId:'300'},records=f.client.records,properties=f.client.properties;
 const requests=[],counts={total:0,catalog:0,hierarchyPermission:0,folders:0,folderProperties:0,pageMetadataBatches:0,pageBody:0,attachments:0,remoteWrites:0};
 let operation='preview',hook=()=>null;
 const api=new lib.ConfluenceCloud(f.config,'synthetic-not-a-credential',async options=>{
  const u=new URL(options.url),route=u.pathname.replace(/^\/ex\/confluence\/[^/]+/,'');
  let category;
  if(options.method!=='GET'){counts.remoteWrites++;throw Error('Unexpected remote write');}
  if(route.endsWith('/descendants'))category=u.searchParams.get('limit')==='1'?'hierarchyPermission':'catalog';
  else if(/\/folders\/\d+\/properties$/.test(route))category='folderProperties';
  else if(route==='/wiki/api/v2/pages')category='pageMetadataBatches';
  else if(route.endsWith('/attachments'))category='attachments';
  else if(/\/folders\/\d+$/.test(route))category='folders';
  else if(/\/pages\/\d+$/.test(route))category='pageBody';
  else throw Error('Unexpected synthetic route');
  counts.total++;counts[category]++;requests.push({operation,category,attempt:counts.total});
  const override=await hook({route,u,category,operation});if(override)return override;
  if(category==='hierarchyPermission')return{status:200,json:{results:structuredClone([...records.values()].filter(r=>r.parentId==='100').slice(0,1))}};
  if(category==='catalog'){const all=[...records.values()],start=Number(u.searchParams.get('cursor')??0);return{status:200,json:{results:structuredClone(all.slice(start,start+100)),_links:start+100<all.length?{next:route+'?cursor='+(start+100)}:{}}};}
  if(category==='folderProperties'){const property=properties.get(route.split('/').at(-2));return{status:200,json:{results:property?[structuredClone(property)]:[]}};}
  if(category==='pageMetadataBatches')return{status:200,json:{results:u.searchParams.getAll('id').map(id=>structuredClone(records.get(id))).filter(Boolean)}};
  if(category==='attachments')return{status:200,json:{results:[]}};
  const id=route.split('/').at(-1),item=id==='100'?root:records.get(id);
  return item?{status:200,json:structuredClone(item)}:{status:404,headers:{}};
 });api.gateway='https://example.test';api.spaceId='300';
 const run=async(runtime=lib)=>{f.syncDisk();operation='preview';const preview=await runtime.prepareFreshFolder(f.plugin,api,destination);operation='start-and-handoff';await runtime.startFreshFolder(f.plugin,api,preview);f.rebind();operation='resume-and-complete';const receipt=await runtime.resumeFreshFolder(f.plugin,api);return{preview,receipt};};
 const summary=()=>({total:{...counts},operations:Object.fromEntries([...new Set(requests.map(r=>r.operation))].map(op=>[op,Object.fromEntries(Object.keys(counts).map(k=>[k,k==='remoteWrites'?0:requests.filter(r=>r.operation===op&&(k==='total'||r.category===k)).length]))]))});
 return{...f,api,root,records,requests,counts,run,summary,set hook(v){hook=v;},set operation(v){operation=v;}};
}
module.exports={performanceFixture};
