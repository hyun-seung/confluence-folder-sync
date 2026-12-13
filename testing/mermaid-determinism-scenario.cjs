// Generic synthetic topology only. No original notes, accounts or private diagram content.
module.exports = async function mermaidDeterminismScenario(lib, plugin, options = {}) {
 const assert=(value,message)=>{if(!value)throw Error('Mermaid determinism: '+message);};
 const complex=['flowchart LR','subgraph Intake[Input group]',
  'A([Collect the incoming item from the synthetic example source]) --> B{Validate}',
  'B -->|ready| C[Buffer]','B -->|again| A','end',
  'subgraph Work[Worker group]','D[Worker one] --> F{Combine}','E[Worker two] --> F','F --> G[Store]','end',
  'subgraph Reporting[Report group]','H[Observe] --> I[Summarize]',
  'I --> J([Store the verified synthetic item in the example output])','end',
  'C --> D','C --> E','C -->|audit| H','D -->|status| I','E -->|status| I','F --> H','G --> J',
  'classDef worker fill:#e4eef7,stroke:#315a75,stroke-width:2px','class D,E worker'].join('\n');
 const variants=[
  ['long-stadium','flowchart LR\n A([Collect the incoming item from the synthetic example source]) --> B[Handle] --> C([Store the verified synthetic item in the example output])'],
  ['complex',complex],
  ['class','classDiagram\n class ExampleInput {\n +read()\n }\n class ExampleWorker {\n +process()\n }\n class ExampleOutput {\n +save()\n }\n ExampleInput --> ExampleWorker : supplies\n ExampleWorker --> ExampleOutput : writes'],
 ];
 if(options.observeOnly&&!options.adversarialOnly){const observations=[];for(const [name,input] of variants){const signatures=[];for(let i=0;i<3;i++){const r=new lib.LocalMermaid();try{const png=await r.render(input);signatures.push({hash:png.hash,size:png.data.byteLength});}catch(e){signatures.push({error:e.code});}finally{r.dispose();}}observations.push({name,signatures,unique:new Set(signatures.map(s=>s.hash)).size});}return{observations};}
 const stage=message=>options.stage?.(message);
 const hostRandom=Math.random,hostCrypto=crypto.getRandomValues,hostUUID=crypto.randomUUID;
 const environment=()=>({userAgent:navigator.userAgent,platform:navigator.platform,language:navigator.language,
  dpr:devicePixelRatio,viewport:{width:innerWidth,height:innerHeight},visibility:document.visibilityState,
  fonts:document.fonts?.status,colorSpace:'canvas-default',...options.environment});
 const bytesEqual=(a,b)=>{const x=new Uint8Array(a),y=new Uint8Array(b);return x.length===y.length&&x.every((v,i)=>v===y[i]);};
 const base64=bytes=>{let text='';for(let offset=0;offset<bytes.length;offset+=8192)text+=String.fromCharCode(...bytes.subarray(offset,offset+8192));return btoa(text);};
 const evidence=async(label,png,extra={})=>{
  const encodedPNG=base64(new Uint8Array(png.data));
  const metadata={label,claimedPNGHash:png.hash,actualPNGHash:await lib.digest(png.data),environment:environment(),...extra};
  let image,rgba;
  try{
   image=await createImageBitmap(new Blob([png.data],{type:'image/png'}));
   const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
   const context=canvas.getContext('2d');context.drawImage(image,0,0);
   rgba=context.getImageData(0,0,canvas.width,canvas.height).data;
   Object.assign(metadata,{width:canvas.width,height:canvas.height,rgbaHash:await lib.digest(rgba),
    rgbaEncoding:'Canvas2D unpremultiplied RGBA8',rgbaColorSpace:context.getContextAttributes?.().colorSpace??'unknown'});
  }catch(error){
   await options.capture?.({label,png:encodedPNG,rgba:'',metadata:{...metadata,decodeError:error.name}});
   throw error;
  }finally{image?.close();}
  await options.capture?.({label,png:encodedPNG,rgba:base64(rgba),metadata});
  return metadata;
 };
 // Test-only perturbation: insert unrelated RNG calls in this iframe's script immediately
 // before vendor initialize. Restore the host DOM method synchronously, before yielding.
 const noisyRenderer=calls=>{
  const renderer=new lib.LocalMermaid();renderer.renderFrame=input=>{
   const create=document.createElement;
   document.createElement=function(tag,...args){const element=create.call(this,tag,...args);if(tag==='iframe'){
    const descriptor=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'srcdoc');
    Object.defineProperty(element,'srcdoc',{get(){return descriptor.get.call(this);},set(html){
     const marker=/([a-zA-Z_$][\w$]*\.initialize\(\{startOnLoad:)/g;
     if([...html.matchAll(marker)].length!==1)throw Error('Pinned renderer initialize marker changed');
     descriptor.set.call(this,html.replace(marker,'(()=>{for(let noise=0;noise<'+calls+';noise++)Math.random();})();$1'));
    }});
   }return element;};
   try{return lib.LocalMermaid.prototype.renderFrame.call(renderer,input);}finally{document.createElement=create;}
  };return renderer;
 };
 stage('adversarial random-stream shifts');
 const perturbations=[];
 for(const calls of [0,1,7]){const renderer=noisyRenderer(calls);try{const png=await renderer.render(variants[0][1]);
  const metadata=await evidence('noise-'+calls,png,{unrelatedRandomCalls:calls});
  perturbations.push({calls,hash:png.hash,rgbaHash:metadata.rgbaHash,size:png.data.byteLength});
 }finally{renderer.dispose();}}
 if(options.adversarialOnly){if(!options.observeOnly)assert(new Set(perturbations.map(p=>p.hash)).size===1,'unrelated random-stream consumption changed PNG');return{perturbations,unique:new Set(perturbations.map(p=>p.hash)).size};}
 assert(new Set(perturbations.map(p=>p.hash)).size===1,'unrelated random-stream consumption changed PNG');
 stage('fresh frames');
 const signatures=[];
 for(const [name,input] of variants){let prior;
  for(let i=0;i<3;i++){const renderer=new lib.LocalMermaid();try{const png=await renderer.render(input);
    await evidence('fresh-'+name+'-'+i,png);
    assert(png.hash===await lib.digest(png.data),'asset hash is not the actual PNG digest');
    if(prior)assert(png.hash===prior.hash&&bytesEqual(png.data,prior.data),'fresh '+name+' frames differ');
    prior=png;signatures.push({name,hash:png.hash,size:png.data.byteLength});
  }finally{renderer.dispose();}}
 }
 assert(Math.random===hostRandom&&crypto.getRandomValues===hostCrypto&&crypto.randomUUID===hostUUID,'host random/security APIs changed');
 stage('five cache eviction cycles');
 const evictions=[];let first,evicted;
 for(let cycle=0;cycle<5;cycle++){
  const renderer=new lib.LocalMermaid();
  try{first=await renderer.render(variants[0][1]);const key=renderer.cache.keys().next().value;
   const before=await evidence('eviction-'+cycle+'-first',first,{cycle,phase:'first'});
   for(let i=0;i<33;i++)await renderer.render('flowchart LR\n A[Cycle '+cycle+' unique '+i+'] --> B[Checked '+i+']');
   const state={cycle,evicted:!renderer.cache.has(key),entries:renderer.cache.size,bytes:renderer.bytes};
   evicted=await renderer.render(variants[0][1]);
   const after=await evidence('eviction-'+cycle+'-after',evicted,{...state,phase:'after'});
   // Both original PNG/RGBA buffers and diagnostics have reached disk before assertions.
   assert(state.evicted&&state.entries<=32&&state.bytes<=32*1024*1024,'entry/byte bounds or real eviction failed');
   assert(first!==evicted&&first.hash===evicted.hash&&bytesEqual(first.data,evicted.data)&&before.rgbaHash===after.rgbaHash,'PNG changed after >32 unique cache eviction');
   evictions.push({...state,first:before.actualPNGHash,after:after.actualPNGHash,rgbaHash:after.rgbaHash});
  }finally{renderer.dispose();}
 }
 const dirs=new Set(),texts=new Map(),objects=new Map();let clock=1;
 const memoryFile=path=>{if(!texts.has(path))return null;if(!objects.has(path)){const name=path.split('/').at(-1);objects.set(path,{path,name,basename:name.replace(/\.[^.]+$/,''),extension:name.split('.').at(-1),stat:{ctime:clock,mtime:clock++,size:typeof texts.get(path)==='string'?texts.get(path).length:texts.get(path).byteLength}});}return objects.get(path);};
 const memoryFolder=path=>dirs.has(path)?{path,children:[...dirs].filter(p=>p!==path&&p.slice(0,p.lastIndexOf('/'))===path).map(memoryFolder).concat([...texts.keys()].filter(p=>p.slice(0,p.lastIndexOf('/'))===path).map(memoryFile))}:null;
 const memoryVault={getFolderByPath:memoryFolder,getFileByPath:memoryFile,getAbstractFileByPath:p=>memoryFile(p)??memoryFolder(p),getRoot:()=>({path:'',children:[...dirs].filter(p=>!p.includes('/')).map(memoryFolder)}),
  read:async file=>texts.get(file.path),readBinary:async file=>texts.get(file.path),createFolder:async path=>{dirs.add(path);},create:async(path,text)=>{texts.set(path,text);return memoryFile(path);},createBinary:async(path,data)=>{texts.set(path,data);return memoryFile(path);},
  process:async(file,fn)=>{texts.set(file.path,fn(texts.get(file.path)));Object.assign(file.stat,{mtime:clock++,size:texts.get(file.path).length});},modifyBinary:async(file,data)=>{texts.set(file.path,data);Object.assign(file.stat,{mtime:clock++,size:data.byteLength});}};
 const app=plugin?Object.create(plugin.app):{vault:memoryVault,workspace:{getLeavesOfType:()=>[]}};
 if(!plugin)app.metadataCache={getFirstLinkpathDest:(target,from)=>memoryFile(from.slice(0,from.lastIndexOf('/'))+'/'+target)};
 const source='Mermaid stability '+(plugin?.language??'browser');await app.vault.createFolder(source);
 const config=lib.validatedConfig({folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',source,inbox:'Mermaid synthetic records',email:'fixture@example.com',secretId:'synthetic-only',mermaidMode:'image',allowPublish:true,connectionMode:'publisher',autoCheck:false,autoPublish:false});
 const primary=source+'/00 Target.md',assetPath=source+'/Sample.png';await app.vault.createBinary(assetPath,first.data.slice(0));
 const original='# Synthetic diagram review\n\n'+variants.map(([,input])=>'```mermaid\n'+input+'\n```').join('\n\n')+'\n\n![Sample](Sample.png)\n';
 await app.vault.create(primary,original);await app.vault.createFolder(source+'/Library');
 for(let i=0;i<36;i++)await app.vault.create(source+'/Library/Diagram '+String(i).padStart(2,'0')+'.md','```mermaid\nflowchart LR\n A[Item '+i+'] --> B[Result '+i+']\n```\n');
 const profile={pages:{},folders:{},imports:{}},records=new Map([['700',{id:'700',type:'folder',title:'Library',parentId:'100',spaceId:'300',status:'current'}]]),attachments=new Map();
 profile.folders['dir:'+source+'/Library']={id:'700',title:'Library',parent:'100',remoteKind:'folder',localName:'Library',nameProof:null};let updates=0,uploads=0,saves=0;
 const client={config,spaceId:'300',check:async()=>{},catalog:async()=>new Map([...records].map(([id,r])=>[id,structuredClone(r)])),currentPages:async ids=>new Map(ids.map(id=>[id,structuredClone(records.get(id))])),page:async id=>structuredClone(records.get(id)),
  pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,folderNameProperty:async()=>null,contentTitles:async titles=>[...records.values()].filter(r=>titles.includes(r.title)),pageTitles:async title=>[...records.values()].filter(r=>r.title===title),attachments:async id=>structuredClone(attachments.get(id)??[]),
  upload:async(id,asset)=>{const rows=attachments.get(id)??[];assert(!rows.some(a=>a.title===asset.name),'duplicate synthetic attachment');rows.push({id:String(9000+uploads),title:asset.name,comment:asset.hash,fileSize:asset.data.byteLength,version:{number:1}});attachments.set(id,rows);uploads++;},
  get:async route=>structuredClone(records.get(route.split('/').at(-1))),
  update:async(page,body,message,destination)=>{const row=records.get(page.id);assert(row.version.number===page.version.number,'stale synthetic remote version');Object.assign(row,{title:destination?.title??row.title,parentId:destination?.parent??row.parentId,body:{storage:{value:body}},version:{number:page.version.number+1,message}});updates++;return structuredClone(row);}};
 stage('prepared39 first');
 const tree1=await lib.preparedNotes(app,config,undefined,undefined,profile);assert(tree1.notes.length===37&&tree1.notes.every(n=>!n.problem),'39-diagram production preparation failed');
 let id=800;for(const note of tree1.notes){const page={id:String(id++),type:'page',title:note.title,parentId:note.path===primary?'100':'700',status:'current',spaceId:'300',version:{number:1},body:{storage:{value:'<p>Previously published synthetic content</p>'}}};records.set(page.id,page);profile.pages['file:'+note.path]={id:page.id,title:page.title,parent:String(page.parentId),version:1,sourceHash:await lib.digest('Previous source '+note.path),inputHash:await lib.digest('Previous input '+note.path),bodyHash:await lib.digest(page.body.storage.value),outputHash:await lib.digest(page.body.storage.value),remoteAttachments:[]};}
 stage('prepared39 second');
 const tree2=await lib.preparedNotes(app,config,undefined,undefined,profile);
 assert(tree1.notes.every((n,i)=>n.inputHash===tree2.notes[i].inputHash&&[...n.diagrams.values()].every((a,k)=>a.hash===[...tree2.notes[i].diagrams.values()][k].hash)),'preparedNotes input changed after full cache eviction');
 stage('ordinary full review');
 const plan1=await lib.prepareSyncChanges(app,client,profile);
 const primaryRow=plan1.rows.find(r=>r.path===primary),target=primaryRow.key;
 assert(primaryRow.group==='Outgoing'&&plan1.publication.rows.every(row=>row.inputHash===tree2.notes.find(n=>n.path===row.path).inputHash),'ordinary full review changed unchanged inputs');
 stage('selected preview');
 const preview=await lib.preparePublicationPreview(app,client,profile,plan1.publication,primary);
 assert(preview.inputHash===primaryRow.outgoing.inputHash&&preview.outputHash===primaryRow.outgoing.outputHash,'selected-note preview changed reviewed conversion');
 const asset=app.vault.getFileByPath(assetPath),assetOriginal=await app.vault.readBinary(asset),savedRecord=structuredClone(records.get(primaryRow.id)),savedAttachments=structuredClone(attachments.get(primaryRow.id)??[]);
 config.excludedPaths='Library/';const guardPlan=await lib.prepareSyncChanges(app,client,profile);assert(guardPlan.publication.rows.length===1,'stable guard scope failed');
 stage('stale writer guards');
 const reject=async(change,restore,label)=>{const before=[updates,uploads];await change();let blocked=false;try{await lib.applySyncChanges(app,client,profile,async()=>{saves++;},guardPlan,'Outgoing',[target],()=>{});}catch{blocked=true;}finally{await restore();}assert(blocked&&updates===before[0]&&uploads===before[1],label+' stale input did not block before synthetic writes');};
 await reject(()=>app.vault.process(app.vault.getFileByPath(primary),text=>text+'\nChanged saved source\n'),()=>app.vault.process(app.vault.getFileByPath(primary),()=>original),'source');
 await reject(()=>app.vault.modifyBinary(asset,evicted.data.slice(0,evicted.data.byteLength-1)),()=>app.vault.modifyBinary(asset,assetOriginal),'asset');
 await reject(()=>{config.mermaidMode='code';},()=>{config.mermaidMode='image';},'connection mode');
 await reject(()=>{profile.pages['file:'+primary].mermaidMode='code';},()=>{delete profile.pages['file:'+primary].mermaidMode;},'note mode');
 await reject(()=>{profile.pages['file:'+primary].id='99999';},()=>{profile.pages['file:'+primary].id=primaryRow.id;},'mapping');
 await reject(()=>{records.get(primaryRow.id).version.number++;},()=>{records.set(primaryRow.id,structuredClone(savedRecord));},'remote version');
 await reject(()=>{records.get(primaryRow.id).body.storage.value+='<p>Changed</p>';},()=>{records.set(primaryRow.id,structuredClone(savedRecord));},'remote body');
 await reject(()=>{attachments.set(primaryRow.id,[{id:'999',title:'Changed.png',fileSize:1,version:{number:1}}]);},()=>{attachments.set(primaryRow.id,savedAttachments);},'remote attachment');
 await reject(()=>{config.connectionContext='changed-settings';},()=>{delete config.connectionContext;},'settings context');
 config.excludedPaths='';stage('renderer reload full review');
 // A fresh renderer object models plugin reload; all actual input and output hashes must still agree.
 const previous=lib.mermaidRenderers.get(app);previous?.dispose();lib.mermaidRenderers.delete(app);
 const reloaded=await lib.prepareSyncChanges(app,client,profile);
 const reloadedRow=reloaded.rows.find(r=>r.key===target)?.outgoing;
 const changedFields=Object.keys({...primaryRow.outgoing,...reloadedRow}).filter(key=>JSON.stringify(primaryRow.outgoing[key])!==JSON.stringify(reloadedRow?.[key]));
 assert(reloadedRow?.fingerprint===primaryRow.outgoing.fingerprint,'reload changed ordinary review: '+JSON.stringify(changedFields.map(key=>({key,before:primaryRow.outgoing[key],after:reloadedRow?.[key]}))));
 stage('guarded full revalidation and selected upload');
 await lib.applySyncChanges(app,client,profile,async()=>{saves++;},reloaded,'Outgoing',[target],()=>{});
 assert(updates===1&&uploads===4&&saves>0,'guarded synthetic selected upload did not finish exactly once');
 const published=records.get(primaryRow.id).body.storage.value;
 assert(published.includes('<ac:image')&&variants.every(([,input])=>published.includes(input)),'PNG plus original Mermaid source not preserved');
 assert(await app.vault.read(app.vault.getFileByPath(primary))===original,'source was rewritten');
 assert(Math.random===hostRandom&&crypto.getRandomValues===hostCrypto&&crypto.randomUUID===hostUUID,'host security APIs changed during production path');
 lib.mermaidRenderers.get(app)?.dispose();lib.mermaidRenderers.delete(app);
 stage('complete');
 return{perturbations,evictions,signatures,freshFrames:true,actualPNGHash:true,cacheEviction:true,cacheEntryBound:32,cacheByteBound:32*1024*1024,uniqueDiagrams:39,preparedNotesStable:true,ordinaryReviewStable:true,previewStable:true,preapplyStable:true,rendererReloadStable:true,sourceAssetModeMappingRemoteSettingsGuards:true,syntheticSelectedUpdates:updates,syntheticUploads:uploads,originalSourceKept:true,imageAndCode:true,hostRandomUnchanged:true};
};
