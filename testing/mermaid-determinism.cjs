const {readFileSync}=require('node:fs'),{join}=require('node:path');
const {evidenceWriter}=require('./mermaid-evidence.cjs');
const {findBrowser}=require('./browser.cjs'),puppeteer=require('puppeteer-core');
(async()=>{
 const browser=await puppeteer.launch({executablePath:findBrowser(),pipe:true,headless:true,protocolTimeout:600000,args:['--disable-background-networking','--disable-quic','--disable-sync','--no-first-run','--proxy-server=127.0.0.1:1','--host-resolver-rules=MAP * ~NOTFOUND']});
 try{
  const page=await browser.newPage(),external=[];const evidence=evidenceWriter(process.env.CFS_MERMAID_CAPTURE);console.log('Mermaid evidence directory: '+evidence.root);await page.exposeFunction('__cfsMermaidEvidence',evidence.capture);page.on('console',message=>{if(message.text().startsWith('Mermaid stage:'))console.log(message.text());});await page.setRequestInterception(true);page.on('request',r=>{
   if(r.url()==='http://localhost/synthetic')return r.respond({status:200,contentType:'text/html',body:'<body></body>'});
   if(r.url()==='http://localhost/favicon.ico')return r.respond({status:204});if(/^(blob:|data:)/.test(r.url()))return r.continue();external.push(r.url());return r.abort();});
  await page.goto('http://localhost/synthetic');
  const source=readFileSync(process.argv[2]??join(__dirname,'../main.js'),'utf8'),scenario=readFileSync(join(__dirname,'mermaid-determinism-scenario.cjs'),'utf8');
  const result=await page.evaluate(async({source,scenario,observeOnly,adversarialOnly})=>{
   const lib=new Function('require','module',source+'\nreturn{LocalMermaid,mermaidRenderers,preparedNotes,publicationReview,prepareSyncChanges,applySyncChanges,preparePublicationPreview,publicationInputHash,toStorage,markdownLines,publicationTarget,digest,validatedConfig,Publisher,publishSelection};')(()=>({Plugin:class{},Modal:class{},Notice:class{},PluginSettingTab:class{}}),{exports:{}});
   const fixture={exports:{}};new Function('module',scenario)(fixture);return fixture.exports(lib,null,{observeOnly,adversarialOnly,capture:record=>window.__cfsMermaidEvidence(record),stage:message=>console.log('Mermaid stage: '+message)});
  },{source,scenario,observeOnly:process.argv.includes('--observe'),adversarialOnly:process.argv.includes('--adversarial')});
  if(external.length)throw Error('Unexpected external requests');console.log(JSON.stringify({passed:true,externalRequests:0,...result}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
