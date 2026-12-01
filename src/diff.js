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
  const whole = () => ({ left: [{ text: left, changed: true }], right: [{ text: right, changed: true }], limited: true });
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

function textDiffModel(left, right) {
  if (typeof left !== "string" || typeof right !== "string") throw new TypeError("Text comparison requires two strings.");
  const limited = reason => ({ limited: true, reason, leftPreview: textDiffPreview(left), rightPreview: textDiffPreview(right), blocks: [] });
  if (left.length > TEXT_DIFF_LIMITS.characters || right.length > TEXT_DIFF_LIMITS.characters) return limited("characters");
  const a = left.split(/\r\n|\n|\r/), b = right.split(/\r\n|\n|\r/);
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
  const budget = { cells: TEXT_DIFF_LIMITS.totalWordCells, parts: TEXT_DIFF_LIMITS.wordParts };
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

function renderTextDiff(parent, left, right, t) {
  const model = textDiffModel(left, right);
  const root = parent.createDiv({ cls: "cfs-text-diff" });
  const toolbar = root.createDiv({ cls: "cfs-diff-toolbar" });
  const previous = toolbar.createEl("button", { text: t("Previous difference"), attr: { type: "button" } });
  const position = toolbar.createEl("span", { cls: "cfs-diff-position", attr: { role: "status", "aria-live": "polite" } });
  const next = toolbar.createEl("button", { text: t("Next difference"), attr: { type: "button" } });
  const headers = root.createDiv({ cls: "cfs-diff-columns" });
  for (const label of ["PC note", "Confluence"]) headers.createEl("h3", { cls: "cfs-diff-header", text: t(label) });
  const regions = root.createDiv({ cls: "cfs-diff-regions" });
  if (model.limited) {
    root.addClass("cfs-diff-limited");
    position.textContent = t("Detailed comparison unavailable"); previous.disabled = true; next.disabled = true;
    regions.createEl("p", { cls: "cfs-field-hint", text: t("Detailed highlighting is limited. Compare complete versions in the conflict editor or original documents.") });
    const columns = regions.createDiv({ cls: "cfs-diff-columns cfs-diff-fallback" });
    for (const [label, text] of [["PC note", model.leftPreview], ["Confluence", model.rightPreview]]) {
      columns.createEl("pre", { cls: "cfs-diff-preview", text, attr: { tabindex: "0", "aria-label": t(label) } });
    }
    return { element: root, model };
  }
  if (!model.changes) regions.createEl("p", { cls: "cfs-field-hint", text: t(model.lineEndingsOnly ?
    "Line endings differ; the selected text is kept exactly." : "No text differences.") });
  if (model.wordLimited) regions.createEl("p", { cls: "cfs-field-hint", text: t("Word highlights are simplified for long lines.") });
  const changed = [];
  const cell = (row, line, side, kind) => {
    const column = row.createDiv({ cls: "cfs-diff-cell cfs-diff-cell-" + side + (line ? kind ? " cfs-diff-" + kind : "" : " cfs-diff-empty") });
    if (!line) { column.setAttribute("aria-hidden", "true"); return; }
    column.setAttribute("role", "group");
    column.setAttribute("aria-label", t("{side}, line {number}", { side: t(side === "left" ? "PC note" : "Confluence"), number: line.number }) +
      (kind ? " · " + t(kind === "removed" ? "Removed" : "Added") : ""));
    column.createEl("span", { cls: "cfs-diff-number", text: String(line.number), attr: { "aria-hidden": "true" } });
    column.createEl("span", { cls: "cfs-diff-marker", text: kind === "removed" ? "−" : kind === "added" ? "+" : " ", attr: { "aria-hidden": "true" } });
    const text = column.createEl("span", { cls: "cfs-diff-text" });
    if (line.parts) for (const part of line.parts) text.createEl("span", {
      text: part.text, cls: part.changed ? "cfs-diff-word-" + kind : "",
    });
    else text.textContent = line.text;
  };
  const lineRow = (container, before, after, change) => {
    const row = container.createDiv({ cls: "cfs-diff-row" });
    cell(row, before, "left", change ? "removed" : null); cell(row, after, "right", change ? "added" : null);
  };
  let openedContext = null;
  for (const block of model.blocks) {
    if (block.type === "change") {
      const region = regions.createDiv({ cls: "cfs-diff-region", attr: { tabindex: "-1", role: "group",
        "aria-label": t("Difference {index} of {count}", { index: block.index + 1, count: model.changes }) } });
      changed.push(region);
      for (let index = 0; index < Math.max(block.left.length, block.right.length); index++) lineRow(region, block.left[index], block.right[index], true);
      continue;
    }
    const element = regions.createDiv({ cls: "cfs-diff-context" });
    const context = { element, block, page: 0 };
    const paint = focus => {
      element.empty();
      const open = openedContext === context, total = block.left.length;
      const button = element.createEl("button", { text: t(open ? "Hide unchanged lines" : "Show {count} unchanged lines", { count: total }),
        attr: { type: "button", "aria-expanded": String(open) } });
      button.addEventListener("click", () => {
        const prior = openedContext;
        openedContext = open ? null : context; context.page = 0;
        if (prior && prior !== context) prior.paint(false);
        paint(true);
      });
      if (open) {
        const start = context.page * TEXT_DIFF_LIMITS.contextPage, end = Math.min(total, start + TEXT_DIFF_LIMITS.contextPage);
        for (let index = start; index < end; index++) lineRow(element, block.left[index], block.right[index], false);
        if (total > TEXT_DIFF_LIMITS.contextPage) {
          const controls = element.createDiv({ cls: "cfs-diff-context-pages" });
          controls.createEl("span", { text: t("Unchanged lines {start}–{end} of {count}", { start: start + 1, end, count: total }) });
          for (const [label, step, disabled] of [["Previous unchanged lines", -1, !start], ["Next unchanged lines", 1, end === total]]) {
            const control = controls.createEl("button", { text: t(label), attr: { type: "button" } }); control.disabled = disabled;
            control.addEventListener("click", () => { context.page += step; paint(true); });
          }
        }
      }
      if (focus) button.focus({ preventScroll: true });
    };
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
  previous.addEventListener("click", () => navigate(-1, true)); next.addEventListener("click", () => navigate(1, true));
  navigate(0, false);
  return { element: root, model };
}
