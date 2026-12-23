// The same safe DOM comparison and exact draft controls run in browser and native fixtures.
module.exports = async function diffScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const t = (message, values) => plugin.t(message, values);
  const button = (root, label) => [...root.querySelectorAll('button')].find(item => item.textContent === t(label));
  const host = options.createHost?.() ?? document.body.createDiv();
  const common = Array.from({ length: 14 }, (_, index) => 'Shared context ' + index);
  const left = [...common, 'Hello 👩‍💻 café cloud', '<img src=x onerror=alert(1)>', ...common, 'Old final line', ''].join('\r\n');
  const right = [...common, 'Hello 👩‍💻 café local', '<script>alert(1)</script>', ...common, 'New final line', ''].join('\r\n');
  try {
    const diff = lib.renderTextDiff(host, left, right, t), root = diff.element;
    check(diff.model.changes === 2 && !diff.model.limited, 'Two changed regions were not found');
    check(root.querySelectorAll('.cfs-diff-columns .cfs-diff-header').length === 2, 'PC and Confluence columns missing');
    check([...root.querySelectorAll('.cfs-diff-word-removed')].some(item => item.textContent === 'cloud') &&
      [...root.querySelectorAll('.cfs-diff-word-added')].some(item => item.textContent === 'local'), 'Word-level replacement missing');
    check(!root.querySelector('img,script,iframe,svg') && root.textContent.includes('<img') && root.textContent.includes('<script>'),
      'Document markup was parsed as HTML rather than displayed as text');
    check(![...root.querySelectorAll('.cfs-diff-word-added,.cfs-diff-word-removed')].some(item => item.textContent.includes('👩‍💻')),
      'Unchanged emoji sequence was split into changed fragments');
    check(root.querySelector('.cfs-diff-cell-left').getAttribute('aria-label').includes(t('PC note')) &&
      root.querySelector('.cfs-diff-cell-right').getAttribute('aria-label').includes(t('Confluence')), 'Line cells have no side identity');
    const context = root.querySelector('.cfs-diff-context');
    check(context && !context.querySelector('.cfs-diff-row'), 'Unchanged context was not initially folded');
    context.querySelector('button').click();
    check(context.querySelector('.cfs-diff-row') && context.querySelector('button').getAttribute('aria-expanded') === 'true', 'Unchanged context cannot expand');
    const next = button(root, 'Next difference'), previous = button(root, 'Previous difference');
    check(previous.disabled && !next.disabled, 'Initial changed-region navigation was incorrect'); next.click();
    check(next.disabled && !previous.disabled && root.querySelector('.cfs-diff-position').textContent === t('Difference {index} of {count}', { index: 2, count: 2 }),
      'Next changed-region navigation or counter failed'); previous.click();
    check(previous.disabled && root.querySelector('.cfs-diff-active') === root.querySelector('.cfs-diff-region'), 'Previous changed-region navigation failed');
    host.replaceChildren();
    lib.renderTextDiff(host, 'same\r\n', 'same\n', t);
    check(host.textContent.includes(t('Line endings differ; the selected text is kept exactly.')), 'Line-ending-only difference was silently hidden');
    host.replaceChildren();
    const many = Array.from({ length: 2000 }, (_, index) => 'Context ' + index);
    const paged = lib.renderTextDiff(host, [...many, 'before'].join('\n'), [...many, 'after'].join('\n'), t);
    const pagedContext = paged.element.querySelector('.cfs-diff-context'); pagedContext.querySelector('button').click();
    check(paged.element.querySelectorAll('.cfs-diff-row').length <= 121, 'Context expansion rendered the entire large document');
    const nextContext = button(pagedContext, 'Next unchanged lines'); check(nextContext && !nextContext.disabled, 'Long unchanged context has no bounded paging');
    nextContext.click();
    check(paged.element.querySelectorAll('.cfs-diff-row').length <= 121 && pagedContext.textContent.includes('Context 120') &&
      ![...pagedContext.querySelectorAll('.cfs-diff-text')].some(item => item.textContent === 'Context 0'), 'Unchanged-context paging appended unbounded rows');
    host.replaceChildren();
    for (const [before, after] of [['<script>\n' + 'a'.repeat(250000), '<img>\n' + 'b'.repeat(250000)],
      [Array.from({ length: 1000 }, (_, index) => 'old' + index).join('\n'), Array.from({ length: 1000 }, (_, index) => 'new' + index).join('\n')]]) {
      const large = lib.renderTextDiff(host, before, after, t);
      check(large.model.limited && large.element.classList.contains('cfs-diff-limited') && large.element.textContent.length < 27000 &&
        large.element.querySelectorAll('.cfs-diff-preview').length === 2 && !large.element.querySelector('script,img'), 'Large comparison was unbounded or unsafe');
      check(button(large.element, 'Next difference').disabled, 'Limited comparison offered misleading region navigation');
      host.replaceChildren();
    }
    const file={name:'old.gif',path:'Docs/old.gif',extension:'gif',stat:{size:34}};
    let reads=0;
    const imagePlugin={data:{settings:{source:'Docs'}},app:{
      metadataCache:{getFirstLinkpathDest:name=>name==='old.gif'?file:null},
      vault:{getFileByPath:path=>path===file.path?file:null,readBinary:async()=>{
        reads++;
        return Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='),c=>c.charCodeAt(0)).buffer;
      }}}};
    const doc={plugin:imagePlugin,path:'Docs/Images.md'};
    const imageDiff=lib.renderTextDiff(host,'![A](old.gif)','![A](https://example.invalid/new.gif)',t,{document:doc}).element;
    const localImage=imageDiff.querySelector('.cfs-diff-image');
    check(localImage && !imageDiff.querySelector('img') && !reads,'Image preview fetched eagerly or missing');
    localImage.open=true;
    for(let i=0;i<50 && !localImage.querySelector('img');i++)await new Promise(done=>setTimeout(done,10));
    check(reads===1 && localImage.querySelector('img')?.src.startsWith('blob:'),'Image preview used a network URL or repeated a read');
    button(imageDiff,'Compare source').click();
    check(!imageDiff.querySelector('img') && reads===1 && imageDiff.textContent.includes('example.invalid'),'Image source view was not inert');
    const table='| A | B |\n| --- | --- |\n';
    const tableDiff=lib.renderTextDiff(host,table+'| same | 1 |',table+'| same | 2 |',t,{document:doc}).element;
    check(tableDiff.querySelectorAll('td').length===4 && tableDiff.querySelectorAll('td.cfs-diff-added').length===1,'Table cell highlighting is incorrect');
    check(tableDiff.querySelector('thead')?.textContent.includes('B'),'Unchanged table headers are missing');
    const spacing=lib.renderTextDiff(host,'two  spaces','two\tspaces',t,{document:doc}).element;
    check(spacing.querySelector('.cfs-diff-cell-left').textContent.includes('··') &&
      spacing.querySelector('.cfs-diff-cell-right').textContent.includes('⇥'),'Whitespace differences are invisible');
    button(spacing,'Compare source').click();
    check(spacing.querySelector('.cfs-diff-cell-right .cfs-diff-text').textContent==='two\tspaces','Whitespace source changed');
    const narrow=lib.renderTextDiff(host,'Old','New',t,{rightLabel:'Local backup'}).element;
    check(narrow.querySelector('.cfs-diff-cell-right')?.dataset.side===t('Local backup'),'Comparison used the wrong right-hand label');
    const emphasis=lib.renderTextDiff(host,'**Name**','__Name__',t,{document:doc}).element;
    check(emphasis.querySelector('.cfs-folded-diff') && !emphasis.querySelector('.cfs-diff-region'),'Format-only change not folded');
    button(emphasis,'Compare source').click();
    check(emphasis.querySelector('.cfs-diff-region') && emphasis.textContent.includes('**Name**'),'Raw markup unavailable');
  } finally { host.remove(); }

  let operations = 0, accepted = false;
  const review = { path: 'Docs/Comparison-' + plugin.language + '.md', original: left, local: left, remote: right,
    base: common.join('\n'), baseVersion: 1, version: 2, id: '951' };
  const uiPlugin = Object.create(plugin);
  uiPlugin.app = plugin.app;
  uiPlugin.confirm = async () => accepted;
  uiPlugin.operation = async () => { operations++; return { path: review.path, afterHash: 'synthetic', backup: 'synthetic' }; };
  const panel = new lib.ConflictModal(uiPlugin, review); panel.open();
  check(panel.text === left, 'Opening comparison changed the exact local draft');
  const baseline = panel.contentEl.querySelector('.cfs-conflict-baseline');
  check(baseline && !baseline.open && !baseline.querySelector('pre'), 'Previous baseline was not collapsed and lazy');
  baseline.open = true; baseline.dispatchEvent(new Event('toggle'));
  check(baseline.querySelector('pre')?.textContent === review.base, 'Collapsed baseline cannot be opened');
  button(panel.contentEl, 'Use Confluence text').click();
  check(panel.text === right && operations === 0, 'Choosing Confluence text changed line endings or saved implicitly');
  button(panel.contentEl, 'Next difference').click();
  check(panel.text === right, 'Difference navigation changed the chosen draft');
  const manual = '# Manual draft\n\nKeep <b>literal text</b> 👩‍💻 and café.  \n\n';
  let editor = panel.contentEl.querySelector('textarea'); editor.value = manual; editor.dispatchEvent(new Event('input', { bubbles: true }));
  panel.contentEl.querySelector('.cfs-diff-context button').click(); button(panel.contentEl, 'Previous difference').click();
  check(panel.text === manual && editor.value === manual && operations === 0, 'Folding or navigation replaced the manual draft');
  panel.render(); editor = panel.contentEl.querySelector('textarea');
  check(panel.text === manual && editor.value === manual && !editor.disabled, 'Modal redraw lost the exact manual draft');
  button(panel.contentEl, 'Use local text').click();
  check(panel.text === left && operations === 0, 'Choosing PC text normalized it or saved implicitly');
  await options.onLoaded?.(panel.contentEl);
  await panel.apply();
  check(operations === 0 && panel.opened && panel.text === left, 'Declining local save changed the draft or invoked a write');
  accepted = true; await panel.apply();
  check(operations === 1 && !panel.opened && panel.text === left, 'Explicit local-save action did not invoke exactly one operation');
  return { sideBySide: true, safeText: true, wordChanges: true, contextFolding: true, boundedContextPaging: true,
    changedRegionNavigation: true, boundedLargeFallback: true, exactDraft: true, noImplicitSave: true };
};
