const {test}=require('node:test'),assert=require('node:assert/strict');
const {settingsControlChange}=require('./connections-scenario.cjs');
test('settings helper remains pending beyond old 20ms until actual persist and replacement render; denied and no-op render afresh',async()=>{
 for(const denied of [false,true])for(const noop of [false,true]){
  let release,current,done=false;const gate=new Promise(resolve=>release=resolve),plugin={configure:async()=>{await gate;current={value:denied?'code':'image',description:denied?'source':'image'};}};
  const original=plugin.configure,field={value:noop?'image':'code',dispatchEvent(){plugin.configure().then(()=>{});}};current=field;
  const pending=settingsControlChange(plugin,'configure',field,'image',()=>current,next=>next.description===(denied?'source':'image'),'deferred fixture').then(()=>done=true);
  await new Promise(resolve=>setTimeout(resolve,35));assert.equal(done,false);release();await pending;assert.notEqual(current,field);assert.equal(plugin.configure,original);
 }
});
test('settings helper fails specifically and restores wrapper if replacement never arrives',async()=>{const plugin={configure:async()=>{}},original=plugin.configure,field={dispatchEvent(){plugin.configure();}};await assert.rejects(settingsControlChange(plugin,'configure',field,'image',()=>field,()=>true,'missing render',30),/replacement control timed out: missing render/);assert.equal(plugin.configure,original);});
