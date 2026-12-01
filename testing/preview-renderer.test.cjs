const {test}=require('node:test');const assert=require('node:assert/strict');const {readFileSync}=require('node:fs');const {join}=require('node:path');
const lib=new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8')+'\nreturn {normalizePublicationPreviewStorage,publicationPreviewImage,PUBLICATION_RENDER_LIMITS,PUBLICATION_PREVIEW_SHELL};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function png(width=3,height=2,size=33){const data=new Uint8Array(size);data.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);new DataView(data.buffer).setUint32(16,width);new DataView(data.buffer).setUint32(20,height);return data;}
function webp(kind,width=3,height=2){const data=new Uint8Array(kind==='VP8L'?26:30);for(const[offset,text]of[[0,'RIFF'],[8,'WEBP'],[12,kind]])data.set([...text].map(char=>char.charCodeAt(0)),offset);new DataView(data.buffer).setUint32(4,data.length-8,true);data[16]=kind==='VP8L'?5:10;if(kind==='VP8X'){for(let i=0;i<3;i++){data[24+i]=(width-1)>>(8*i)&255;data[27+i]=(height-1)>>(8*i)&255;}}else if(kind==='VP8L'){data[20]=0x2f;new DataView(data.buffer).setUint32(21,(width-1)|((height-1)<<14),true);}else{data.set([0x9d,1,0x2a],23);new DataView(data.buffer).setUint16(26,width,true);new DataView(data.buffer).setUint16(28,height,true);}return data;}

test('named entities decode once while CDATA code remains exact including declaration text',()=>{
 assert.equal(lib.normalizePublicationPreviewStorage('<p>&middot; &amp;middot; &lt;script&gt; &unknown;</p>'),'<p>&#183; &#38;middot; &#60;script&#62; &amp;unknown;</p>');
 const literal='<![CDATA[<!DOCTYPE html>\n<!ENTITY literal> &middot; &amp; <script>]]>';
 assert.equal(lib.normalizePublicationPreviewStorage(literal),literal);
});
test('actual declarations and fake CDATA inside comments or processing instructions cannot bypass checks',()=>{
 for(const source of ['<!DOCTYPE root SYSTEM "https://example.invalid/x">','<!ENTITY x SYSTEM "file:///private">','<!  DOCTYPE x>','<!-- <![CDATA[ --> <!DOCTYPE x> <![CDATA[ ]]>','<?xml fake="<![CDATA["?> <!ENTITY x> <![CDATA[ ]]>'])assert.throws(()=>lib.normalizePublicationPreviewStorage(source),/declarations/);
 assert.doesNotThrow(()=>lib.normalizePublicationPreviewStorage('<p>&lt;!DOCTYPE literal&gt;</p>'));
});
test('storage limits reject whole documents without truncation',()=>{
 assert.throws(()=>lib.normalizePublicationPreviewStorage('x'.repeat(400001)),/too large/);assert.equal(lib.normalizePublicationPreviewStorage('x'.repeat(400000)).length,400000);
 for(const value of [null,undefined,4,{}])assert.throws(()=>lib.normalizePublicationPreviewStorage(value),/read safely/);
});
test('PNG, GIF, JPEG and three WebP header forms have bounded typed MIME dimensions',()=>{
 const gif=new Uint8Array([71,73,70,56,57,97,3,0,2,0,0,0,0]);const jpeg=new Uint8Array([255,216,255,192,0,8,8,0,2,0,3,0]);
 for(const[data,mime]of[[png(),'image/png'],[gif,'image/gif'],[jpeg,'image/jpeg'],[webp('VP8X'),'image/webp'],[webp('VP8L'),'image/webp'],[webp('VP8 '),'image/webp']]){const info=lib.publicationPreviewImage(data);assert.equal(info.mime,mime);assert.equal(info.width,3);assert.equal(info.height,2);}
});
test('raster sniffing ignores extensions, handles sliced views and rejects active or unknown files',()=>{
 const buffer=new Uint8Array(50);buffer.set(png(),9);assert.equal(lib.publicationPreviewImage(buffer.subarray(9,42)).mime,'image/png');
 for(const text of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>','%PDF-1.7','<!doctype html><script>x</script>','GIF90a'])assert.equal(lib.publicationPreviewImage(new TextEncoder().encode(text)),null);
 for(const value of [null,{},'data:image/png;base64,x',new Uint16Array(30),new ArrayBuffer(0)])assert.equal(lib.publicationPreviewImage(value),null);
});
test('raster byte, dimension and pixel limits fail closed at the exact boundary',()=>{
 assert.ok(lib.publicationPreviewImage(png(4000,4000)));assert.equal(lib.publicationPreviewImage(png(4001,4000)),null);
 assert.equal(lib.publicationPreviewImage(png(0,2)),null);assert.equal(lib.publicationPreviewImage(png(16385,1)),null);
 assert.ok(lib.publicationPreviewImage(png(1,1,8*1024*1024)));assert.equal(lib.publicationPreviewImage(png(1,1,8*1024*1024+1)),null);
});
test('malformed JPEG/WebP structures and detached buffers cannot create descriptors',()=>{
 const bad=webp('VP8X');bad[4]++;assert.equal(lib.publicationPreviewImage(bad),null);
 for(const data of [new Uint8Array([255,216,255,192,0,1,1,2,3,4,5,6]),new Uint8Array([255,216,0,192,0,8,8,0,2,0,3,0]),png().subarray(0,24)])assert.equal(lib.publicationPreviewImage(data),null);
 const detached=new ArrayBuffer(32);structuredClone(detached,{transfer:[detached]});assert.equal(lib.publicationPreviewImage(detached),null);
});
test('static frame shell blocks scripts, connections, remote images, forms and embedded documents',()=>{
 const shell=lib.PUBLICATION_PREVIEW_SHELL;for(const value of ["default-src 'none'","script-src 'none'","connect-src 'none'","img-src blob:","base-uri 'none'","form-action 'none'","frame-src 'none'"])assert.ok(shell.includes(value));
 assert.ok(!/<script\b|<iframe\b|https?:\/\//i.test(shell));assert.equal(lib.PUBLICATION_RENDER_LIMITS.images,40);assert.equal(lib.PUBLICATION_RENDER_LIMITS.totalImageBytes,16*1024*1024);
});
