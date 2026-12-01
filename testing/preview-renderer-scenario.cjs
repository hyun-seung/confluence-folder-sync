module.exports = async function runPreviewRendererScenario(lib, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const t = options.t ?? ((message, values = {}) => message.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? '{' + key + '}')));
  const host = document.createElement('section'); document.body.append(host);
  host.style.cssText = 'width:min(900px,95vw);height:600px;';
  const urlAPI = document.defaultView.URL, createURL = urlAPI.createObjectURL, revokeURL = urlAPI.revokeObjectURL;
  const created = [], revoked = [];
  urlAPI.createObjectURL = function (...args) { const value = createURL.apply(this, args); created.push(value); return value; };
  urlAPI.revokeObjectURL = function (value) { revoked.push(value); return revokeURL.call(this, value); };
  const mounts = [];
  const mount = (snapshot, settings = {}) => { const value = lib.mountPublicationPreview(host, snapshot, {t, ...settings}); mounts.push(value); return value; };
  try {
    const canvas = document.createElement('canvas'); canvas.width = 48; canvas.height = 24;
    const context = canvas.getContext('2d'); context.fillStyle = '#38785b'; context.fillRect(0, 0, 48, 24);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const data = await blob.arrayBuffer();
    const literal = '<!DOCTYPE html>\n<!ENTITY example>\n<script>literal()</script> &middot;';
    const code = '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">mermaid</ac:parameter><ac:plain-text-body><![CDATA[' + literal + ']]></ac:plain-text-body></ac:structured-macro>';
    const image = '<ac:image ac:alt="Synthetic local diagram"><ri:attachment ri:filename="diagram.png" /></ac:image>';
    const storage = '<h1>Publication preview</h1><p>&middot; &amp;middot; <strong>Strong</strong> and <code>inline code</code></p>' +
      '<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>Local</td><td>Ready</td></tr></tbody></table>' +
      '<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">Read-only callout</ac:parameter><ac:rich-text-body><p>Converted content remains local.</p></ac:rich-text-body></ac:structured-macro>' + image +
      '<ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Mermaid source</ac:parameter><ac:rich-text-body>' + code + '</ac:rich-text-body></ac:structured-macro>' +
      '<a href="https://example.invalid/should-not-load" onclick="window.__cfsPreviewUnsafe=1" style="background:url(https://example.invalid/css)">Inert external link</a>' +
      '<ac:link><ri:attachment ri:filename="manual.pdf" /><ac:link-body>Manual</ac:link-body></ac:link>' +
      '<img src="https://example.invalid/image" onerror="window.__cfsPreviewUnsafe=1" />' +
      '<ac:image><ri:url ri:value="https://example.invalid/remote-image" /></ac:image>' +
      '<script>window.__cfsPreviewUnsafe=1</script><style>@import url(https://example.invalid/style);</style>' +
      '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__cfsPreviewUnsafe=1"><image href="https://example.invalid/svg" /></svg>' +
      '<iframe src="https://example.invalid/frame" /><object data="https://example.invalid/object" /><form action="https://example.invalid/form"><input value="private" /></form>' +
      '<ac:structured-macro ac:name="html"><ac:plain-text-body><![CDATA[<script>literal untrusted macro</script>]]></ac:plain-text-body></ac:structured-macro>';
    let escaped = 0;
    const view = mount({storage, assets:[{name:'diagram.png',data}]}, {onEscape:()=>{escaped++;}});
    view.element.style.cssText = 'width:100%;height:100%;border:0;';
    await view.ready;
    const frame = view.element, doc = frame.contentDocument;
    check(frame.getAttribute('sandbox') === 'allow-same-origin' && !frame.srcdoc.includes('example.invalid'), 'Frame sandbox or static source boundary failed');
    check(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes("connect-src 'none'"), 'Frame CSP missing');
    check(doc.body.querySelectorAll('table').length === 1 && doc.body.querySelectorAll('details').length === 1 && doc.body.querySelector('.cfs-preview-callout'), 'Converted tables, callouts or expand controls missing');
    check(doc.querySelector('pre code').textContent === literal && doc.body.textContent.includes('· &middot;'), 'Literal CDATA or once-decoded entity changed');
    check(!doc.body.querySelector('script,style,iframe,object,form,input,svg,link,meta,base'), 'Unsafe document element entered the isolated body');
    for (const element of doc.body.querySelectorAll('*')) for (const attr of element.attributes) {
      check(!/^on/i.test(attr.name) && attr.name !== 'style' && attr.name !== 'href', 'Unsafe attribute copied into preview');
      if (attr.name === 'src') check(element.localName === 'img' && attr.value.startsWith('blob:'), 'Preview retained a network image URL');
    }
    const link = doc.querySelector('a'); check(link && !link.hasAttribute('href') && link.getAttribute('aria-disabled') === 'true', 'Link remains navigable');
    const url = frame.contentWindow.location.href; link.click(); check(frame.contentWindow.location.href === url, 'Inert link navigated');
    doc.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true,cancelable:true})); check(escaped === 1, 'Iframe Escape did not reach its owner');
    check(view.summary.images === 1 && view.summary.omittedImages === 2 && view.summary.attachments === 1 && view.summary.unsupported >= 5 && view.summary.limited, 'Renderer summary is incomplete: ' + JSON.stringify(view.summary));
    const resources = frame.contentWindow.performance.getEntriesByType('resource');
    check(resources.every(item => item.name.startsWith('blob:') || item.name === 'about:srcdoc'), 'Preview attempted external resource loading');
    await options.onLoaded?.(host, view);
    view.dispose(); check(!frame.isConnected && created.every(item => revoked.includes(item)), 'Dispose leaked an iframe or blob URL');

    // Empty, malformed and excessive documents remain explicit and read-only.
    const empty = mount({storage:'',assets:[]}); await empty.ready; check(!empty.element.contentDocument.getElementById('cfs-preview-root').textContent, 'Empty preview fabricated content'); empty.dispose();
    for (const unsafe of ['<!DOCTYPE root SYSTEM "https://example.invalid/xxe">', '<!ENTITY x SYSTEM "file:///private">', '<p>Unclosed', '<p>'.repeat(41) + 'deep' + '</p>'.repeat(41), '<br />'.repeat(10001), 'x'.repeat(400001)]) {
      let rejected = false; try { const pending = mount({storage:unsafe,assets:[]}); await pending.ready; pending.dispose(); } catch { rejected = true; }
      check(rejected, 'Unsafe, malformed or oversized storage was accepted');
    }
    const controller = new AbortController(); const interrupted = mount({storage:image,assets:[{name:'diagram.png',data}]}, {signal:controller.signal});
    interrupted.element.addEventListener('load',()=>controller.abort(),{once:true});
    let aborted = false; try { await interrupted.ready; } catch (error) { aborted = error.name === 'AbortError'; }
    check(aborted && !interrupted.element.isConnected && created.every(item => revoked.includes(item)), 'Abort did not settle readiness and revoke pending image URLs');
    const closed = mount({storage:image,assets:[{name:'diagram.png',data}]}); await closed.ready; closed.element.remove();
    await new Promise(resolve=>setTimeout(resolve,0)); check(created.every(item=>revoked.includes(item)), 'Removing the iframe leaked its local images');

    const many = mount({storage:image.repeat(45),assets:[{name:'diagram.png',data}]}); await many.ready;
    check(many.summary.images === 40 && many.summary.omittedImages === 5 && many.summary.limited, 'Image-count bound was not enforced'); many.dispose();
    const bytes = new Uint8Array(6*1024*1024); bytes.set(new Uint8Array(data));
    const quotaStorage = ['a.png','b.png','c.png'].map(name=>'<ac:image><ri:attachment ri:filename="'+name+'" /></ac:image>').join('');
    const beforeURLs = created.length;
    const quota = mount({storage:quotaStorage,assets:['a.png','b.png','c.png'].map(name=>({name,data:bytes}))}); await quota.ready;
    check(created.length-beforeURLs === 2 && quota.summary.omittedImages >= 1 && quota.summary.limited, 'Total local image bytes were not bounded'); quota.dispose();
    check(created.every(item=>revoked.includes(item)), 'Final image previews leaked URLs');
    return {isolatedFrame:true,allowlistedDOM:true,literalCode:true,decodedOnce:true,inertLinks:true,noExternalResources:true,
      rasterImage:true,imageBounds:true,documentBounds:true,abortSettlesReady:true,urlCleanup:true};
  } finally {
    for (const value of mounts) value.dispose(); host.remove();
    urlAPI.createObjectURL = createURL; urlAPI.revokeObjectURL = revokeURL;
  }
};
