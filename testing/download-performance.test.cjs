const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setImmediate: next}=require('node:timers/promises');
const {performanceFixture}=require('./fresh-performance-fixture.cjs');
const {measure}=require('./benchmark-download.cjs');

test('ordinary nested import bounds metadata calls without skipping attachments or final verification',async()=>{
  const result=await measure('ordinary',12,10,0);
  assert.ok(result.total<=390,JSON.stringify(result));
  assert.equal(result.pageBody,12);
  assert.equal(result.attachments,48);
  assert.equal(result.remoteWrites,0);
});

for(const stage of ['folder','page','commit'])test('ordinary import rejects a changed folder during '+stage,async()=>{
  const f=performanceFixture({pages:1,folders:1});
  const review=await f.lib.reviewWorkingFolder(f.app,f.api,f.profile);
  const path='Docs/Folder 0/Document 0.md';
  let changed=false;
  const drift=()=>{
    f.records.get('1000').title='Changed';
    changed=true;
  };
  const save=async()=>{
    await f.save();
    if(stage==='folder'&&f.profile.folders['dir:Docs/Folder 0']?.workingFolderImport?.phase==='creating')drift();
    if(stage==='page'&&f.profile.pages['file:'+path]?.workingImport)drift();
  };
  const read=f.vault.read;
  f.vault.read=async file=>{
    if(stage==='commit'&&file.path===path)drift();
    return read(file);
  };
  await assert.rejects(f.lib.applyWorkingFolder(f.app,f.api,f.profile,save,review,['2000'],()=>{}));
  assert.ok(changed);
  if(stage==='folder')assert.ok(!f.dirs.has('Docs/Folder 0'));
  assert.equal(f.bodies.has(path),stage==='commit');
  if(stage==='commit')assert.ok(f.profile.pages['file:'+path].workingImport);
  assert.equal(f.counts.remoteWrites,0);
});

test('parallel hierarchy review keeps catalog order and isolates folder failures',async()=>{
  const f=performanceFixture({pages:0,folders:9,shape:'flat'});
  let active=0,peak=0;
  f.hook=async({category,route})=>{
    if(category!=='folders')return;
    peak=Math.max(peak,++active);
    try{
      await next();
      if(route.endsWith('/1000'))await next();
      if(route.endsWith('/1003'))return {status:403,headers:{}};
    }finally{active--;}
  };
  const review=await f.lib.reviewWorkingFolder(f.app,f.api,f.profile);
  assert.ok(peak>1&&peak<=4);assert.equal(active,0);
  assert.deepEqual(review.folderRows.map(row=>row.id),[...f.records.keys()]);
  assert.deepEqual(review.folderRows.filter(row=>row.status==='Conflict').map(row=>row.id),['1003']);
  assert.equal(f.counts.remoteWrites,0);
});

test('independent root checks drain on failure before the importer yields control',async()=>{
  const f=performanceFixture({pages:1,folders:0});
  let pending=false,overlap=false;
  f.hook=async({category,operation})=>{
    if(operation!=='resume-and-complete')return;
    if(category==='hierarchyPermission'){
      pending=true;
      await next();await next();
      pending=false;
    }
    if(category==='folders'){
      await next();overlap=pending;
      return {status:403,headers:{}};
    }
  };
  await assert.rejects(f.run());
  assert.ok(overlap);assert.equal(pending,false);
  assert.equal(f.dirs.has('Fresh'),false);assert.equal(f.counts.remoteWrites,0);
});

test('parallel local stats still reject a stale sibling before committing a downloaded note',async()=>{
  const f=performanceFixture({pages:6,folders:0}),stat=f.vault.adapter.stat;
  let active=0,peak=0,armed=false;
  f.vault.adapter.stat=async path=>{
    const value=await stat(path);
    if(!path.endsWith('.md'))return value;
    peak=Math.max(peak,++active);
    try{
      await next();
      if(f.bodies.size>=5&&path.endsWith('0.md')){armed=true;return {...value,size:value.size+1};}
      return value;
    }finally{active--;}
  };
  const review=await f.lib.reviewWorkingFolder(f.app,f.api,f.profile);
  await assert.rejects(f.lib.applyWorkingFolder(f.app,f.api,f.profile,f.save,review,review.rows.map(row=>row.id),()=>{}),/out of date/);
  assert.ok(armed&&peak>1&&peak<=4);
  assert.equal(active,0);assert.equal(f.bodies.size,5);assert.equal(f.counts.remoteWrites,0);
});

async function updatedImport(pages,folders,contentBackup) {
  const f=performanceFixture({pages,folders});
  const review=()=>f.lib.reviewWorkingFolder(f.app,f.api,f.profile,false,{prefetchAttachments:true});
  const apply=async plan=>f.lib.applyWorkingFolder(f.app,f.api,f.profile,f.save,plan,plan.rows.map(row=>row.id),
    ()=>{},undefined,undefined,{contentBackup});
  await apply(await review());
  for(const item of f.records.values()) if(item.type==='page'){
    item.version.number++;
    item.body.storage.value='<p>Change '+item.id+'</p>';
  }
  f.operation='update';
  const changed=await review();
  await apply(changed);
  const after=await review();
  assert.ok(after.rows.every(row=>row.status==='Unchanged'));
  assert.equal(f.counts.remoteWrites,0);
  return f.summary().operations.update;
}

for (const backup of [false,true]) test('existing page imports share live checks only within one write boundary, backup='+backup,async()=>{
  const result=await updatedImport(12,10,backup);
  assert.ok(result.total<=(backup?270:186),JSON.stringify(result));
  assert.equal(result.pageBody,backup?24:12);
  assert.equal(result.attachments,backup?60:48);
});

for (const timing of ['during-read','after-backup']) for(const change of ['parent','mapping','editor','inventory','body']) {
  test('existing import stops on '+change+' drift '+timing,async()=>{
    const f=performanceFixture({pages:1,folders:1});
    const review=()=>f.lib.reviewWorkingFolder(f.app,f.api,f.profile);
    const apply=async (plan,backup=()=>{})=>f.lib.applyWorkingFolder(f.app,f.api,f.profile,f.save,plan,['2000'],
      backup,undefined,undefined,{contentBackup:timing==='after-backup'});
    await apply(await review());
    const path='Docs/Folder 0/Document 0.md',key='file:'+path;
    const original=f.bodies.get(path),item=f.records.get('2000');
    item.version.number++;item.body.storage.value='<p>Reviewed</p>';
    const plan=await review();
    let armed=false,touched=false;
    function drift(){
      armed=true;
      if(change==='parent') f.records.get('1000').title='Another name';
      if(change==='mapping') f.profile.pages[key].parent='8888';
      if(change==='editor') f.bodies.set(path,'Local draft');
      if(change==='body') item.body.storage.value='<p>Not reviewed</p>';
    }
    f.hook=async({category})=>{
      if (timing==='during-read' && category===(change==='inventory'?'attachments':'pageBody')) drift();
      if (armed && category==='attachments' && change==='inventory')
        return {status:200,json:{results:[{id:'att55',title:'changed.png',version:{number:1},fileSize:38}]}};
    };
    const process=f.vault.process;
    f.vault.process=async(file,replace)=>process(file,text=>{
      const next=replace(text);touched=true;return next;
    });
    await assert.rejects(apply(plan,drift));
    assert.ok(armed);
    assert.equal(touched,false);
    assert.equal(f.bodies.get(path),change==='editor'?'Local draft':original);
    assert.equal(f.profile.pages[key].version,1);
    assert.equal(f.counts.remoteWrites,0);
  });
}
