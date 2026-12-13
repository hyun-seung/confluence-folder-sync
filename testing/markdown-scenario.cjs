// Shared fidelity and sandbox assertions, also executed in real Obsidian Electron.
module.exports = async function markdownScenario(lib) {
  const check = (condition, label) => { if (!condition) throw new Error(label); };
  const refs = [];
  const spacingBody = '<p><strong>관련 문서</strong></p><ul><li>문서 A</li><li>문서 B</li><li>문서 C</li></ul><p>다음 문단</p>';
  const expectedSpacing = '**관련 문서**\n\n- 문서 A\n- 문서 B\n- 문서 C\n\n다음 문단\n';
  for (const body of [spacingBody, spacingBody.replace(/></g, '>\n  <'), '<div>' + spacingBody + '</div>']) {
    check(await lib.fromStorage(body, 'https://example.test/page') === expectedSpacing, 'Adjacent paragraph/list separators gained duplicate blank lines');
  }
  check(await lib.fromStorage('<h2>Heading</h2>\n<p>First</p><p></p><p>Second</p><hr /><p>End</p>', 'https://example.test/page') ===
    '## Heading\n\nFirst\n\nSecond\n\n---\n\nEnd\n', 'Headings/empty paragraphs/rules gained extra gaps');
  check(await lib.fromStorage('<p>First<br /><br /><br />Fourth</p><p>Next</p>', 'https://example.test/page') ===
    'First\n\n\nFourth\n\nNext\n', 'Explicit line breaks inside a paragraph were collapsed');
  const literal = '  first\n\n\n\n\tlast\n  \n';
  const codeBodies = [
    '<pre>' + literal + '</pre>',
    '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">text</ac:parameter><ac:plain-text-body><![CDATA[' + literal + ']]></ac:plain-text-body></ac:structured-macro>',
    '<ac:structured-macro ac:name="noformat"><ac:plain-text-body><![CDATA[' + literal + ']]></ac:plain-text-body></ac:structured-macro>',
  ];
  for (const body of codeBodies) {
    const converted = await lib.fromStorage('<p>Before</p>' + body + '<p>After</p>', 'https://example.test/page');
    const fence = lib.markdownLines(converted).find(token => token.type === 'fence');
    check(fence?.content === literal + '\n', 'Block joining changed literal code whitespace');
    check(converted.startsWith('Before\n\n```') && converted.endsWith('```\n\nAfter\n'), 'Code block separators were duplicated');
  }
  const longLiteral = 'Start\n' + '\n'.repeat(200_000) + 'End\n';
  const longConverted = await lib.fromStorage('<pre>' + longLiteral + '</pre><p>After long code</p>', 'https://example.test/page');
  check(lib.markdownLines(longConverted).find(token => token.type === 'fence')?.content === longLiteral + '\n', 'Long literal code was changed by block joining');
  const mermaidWhitespace = 'flowchart LR\n\n\n A-->B\n\n %% comment stays\n';
  const mermaidBody = '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">mermaid</ac:parameter><ac:plain-text-body><![CDATA[' + mermaidWhitespace + ']]></ac:plain-text-body></ac:structured-macro>';
  const mermaidImport = await lib.fromStorage('<p>Diagram</p>' + mermaidBody + '<p>After</p>', 'https://example.test/page');
  check(lib.markdownLines(mermaidImport).find(token => token.type === 'fence')?.content === mermaidWhitespace + '\n', 'Mermaid internal blank lines were collapsed');
  const inlineLiteral = await lib.fromStorage('<p><code>A\n\n\nB</code></p><p>Next</p>', 'https://example.test/page');
  check(inlineLiteral === '`A\n\n\nB`\n\nNext\n', 'Inline code whitespace was normalized');
  const source = ["---", "private_fixture: keep_frontmatter_local", "---", "# Header **One**", "",
    "[Jump](#Header%20One)", "", "| Left | Right |", "| :--- | ---: |", "| a\\|b | [[Other|Alias]] |", "",
    "3. **First**", "   - Nested", "     - Deeper", "4. Second", "", "- [ ] Todo", "- [x] Done", "",
    "> [!warning] Check", "> Message with ~~removed~~ and `code`.", ">", "> - Subitem", "",
    "> [!note]- Collapsed", "> Saved details", "", "![remote](https://example.test/image.png)", "",
    "<script>example</script>", "", "```js", "const sample = '[[not a link]]';", "```"].join("\n");
  const linkFor = reference => '<a href="' + lib.xml(reference.target.startsWith("#") ?
    "https://example.test/page#header-one" : "https://example.test/reference") + '">' + (reference.labelHtml ?? lib.xml(reference.label)) + '</a>';
  const storage = lib.toStorage(lib.markdownLines(source, ref => refs.push(ref)), linkFor);
  check(!storage.includes("keep_frontmatter_local"), "Frontmatter was published");
  check(refs.some(ref => ref.target === "Other" && ref.label === "Alias") && !refs.some(ref => ref.target.includes("not a link")), "Wiki/table/code reference boundary changed");
  check(storage.includes('start="3"') && (storage.match(/<ul>/g) ?? []).length >= 3, "Nested ordered list lost");
  check(storage.includes('text-align:left') && storage.includes('text-align:right') && storage.includes('a|b'), "Table alignment or pipes lost");
  check(storage.includes('ac:name="warning"') && storage.includes('ac:name="expand"') && storage.includes('<s>removed</s>'), "Callout or strikethrough lost");
  check(!storage.includes('<script>') && !storage.includes('<img'), "Unsafe HTML or remote image emitted");
  const imported = await lib.fromStorage(storage, "https://example.test/page");
  check(imported.includes("3. **First**") && imported.includes("- Deeper"), "Imported list hierarchy/start lost");
  check(imported.includes('[!warning] Check') && imported.includes('[!note]- Collapsed') && imported.includes('~~removed~~'), "Imported callout/strike lost");
  check(imported.includes("[ ] Todo") && imported.includes("[x] Done"), "Task state lost");
  check(imported.includes('a\\|b') && imported.includes('---:') && imported.includes('<#Header%20One>'), "Imported table/anchor lost");
  const again = lib.toStorage(lib.markdownLines(imported), linkFor);
  check(again.includes('ac:name="warning"') && again.includes('ac:name="expand"') && again.includes('start="3"'), "Round trip lost structures");
  const merged = await lib.fromStorage('<table><tbody><tr><th colspan="2">Merged</th></tr><tr><td>A</td><td>B</td></tr></tbody></table>', 'https://example.test/page');
  check(merged.startsWith('```html') && merged.includes('colspan="2"'), "Merged table silently flattened");
  const titleLink = await lib.fromStorage('<ac:link><ri:page ri:content-title="Unknown" /><ac:plain-text-link-body><![CDATA[Named page]]></ac:plain-text-link-body></ac:link>', 'https://example.test/page');
  check(!titleLink.includes('https://example.test/page') && titleLink.includes('Named page'), "Unknown page link fabricated a self-link");
  const duplicateHeadings = lib.toStorage(lib.markdownLines('# Duplicate\n\n# Duplicate'), linkFor);
  const duplicateLink = await lib.fromStorage(duplicateHeadings + '<p><a href="https://example.test/page#duplicate-1">second</a></p>', 'https://example.test/page');
  check(duplicateLink.includes('https://example.test/page#duplicate-1'), "Duplicate heading target changed on import");
  const codeTable = await lib.fromStorage('<table><tbody><tr><th>Code</th></tr><tr><td><code>a|b</code></td></tr></tbody></table>', 'https://example.test/page');
  const codeTableStorage = lib.toStorage(lib.markdownLines(codeTable), linkFor);
  check(codeTableStorage.includes('<code>a|b</code>'), "Code pipe split an imported table cell");
  const entities = await lib.fromStorage('<p>&middot; &copy; &bull; &frac12; &NotEqualTilde; &Afr;</p>', 'https://example.test/page');
  check(entities.includes('· © • ½ ≂̸ 𝔄'), "Named HTML entities were not decoded by code point");
  const literals = await lib.fromStorage('<p>&amp;middot; &lt;script&gt; &unknownEntity;</p><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">txt</ac:parameter><ac:plain-text-body><![CDATA[&middot; &amp; <tag>]]></ac:plain-text-body></ac:structured-macro>', 'https://example.test/page');
  check(literals.includes('&amp;middot;') && literals.includes('&lt;script&gt;') && literals.includes('&amp;unknownEntity;') && literals.includes('```txt\n&middot; &amp; <tag>\n```'), "Entity decoding damaged literal text or CDATA");
  const renderer = new lib.LocalMermaid();
  const diagram = 'flowchart LR\n A[Start] --> B[완료]';
  const png = await renderer.render(diagram);
  check(png.data.byteLength > 100 && png.name.endsWith('-mermaid.png'), "Offline PNG missing");
  const styledSource = '%%{init: {"flowchart":{"nodeSpacing":12,"rankSpacing":18,"padding":7},"themeVariables":{"fontSize":"14px"}}}%%\n' + diagram;
  const styled = await renderer.render(styledSource);
  check(styled.data.byteLength > 100 && styled.hash !== png.hash, "Safe init layout options were not rendered: " + JSON.stringify({plain:{bytes:png.data.byteLength,hash:png.hash,size:[new DataView(png.data).getUint32(16),new DataView(png.data).getUint32(20)]},styled:{bytes:styled.data.byteLength,hash:styled.hash,size:[new DataView(styled.data).getUint32(16),new DataView(styled.data).getUint32(20)]}}));
  const styledAgain = await new lib.LocalMermaid().render(styledSource);
  check(styledAgain.hash === styled.hash, "Safe init output was not deterministic");
  const styledUnits = lib.markdownLines('```mermaid\n' + styledSource + '\n```');
  styledUnits[0].cfsDiagram = styled;
  const styledStorage = lib.toStorage(styledUnits, linkFor);
  const styledNative = await lib.fromStorage(styledStorage, 'https://example.test/page', new Map(), true,
    [{id:'899',title:styled.name,version:1,size:styled.data.byteLength,comment:styled.hash}]);
  check(lib.markdownLines(styledNative)[0].content.replace(/\n$/, '') === styledSource && !styledNative.includes('[Mermaid diagram]'), "Init source was modified or image proof lost during roundtrip");
  let sandboxRejected = false;
  try { await renderer.renderFrame('%%{init: {"securityLevel":"loose"}}%%\n' + diagram); }
  catch (error) { sandboxRejected = error.code === 'MERMAID_SETTINGS' && !error.message.includes('loose'); }
  check(sandboxRejected, "Sandbox accepted settings that bypassed host preflight");
  const another = new lib.LocalMermaid();
  const repeated = await another.render(diagram);
  check(repeated.hash === png.hash, "Repeated diagram PNG differs: " + JSON.stringify({before:[new DataView(png.data).getUint32(16),new DataView(png.data).getUint32(20)],after:[new DataView(repeated.data).getUint32(16),new DataView(repeated.data).getUint32(20)]}));
  for (const code of ['sequenceDiagram\n A->>B: Ping\n B-->>A: Pong', 'classDiagram\n class Example\n Example : +run()']) {
    check((await renderer.render(code)).data.byteLength > 100, "Supported diagram failed");
  }
  for (const unsafe of ['%%{init: {securityLevel: "loose"}}%%\nflowchart LR\n A-->B',
    'flowchart LR\n A["<img src=https://example.test/secret>"]', 'flowchart LR\n click A "https://example.test"',
    '---\nconfig: {}\n---\nflowchart LR\n A-->B', 'flowchart LR\n' + 'x'.repeat(20_001)]) {
    let rejected = false;
    try { await renderer.render(unsafe); } catch (error) { rejected = error.message === lib.MERMAID_ERROR; }
    check(rejected, "Unsafe or oversized Mermaid accepted");
  }
  let syntaxFailed = false;
  try { await renderer.render('flowchart LR\n A[private_fixture_unclosed'); } catch (error) {
    syntaxFailed = error.message === lib.MERMAID_ERROR && !error.message.includes('private_fixture');
  }
  check(syntaxFailed, "Invalid syntax did not produce a redacted error");
  const units = lib.markdownLines('```mermaid\n' + diagram + '\n```');
  units[0].cfsDiagram = png;
  const diagramStorage = lib.toStorage(units, linkFor);
  const restored = await lib.fromStorage(diagramStorage, 'https://example.test/page', new Map([[png.name, { path: 'assets/diagram.png', image: true }]]));
  check(restored.includes('![Mermaid diagram]') && lib.markdownLines(restored).some(token => token.type === 'fence' && token.level === 0 && token.content.trim() === diagram) && !restored.includes('[!note]- Mermaid source'), "Mermaid image/source import lost");
  const imageRecords = [{ id: '900', title: png.name, version: 1, size: png.data.byteLength, comment: png.hash }];
  const native = await lib.fromStorage(diagramStorage, 'https://example.test/page', new Map(), true, imageRecords);
  check(!native.includes('[Mermaid diagram]') && !native.includes('[!note]') && native.startsWith('```mermaid'), "Verified generated PNG was not replaced by native Mermaid");
  const cloudStorage = diagramStorage.replaceAll('<ac:structured-macro ', '<ac:structured-macro ac:schema-version="1" ac:macro-id="synthetic-cloud-id" ')
    .replace('ri:filename="' + png.name + '"', 'ri:filename="' + png.name + '" ri:version-at-save="1"');
  const cloudNative = await lib.fromStorage(cloudStorage, 'https://example.test/page', new Map(), true, imageRecords);
  check(cloudNative.startsWith('```mermaid') && !cloudNative.includes('[Mermaid diagram]') && !cloudNative.includes('[!note]'), 'Cloud attachment version metadata kept the native source collapsed');
  const otherVersion = await lib.fromStorage(cloudStorage.replace('ri:version-at-save="1"', 'ri:version-at-save="2"'), 'https://example.test/page', new Map(), true, imageRecords);
  check(otherVersion.includes('[Mermaid diagram]') && otherVersion.includes('```mermaid') && !otherVersion.includes('[!note]'), 'An explicitly different saved image version was discarded');
  for (const value of ['0','01','1x','9007199254740992']) {
    const malformed = await lib.fromStorage(cloudStorage.replace('ri:version-at-save="1"', 'ri:version-at-save="' + value + '"'), 'https://example.test/page', new Map(), true, imageRecords);
    check(malformed.includes('[Mermaid diagram]') && malformed.includes('[!note]'), 'Malformed saved version was treated as a verified derivative');
  }
  const unrelated = await lib.fromStorage(cloudStorage.replace('ri:version-at-save="1"', 'ri:version-at-save="1" ri:content-id="99999"'), 'https://example.test/page', new Map(), true, imageRecords);
  check(unrelated.includes('[Mermaid diagram]') && unrelated.includes('[!note]'), 'Another-page attachment reference was treated as the generated local PNG');
  const againUnits = lib.markdownLines(native + '\nEdited paragraph');
  for (const token of againUnits) if (token.type === 'fence' && token.info === 'mermaid') token.cfsDiagram = png;
  const republished = lib.toStorage(againUnits, linkFor);
  const nativeAgain = await lib.fromStorage(republished, 'https://example.test/page', new Map(), true, imageRecords);
  check((republished.match(/ac:name="expand"/g) ?? []).length === 1 && (nativeAgain.match(/```mermaid/g) ?? []).length === 1 && !nativeAgain.includes('[Mermaid diagram]'), "Edited Mermaid round trip nested or duplicated a derivative");
  for (const changed of [[], [{ ...imageRecords[0], version: 2 }], [{ ...imageRecords[0], comment: '0'.repeat(64) }]]) {
    const retained = await lib.fromStorage(diagramStorage, 'https://example.test/page', new Map(), true, changed);
    check(retained.includes('[Mermaid diagram]') && retained.includes('```mermaid') && !retained.includes('[!note]'), "Unverified or edited PNG was removed or source remained collapsed");
  }
  const editedSource = await lib.fromStorage(diagramStorage.replace('A[Start]', 'A[Changed]'), 'https://example.test/page', new Map(), true, imageRecords);
  check(editedSource.includes('[Mermaid diagram]') && editedSource.includes('A[Changed]'), "Independently edited source silently consumed the PNG");
  const unpaired = await lib.fromStorage(diagramStorage.slice(diagramStorage.indexOf('<ac:structured-macro ac:name="expand">')), 'https://example.test/page');
  check(unpaired.includes('[!note]- Mermaid source'), "An unpaired source expand was rewritten");
  const extra = await lib.fromStorage(diagramStorage.replace('<ac:rich-text-body>', '<ac:rich-text-body><p>Keep this explanation</p>'), 'https://example.test/page', new Map(), true, imageRecords);
  check(extra.includes('Keep this explanation') && extra.includes('[!note]'), "Extra source-wrapper content was removed");
  const cdataExtra = await lib.fromStorage(diagramStorage.replace('<ac:rich-text-body>', '<ac:rich-text-body><![CDATA[Keep CDATA explanation]]>'), 'https://example.test/page', new Map(), true, imageRecords);
  check(cdataExtra.includes('Keep CDATA explanation') && cdataExtra.includes('[!note]'), "CDATA source-wrapper explanation was removed");
  const trailingSource = diagram + '\n';
  const trailingAsset = await renderer.render(trailingSource);
  const trailingUnits = lib.markdownLines('```mermaid\n' + trailingSource + '\n```');
  trailingUnits[0].cfsDiagram = trailingAsset;
  const trailingStorage = lib.toStorage(trailingUnits, linkFor);
  const trailingRecords = [{ id: '901', title: trailingAsset.name, version: 1, size: trailingAsset.data.byteLength, comment: trailingAsset.hash }];
  const trailingNative = await lib.fromStorage(trailingStorage, 'https://example.test/page', new Map(), true, trailingRecords);
  check(!trailingNative.includes('[Mermaid diagram]') && lib.markdownLines(trailingNative)[0].content.replace(/\n$/, '') === trailingSource, "Trailing source newline broke the image proof or was removed");
  check(!document.querySelector('iframe[sandbox]'), "Renderer leaked frames");
  const cancelled = new lib.LocalMermaid();
  const pending = cancelled.renderFrame(diagram);
  cancelled.dispose();
  let cancelledSafely = false;
  try { await pending; } catch { cancelledSafely = true; }
  check(cancelledSafely && !document.querySelector('iframe[sandbox]'), "Renderer cancellation leaked frames");
  const timeoutRenderer = new lib.LocalMermaid();
  const timedOut = timeoutRenderer.renderFrame(diagram);
  document.querySelector('iframe[sandbox]').remove(); // Simulate a renderer that never replies.
  let timeoutSafely = false;
  try { await timedOut; } catch { timeoutSafely = true; }
  check(timeoutSafely && timeoutRenderer.jobs.size === 0 && !document.querySelector('iframe[sandbox]'), "Renderer timeout leaked resources");
  renderer.dispose(); another.dispose(); timeoutRenderer.dispose();
  return { fidelity: true, blockSpacing: true, literalWhitespace: true, offlinePng: true, deterministic: true, sandboxNativeCapabilities: 'blocked', imageAndSource: true };
};
