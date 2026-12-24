const MARKDOWN_MERGE_LIMITS = Object.freeze({ characters: 240000, lines: 4000, blocks: 2000,
  cells: 750000, changes: 40, changedLines: 400 });

// Only block maps are needed: never render HTML or parse inline links/code.
const markdownMergeParser = new CfsMarkdown.MarkdownIt({ html: true, linkify: false, typographer: false });
markdownMergeParser.core.ruler.disable(["inline", "text_join"]);

function markdownMergeOffsets(text) {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\n|\r/g)) starts.push(match.index + match[0].length);
  return { starts, lines: text.length ? starts.length - (starts.at(-1) === text.length ? 1 : 0) : 0 };
}

function markdownMergeBlocks(text) {
  const { starts, lines } = markdownMergeOffsets(text);
  const offset = line => starts[line] ?? text.length;
  const lineText = line => text.slice(offset(line), offset(line + 1)).replace(/(?:\r\n|\n|\r)$/, "");
  const spans = [];
  let firstBodyLine = 0;
  if (lines && /^\uFEFF?---[ \t]*$/.test(lineText(0))) {
    let closing = 1;
    while (closing < lines && !/^(?:---|\.\.\.)[ \t]*$/.test(lineText(closing))) closing++;
    if (closing === lines) return { supported: false, reason: "The frontmatter is unfinished. Use the full text editor." };
    firstBodyLine = closing + 1;
    spans.push({ start: 0, end: offset(firstBodyLine) });
  }
  const tokens = markdownMergeParser.parse(text.slice(offset(firstBodyLine)), {});
  for (const token of tokens) {
    if (token.level !== 0 || token.map === null) continue;
    const map = token.map;
    if (!Array.isArray(map) || map.length !== 2 || !map.every(Number.isInteger) ||
        map[0] < 0 || map[0] >= map[1] || firstBodyLine + map[1] > lines) {
      throw new TypeError("Invalid Markdown block map.");
    }
    spans.push({ start: offset(firstBodyLine + map[0]), end: offset(firstBodyLine + map[1]) });
  }
  spans.sort((left, right) => left.start - right.start || left.end - right.end);
  const blocks = [];
  let cursor = 0;
  const gap = text => {
    if (!text) return;
    // A separator belongs to its preceding atomic block. Leading whitespace and
    // parser-omitted material (for example reference definitions) stay verbatim.
    if (blocks.length && /^\s*$/u.test(text)) blocks[blocks.length - 1] += text;
    else blocks.push(text);
  };
  for (const span of spans) {
    if (span.start < cursor || span.end <= span.start || span.end > text.length) throw new TypeError("Overlapping Markdown block map.");
    gap(text.slice(cursor, span.start));
    blocks.push(text.slice(span.start, span.end));
    cursor = span.end;
  }
  gap(text.slice(cursor));
  return { supported: true, blocks, lines };
}

