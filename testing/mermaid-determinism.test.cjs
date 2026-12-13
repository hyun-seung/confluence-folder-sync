const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),{readFileSync}=require('node:fs');
const source=readFileSync('main.js','utf8');
const api={Plugin:class{},Modal:class{},Notice:class{},PluginSettingTab:class{}};
const load=(document,crypto)=>new Function('require','module','document','crypto',source+'\nreturn{LocalMermaid,MERMAID_RANDOM_SCRIPT,MERMAID_RENDER_REVISION,MERMAID_FRAME_SOURCE};')(()=>api,{exports:{}},document,crypto??globalThis.crypto);
const lib=load({});
test('renderer seed repeats only the frame-local non-security stream, with host random and crypto untouched',()=>{
 const hostRandom=Math.random,hostCrypto=crypto.getRandomValues,hostUUID=crypto.randomUUID;
 const sequence=()=>vm.runInNewContext(lib.MERMAID_RANDOM_SCRIPT+'[Math.random(),Math.random(),Math.random(),Math.random()]');
 assert.deepEqual(Array.from(sequence()),Array.from(sequence()));assert(sequence().every(n=>n>=0&&n<1));
 assert.equal(Math.random,hostRandom);assert.equal(crypto.getRandomValues,hostCrypto);assert.equal(crypto.randomUUID,hostUUID);
 assert.equal(lib.MERMAID_RENDER_REVISION,'mermaid-tiny-12.3.0-local-v3');
});
test('opaque frame seeds before vendor evaluation while host-generated unique CSP nonces and privileges remain unchanged',async()=>{
 const frames=[];let entropyCalls=0;
 const document={createElement:()=>({style:{},setAttribute(k,v){this[k]=v;},remove(){}}),body:{append(frame){frames.push(frame);}}};
 const scopedCrypto={getRandomValues:array=>{entropyCalls++;array.fill(entropyCalls);return array;}};
 const scoped=load(document,scopedCrypto),renderer=new scoped.LocalMermaid();
 const a=renderer.renderFrame('flowchart LR\n A-->B'),b=renderer.renderFrame('flowchart LR\n A-->B');a.catch(()=>{});b.catch(()=>{});
 assert.equal(entropyCalls,2);assert.equal(frames.length,2);
 for(const frame of frames){assert.equal(frame.sandbox,'allow-scripts');assert(frame.srcdoc.includes("connect-src &apos;none&apos;"));assert(!frame.srcdoc.includes('allow-same-origin'));assert(frame.srcdoc.includes(scoped.MERMAID_RANDOM_SCRIPT+scoped.MERMAID_FRAME_SOURCE.replace(/<\/script/gi,'<\\/script')));}
 assert.notEqual(/<script nonce="([^"]+)"/.exec(frames[0].srcdoc)[1],/<script nonce="([^"]+)"/.exec(frames[1].srcdoc)[1]);renderer.dispose();await assert.rejects(a);await assert.rejects(b);assert.equal(renderer.jobs.size,0);
});
test('renderer retains the existing 32 entry and 32MiB cache bounds and disposes its buffers',async()=>{
 const renderer=new lib.LocalMermaid();renderer.renderFrame=async()=>new Uint8Array(8*1024*1024).buffer;
 for(let i=0;i<6;i++)await renderer.render('flowchart LR\n A[Item '+i+']-->B');
 assert.equal(renderer.cache.size,4);assert.equal(renderer.bytes,32*1024*1024);assert(renderer.cache.size<=32);
 renderer.dispose();assert.equal(renderer.bytes,0);assert.equal(renderer.cache.size,0);
});

test('simultaneous identical diagrams share one render and failed renders can be retried',async()=>{
 const renderer=new lib.LocalMermaid();let calls=0,release;
 renderer.renderFrame=()=>{calls++;return new Promise(resolve=>{release=resolve;});};
 const a=renderer.render('flowchart LR\n A-->B'),b=renderer.render('flowchart LR\n A-->B');
 for(let i=0;i<30&&!release;i++)await new Promise(resolve=>setTimeout(resolve,1));
 assert.equal(calls,1);release(new Uint8Array(100).buffer);assert.equal(await a,await b);assert.equal(renderer.pending.size,0);
 renderer.renderFrame=async()=>{calls++;throw Error('synthetic renderer failure');};
 await assert.rejects(renderer.render('flowchart LR\n C-->D'));assert.equal(renderer.pending.size,0);
 renderer.renderFrame=async()=>{calls++;return new Uint8Array(200).buffer;};await renderer.render('flowchart LR\n C-->D');assert.equal(calls,3);renderer.dispose();
});
