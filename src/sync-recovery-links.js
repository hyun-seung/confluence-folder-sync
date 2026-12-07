const SYNC_RECOVERY_LINKS = 'An internal link cannot be safely updated. Review its target before applying the connection changes.';

function syncRecoveryRelative(from, target) {
  const left=parentPath(from).split('/'),right=target.split('/');
  while(left.length&&right.length&&left[0]===right[0]){left.shift();right.shift();}
  return [...left.map(()=> '..'),...right.map(part=>encodeURIComponent(part))].join('/')||'./';
}
function syncRecoveryProtected(text) {
  const ranges=[];const starts=[0];for(let index=0;index<text.length;index++)if(text[index]==='\n')starts.push(index+1);
  const front=/^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if(front)ranges.push([0,front[0].length]);
  for(const token of markdownParser.parse(text,{}))if(['fence','code_block','html_block'].includes(token.type)&&token.map)ranges.push([starts[token.map[0]]??text.length,starts[token.map[1]]??text.length]);
  // Inline code delimiters may contain shorter runs of backticks.
  for(let index=0;index<text.length;index++)if(text[index]==='`'&&!ranges.some(([a,b])=>index>=a&&index<b)){
    let end=index;while(text[end]==='`')end++;const marker=text.slice(index,end);let close=text.indexOf(marker,end);
    while(close!==-1&&(text[close-1]==='`'||text[close+marker.length]==='`'))close=text.indexOf(marker,close+marker.length);
    if(close!==-1){ranges.push([index,close+marker.length]);index=close+marker.length-1;}else index=end-1;
  }
  return ranges;
}
function syncRecoveryReferences(text) { const refs=[];markdownLines(text,reference=>refs.push(reference));return refs; }
function syncRecoveryMarkdownTarget(raw,path,paths){
  let decoded;try{decoded=decodeURIComponent(raw.split('#',1)[0]);}catch{throw new SyncError(SYNC_RECOVERY_LINKS);}
  if(!decoded)return path;
  const parts=decoded.startsWith('/')?[]:parentPath(path).split('/');
  for(const part of decoded.split('/'))if(part==='..'){if(!parts.length)return null;parts.pop();}else if(part&&part!=='.')parts.push(part);
  const target=parts.join('/');return paths.has(target)?target:!/\.[^/]+$/.test(target)&&paths.has(target+'.md')?target+'.md':null;
}
function syncRecoveryLinkText(text,path,project,beforePaths,afterPaths) {
  const ranges=syncRecoveryProtected(text),edits=[];
  const protectedAt=(start,end)=>ranges.some(([a,b])=>start<b&&end>a);
  const escapedAt=start=>{let count=0;while(start>0&&text[--start]==='\\')count++;return count%2===1;};
  const destination=(raw,wiki)=>{
    if(/^[a-z][a-z+.-]*:/i.test(raw)||raw.startsWith('//'))return null;
    const found=projectedLinkTarget(raw,path,beforePaths);if(!found)return null;
    const afterPath=project(path),target=project(found),current=wiki?projectedLinkTarget(raw,afterPath,afterPaths):syncRecoveryMarkdownTarget(raw,afterPath,afterPaths);
    if(current===target)return null;
    const hash=raw.indexOf('#'),anchor=hash===-1?'':raw.slice(hash);
    // Keep the extension: numbered titles ("00. One") otherwise look like a
    // non-Markdown extension to the shared path resolver.
    const value=wiki?target:syncRecoveryRelative(afterPath,target);
    return value+anchor;
  };
  const add=(start,end,value)=>{if(!protectedAt(start,end)&&!edits.some(edit=>start<edit.end&&end>edit.start))edits.push({start,end,value});};
  for(const match of text.matchAll(/!?\[\[([^\]\r\n]+)\]\]/g)){
    if(protectedAt(match.index,match.index+match[0].length)||escapedAt(match.index))continue;
    const inner=match[1],separator=inner.search(/(?<!\\)\|/),raw=(separator<0?inner:inner.slice(0,separator)).trim();
    const value=destination(raw,true);if(value===null)continue;
    const prefix=match[0].startsWith('!')?'!':'',alias=separator<0?'|'+inner:inner.slice(separator);
    add(match.index,match.index+match[0].length,prefix+'[['+value+alias+']]');
  }
  // Common inline links/images, preserving their label, anchor and optional title.
  for(const match of text.matchAll(/!?\[(?:[^\]\\\r\n]|\\.)*\]\(\s*(<[^>\r\n]*>|[^\s()]+)(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)/g)){
    if(protectedAt(match.index,match.index+match[0].length)||escapedAt(match.index)||edits.some(edit=>match.index<edit.end&&match.index+match[0].length>edit.start))continue;
    const raw=match[1].startsWith('<')?match[1].slice(1,-1):match[1],value=destination(raw,false);if(value===null)continue;
    const start=match.index+match[0].indexOf(match[1]);add(start,start+match[1].length,match[1].startsWith('<')?'<'+value+'>':value);
  }
  for(const match of text.matchAll(/^ {0,3}\[[^\]\r\n]+\]:[ \t]*(<[^>\r\n]*>|[^\s]+).*$/gm)){
    if(protectedAt(match.index,match.index+match[0].length))continue;
    const raw=match[1].startsWith('<')?match[1].slice(1,-1):match[1],value=destination(raw,false);if(value===null)continue;
    const start=match.index+match[0].indexOf(match[1]);add(start,start+match[1].length,match[1].startsWith('<')?'<'+value+'>':value);
  }
  let after=text;for(const edit of edits.sort((a,b)=>b.start-a.start))after=after.slice(0,edit.start)+edit.value+after.slice(edit.end);
  const original=syncRecoveryReferences(text),rewritten=syncRecoveryReferences(after);
  if(original.length!==rewritten.length)throw new SyncError(SYNC_RECOVERY_LINKS);
  for(let index=0;index<original.length;index++){
    const before=original[index],next=rewritten[index];
    if(/^[a-z][a-z+.-]*:/i.test(before.target)||before.target.startsWith('//')){if(next.target!==before.target)throw new SyncError(SYNC_RECOVERY_LINKS);continue;}
    const resolved=projectedLinkTarget(before.target,path,beforePaths),actual=projectedLinkTarget(next.target,project(path),afterPaths);
    if(resolved?actual!==project(resolved):actual!==null||next.target!==before.target)throw new SyncError(SYNC_RECOVERY_LINKS);
  }
  return {after,changes:edits.length};
}
async function syncRecoveryLinkPlan(app,config,manifest,moves,guard=()=>{}) {
  const paths=new Set(manifest.filter(item=>item.kind==='file').map(item=>config.source+item.path));
  const project=path=>moves.find(move=>move.from===path)?.to??path,afterPaths=new Set([...paths].map(project)),rewrites=[];
  for(const path of [...paths].filter(path=>/\.md$/i.test(path)&&!isSyncExcluded(config,path))){
    await guard();const file=app.vault.getFileByPath(path);if(!file)throw new SyncError(LOCAL_PATH_STALE);
    assertLocalPathOwnership(config,path);const before=await app.vault.read(file);if(!editorMatches(app,path,before))throw new SyncError('Save the open editor before publication.');
    const {after,changes}=syncRecoveryLinkText(before,path,project,paths,afterPaths);
    if(after!==before)rewrites.push({path,to:project(path),before,after,beforeHash:await digest(before),afterHash:await digest(after),changes});
  }
  return rewrites;
}
