// This projection is for reading only. It never feeds the sync or merge model.
// Resolve against one connection's saved owners, without opening notes or URLs.
function diffLinkLookup(plugin, path) {
  const profile = plugin && activePathProfile(plugin);
  if (!profile?.pages || !path) return null;
  const config = validatedConfig(plugin.data.settings);
  const {source, origin} = config;
  if (!pathIn(path, source)) return null;
  const byId = syncMappingsById(profile.pages);
  const excluded = exclusionPreviewMatcher(source,config.excludedPaths);
  const owners = new Map(), paths = new Set();
  for (const [id, entries] of byId) {
    if (!/^[1-9]\d*$/.test(id) || entries.length !== 1) continue;
    const [key, entry] = entries[0], file = key.slice(5);
    if (!key.startsWith('file:') || !visibleSourcePath(file,source) || excluded(file) || !/\.md$/i.test(file) ||
        mappingInterrupted(entry) || entry.renamedFrom || entry.structureMove || entry.syncContentReview) continue;
    owners.set(id,file);
    paths.add(file);
  }
  const cached = new Map();
  return link => {
    const {target,wiki} = link;
    const hash = target.indexOf('#'), base = hash < 0 ? target : target.slice(0,hash);
    const fragment = target.slice(base.length);
    const key = JSON.stringify([wiki,base]);
    if (!cached.has(key)) {
      let id, file;
      if (base.startsWith(origin + '/')) {
        const route = base.slice(origin.length);
        id = /^\/wiki\/pages\/viewpage\.action\?pageId=([1-9]\d*)$/.exec(route)?.[1] ??
          /^\/wiki\/spaces\/[\w~-]+\/pages\/([1-9]\d*)(?:\/[^/?#]*)?$/.exec(route)?.[1];
        file = owners.get(id);
      } else if (base && !/^(?:[a-z][\w+.-]*:|\/\/)|[?\\]|%(?:2f|5c|23|3f|2e)/i.test(base)) {
        try {
          if (wiki) {
            const destination = plugin.app.metadataCache?.getFirstLinkpathDest?.(base,path);
            if (destination && paths.has(destination.path)) file = destination.path;
          } else {
            file = syncRecoveryMarkdownTarget(base,path,paths);
            const actual = plugin.app.metadataCache?.getFirstLinkpathDest?.(decodeURIComponent(base),path);
            if (actual && actual.path!==file) file=null;
          }
          if (file) id = String(profile.pages['file:'+file].id);
        } catch { /* Malformed or ambiguous paths remain visible. */ }
      }
      const verified = file && plugin.app.vault.getFileByPath(file)?.path === file;
      cached.set(key,{id,file:verified ? file.slice(source.length+1) : undefined});
    }
    return {...cached.get(key),fragment};
  };
}

// Restrict cell alignment to ordinary rectangular pipe tables.
function diffTableCells(value) {
  if (!value || value.length>TEXT_DIFF_LIMITS.wordCharacters || /[\\`]/.test(value)) return [];
  const cells=value.replace(/^\|/,'').replace(/\|$/,'').split('|');
  return cells.length>1 && cells.length<=32 ? cells : [];
}

// Only simplify literal inline links that the Markdown parser actually saw.
// Code, frontmatter, escapes, nested labels and complex destinations stay raw.
// Match only complete, parser-confirmed single lines. Raw HTML, embedded
// resources, code and unsupported Markdown never become live DOM elements.
function documentLineStyle(value,token) {
  if (!value || value.length>TEXT_DIFF_LIMITS.wordCharacters || !token.content || !value.endsWith(token.content)) return;
  const prefix=value.slice(0,value.length-token.content.length);
  const heading=/^(#{1,6}) $/.exec(prefix), quote=prefix==='> ';
  const list=/^ {0,8}(?:[-*+] |[0-9]{1,9}[.)] )$/.test(prefix);
  if (prefix && !heading && !quote && !list) return;
  const emphasis=[];
  let at=prefix.length,start=null;
  for (const child of token.children??[]) {
    if (child.type==='text') {
      if (!value.startsWith(child.content,at)) return;
      at+=child.content.length;
    } else if (child.type==='strong_open' || child.type==='em_open') {
      if (start || !value.startsWith(child.markup,at)) return;
      start={at,marker:child.markup,tag:child.type==='strong_open'?'strong':'em'};
      at+=child.markup.length;
    } else if (child.type==='strong_close' || child.type==='em_close') {
      if (!start || start.marker!==child.markup || !value.startsWith(child.markup,at)) return;
      emphasis.push({...start,end:at}); start=null; at+=child.markup.length;
    } else return;
  }
  if (at!==value.length || start || !prefix && !emphasis.length) return;
  return {value,prefix,heading:heading?.[1].length,quote,list,emphasis};
}
function renderDocumentLine(host,line,kind,meta) {
  const style=meta?.style;
  if (!style || meta.kind || style.value!==line.text) return false;
  const {prefix,heading,quote,list,emphasis}=style;
  if (heading) {
    host.addClass('cfs-doc-heading');
    host.setAttribute('role','heading');host.setAttribute('aria-level',String(heading));
    host.createSpan({cls:'cfs-doc-level',text:'H'+heading+' '});
  }
  if (quote) host.addClass('cfs-doc-quote');
  if (list) host.createSpan({cls:'cfs-doc-bullet',text:prefix.replace(/[-*+] /,'• ')});
  const paint=(parent,start,end)=>{
    if (end<=start) return;
    if (!line.parts) {parent.createSpan({text:line.text.slice(start,end)});return;}
    let offset=0;
    for (const part of line.parts) {
      const next=offset+part.text.length;
      if (next>start && offset<end) parent.createSpan({text:line.text.slice(Math.max(start,offset),Math.min(end,next)),
        cls:part.changed?'cfs-diff-word-'+kind:''});
      offset=next;
    }
  };
  let offset=prefix.length;
  for (const {at,end,tag,marker} of emphasis) {
    paint(host,offset,at);
    paint(host.createEl(tag),at+marker.length,end);
    offset=end+marker.length;
  }
  paint(host,offset,line.text.length);
  return true;
}

function diffMarkdownLines(source,styled=false) {
  const lines = new Map(), text = source.replace(/\r\n?/g,'\n');
  const sourceLines=text.split('\n');
  for (const token of markdownParser.parse(text,{})) {
    if (!token.map) continue;
    const [start,end] = token.map;
    if (['fence','code_block','table_open'].includes(token.type)) {
      const table=token.type==='table_open';
      const headers=table ? diffTableCells(sourceLines[start]).map(name=>name.trim()) : [];
      for (let n=start+1;n<=end;n++) lines.set(n,{kind:table?'table':'code',headers,body:n>start+2});
    } else if (token.type==='inline') {
      let n=start+1;
      if (styled && end===n && !lines.has(n)) {
        const style=documentLineStyle(sourceLines[start],token);
        if (style) lines.set(n,{links:[],style});
      }
      for (const child of token.children ?? []) {
        if (child.type==='softbreak' || child.type==='hardbreak') { n++; continue; }
        if (n>end || lines.get(n)?.kind) continue;
        if (!lines.has(n)) lines.set(n,{links:[]});
        const item=lines.get(n);
        if (child.type==='link_open') item.links.push(child.attrGet('href'));
        if (child.type==='image') item.links.push(child.attrGet('src'));
        if (child.type==='cfs_reference') item.links.push(child.meta.target);
        if (child.type==='code_inline') item.kind='code';
      }
    }
  }
  if (/^\uFEFF?---[ \t]*\n/.test(text)) {
    const body = sourceLines;
    for (let n=0;n<body.length;n++) {
      lines.delete(n+1);
      if (n && /^---[ \t]*$/.test(body[n])) break;
    }
  }
  return lines;
}

function diffLineLinks(line, meta) {
  if (!meta?.links?.length || meta.links.length>12 || /[\\`]/.test(line.text)) return null;
  const links=[], literals=[];
  let offset=0;
  const pattern=/(!?)\[(?:\[([^\[\]|]+)(?:\|([^\[\]|]*))?\]\]|([^\[\]]*)\]\((?:<([^<>]+)>|([^\s<>()]+))\))/g;
  for (const match of line.text.matchAll(pattern)) {
    const wiki=match[2]!==undefined, target=wiki?match[2].trim():match[5]??match[6];
    const parsed=meta.links[links.length];
    if (!target || (wiki?target:markdownParser.normalizeLink(target))!==parsed) return null;
    literals.push(line.text.slice(offset,match.index));
    links.push({target,wiki,label:wiki?(match[3]||target):match[4],image:Boolean(match[1])});
    offset=match.index+match[0].length;
  }
  literals.push(line.text.slice(offset));
  if (links.length!==meta.links.length || literals.some(text=>/[\[\]]/.test(text))) return null;
  return {links,literals};
}

function diffReadableRow(before,after,a,b,lookup,t,budget) {
  if (Math.max(before?.text.length??0,after?.text.length??0)>TEXT_DIFF_LIMITS.wordCharacters) return null;
  if (!before?.text || !after?.text) {
    const line=before?.text ? before : after, part=diffLineLinks(line,before?.text ? a : b);
    if (!part) return null;
    let simplified=false;
    const text=part.literals.map((value,i)=>{
      const link=part.links[i];
      if (!link) return value;
      const info=lookup(link);
      const target=info?.file ?? (info?.id ? t('Page {id}',{id:info.id}) : null);
      if (!target || link.image) return null;
      simplified=true;
      return value+'['+link.label+'] → '+target+info.fragment;
    });
    if (!simplified || text.includes(null)) return null;
    return {kind:'text',[before?.text?'left':'right']:{...line,text:text.join('')}};
  }
  if (a?.kind==='code' || b?.kind==='code') return {kind:'code'};
  if (a?.kind==='table' && b?.kind==='table') {
    const left=diffTableCells(before.text),right=diffTableCells(after.text);
    // A changed header, different schema, or pipe-only edit needs the source.
    if (a.body && b.body && left.length && left.length===right.length &&
        before.text.startsWith('|')===after.text.startsWith('|') && before.text.endsWith('|')===after.text.endsWith('|') &&
        a.headers.length===left.length && b.headers.length===left.length &&
        a.headers.every((name,i)=>name===b.headers[i]) && left.some((value,i)=>value!==right[i]))
      return {kind:'table',left,right,headers:a.headers};
    return null;
  }
  if (!a || !b || a.kind || b.kind) return null;
  if (!a.links.length && !b.links.length) {
    if (before.text.replace(/[ \t]+/g,' ')===after.text.replace(/[ \t]+/g,' ') ||
        before.text.trimEnd()===after.text.trimEnd()) return {kind:'spacing'};
    // Fold only standalone emphasis with identical literal content.
    const bold = value => /^(\*\*|__)([^_*\s](?:[^_*]*[^_*\s])?)\1$/.exec(value);
    const first=bold(before.text), last=bold(after.text);
    return first && last && first[2]===last[2] ? {kind:'format'} : null;
  }
  const left=diffLineLinks(before,a), right=diffLineLinks(after,b);
  if (!left || !right || left.links.length!==right.links.length) return null;
  const targets=[];
  let kind='text', same=0;
  const display = (link,info) => info?.file ? info.file+info.fragment :
    info?.id ? t('Page {id}',{id:info.id})+info.fragment : link.target;
  for (let i=0;i<left.links.length;i++) {
    const old=left.links[i], current=right.links[i];
    if (old.image!==current.image) return null;
    if (old.target===current.target && old.wiki===current.wiki) continue;
    const from=old.image?null:lookup(old), to=old.image?null:lookup(current);
    const equal=from?.file && to?.file && from.id===to.id && from.fragment===to.fragment;
    if (equal && !old.image) { same++; continue; }
    const label=old.image?'image':from?.id && to?.id && (from.id!==to.id || from.fragment!==to.fragment)?'target':'unknown';
    if (!old.image && !from?.id && !to?.id && !/\/wiki\//.test(old.target+current.target)) return null;
    kind='links';
    targets.push({label,name:current.label,from:display(old,from),to:display(current,to)});
  }
  const readable = part => part.literals.map((value,i)=>value+(part.links[i] ?
    (part.links[i].image?'!':'')+'['+part.links[i].label+']':'')).join('');
  const l=readable(left), r=readable(right);
  if (l===r && !targets.length) {
    if (!same || left.literals.some((s,i)=>s!==right.literals[i]) ||
        left.links.some((link,i)=>link.label!==right.links[i].label)) return null;
    return {kind:'same',same,text:l};
  }
  const parts=l===r ? {} : textDiffWordParts(l,r,budget);
  return {kind,targets,left:{...before,text:l,parts:parts.left},right:{...after,text:r,parts:parts.right}};
}

function contentDiffPlan(model,left,right,options,t,entry={}) {
  if (!options.document || model.limited || !model.changes) return null;
  // The common prose-only path needs no additional Markdown pass.
  const styled=Boolean(options.view && /^(?:#{1,6} |> | {0,8}(?:[-*+] |\d+[.)] ))|[*_]/m.test(left+'\n'+right));
  if (!styled && !/[\[|`\t]|\*\*|__|~~~| {2}| [\r\n]| $/.test(left) &&
      !/[\[|`\t]|\*\*|__|~~~| {2}| [\r\n]| $/.test(right)) return null;
  const rows=new Map(), counts=new Map();
  const budget=options.wordBudget??{cells:TEXT_DIFF_LIMITS.totalWordCells,parts:TEXT_DIFF_LIMITS.wordParts};
  try {
    entry.syntax??={left:diffMarkdownLines(left,styled),right:diffMarkdownLines(right,styled)};
    const {left:a,right:b}=entry.syntax;
    const resolve=link=>{
      const doc=options.document;
      if (doc.lookup===undefined) doc.lookup=diffLinkLookup(doc.plugin,doc.path);
      return doc.lookup?.(link);
    };
    for (const block of model.blocks) if (block.type==='change') {
      for (let i=0;i<Math.max(block.left.length,block.right.length);i++) {
        const l=block.left[i], r=block.right[i];
        const row=diffReadableRow(l,r,a.get(l?.number),b.get(r?.number),resolve,t,budget);
        if (row) rows.set(l??r,row);
        const key=row?.kind??'text';
        counts.set(key,(counts.get(key)??0)+(row?.same??1));
      }
    }
  } catch { return null; } // Unsupported input keeps the existing exact comparison.
  const structured=styled && [entry.syntax.left,entry.syntax.right].some(lines=>[...lines.values()].some(line=>line.style));
  return rows.size || structured ? {rows,counts,structured,syntax:entry.syntax} : null;
}

const DIFF_SUMMARIES = {
  same:'Same destination ({count})',format:'Markdown style ({count})',
  text:'Text ({count})',spacing:'Whitespace ({count})',table:'Table ({count})',
  code:'Code ({count})',links:'Check links or images ({count})',
};

function renderContentModes(root,plan,t,paint,view) {
  const bar=root.createDiv({cls:'cfs-reading-bar'});
  const group=bar.createDiv({cls:'cfs-reading-modes',attr:{role:'group','aria-label':t('Comparison display')}});
  const modes=plan.structured?['Document view','Content view','Compare source']:['Content view','Compare source'];
  const initial=modes.includes(view?.comparisonMode)?view.comparisonMode:modes[0];
  const show=label=>paint(label==='Compare source'?null:label==='Document view'?{...plan,documentMode:true}:plan);
  const buttons=modes.map(label=>{
    const button=group.createEl('button',{text:t(label),attr:{type:'button','aria-pressed':String(label===initial)}});
    button.addEventListener('click',()=>{
      if (button.getAttribute('aria-pressed')==='true') return;
      for (const item of buttons) item.setAttribute('aria-pressed',String(item===button));
      if (view) view.comparisonMode=label;
      show(label);
    });
    return button;
  });
  show(initial);
  bar.createSpan({cls:'cfs-reading-summary',text:[...plan.counts].map(([key,count])=>t(DIFF_SUMMARIES[key],{count})).join('  ·  ')});
}

function diffSpaces(value) {
  return value.replace(/ /g,'·').replace(/\t/g,'⇥');
}

function renderDiffTable(region,before,after,row,t,labels) {
  const changed=row.left.map((value,i)=>value!==row.right[i]);
  const wide=row.left.length>4;
  const main=region.createDiv({cls:'cfs-table-change'});
  const title=(i)=>row.headers[i] || t('Column {number}',{number:i+1});
  const cell=(tr,side,value,i)=>{
    const spaces=changed[i] && row.left[i].trim()===row.right[i].trim();
    tr.createEl('td',{text:spaces?diffSpaces(value):value,cls:changed[i]?'cfs-diff-'+side:''});
  };
  const sides=[['removed',row.left,before,labels.left],['added',row.right,after,labels.right]];
  const full=host=>{
    const wrap=host.createDiv({cls:'cfs-table-delta',attr:{tabindex:'0'}});
    const table=wrap.createEl('table');
    const head=table.createEl('thead').createEl('tr');
    head.createEl('th',{text:t('Version'),attr:{scope:'col'}});
    row.headers.forEach((_,i)=>head.createEl('th',{text:title(i),attr:{scope:'col'}}));
    const body=table.createEl('tbody');
    for (const [side,cells,line,label] of sides) {
      const tr=body.createEl('tr');
      tr.createEl('th',{text:label+' · '+line.number,attr:{scope:'row'}});
      cells.forEach((value,i)=>cell(tr,side,value,i));
    }
  };
  if (!wide) return full(main);
  // Show the row identifier beside changed columns, even when the header
  // was folded into unchanged context. Never infer a key for a moved row.
  const identifier=!changed[0] && row.left[0].trim();
  const context=before.number===after.number ? t('Line {number}',{number:before.number}) :
    t('Lines {before} → {after}',{before:before.number,after:after.number});
  main.createDiv({cls:'cfs-table-key',text:identifier ? title(0)+' · '+identifier+'  ('+context+')' : context});
  const delta=main.createEl('table',{cls:'cfs-table-fields'});
  const head=delta.createEl('thead').createEl('tr');
  for (const label of [t('Changed column'),labels.left,labels.right])
    head.createEl('th',{text:label,attr:{scope:'col'}});
  const body=delta.createEl('tbody');
  changed.forEach((different,i)=>{
    if (!different) return;
    const tr=body.createEl('tr');
    tr.createEl('th',{text:title(i),attr:{scope:'row'}});
    for (const [side,cells] of sides) cell(tr,side,cells[i],i);
  });
  const details=main.createEl('details');
  details.createEl('summary',{text:t('Full row · {count} columns',{count:row.left.length})});
  details.addEventListener('toggle',()=>{
    if (details.open && !details.querySelector('table')) full(details);
  });
}

function renderContentRow(region,before,after,row,t,lineRow,doc,labels) {
  if (row.kind==='table') return renderDiffTable(region,before,after,row,t,labels);
  if (row.kind==='spacing') {
    region.createDiv({cls:'cfs-reading-note',text:t('Whitespace changed · space (·), tab (⇥)')});
    const visible=line=>({...line,text:diffSpaces(line.text),
      parts:line.parts?.map(part=>({...part,text:diffSpaces(part.text)}))});
    return lineRow(region,visible(before),visible(after),true);
  }
  if (row.targets) {
    for (const target of row.targets) {
      const title={image:'Image reference changed',target:'Link destination changed',unknown:'Check link destination'}[target.label];
      const card=region.createDiv({cls:'cfs-link-delta'});
      card.createEl('strong',{text:t(title)+(target.name?' · '+target.name:'')});
      const image=target.label==='image';
      const file=value=>value.split(/[?#]/)[0].split('/').pop()||value;
      const names=image && file(target.from)!==file(target.to);
      for (const [side,value] of [['removed',target.from],['added',target.to]]) {
        card.createDiv({cls:'cfs-diff-'+side,attr:{'data-side':side==='removed'?labels.left:labels.right},text:(side==='removed'?'− ':'+ ')+(names?file(value):value)});
      }
      if (image && labels.localOnRight!==null) diffImagePreview(card,doc,labels.localOnRight?target.to:target.from,t);
    }
    if (row.left.text===row.right.text) {
      if (row.targets.length!==1 || row.left.text!=='['+row.targets[0].name+']')
        region.createDiv({cls:'cfs-reading-note',text:before.number+'  '+row.left.text});
      return;
    }
  }
  lineRow(region,row.left??before,row.right??after,true);
}

function foldedDiffRow(row) { return row?.kind==='same' || row?.kind==='format'; }

function renderFoldedDiff(container,folded,t,lineRow) {
  const details=container.createEl('details',{cls:'cfs-folded-diff'});
  const count=folded.reduce((n,item)=>n+(item.row.same??0),0);
  const format=folded.length-folded.filter(item=>item.row.same).length;
  const labels=[];
  if (count) labels.push(t(count===1?'One link uses a different address for the same page':'{count} links use different addresses for the same pages',{count}));
  if (format) labels.push(t(DIFF_SUMMARIES.format,{count:format}));
  details.createEl('summary',{text:labels.join(' · ')});
  const body=details.createDiv();
  details.addEventListener('toggle',()=>{
    body.empty();
    if (details.open) for (const {before,after,row} of folded) {
      if (row.text) body.createDiv({cls:'cfs-reading-note',text:row.text});
      lineRow(body,before,after,true);
    }
  });
}

// A changed image can refer to a remote URL. Only the PC side may offer
// a preview, and only from a file inside the current included source.
function diffImagePreview(host,doc,target,t) {
  const {plugin,path}=doc;
  if (!plugin || !path || !/\.(?:png|jpg|jpeg|gif|webp)$/i.test(target)) return;
  const {app}=plugin, settings=plugin.data.settings;
  const resolve=()=>{
    const file=vaultReference({target},{path},app,settings.source)?.file;
    return file && file.stat?.size<=PUBLICATION_RENDER_LIMITS.imageBytes &&
      !isSyncExcluded(settings,file.path) && app.vault.getFileByPath(file.path)===file ? file : null;
  };
  let file;
  try { file=resolve(); } catch { return; }
  if (!file) return;
  const context=connectionContext(plugin);
  const details=host.createEl('details',{cls:'cfs-diff-image'});
  details.createEl('summary',{text:t('Preview PC image')});
  const body=details.createDiv();
  let ticket=0;
  details.addEventListener('toggle',async()=>{
    const current=++ticket;
    body.empty();
    if (!details.open) return;
    try {
      assertConnection(plugin,context);
      if (resolve()!==file) throw new Error();
      const info=publicationPreviewImage(await app.vault.readBinary(file));
      if (current!==ticket || !details.isConnected || !details.open) return;
      assertConnection(plugin,context);
      if (!info || resolve()!==file) throw new Error();
      const view=body.ownerDocument.defaultView;
      const img=body.createEl('img',{attr:{alt:file.name}});
      const url=view.URL.createObjectURL(new view.Blob([info.bytes],{type:info.mime}));
      const release=()=>view.URL.revokeObjectURL(url);
      img.onload=release;
      img.onerror=()=>{release();if(current===ticket)body.textContent=t('Image preview unavailable');};
      img.src=url;
    } catch {
      if (current===ticket) body.textContent=t('Image preview unavailable');
    }
  });
}
