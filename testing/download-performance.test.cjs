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