function markdownMergeModel(local, remote) {
  const unsupported = reason => ({ supported: false, reason, segments: [], changes: 0 });
  if (typeof local !== "string" || typeof remote !== "string") return unsupported("Selective merge requires two Markdown strings.");
  if (local.length > MARKDOWN_MERGE_LIMITS.characters || remote.length > MARKDOWN_MERGE_LIMITS.characters ||
      markdownMergeOffsets(local).lines > MARKDOWN_MERGE_LIMITS.lines || markdownMergeOffsets(remote).lines > MARKDOWN_MERGE_LIMITS.lines) {
    return unsupported("This document is too large for selective merge. Use the full text editor.");
  }
  let left, right;
  try { left = markdownMergeBlocks(local); right = markdownMergeBlocks(remote); } catch {
    return unsupported("The Markdown blocks could not be compared safely. Use the full text editor.");
  }
  if (!left.supported || !right.supported) return unsupported(left.reason ?? right.reason);
  if (left.blocks.length > MARKDOWN_MERGE_LIMITS.blocks || right.blocks.length > MARKDOWN_MERGE_LIMITS.blocks) {
    return unsupported("This document has too many Markdown blocks for selective merge. Use the full text editor.");
  }
  const a = left.blocks, b = right.blocks;
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (start + end < a.length && start + end < b.length && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  const old = a.slice(start, a.length - end), current = b.slice(start, b.length - end);
  if ((old.length + 1) * (current.length + 1) > MARKDOWN_MERGE_LIMITS.cells) {
    return unsupported("The Markdown blocks could not be compared safely. Use the full text editor.");
  }
  const operations = [...a.slice(0, start).map(text => ({ kind: "same", text })),
    ...textDiffOperations(old, current), ...a.slice(a.length - end).map(text => ({ kind: "same", text }))];
  const segments = [];
  let changes = 0;
  for (const operation of operations) {
    const type = operation.kind === "same" ? "context" : "change";
    let segment = segments.at(-1);
    if (segment?.type !== type) {
      segment = { type, local: "", remote: "" };
      if (type === "change") segment.index = changes++;
      segments.push(segment);
    }
    if (changes > MARKDOWN_MERGE_LIMITS.changes) return unsupported("Too many changes for selective merge. Use the full text editor.");
    if (operation.kind !== "added") segment.local += operation.text;
    if (operation.kind !== "removed") segment.remote += operation.text;
  }
  const changedLines = segments.filter(segment => segment.type === "change").reduce((total, segment) =>
    total + markdownMergeOffsets(segment.local).lines + markdownMergeOffsets(segment.remote).lines, 0);
  if (changedLines > MARKDOWN_MERGE_LIMITS.changedLines) return unsupported("Too many changed lines for selective merge. Use the full text editor.");
  return { supported: true, segments, changes };
}

function composeMarkdownMerge(model, choices = new Map()) {
  if (model?.supported !== true) throw new TypeError("Selective merge is unavailable for this document.");
  if (!(choices instanceof Map)) throw new TypeError("Choose PC or Confluence content for each valid changed section.");
  if (!Array.isArray(model.segments) || !Number.isInteger(model.changes) || model.changes < 0 || model.changes > MARKDOWN_MERGE_LIMITS.changes ||
      model.segments.length > 2 * MARKDOWN_MERGE_LIMITS.changes + 1) throw new TypeError("The selective merge draft is invalid. Reopen the comparison.");
  for (const [index, side] of choices) if (!Number.isInteger(index) || index < 0 || index >= model.changes || !["local", "remote"].includes(side)) {
    throw new TypeError("Choose PC or Confluence content for each valid changed section.");
  }
  let changes = 0;
  const selected = [];
  for (const segment of model.segments) {
    if (!segment || typeof segment.local !== "string" || typeof segment.remote !== "string" ||
        !["context", "change"].includes(segment.type) || segment.type === "context" && segment.local !== segment.remote ||
        segment.type === "change" && segment.index !== changes++) {
      throw new TypeError("The selective merge draft is invalid. Reopen the comparison.");
    }
    selected.push(segment.type === "context" || (choices.get(segment.index) ?? "local") === "local" ? segment.local : segment.remote);
  }
  if (changes !== model.changes) throw new TypeError("The selective merge draft is invalid. Reopen the comparison.");
  return selected.join("");
}

// Derive a draft only from exact, verified Markdown. Do not reserialize blocks:
// each span includes its own separators, list, table or fenced code boundaries.
function mergeIndependentBlocks(base, local, remote) {
  if (![base,local,remote].every(text=>typeof text==='string' && text.length<=MARKDOWN_MERGE_LIMITS.characters) ||
      !base.trim() || !local.trim() || !remote.trim() || local===base || remote===base || local===remote) return null;
  let anchors;
  const peers=new Map();
  function safeInsertion(offset,added,other) {
    // A new paragraph must sit between two uniquely identifiable, untouched
    // blocks. At either edge or beside another edit there is no such pair.
    if (!anchors) {
      anchors=new Map();
      const blocks=markdownMergeBlocks(base).blocks;
      let start=0;
      for (let i=1;i<blocks.length;i++) {
        start+=blocks[i-1].length;
        anchors.set(start,[blocks[i-1],blocks[i]]);
      }
    }
    const pair=anchors.get(offset);
    if (!pair) return false;
    if (!peers.has(other)) peers.set(other,markdownMergeBlocks(other).blocks);
    const blocks=peers.get(other),index=blocks.indexOf(pair[0]);
    if (index<0 || blocks[index+1]!==pair[1]) return false;
    const unique=(text,block)=>text.indexOf(block)===text.lastIndexOf(block);
    return pair.every(block=>unique(base,block) && unique(other,block)) &&
      markdownMergeBlocks(added).blocks.every(block=>block.trim() && !base.includes(block.trim()) && !other.includes(block.trim()));
  }
  const changes = (text,other) => {
    const model = markdownMergeModel(base,text);
    if (!model.supported || !model.changes) return null;
    const edits = [];
    let offset = 0;
    for (const block of model.segments) {
      const start = offset;
      offset += block.local.length;
      if (block.type === 'change') {
        if (!block.remote.trim() || base.includes(block.remote)) return null;
        if (!block.local) {
          if (!safeInsertion(start,block.remote,other)) return null;
        } else if (!block.local.trim() || base.indexOf(block.local)!==base.lastIndexOf(block.local)) return null;
        edits.push({start,end:offset,text:block.remote});
      }
    }
    return edits;
  };
  let left,right;
  try { left=changes(local,remote); right=changes(remote,local); } catch { return null; }
  if (!left || !right) return null;
  const edits = [...left,...right].sort((a,b)=>a.start-b.start);
  let result = '', offset = 0, previous;
  for (const edit of edits) {
    if (edit.start===previous?.start && edit.end===previous.end && edit.text===previous.text) continue;
    if (edit.start===previous?.start) return null;
    if (edit.start < offset) return null;
    result += base.slice(offset,edit.start) + edit.text;
    offset = edit.end; previous=edit;
  }
  result+=base.slice(offset);
  return result===local || result===remote || result.length>MARKDOWN_MERGE_LIMITS.characters ? null : result;
}

function workingImportMarker(original) {
  return original.match(/^---\r?\nconfluence-sync-import: [a-f0-9-]{36}\r?\n---\r?\n\r?\n/)?.[0] ?? '';
}

async function verifiedMergeDraft(entry, prior, base, original, remote, inventory) {
  if (!entry.workingCopy || entry.syncContentReview || entry.renamedFrom || entry.structureMove ||
      !Array.isArray(entry.remoteAttachments) || entry.remoteAttachments.length || inventory.length ||
      entry.bodyHash !== await digest(prior)) return null;
  const marker = workingImportMarker(original);
  if (await digest(marker + base) !== entry.sourceHash) return null;
  const local = original.slice(marker.length);
  if ([local,base,remote].some(text=>/^---\r?\n/.test(text))) return null;
  const result = mergeIndependentBlocks(base,local,remote);
  return result===null ? null : marker + result;
}
