const TEXT_DIFF_LIMITS = Object.freeze({ characters: 240000, lines: 4000, cells: 750000,
  changedRows: 400, wordCharacters: 2400, wordTokens: 256, wordCells: 20000,
  totalWordCells: 250000, wordParts: 1600, contextPage: 120, previewCharacters: 12000, previewLines: 60 });

function textDiffClip(text, limit) {
  const clipped = text.slice(0, limit);
  return /[\uD800-\uDBFF]$/.test(clipped) ? clipped.slice(0, -1) : clipped;
}

function textDiffPreview(text) {
  return textDiffClip(text, TEXT_DIFF_LIMITS.previewCharacters).split(/\r\n|\n|\r/)
    .slice(0, TEXT_DIFF_LIMITS.previewLines).map(line => textDiffClip(line, TEXT_DIFF_LIMITS.wordCharacters)).join("\n");
}

// A bounded LCS compares numeric token IDs rather than repeatedly scanning long strings.
function textDiffOperations(left, right) {
  const ids = new Map();
  const identify = value => { if (!ids.has(value)) ids.set(value, ids.size); return ids.get(value); };
  const a = left.map(identify), b = right.map(identify), width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let x = a.length - 1; x >= 0; x--) for (let y = b.length - 1; y >= 0; y--) {
    const at = x * width + y;
    table[at] = a[x] === b[y] ? 1 + table[at + width + 1] : Math.max(table[at + width], table[at + 1]);
  }
  const operations = [];
  for (let x = 0, y = 0; x < a.length || y < b.length;) {
    if (x < a.length && y < b.length && a[x] === b[y]) { operations.push({ kind: "same", text: left[x++] }); y++; }
    else if (x < a.length && (y === b.length || table[(x + 1) * width + y] >= table[x * width + y + 1])) {
      operations.push({ kind: "removed", text: left[x++] });
    } else operations.push({ kind: "added", text: right[y++] });
  }
  return operations;
}

function textDiffWordParts(left, right, budget) {
  const whole = () => {
    if (budget.parts < 2) return { left: null, right: null, limited: true };
    budget.parts -= 2;
    return { left: [{ text: left, changed: true }], right: [{ text: right, changed: true }], limited: true };
  };
  if (left.length > TEXT_DIFF_LIMITS.wordCharacters || right.length > TEXT_DIFF_LIMITS.wordCharacters) return whole();
  // Word segmentation preserves emoji sequences and combining characters. The
  // fallback still iterates Unicode code points rather than splitting surrogates.
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
  const tokens = value => segmenter ? Array.from(segmenter.segment(value), item => item.segment) : Array.from(value);
  const a = tokens(left), b = tokens(right), cells = (a.length + 1) * (b.length + 1);
  if (a.length > TEXT_DIFF_LIMITS.wordTokens || b.length > TEXT_DIFF_LIMITS.wordTokens ||
      cells > TEXT_DIFF_LIMITS.wordCells || cells > budget.cells) return whole();
  budget.cells -= cells;
  const parts = { left: [], right: [] };
  const add = (side, text, changed) => {
    if (!text) return;
    const previous = parts[side].at(-1);
    if (previous && previous.changed === changed) previous.text += text;
    else parts[side].push({ text, changed });
  };
  for (const operation of textDiffOperations(a, b)) {
    if (operation.kind !== "added") add("left", operation.text, operation.kind !== "same");
    if (operation.kind !== "removed") add("right", operation.text, operation.kind !== "same");
  }
  const count = parts.left.length + parts.right.length;
  if (count > 64 || count > budget.parts) return whole();
  budget.parts -= count;
  return { ...parts, limited: false };
}

