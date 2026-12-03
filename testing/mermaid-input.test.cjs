const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseMermaidInput}=require('../src/mermaid-input.cjs');
const diagram='flowchart LR\n A[Start]-->B[End]';
const wrap=value=>'%%{init: '+JSON.stringify(value)+'}%%\n'+diagram;
test('a leading strict JSON visual init is extracted without altering the diagram or input',()=>{
 const settings={flowchart:{nodeSpacing:12,rankSpacing:18,padding:7},themeVariables:{fontSize:'14px'}};
 const source=wrap(settings),parsed=parseMermaidInput(source);
 assert.equal(parsed.source,diagram);assert.deepEqual(parsed.options,settings);assert.equal(source,wrap(settings));
 assert.deepEqual(parseMermaidInput(diagram),{source:diagram,options:{}});
 assert.equal(parseMermaidInput('%%{init: {\n"flowchart":{"padding":0}\n}}%%\r\n'+diagram).options.flowchart.padding,0);
});
for(const [name,settings]of Object.entries({security:{securityLevel:'loose'},renderer:{flowchart:{defaultRenderer:'elk'}},html:{flowchart:{htmlLabels:true}},url:{themeVariables:{fontSize:'url(https://example.test/private)'}},css:{themeVariables:{fontSize:'14px; color:red'}},font:{themeVariables:{fontFamily:'External'}},rootArray:[],nestedArray:{flowchart:[]},rootNull:null,nestedNull:{themeVariables:null},spacingLow:{flowchart:{nodeSpacing:0}},spacingHigh:{flowchart:{rankSpacing:201}},padding:{flowchart:{padding:51}},fraction:{flowchart:{padding:1.5}},numericString:{flowchart:{nodeSpacing:'12'}},boolean:{flowchart:{padding:false}},fontLow:{themeVariables:{fontSize:'7px'}},fontHigh:{themeVariables:{fontSize:'33px'}},unknown:{themeVariables:{arbitrary:'value'}}})){
 test('reject unsupported init '+name,()=>assert.throws(()=>parseMermaidInput(wrap(settings)),error=>error.code==='SETTINGS'&&!error.message.includes('private')));
}
for(const source of [
 '%%{init: {"__proto__":{}}}%%\n'+diagram,
 '%%{init: {"flowchart":{"constructor":1}}}%%\n'+diagram,
 '%%{init: {"flowchart":{"padding":1e400}}}%%\n'+diagram,
 '%%{init: {"flowchart":{"padding":1},"flowchart":{"padding":999}}}%%\n'+diagram,
 '%%{init: {"themeVariables":{"fontSize":"14px"}}}%%\n%%{init: {}}%%\n'+diagram,
 '%%{init: {}}%% trailing\n'+diagram,
 '%%{init: {flowchart:{padding:7}}}%%\n'+diagram,
 '%%{init: {}\n'+diagram,
])test('reject malformed or repeated init '+source.slice(0,25),()=>assert.throws(()=>parseMermaidInput(source),error=>error.code==='SETTINGS'));
test('configuration cannot bypass source complexity or unsafe features',()=>{
 assert.throws(()=>parseMermaidInput(wrap({})+'\n'+'X '.repeat(601)),e=>e.code==='LIMIT');
 for(const source of [diagram+'\n click A "https://example.test"',diagram+'\n A["<img>"]','---\nconfig:{}\n---\n'+diagram])assert.throws(()=>parseMermaidInput('%%{init: {}}%%\n'+source));
 assert.throws(()=>parseMermaidInput('%%{init: {}}%%\nmindmap\n root'),e=>e.code==='TYPE');
});

test('per-shape rendering seed is internal and cannot be overridden by Mermaid input',()=>{
 for(const value of [{handDrawnSeed:0},{handDrawnSeed:1},{flowchart:{seed:1}}])assert.throws(()=>parseMermaidInput(wrap(value)),e=>e.code==='SETTINGS');
});