function textDiffModel(left, right, wordBudget) {
  if (typeof left !== "string" || typeof right !== "string") throw new TypeError("Text comparison requires two strings.");
  const budget = wordBudget ?? { cells: TEXT_DIFF_LIMITS.totalWordCells, parts: TEXT_DIFF_LIMITS.wordParts };
  if (!budget || !Number.isInteger(budget.cells) || budget.cells < 0 || !Number.isInteger(budget.parts) || budget.parts < 0) {
    throw new TypeError("Word comparison budget is invalid.");
  }
  budget.cells = Math.min(budget.cells, TEXT_DIFF_LIMITS.totalWordCells);
  budget.parts = Math.min(budget.parts, TEXT_DIFF_LIMITS.wordParts);
  const limited = reason => ({ limited: true, reason, leftPreview: textDiffPreview(left), rightPreview: textDiffPreview(right), blocks: [] });
  if (left.length > TEXT_DIFF_LIMITS.characters || right.length > TEXT_DIFF_LIMITS.characters) return limited("characters");
  // An empty side represents zero lines. Splitting it would show a phantom
  // removal when creating a note, or a phantom addition when clearing it.
  const a = left ? left.split(/\r\n|\n|\r/) : [], b = right ? right.split(/\r\n|\n|\r/) : [];
  if (a.length > TEXT_DIFF_LIMITS.lines || b.length > TEXT_DIFF_LIMITS.lines) return limited("lines");
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (start + end < a.length && start + end < b.length && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  const old = a.slice(start, a.length - end), current = b.slice(start, b.length - end);
  if ((old.length + 1) * (current.length + 1) > TEXT_DIFF_LIMITS.cells) return limited("matrix");
  const operations = [...a.slice(0, start).map(text => ({ kind: "same", text })),
    ...textDiffOperations(old, current), ...a.slice(a.length - end).map(text => ({ kind: "same", text }))];
  // With end=0, slice(a.length) contributes no duplicated lines.
  const blocks = [];
  let leftLine = 1, rightLine = 1, changedRows = 0, changes = 0;
  for (const operation of operations) {
    const type = operation.kind === "same" ? "context" : "change";
    let block = blocks.at(-1);
    if (block?.type !== type) { block = { type, left: [], right: [] }; blocks.push(block); }
    if (operation.kind !== "added") block.left.push({ number: leftLine++, text: operation.text });
    if (operation.kind !== "removed") block.right.push({ number: rightLine++, text: operation.text });
  }
  for (const block of blocks) if (block.type === "change") {
    block.index = changes++;
    changedRows += Math.max(block.left.length, block.right.length);
  }
  if (changedRows > TEXT_DIFF_LIMITS.changedRows) return limited("changes");
  let wordLimited = false;
  for (const block of blocks) if (block.type === "change") {
    for (let index = 0; index < Math.max(block.left.length, block.right.length); index++) {
      const before = block.left[index], after = block.right[index];
      if (before && after) {
        const parts = textDiffWordParts(before.text, after.text, budget);
        before.parts = parts.left; after.parts = parts.right; wordLimited ||= parts.limited;
      }
    }
  }
  return { limited: false, blocks, changes, wordLimited, lineEndingsOnly: !changes && left !== right };
}

// Scope retained work to one live review. Only text-derived models and syntax
// are reusable. Resolve link ownership and local image availability every time.
const reviewDiffModels=new WeakMap();
function reviewDiffModel(left,right,options) {
  const review=options.review,path=options.document?.path;
  if (!review || !path || options.wordBudget || left.length+right.length>80000)
    return {model:textDiffModel(left,right,options.wordBudget)};
  let cache=reviewDiffModels.get(review);
  if (!cache) reviewDiffModels.set(review,cache=new Map());
  let entry=cache.get(path);
  cache.delete(path);
  if (!entry || entry.left!==left || entry.right!==right) entry={left,right,model:textDiffModel(left,right)};
  if (cache.size>=8) cache.delete(cache.keys().next().value);
  cache.set(path,entry);
  return entry;
}

function renderTextDiff(parent, left, right, t, options = {}) {
  // Keep PC on the left throughout conflict review. A publication preview
  // separately shows changes to the destination, with additions on the right.
  if (options.direction==='Outgoing') [left,right]=[right,left];
  const compact = Boolean(options.compact);
  const entry=reviewDiffModel(left,right,options), model=entry.model;
  const root = parent.createDiv({ cls: "cfs-text-diff" + (compact ? " cfs-text-diff-compact" : "") });
  const plan = contentDiffPlan(model,left,right,options,t,entry);
  if (options.onKinds && !model.limited) {
    const lines=model.blocks.reduce((sum,block)=>block.type==='change'?sum+Math.max(block.left.length,block.right.length):sum,0);
    options.onKinds(plan?.counts??new Map([['text',lines]]));
  }
  if (!plan || !plan.structured && [...plan.rows.values()].every(row=>row.kind==='code'))
    return renderDiffBody(root,model,t,options,null);
  const body = root.createDiv({cls:'cfs-reading-body'});
  const paint = view => {
    body.empty();
    renderDiffBody(body,model,t,options,view);
  };
  renderContentModes(root,plan,t,paint,options.view);
  root.appendChild(body);
  return {element:root,model};
}

function renderDiffBody(root,model,t,options,plan) {
  const compact=Boolean(options.compact), kept=options.direction==='Kept', upload=options.direction==='Outgoing';
  root.classList.toggle('cfs-doc-mode',Boolean(plan?.documentMode));
  const leftLabel=upload?'Current Confluence':kept?'PC edits kept':'PC note';
  const rightLabel=upload?'PC note to upload':kept?'Current Confluence':options.rightLabel ?? 'Confluence';
  const sides=options.labels??{left:t(leftLabel),right:t(rightLabel),localOnRight:upload};
  let previous, position, next, toolbar, headers;
  if (!compact) {
    toolbar = root.createDiv({ cls: "cfs-diff-toolbar" });
    previous = toolbar.createEl("button", { text: t("Previous difference"), attr: { type: "button" } });
    position = toolbar.createEl("span", { cls: "cfs-diff-position", attr: { role: "status", "aria-live": "polite" } });
    next = toolbar.createEl("button", { text: t("Next difference"), attr: { type: "button" } });
    headers = root.createDiv({ cls: "cfs-diff-columns" });
    for (const label of [sides.left,sides.right]) headers.createEl("h3", { cls: "cfs-diff-header", text: label });
  }
  const regions = root.createDiv({ cls: "cfs-diff-regions" });
  if (model.limited) {
    root.addClass("cfs-diff-limited");
    if (!compact) { position.textContent = t("Detailed comparison unavailable"); previous.disabled = true; next.disabled = true; }
    regions.createEl("p", { cls: "cfs-field-hint", text: t("Detailed highlighting is limited. Compare complete versions in the conflict editor or original documents.") });
    const columns = regions.createDiv({ cls: "cfs-diff-columns cfs-diff-fallback" });
    for (const [label, text] of [[sides.left, model.leftPreview], [sides.right, model.rightPreview]]) {
      columns.createEl("pre", { cls: "cfs-diff-preview", text, attr: { tabindex: "0", "aria-label": label } });
    }
    return { element: root, model };
  }
  if (!compact && !model.changes) regions.createEl("p", { cls: "cfs-field-hint", text: t(model.lineEndingsOnly ?
    "Line endings differ; the selected text is kept exactly." : "No text differences.") });
  if (model.wordLimited) regions.createEl("p", { cls: "cfs-field-hint", text: t("Word highlights are simplified for long lines.") });
  const changed = [];
  const cell = (row, line, side, kind) => {
    const column = row.createDiv({ cls: "cfs-diff-cell cfs-diff-cell-" + side + (line ? kind ? " cfs-diff-" + kind : "" : " cfs-diff-empty") });
    if (!line) { column.setAttribute("aria-hidden", "true"); return; }
    column.setAttribute("role", "group");
    column.setAttribute("data-side",sides[side]);
    column.setAttribute("aria-label", t("{side}, line {number}", { side: sides[side], number: line.number }) +
      (kind && !options.peers ? " · " + t(kind === "removed" ? "Removed" : "Added") : ""));
    column.createEl("span", { cls: "cfs-diff-number", text: String(line.number), attr: { "aria-hidden": "true" } });
    if (!options.peers) column.createEl("span", { cls: "cfs-diff-marker", text: kind === "removed" ? "−" : kind === "added" ? "+" : " ", attr: { "aria-hidden": "true" } });
    const text = column.createEl("span", { cls: "cfs-diff-text" });
    if (plan?.documentMode && renderDocumentLine(text,line,kind,plan.syntax[side].get(line.number))) return;
    if (line.parts) for (const part of line.parts) text.createEl("span", {
      text: part.text, cls: part.changed ? "cfs-diff-word-" + kind : "",
    });
    else text.textContent = line.text;
  };
  const lineRow = (container, before, after, change) => {
    const row = container.createDiv({ cls: "cfs-diff-row" });
    cell(row, before, "left", change ? "removed" : null); cell(row, after, "right", change ? "added" : null);
  };
  const visible = block => block.left.some(line=>!foldedDiffRow(plan?.rows.get(line))) || block.right.length>block.left.length;
  const count = plan ? model.blocks.filter(block=>block.type==='change' && visible(block)).length : model.changes;
  if (!compact && (plan || kept || upload || options.direction==='Incoming') && count<=1) {
    toolbar.remove();
    if (!count) headers.remove();
  }
  let openedContext = null;
  for (const block of model.blocks) {
    if (block.type === "change") {
      const region = !plan || visible(block) ? regions.createDiv({ cls: "cfs-diff-region", attr: compact ? {} : { tabindex: "-1", role: "group",
        "aria-label": t("Difference {index} of {count}", { index: changed.length + 1, count }) } }) : null;
      if (region) changed.push(region);
      const folded=[];
      for (let index=0;index<Math.max(block.left.length,block.right.length);index++) {
        const before=block.left[index], after=block.right[index], row=plan?.rows.get(before??after);
        if (foldedDiffRow(row)) folded.push({before,after,row});
        else if (row) renderContentRow(region,before,after,row,t,lineRow,options.document,sides);
        else lineRow(region,before,after,true);
      }
      if (folded.length) renderFoldedDiff(regions,folded,t,lineRow);
      continue;
    }
    if (plan?.documentMode && block.left.length===1 && block.left[0].text==='') {
      regions.createDiv({cls:'cfs-document-gap',attr:{'aria-hidden':'true'}});
      continue;
    }
    const element = regions.createDiv({ cls: "cfs-diff-context" });
    const button = element.createEl("button", { attr: { type: "button" } });
    const contents = element.createDiv({ cls: "cfs-diff-context-content" });
    const context = { element, block, page: 0 };
    const total = block.left.length;
    let controls, counter, back, forward;
    if (total > TEXT_DIFF_LIMITS.contextPage) {
      controls = element.createDiv({ cls: "cfs-diff-context-pages" });
      counter = controls.createEl("span");
      back = controls.createEl("button", { text: t("Previous unchanged lines"), attr: { type: "button" } });
      forward = controls.createEl("button", { text: t("Next unchanged lines"), attr: { type: "button" } });
    }
    const paint = focus => {
      contents.empty();
      const open = openedContext === context;
      button.textContent = t(open ? "Hide unchanged lines" : "Show {count} unchanged lines", { count: total });
      button.setAttribute("aria-expanded", String(open));
      if (controls) controls.hidden = !open;
      if (open) {
        const start = context.page * TEXT_DIFF_LIMITS.contextPage, end = Math.min(total, start + TEXT_DIFF_LIMITS.contextPage);
        for (let index = start; index < end; index++) lineRow(contents, block.left[index], block.right[index], false);
        if (controls) {
          counter.textContent = t("Unchanged lines {start}–{end} of {count}", { start: start + 1, end, count: total });
          back.disabled = !start; forward.disabled = end === total;
        }
      }
      if (focus && !compact) button.focus({ preventScroll: true });
    };
    button.addEventListener("click", () => {
      const prior = openedContext;
      openedContext = openedContext === context ? null : context; context.page = 0;
      if (prior && prior !== context) prior.paint(false);
      paint(true);
    });
    back?.addEventListener("click", () => { if (context.page > 0) { context.page--; paint(true); } });
    forward?.addEventListener("click", () => {
      if ((context.page + 1) * TEXT_DIFF_LIMITS.contextPage < total) { context.page++; paint(true); }
    });
    context.paint = paint; paint(false);
  }
  let active = 0;
  const navigate = (step, focus) => {
    active = Math.max(0, Math.min(changed.length - 1, active + step));
    changed.forEach((element, index) => element.classList.toggle("cfs-diff-active", index === active));
    position.textContent = changed.length ? t("Difference {index} of {count}", { index: active + 1, count: changed.length }) : t("No differences");
    previous.disabled = !changed.length || active === 0; next.disabled = !changed.length || active === changed.length - 1;
    if (focus && changed[active]) { changed[active].focus({ preventScroll: true }); changed[active].scrollIntoView?.({ block: "nearest" }); }
  };
  if (!compact) {
    previous.addEventListener("click", () => navigate(-1, true)); next.addEventListener("click", () => navigate(1, true));
    navigate(0, false);
  }
  return { element: root, model };
}

// Only switch between snapshots in this review. Never fetch a newer version
// behind a button that still refers to the original review.
function versionSelector(host,t,views) {
  const bar=host.createDiv({cls:'cfs-version-tabs',attr:{role:'group','aria-label':t('Compare versions')}});
  const buttons=views.map(([label,show],index)=>{
    const button=resolutionButton(bar,label,()=>{
      if (button.getAttribute('aria-pressed')==='true') return;
      for (const other of buttons) other.setAttribute('aria-pressed',String(button===other));
      show();
    });
    button.setAttribute('aria-pressed',String(index===0));
    return button;
  });
}

function renderVersionReader(host,original,remote,version,t,options) {
  const left=syncRecoveryComparable(original??''),right=syncRecoveryComparable(remote??'');
  const show=text=>{
    diff.hidden=true;
    preview.hidden=false;
    preview.empty();
    if (text.length>MARKDOWN_MERGE_LIMITS.characters) {
      preview.createEl('p',{text:t('Large document. Showing a shortened preview.')});
      preview.createEl('pre',{text:textDiffPreview(text)});
    } else if (text.trim()) previewResolution(preview,text,t);
    else preview.createEl('p',{text:t('Empty document')});
  };
  const views=[[t('Differences'),()=>{preview.hidden=true;diff.hidden=false;}]];
  if (typeof original==='string') views.push([t('PC note'),()=>show(left)]);
  if (typeof remote==='string') views.push(['Confluence'+(version?' v'+version:''),()=>show(right)]);
  const holder=host.createDiv({cls:options.peers?'cfs-compare-peers':'cfs-version-reader'});
  if (views.length>1) versionSelector(holder,t,views);
  const preview=holder.createDiv({cls:'cfs-resolution-preview'});
  preview.hidden=true;
  const diff=holder.createDiv({cls:'cfs-version-diff'});
  renderTextDiff(diff,left,right,t,options);
}
