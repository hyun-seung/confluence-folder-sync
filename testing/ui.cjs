const { readFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { findBrowser } = require("./browser.cjs");
const root = join(__dirname, "..");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const timings = require("./scenario-timing.cjs").scenarioTiming();
(async () => {
  const browser = await puppeteer.launch({
    executablePath: findBrowser(), pipe: true, headless: true,
    args: ["--disable-background-networking", "--disable-quic", "--disable-sync", "--no-first-run",
      "--proxy-server=127.0.0.1:1", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  try {
    console.log("Browser: " + await browser.version());
    const page = await browser.newPage();
    await page.exposeFunction("__cfsScenarioStage", name => timings.stage(name));
    await page.emulateMediaFeatures([{name:"prefers-color-scheme",value:"light"}]);
    const errors = [];
    const externalRequests = [];
    page.on("pageerror", error => errors.push(String(error)));
    await page.setRequestInterception(true);
    page.on("request", request => {
      if(request.url()==="http://localhost/synthetic") return request.respond({status:200,contentType:"text/html",body:'<html><head><link rel="icon" href="data:,"></head><body></body></html>'});
      if(!/^(blob:|data:|about:)/.test(request.url())) externalRequests.push(request.url());
      return request.abort();
    });
    await page.goto("http://localhost/synthetic");
    await page.addStyleTag({ content: readFileSync(join(root, "styles.css"), "utf8") });
    const bundle = readFileSync(join(root, "main.js"), "utf8");
    const reviewDiagnosticsScenario = readFileSync(join(__dirname, "review-diagnostics-scenario.cjs"), "utf8");
    const fixtures = readFileSync(join(__dirname, "fixtures.cjs"), "utf8");
    const onboardingScenario = readFileSync(join(__dirname, "onboarding-scenario.cjs"), "utf8");
    const roundtripScenario = readFileSync(join(__dirname, "roundtrip-scenario.cjs"), "utf8");
    const folderNameAlignmentScenario = readFileSync(join(__dirname, "folder-name-alignment-scenario.cjs"), "utf8");
    const freshFolderScenario = readFileSync(join(__dirname, "fresh-folder-scenario.cjs"), "utf8");
    const localPathsScenario = readFileSync(join(__dirname, "local-paths-scenario.cjs"), "utf8");
    const reconnectHierarchyScenario = readFileSync(join(__dirname, "reconnect-hierarchy-scenario.cjs"), "utf8");
    const structureScenario = readFileSync(join(__dirname, "structure-scenario.cjs"), "utf8");
    const pageOrderScenario = readFileSync(join(__dirname, "page-order-scenario.cjs"), "utf8");
    const syncRecoveryScenario = readFileSync(join(__dirname, "sync-recovery-scenario.cjs"), "utf8");
    const remoteItemsScenario = readFileSync(join(__dirname, "remote-items-scenario.cjs"), "utf8");
    const authoritativeScenario = readFileSync(join(__dirname, "authoritative-scenario.cjs"), "utf8");
    const accessScenario = readFileSync(join(__dirname, "access-scenario.cjs"), "utf8");
    const exclusionsScenario = readFileSync(join(__dirname, "exclusions-scenario.cjs"), "utf8");
    const previewScenario = readFileSync(join(__dirname, "preview-scenario.cjs"), "utf8");
    const rendererScenario = readFileSync(join(__dirname, "preview-renderer-scenario.cjs"), "utf8");
    const missingScenario = readFileSync(join(__dirname, "missing-local-scenario.cjs"), "utf8");
    const preferenceScenario = readFileSync(join(__dirname, "mermaid-preferences-scenario.cjs"), "utf8");
    const mergeScenario = readFileSync(join(__dirname, "merge-scenario.cjs"), "utf8");
    const diffScenario = readFileSync(join(__dirname, "diff-scenario.cjs"), "utf8");
    const changesScenario = readFileSync(join(__dirname, "changes-scenario.cjs"), "utf8");
    const manualUploadScenario = readFileSync(join(__dirname, "manual-upload-scenario.cjs"), "utf8");
    const workspaceScenario = readFileSync(join(__dirname, "workspace-scenario.cjs"), "utf8");
    const folderPickerScenario = readFileSync(join(__dirname, "folder-picker-scenario.cjs"), "utf8");
    const textOnlyScenario = readFileSync(join(__dirname, "text-only-scenario.cjs"), "utf8");
    const connectionsScenario = readFileSync(join(__dirname, "connections-scenario.cjs"), "utf8");
    await page.exposeFunction("__cfsKeyboardToggle", async () => { await page.focus('[data-cfs-keyboard-toggle="true"]'); await page.keyboard.press("Space"); });
    await page.exposeFunction("__cfsCaptureConversion", async (language,width,media=false) => {
      if (!process.env.CFS_UI_CAPTURE) return;
      mkdirSync(process.env.CFS_UI_CAPTURE,{recursive:true});
      await page.evaluate(() => {
        const modal=document.querySelector('.cfs-publication-preview')?.closest('.modal');
        if(!modal) throw new Error('Preview capture owner missing');
        modal.setAttribute('data-cfs-preview-capture','true');
        const style=document.createElement('style');style.id='cfs-capture-style';
        style.textContent='body{margin:0;background:#f3f4f5;font:14px system-ui;color:#20242b}body> :not([data-cfs-preview-capture]):not(#cfs-capture-style){display:none!important}[data-cfs-preview-capture]{box-sizing:border-box;margin:20px auto;padding:18px;background:white;border:1px solid #d5d8de;border-radius:8px;width:min(940px,94vw)}.setting-item{display:flex;gap:8px;align-items:center;justify-content:flex-end}.cfs-field-hint{font-size:13px;color:#65707c}button{padding:6px 12px}';
        document.head.append(style);
      });
      await page.screenshot({path:join(process.env.CFS_UI_CAPTURE,'conversion'+(media?'-media':'')+'-'+language+'-'+width+'.png'),fullPage:true});
      await page.evaluate(()=>{document.getElementById('cfs-capture-style')?.remove();document.querySelector('[data-cfs-preview-capture]')?.removeAttribute('data-cfs-preview-capture');});
    });
    await page.exposeFunction("__cfsCaptureExclusions", async(language,width)=>{
      if(!process.env.CFS_UI_CAPTURE)return;
      mkdirSync(process.env.CFS_UI_CAPTURE,{recursive:true});
      await page.evaluate(()=>{
        const modal=document.querySelector('.cfs-exclusions')?.closest('.modal');if(!modal)throw new Error('Exclusion capture owner missing');
        modal.setAttribute('data-cfs-exclusion-capture','true');
        const style=document.createElement('style');style.id='cfs-exclusion-capture-style';
        style.textContent='body{margin:0;background:#f3f4f5;font:14px system-ui;color:#20242b}body> :not([data-cfs-exclusion-capture]){display:none!important}[data-cfs-exclusion-capture]{box-sizing:border-box;margin:20px auto;padding:18px;background:white;border:1px solid #d5d8de;border-radius:8px;width:min(820px,94vw)}.setting-item{display:flex;gap:8px;align-items:center;justify-content:space-between}.cfs-field-hint{font-size:13px;color:#65707c}button,input,select{font:inherit;padding:6px 9px}h3{font-size:15px}input,select{box-sizing:border-box}';
        document.head.append(style);
      });
      await page.screenshot({path:join(process.env.CFS_UI_CAPTURE,'exclusions-'+language+'-'+width+'.png'),fullPage:true});
      await page.evaluate(()=>{document.getElementById('cfs-exclusion-capture-style')?.remove();document.querySelector('[data-cfs-exclusion-capture]')?.removeAttribute('data-cfs-exclusion-capture');});
    });
    await page.exposeFunction("__cfsCaptureAdvanced",async(kind,language,width)=>{
      if(!process.env.CFS_UI_CAPTURE)return;
      mkdirSync(process.env.CFS_UI_CAPTURE,{recursive:true});
      await page.evaluate(kind=>{
        const selector=kind==='reload-repair'?'.cfs-link-repair':kind==='reload-connections'?'.cfs-dashboard':kind==='reload-review'?'.cfs-reload':kind==='reload-folders'||kind==='reload-duplicate'?'.cfs-authoritative':kind.startsWith('structure')?'.cfs-structure':kind.startsWith('authoritative')?'.cfs-authoritative':'.cfs-access';
        const modal=document.querySelector(selector)?.closest('.modal');
        if(!modal)throw new Error('Advanced capture owner missing');modal.setAttribute('data-cfs-advanced-capture','true');modal.querySelector('.cfs-advanced-body')?.scrollTo(0,0);
        // The minimal Setting shim flattens controls. Reproduce Obsidian's real
        // info/control groups for the new connection strip so production wrap CSS runs.
        if(kind==='reload-connections')for(const row of modal.querySelectorAll('.cfs-dashboard > .setting-item')){
          if(!row.querySelector('select')||row.querySelector('.setting-item-control'))continue;
          const info=document.createElement('div'),control=document.createElement('div');info.className='setting-item-info';control.className='setting-item-control';
          for(const child of [...row.children])(child.tagName==='SPAN'?info:control).append(child);
          row.append(info,control);row.setAttribute('data-cfs-native-setting-capture','true');
        }
        const style=document.createElement('style');style.id='cfs-advanced-capture-style';style.textContent=':root{--text-muted:#626a75;--background-modifier-border:#d5d8de;--font-ui-small:13px;--font-ui-smaller:12px;--font-monospace:monospace}body{margin:0;background:#f3f4f5;font:14px system-ui;color:#20242b}body> :not([data-cfs-advanced-capture]){display:none!important}[data-cfs-advanced-capture]{box-sizing:border-box;margin:20px auto;padding:20px;background:white;border:1px solid #d5d8de;border-radius:8px;width:min(760px,94vw)}.setting-item{display:flex;gap:8px;align-items:center;justify-content:space-between}.setting-item>span:first-child{flex:1;min-width:0;overflow-wrap:anywhere}.setting-item>span:nth-child(2){flex:1;min-width:0;font-size:12px;color:#626a75}.setting-item button{margin:0 3px}button,input,select{font:inherit;padding:6px 9px}h2{font-size:20px}p{line-height:1.5}button{white-space:normal}';document.head.append(style);
        if(kind==='reload-connections')document.getElementById('cfs-advanced-capture-style').textContent+='.setting-item-info{flex:1;min-width:0}.setting-item-info>span{display:block;overflow-wrap:anywhere}.setting-item-info>span:nth-child(2){font-size:12px;color:#626a75}.setting-item-control{display:flex;flex:1;min-width:0;gap:6px;justify-content:flex-end}.setting-item-control select{max-width:100%;min-width:0}';
      },kind);
      await page.screenshot({path:join(process.env.CFS_UI_CAPTURE,kind+'-'+language+'-'+width+'.png'),fullPage:true});
      const geometry=await page.evaluate(kind=>{const owner=document.querySelector('[data-cfs-advanced-capture]'),body=owner.querySelector('.cfs-advanced-body'),footer=owner.querySelector('.cfs-advanced-footer');let actions=footer;if(body){if(!footer)throw new Error('Advanced footer missing');body.scrollTop=body.scrollHeight;}else{if(kind!=='reload-connections'&&kind!=='reload-review')throw new Error('Advanced body missing');const content=owner.querySelector(kind==='reload-connections'?'.cfs-dashboard':'.cfs-reload');actions=[...content.children].filter(el=>el.classList.contains('setting-item')).at(-1);if(!actions||!actions.querySelector('button'))throw new Error('Reload actions missing');actions.scrollIntoView({block:'nearest'});}const r=actions.getBoundingClientRect();return{horizontal:owner.scrollWidth<=owner.clientWidth+1,footer:r.top>=0&&r.bottom<=innerHeight};},kind);
      assert.deepEqual(geometry,{horizontal:true,footer:true});
      await page.evaluate(()=>{for(const row of document.querySelectorAll('[data-cfs-native-setting-capture]')){const info=row.querySelector('.setting-item-info'),control=row.querySelector('.setting-item-control');row.replaceChildren(...info.children,...control.children);row.removeAttribute('data-cfs-native-setting-capture');}document.getElementById('cfs-advanced-capture-style')?.remove();document.querySelector('[data-cfs-advanced-capture]')?.removeAttribute('data-cfs-advanced-capture');});
    });
    await page.exposeFunction("__cfsCaptureOnboarding", async(state,language,width) => {
      if (!process.env.CFS_UI_CAPTURE) return;
      mkdirSync(process.env.CFS_UI_CAPTURE,{recursive:true});
      await page.evaluate(() => {
        const owner=document.querySelector('.cfs-onboarding-capture')?.closest('.modal');
        if(!owner)throw new Error('Onboarding capture owner missing');owner.setAttribute('data-cfs-onboarding','true');
        const style=document.createElement('style');style.id='cfs-onboarding-style';
        style.textContent=':root{--text-muted:#626a75;--background-modifier-border:#d5d8de;--font-ui-small:13px}body{margin:0;background:#f3f4f5;font:14px system-ui;color:#20242b}body> :not([data-cfs-onboarding]){display:none!important}[data-cfs-onboarding]{box-sizing:border-box;margin:20px auto;padding:20px;background:white;border:1px solid #d5d8de;border-radius:8px;width:min(760px,94vw)}.setting-item{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid #ddd}.setting-item>span{min-width:0;overflow-wrap:anywhere}.setting-item>span:first-child{flex:1}.setting-item>span:nth-child(2){flex:1;color:#626a75;font-size:13px}button,input,select{font:inherit;padding:6px 12px;border-radius:4px;border:1px solid #aaa}button{white-space:normal}.mod-cta{background:#6c4ce4;color:white}h2{font-size:20px}p{line-height:1.5}.cfs-onboarding-capture .setting-item button{max-width:100%}.cfs-connect-first .setting-item>span{flex-basis:100%}';document.head.append(style);
      });
      const geometry=await page.evaluate(()=>{const owner=document.querySelector('[data-cfs-onboarding]');return {horizontal:owner.scrollWidth<=owner.clientWidth+1, primary:owner.querySelectorAll('.mod-cta:not(:disabled)').length};});
      assert.equal(geometry.horizontal,true,'Onboarding horizontal overflow');
      assert.equal(geometry.primary,1,'Onboarding must have one primary action');
      await page.screenshot({path:join(process.env.CFS_UI_CAPTURE,'onboarding-'+state+'-'+language+'-'+width+'.png'),fullPage:true});
      await page.evaluate(()=>{document.getElementById('cfs-onboarding-style')?.remove();document.querySelector('[data-cfs-onboarding]')?.removeAttribute('data-cfs-onboarding');});
    });
    await page.exposeFunction('__cfsCapturePaths',async(kind,language,width)=>{
      if(!process.env.CFS_UI_CAPTURE)return;
      mkdirSync(process.env.CFS_UI_CAPTURE,{recursive:true});
      const selector=(kind.startsWith('sync-')||kind.startsWith('order-'))?'.cfs-changes':kind==='fresh-rename-review'?'.cfs-changes':kind.startsWith('fresh-picker-')?'.cfs-folder-picker':kind.startsWith('fresh-')?'.cfs-fresh-folder':kind.startsWith('names-')?'.cfs-folder-names':kind==='folders'?'.cfs-changes':'.cfs-local-paths';
      await page.evaluate(selector=>{const c=document.querySelector(selector),m=c.closest('.modal');m.setAttribute('data-path-capture','true');const style=document.createElement('style');style.id='path-style';style.textContent=':root{--text-muted:#626a75;--background-modifier-border:#d5d8de;--font-ui-small:13px;--input-height:32px}body{margin:0;background:#f3f4f5;font:14px system-ui;color:#20242b}body>:not([data-path-capture]){display:none!important}[data-path-capture]{box-sizing:border-box;margin:20px auto;padding:20px;background:white;border:1px solid #d5d8de;border-radius:8px;width:min(760px,94vw)}.setting-item{display:flex;gap:8px;align-items:center;justify-content:space-between}.setting-item>span{min-width:0;overflow-wrap:anywhere}.setting-item>span:first-child{flex:1}.setting-item>span:nth-child(2){flex:1;font-size:12px;color:#626a75}button,input,select{font:inherit;padding:6px 9px;max-width:100%;box-sizing:border-box}button{white-space:normal}h2{font-size:20px}p{line-height:1.5}';document.head.append(style);},selector);
      const geometry=await page.evaluate(selector=>{const c=document.querySelector(selector),m=c.closest('.modal'),f=c.querySelector('.cfs-advanced-footer')??c.querySelector('.cfs-sync-actions')??c.querySelector('button:not([disabled])');const r=f.getBoundingClientRect();return{horizontal:m.scrollWidth<=m.clientWidth+1,footer:r.top>=0&&r.bottom<=innerHeight};},selector);
      if(kind==='fresh-preview'){
        await page.evaluate(()=>document.querySelector('.cfs-fresh-folder .cfs-advanced-footer .mod-cta').setAttribute('data-fresh-primary','true'));
        await page.focus('.cfs-fresh-folder .cfs-advanced-footer button');let reached=false;for(let i=0;i<10;i++){await page.keyboard.press('Tab');reached=await page.evaluate(()=>document.activeElement?.hasAttribute('data-fresh-primary'));if(reached)break;}if(!reached)throw Error('Fresh download footer keyboard unreachable');
      }
      if(kind==='names-review'){
        await page.evaluate(()=>document.querySelector('.cfs-folder-names .cfs-advanced-footer .mod-cta').setAttribute('data-name-primary','true'));
        await page.focus('.cfs-folder-names .cfs-advanced-footer button');let reached=false;for(let i=0;i<8;i++){await page.keyboard.press('Tab');reached=await page.evaluate(()=>document.activeElement?.hasAttribute('data-name-primary'));if(reached)break;}assert.ok(reached,'Name-alignment footer keyboard unreachable');
      }
      if(kind==='move'){
        await page.evaluate(()=>{document.querySelector('.cfs-local-paths .cfs-advanced-footer button:last-child').setAttribute('data-path-apply','true');});
        await page.focus('.cfs-local-paths .cfs-advanced-footer button');let reached=false;for(let i=0;i<8;i++){await page.keyboard.press('Tab');reached=await page.evaluate(()=>document.activeElement?.hasAttribute('data-path-apply'));if(reached)break;}assert.ok(reached,'Path footer keyboard unreachable');
      }
      assert.deepEqual(geometry,{horizontal:true,footer:true},'Path capture '+kind+' '+language+' '+width);
      await page.screenshot({path:join(process.env.CFS_UI_CAPTURE,'paths-'+kind+'-'+language+'-'+width+'.png'),fullPage:true});
      await page.evaluate(()=>{document.getElementById('path-style').remove();document.querySelector('[data-path-capture]').removeAttribute('data-path-capture');});
    });
    await page.exposeFunction("__cfsCaptureRemote", async (language,width) => {
      if (!process.env.CFS_REMOTE_CAPTURE) return;
      mkdirSync(process.env.CFS_REMOTE_CAPTURE,{recursive:true});
      const target = await page.$('[data-remote-capture="true"]');
      await target.screenshot({path:join(process.env.CFS_REMOTE_CAPTURE,'remote-plan-'+language+'-'+width+'.png')});
    });
    for (const width of [1280, 390]) {
    await page.setViewport({ width, height: 900 });
    for (const language of ["en", "ko"]) {
    timings.stage(`ui-${language}-${width}`);
    const result = await page.evaluate(async ({ source, language, fixtures, reviewDiagnosticsScenario, onboardingScenario, roundtripScenario, mergeScenario, diffScenario, connectionsScenario, textOnlyScenario, folderPickerScenario, workspaceScenario, changesScenario, manualUploadScenario, preferenceScenario, missingScenario, previewScenario, rendererScenario, exclusionsScenario, structureScenario, reconnectHierarchyScenario, localPathsScenario, freshFolderScenario, folderNameAlignmentScenario, authoritativeScenario, accessScenario, remoteItemsScenario, syncRecoveryScenario, pageOrderScenario }) => {
      function make(tag, parent, options = {}) {
        const node = document.createElement(tag);
        if (options.text !== undefined) node.textContent = options.text;
        if (options.cls) node.className = options.cls;
        for (const [key, value] of Object.entries(options.attr ?? {})) node.setAttribute(key, value);
        node.addClass = name => node.classList.add(name);
        node.empty = () => node.replaceChildren();
        node.createEl = (child, attributes) => make(child, node, attributes);
        node.createSpan = attributes => make("span", node, attributes);
        node.createDiv = attributes => make("div", node, attributes);
        parent.append(node);
        return node;
      }
      class Modal {
        constructor(app) {
          this.app = app;
          this.modalEl = make("div", document.body, { cls: "modal" });
          this.contentEl = make("div", this.modalEl);
        }
        open() { this.selection = window.getSelection(); this.onOpen(); }
        close() { this.onClose(); this.modalEl.remove(); }
      }
      class Setting {
        constructor(parent) { this.el = make("div", parent, { cls: "setting-item" }); this.settingEl = this.el; }
        setName(name) { make("span", this.el, { text: name }); return this; }
        setDesc(description) { make("span", this.el, { text: description }); return this; }
        addComponent(builder) { builder(this.el); return this; }
        addButton(builder) {
          const el = make("button", this.el);
          const api = {
            buttonEl: el,
            setButtonText(text) { el.textContent = text; return api; },
            setCta() { el.classList.add("mod-cta"); return api; },
            setDisabled(flag) { el.disabled = Boolean(flag); return api; },
            onClick(fn) { el.addEventListener("click", () => { el.pending = Promise.resolve(fn()); }); return api; },
          };
          builder(api);
          return this;
        }
        addDropdown(builder) {
          const el = make("select", this.el);
          const api = {
            selectEl: el,
            setDisabled(flag) { el.disabled = Boolean(flag); return api; },
            addOption(value, label) { el.add(new Option(label, value)); return api; },
            setValue(value) { el.value = value; return api; },
            onChange(fn) { el.addEventListener("change", () => fn(el.value)); return api; },
          };
          builder(api);
          return this;
        }
        addToggle(builder) {
          const el = make("input", this.el);
          el.type = "checkbox";
          const api = { toggleEl: el,
            setValue(value) { el.checked = value; return api; },
            setDisabled(flag) { el.disabled = Boolean(flag); return api; },
            onChange(fn) { el.addEventListener("change", () => fn(el.checked)); return api; },
          };
          builder(api); return this;
        }
        addTextArea(builder) {
          const el = make("textarea", this.el);
          const api = { inputEl: el,
            setValue(value) { el.value = value; return api; },
            setDisabled(flag) { el.disabled = Boolean(flag); return api; },
            onChange(fn) { el.addEventListener("input", () => fn(el.value)); return api; },
          };
          builder(api); return this;
        }
        addText(builder) {
          const el = make("input", this.el);
          const api = { inputEl: el,
            setValue(value) { el.value = value; return api; },
            setPlaceholder(value) { el.placeholder = value; return api; },
            setDisabled(flag) { el.disabled = Boolean(flag); return api; },
            onChange(fn) { el.addEventListener("input", () => fn(el.value)); return api; },
          };
          builder(api);
          return this;
        }
      }
      class SecretComponent {
        constructor(app, parent) {
          this.selectEl = make("select", parent);
          for (const id of app.secretStorage.listSecrets()) this.selectEl.add(new Option(id, id));
        }
        setValue(value) { this.selectEl.value = value; return this; }
        onChange(callback) { this.selectEl.addEventListener("change", () => callback(this.selectEl.value)); return this; }
      }
      const mockObsidian = { Plugin: class {}, PluginSettingTab: class {}, Modal, Setting, SecretComponent, Notice: class {} };
      const fixtureActions={clipboard:{writeText:async()=>{throw Error('Fixture clipboard interceptor required');}},open:()=>{throw Error('Fixture browser interceptor required');}};
      fixtureActions.boundOpen=(...args)=>fixtureActions.open(...args);
      const fixtureNavigator=new Proxy(navigator,{get(target,key){if(key==='clipboard')return fixtureActions.clipboard;const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
      const fixtureWindow=new Proxy(window,{get(target,key){if(key==='open')return fixtureActions.boundOpen;const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
      const lib = new Function("require", "module", "navigator", "window", source + "\nreturn {openOfflineHtml,pageEditCheckText,HtmlLinkModal,prepareHtmlBinding,applyHtmlBinding,FolderRulesModal,teamPlan,TeamPlanModal,TeamSetsModal,TeamUpdatesModal,TeamDiagnosticsModal,MixedResolutionModal,resolutionItems,runTeamPlan,syncReviewCounts,rememberSyncCheck,previousSyncChecks,renderPreviousSyncChecks,renderReviewTimings,syncReviewMode,loadPluginData, applyPageOrderFromModal, prepareSyncPublication, prepareSyncRecovery, applySyncRecovery, resumeSyncRecovery, RemovedRemoteLinksModal, reviewRemovedRemoteLinks, applyRemovedRemoteLinks, reconcileRemovedRemoteLinks, cancelRemovedRemoteLinks, restoreRemovedRemoteLinks, RemoteItemsModal, reviewRemoteItems, prepareRemoteTrash, applyRemoteTrash, reconcileRemoteTrash, finishRemoteTrash, FreshFolderModal, prepareFreshFolder, startFreshFolder, resumeFreshFolder, finishFreshFolder, physicalPathOwners, updateReviewProgress, externalBindings:()=>({clipboard:navigator.clipboard,open:window.open}), FolderNameAlignmentModal, reviewFolderNames, prepareFolderNames, checkFolderNames, finishFolderNames, RootTransferModal, StructureRecoveryModal, prepareRootTransfer, applyRootTransfer, prepareStructureRecovery, applyStructureRecovery, connectionSettings, LocalLinkRepairModal, prepareLocalLinkRepair, applyLocalLinkRepair, ReloadConfluenceModal, publishFolderStructure, prepareConfluenceReload, applyConfluenceReload, connectionReadiness, requireConnectionEntry, openConnectionSetup, StructureModal, structureReview, applyStructure, recoverStructureTrash, rekeySource, recoverAuthoritativePublication, authoritativeReview, publishAuthoritative, recoverAuthoritativeTrash, AuthoritativeModal, AccessModal, accessSession, accessSnapshot, observeAccess, verifyAccess, LocalMermaid, setupTemplate, canonicalSyncExclusions, syncExclusionRules, syncExclusionKey, syncPathFold, isSyncExcluded, exclusionSourceEntries, localSyncExclusionPreview, saveSyncExclusions, SyncExclusionsModal, preparePublicationPreview, openPublicationPreview, mountPublicationPreview, normalizePublicationPreviewStorage, publicationPreviewImage, PublicationPreviewModal, markdownMergeModel, verifiedMergePlan, composeMarkdownMerge, prepareResolutionPublication, textDiffModel, renderTextDiff, SyncChangesModal, prepareSyncChanges, applySyncChanges, prepareLocalReview, mermaidRenderers, markdownLines, toStorage, fromStorage, reviewWorkingFolder, applyWorkingFolder, recoverWorkingImport, WorkingFolderModal, selectionTree, VaultFolderPicker, configuredFolders, downloadSnapshot, remotePages, DEFAULT_SETTINGS, ConnectionsModal, SyncSettings, loadConnections, connectionContext, changeConnection, ConfluenceFolderSync, SetupModal, verifySetup, commitSetup, setupDiagnostics, ApiError, SyncDashboard, incoming, digest, translate, PublicationModal, ConflictModal, ResolutionBatchModal, downloadReport, HistoryModal, prepareConflict, validatedConfig, ConfluenceCloud, Publisher, preparedNotes, publicationReview, publishSelection, MappingModal, publicationTarget };")(
        name => {
          if (name !== "obsidian") throw new Error("Unexpected runtime dependency: " + name);
          return mockObsidian;
        }, { exports: {} }, fixtureNavigator, fixtureWindow);
      lib.fixtureActions=fixtureActions;
      const loadFixtures = () => {
        const module = { exports: {} };
        new Function("require", "module", fixtures)(name => {
          if (name !== "node:assert/strict") throw new Error("Unexpected fixture dependency");
          return { ok: value => { if (!value) throw new Error("Synthetic assertion failed"); }, equal: (a,b) => { if (a !== b) throw new Error("Synthetic values differ"); } };
        }, module);
        return module.exports;
      };
      const files = new Map([["Docs/One.md", "Intro\nold A\nMiddle\nold B\nTail\n"],
        ["Incoming/Imported pages/One -- 201/v2.md", "previous import"]]);
      const folders = new Set(["Docs", "Incoming", "Incoming/Imported pages", "Incoming/Imported pages/One -- 201"]);
      const original = files.get("Docs/One.md");
      const fileObjects = new Map();
      const vault = {
        getAllLoadedFiles: () => [...folders].map(path => ({ path, children: [] })),
        getRoot: () => ({ path: "", children: [...folders].filter(path => !path.includes("/")).map(path => vault.getFolderByPath(path)) }),
        getFolderByPath: path => folders.has(path) ? { path, children: [
          ...[...folders].filter(child => child.slice(0, child.lastIndexOf("/")) === path).map(child => vault.getFolderByPath(child)),
          ...[...files.keys()].filter(child => child.slice(0, child.lastIndexOf("/")) === path).map(child => vault.getFileByPath(child)),
        ] } : null,
        getAbstractFileByPath: path => vault.getFileByPath(path) ?? vault.getFolderByPath(path),
        createFolder: async path => folders.add(path),
        rename: async (entry, destination) => {
          const old = entry.path, inside = path => path === old || path.startsWith(old + "/");
          if (!vault.getAbstractFileByPath(old) || vault.getAbstractFileByPath(destination) || destination.startsWith(old + "/")) throw new Error("Invalid synthetic Vault rename");
          const movedFiles = [...files].filter(([path]) => inside(path)), movedFolders = [...folders].filter(inside);
          for (const [path] of movedFiles) files.delete(path);
          for (const path of movedFolders) folders.delete(path);
          for (const [path, value] of movedFiles) {
            const next = destination + path.slice(old.length), object = fileObjects.get(path);
            files.set(next, value); fileObjects.delete(path);
            if (object) {
              object.path = next; object.name = next.split("/").at(-1); object.basename = object.name.replace(/\.[^.]+$/, ""); object.extension = next.split(".").at(-1);
              fileObjects.set(next, object);
            }
          }
          for (const path of movedFolders) folders.add(destination + path.slice(old.length));
          entry.path = destination;
        },
        delete: async file => {
          for (const path of [...files.keys()]) if (path === file.path || path.startsWith(file.path + "/")) files.delete(path);
          for (const path of [...folders]) if (path === file.path || path.startsWith(file.path + "/")) folders.delete(path);
        },
        getFileByPath: path => {
          if (!files.has(path)) { fileObjects.delete(path); return null; }
          if (!fileObjects.has(path)) fileObjects.set(path, { path, name: path.split("/").at(-1),
            basename: path.split("/").at(-1).replace(/\.[^.]+$/, ""), extension: path.split(".").at(-1),
            stat: { ctime: 1, mtime: 1, size: typeof files.get(path) === "string" ? files.get(path).length : files.get(path).byteLength } });
          return fileObjects.get(path);
        },
        read: async file => files.get(file.path),
        readBinary: async file => files.get(file.path),
        createBinary: async (path, data) => {
          if (files.has(path)) throw new Error("Existing file would be overwritten");
          files.set(path, data); return vault.getFileByPath(path);
        },
        process: async (file, update) => files.set(file.path, update(files.get(file.path))),
        create: async (path, text) => {
          if (files.has(path)) throw new Error("Existing file would be overwritten");
          files.set(path, text);
          return vault.getFileByPath(path);
        },
      };
      vault.adapter = {
        stat: async path => folders.has(path) ? {type:'folder'} : files.has(path) ? {type:'file',mtime:vault.getFileByPath(path).stat.mtime,size:vault.getFileByPath(path).stat.size} : null,
        list: async path => ({folders:[...folders].filter(p=>p!==path&&p.slice(0,p.lastIndexOf('/'))===path),files:[...files.keys()].filter(p=>p.slice(0,p.lastIndexOf('/'))===path)}),
        readBinary: async path => typeof files.get(path)==='string'?new TextEncoder().encode(files.get(path)).buffer:files.get(path),
      };
      const metadataCache = {getFirstLinkpathDest:(target,from)=>{
        const parts=(from.slice(0,from.lastIndexOf('/'))+'/'+target).split('/'),clean=[];
        for(const part of parts) {if(part==='..')clean.pop();else if(part&&part!=='.')clean.push(part);}
        const candidates=[clean.join('/'),target];
        return candidates.flatMap(path=>[vault.getFileByPath(path),vault.getFileByPath(path+'.md')]).find(Boolean)??[...files.keys()].map(path=>vault.getFileByPath(path)).find(file=>file.name===target||file.basename===target||file.path.endsWith('/'+target+'.md'));
      }};
      const root = { id: "100", title: "Test folder" };
      const item = (id, rootId, title, number) =>
        ({ id, title, status: "current", parentId: rootId, type: "page", spaceId: "300", version: { number } });
      const one = item("201", "100", "One", 3);
      const two = item("202", "100", "Two", 1);
      const other = item("203", "909", "Outside", 1);
      const catalog = new Map([[one.id, one], [two.id, two], [other.id, other]]);
      let attachmentVersion = 2;
      const remote = {
        config: { origin: "https://example.atlassian.net", folderId: "100", source: "Docs", inbox: "Incoming", language },
        spaceId: "300",
        catalog: async () => catalog,
        currentPages: async ids => new Map(ids.map(id => [id, catalog.get(id)])),
        pageVersions: async () => [{ number: 2, createdAt: "2025-01-01" }, { number: 1 }],
        pageUrl: id => "https://example.atlassian.net/wiki/pages/viewpage.action?pageId=" + id,
        page: async (id, version) => {
          const page = catalog.get(id);
          const number = version ?? page.version.number;
          const letter = number === 3 ? "new" : "old";
          const body = id === "201" && number >= 2 ?
            "<p>Intro</p><p>" + letter + " A</p><p>Middle</p><p>" + letter + " B</p><p>Tail</p>" :
            "<p>version " + number + "</p><ac:image><ri:attachment ri:filename=\"doc.png\" /></ac:image>";
          return { ...page, version: { number }, body: { storage: { value: body } } };
        },
        attachments: async () => [{ id: "att501", title: "doc.png", fileSize: 2, version: { number: attachmentVersion } }],
        downloadAttachment: async () => new Uint8Array([13, 37]).buffer,
      };
      const profile = { folders: {}, pages: { "file:Docs/One.md": { id: "201", version: 2, parent: "100", title: "One",
        bodyHash: "fixture", sourceHash: await lib.digest(original) } }, imports: {} };
      const opened = [];
      const workspace = { getLeavesOfType: () => [], getLeaf: () => ({ openFile: async file => opened.push(file.path) }) };
      let confirm = false;
      const plugin = { language, t: (message, values) => lib.translate(language, message, values), app: { vault, workspace, metadataCache }, data: { settings: { ...lib.DEFAULT_SETTINGS, ...remote.config, folderUrl: "https://example.atlassian.net/wiki/spaces/DOC/folder/100", email: "fixture@example.com", secretId: "fixture", allowPublish: false }, history: [], backups: [] },
        withConnection: async task => task({ client: remote, folder: root, profile }),
        operation: async (_message, task) => task({ client: remote, folder: root, profile }),
        recordBackup: async receipt => plugin.data.backups.push(receipt),
        confirm: async () => confirm, run: async () => {} };
      plugin.app.secretStorage={getSecret:id=>id==="fixture"?"synthetic-ui-token":null,listSecrets:()=>["fixture"]};
      const diagnosticsModule={exports:{}};new Function("module",reviewDiagnosticsScenario)(diagnosticsModule);
      await window.__cfsScenarioStage("review-diagnostics");
      await diagnosticsModule.exports(lib,plugin,{language});
      const onboardingModule={exports:{}};new Function("module",onboardingScenario)(onboardingModule);
      await window.__cfsScenarioStage?.('onboardingScenario');
      const onboarding=await onboardingModule.exports(lib,plugin,{onState:async(state,modal)=>{
        modal.contentEl.classList.add('cfs-onboarding-capture');
        await window.__cfsCaptureOnboarding(state,language,innerWidth);
        modal.contentEl.classList.remove('cfs-onboarding-capture');
      }});
      if(!Object.values(onboarding).every(Boolean))throw new Error('Onboarding scenario failed');
      const panel = new lib.SyncDashboard(plugin);
      panel.open();
      if (!panel.contentEl.innerText.includes("Docs") || panel.contentEl.querySelector('.cfs-advanced').open) throw new Error("Basic dashboard did not keep the folder visible and advanced tools collapsed");
      window.__cfsDashboardPreview = panel.contentEl.outerHTML;
      panel.advancedOpen = true; panel.render();
      if (!panel.contentEl.innerText.includes("Incoming/Snapshots")) throw new Error("Advanced copy destination is missing");
      const button = label => {
        const el = Array.from(document.querySelectorAll("button")).find(el => el.textContent === plugin.t(label));
        if (!el) throw new Error("Missing button " + label);
        return el;
      };
      const click = async label => { const el = button(label); el.click(); await el.pending; };
      const change = (el, value) => { el.value = value; el.dispatchEvent(new Event("change")); };
      if (panel.contentEl.querySelectorAll('.cfs-advanced').length !== 1) throw new Error("Advanced tools disclosure missing");
      await click("Load pages");
      if (document.body.innerText.includes("Outside")) throw new Error("Outside folder scope");
      const pagePicker = panel.contentEl.querySelector('[aria-label="' + plugin.t("Confluence page") + '"]');
      if (!pagePicker || pagePicker === panel.contentEl.querySelector('[aria-label="' + plugin.t("Active connection") + '"]')) throw new Error("Page picker is missing or aliases the connection selector");
      change(pagePicker, "201");
      await click("Load versions");
      change(document.querySelector('[aria-label="' + plugin.t("Base version") + '"]'), "1");
      await click("Compare");
      const diffVerified = document.querySelector(".cfs-removed").textContent.includes("-version 1") &&
        Array.from(document.querySelectorAll(".cfs-added")).some(line => line.textContent.includes("+new A"));
      await click("Review local application");
      const checkbox = document.querySelector("input[type=checkbox]");
      if (!checkbox || checkbox.disabled) throw new Error("Applicable chunk not found");
      checkbox.click();
      confirm = true;
      await click("Apply selected changes");
      if (files.get("Docs/One.md") !== original.replace("old A", "new A")) throw new Error("Wrong chunks applied");
      const backups = Array.from(files.keys()).filter(path => path.startsWith("Incoming/Backups/"));
      if (backups.length !== 1 || files.get(backups[0]) !== original) throw new Error("Local backup missing");
      confirm = false;
      await click("Download latest copy");
      if (!opened[0].endsWith("/One.md") || !opened[0].startsWith("Incoming/Snapshots/")) {
        throw new Error("Latest copy not opened under snapshots");
      }
      const fresh = new lib.SyncDashboard(plugin);
      fresh.open();
      await click("Download snapshot");
      if (opened.length !== 1 || !document.body.innerText.includes(plugin.t("Snapshot cancelled."))) throw new Error("Cancel failed");
      confirm = true;
      await click("Download snapshot");
      const index = files.get(opened[1]);
      if (!index?.includes("One") || !index.includes("Two") || index.includes("Outside")) {
        throw new Error("Wrong snapshot index");
      }
      const oldAttachments = remote.attachments;
      const oldDownload = remote.downloadAttachment;
      remote.attachments = remote.downloadAttachment = async () => { throw new Error("Blocked on the synthetic internal network"); };
      const textPanel = new lib.SyncDashboard(plugin);
      textPanel.open();
      confirm = false;
      await click("Download text-only snapshot");
      if (opened.length !== 2 || !textPanel.opened) throw new Error("Text-only cancellation failed");
      confirm = true;
      await click("Download text-only snapshot");
      if (opened.length !== 3 || !files.get(opened.at(-1)).includes(plugin.t("{count} text-only copies saved", { count: 2 }))) throw new Error("Text-only button failed with blocked attachments");
      if (!opened.at(-1).startsWith("Incoming/Snapshots/")) throw new Error("Text-only copy used the working folder or a default location");
      opened.pop();
      const singleTextPanel = new lib.SyncDashboard(plugin);
      singleTextPanel.open();
      await singleTextPanel.loadPages();
      singleTextPanel.pageId = "202";
      singleTextPanel.render();
      await click("Download text-only copy");
      if (opened.length !== 3 || !files.get(opened.at(-1)).includes("[doc.png](<" + remote.pageUrl("202") + ">)")) throw new Error("Selected text-only button failed");
      opened.pop();
      remote.attachments = oldAttachments;
      remote.downloadAttachment = oldDownload;
      const textModule = { exports: {} };
      new Function("module", textOnlyScenario)(textModule);
      await window.__cfsScenarioStage?.('textOnlyScenario');
      const textOnlyVerified = await textModule.exports(lib, plugin, remote, profile);
      const workingModule = { exports: {} };
      new Function("module", workspaceScenario)(workingModule);
      await window.__cfsScenarioStage?.('workspaceScenario');
      await workingModule.exports(lib, plugin, {
        onPreview: element => { window.__cfsWorkingPreview = element.outerHTML; },
        onLoaded: element => { window.__cfsIncomingPreview = element.outerHTML; },
      });
      const mergeModule = { exports: {} };
      new Function("module", mergeScenario)(mergeModule);
      const snapshotEditor = element => {
        const copy = element.cloneNode(true);
        for (const [index, editor] of [...element.querySelectorAll('textarea')].entries()) copy.querySelectorAll('textarea')[index].textContent = editor.value;
        return copy.outerHTML;
      };
      await window.__cfsScenarioStage?.('mergeScenario');
      await mergeModule.exports(lib, plugin, { onMerge: element => { window.__cfsMergePreview = snapshotEditor(element); },
        onUpload: element => { window.__cfsMergeUploadPreview = snapshotEditor(element); } });
      const diffModule = { exports: {} };
      new Function("module", diffScenario)(diffModule);
      await window.__cfsScenarioStage?.('diffScenario');
      await diffModule.exports(lib, plugin, { createHost: () => make("div", document.body) });
      const changesModule = { exports: {} };
      new Function("module", changesScenario)(changesModule);
      await window.__cfsScenarioStage?.('changesScenario');
      await changesModule.exports(lib, plugin, { onResolution: element=>{window.__cfsResolutionPreview=snapshotEditor(element);}, onProgress: element => { window.__cfsProgressPreview = element.outerHTML; }, onLoaded: element => { window.__cfsUnifiedPreview = element.outerHTML; } });
      const manualModule={exports:{}};new Function('module',manualUploadScenario)(manualModule);
      await window.__cfsScenarioStage?.('manualUploadScenario');
      await manualModule.exports(lib,plugin);
      const missingModule = { exports: {} };
      new Function("module", missingScenario)(missingModule);
      await window.__cfsScenarioStage?.('missingScenario');
      await missingModule.exports(lib, plugin, { onLoaded: element => {
        const copy = element.cloneNode(true);
        const originals = element.querySelectorAll("input");
        for (const [index, input] of [...copy.querySelectorAll("input")].entries()) {
          input.toggleAttribute("checked", originals[index].checked);
        }
        window.__cfsMissingPreview = copy.outerHTML;
      } });
      const preferenceModule = { exports: {} };
      new Function("module", preferenceScenario)(preferenceModule);
      await window.__cfsScenarioStage?.('preferenceScenario');
      await preferenceModule.exports(lib, plugin, { onControls: element => {
          const copy = element.cloneNode(true);
          const selects = element.querySelectorAll("select");
          for (const [index, select] of [...copy.querySelectorAll("select")].entries()) {
            for (const option of select.options) option.toggleAttribute("selected", option.value === selects[index].value);
          }
          window.__cfsMermaidPreferencePreview = copy.outerHTML;
        } });
      const folderModule = { exports: {} };
      new Function("module", folderPickerScenario)(folderModule);
      await window.__cfsScenarioStage?.('folderPickerScenario');
      await folderModule.exports(lib, plugin, { onPreview: element => { window.__cfsFolderTreePreview = element.outerHTML; } });
      const report = await lib.incoming({ vault }, remote, catalog, profile, async () => {}, true);
      await lib.incoming({ vault }, remote, catalog, profile, async () => {}, true);
      if (!report.summary.includes(language === "ko" ? "가져옴 1개" : "1 imported") || Object.keys(profile.imports).join() !== "202") throw new Error("Import tracking");
      const binary = Array.from(files.entries()).find(([path]) => path.endsWith("/Attachments/501-v2-doc.png"));
      if (!binary || new Uint8Array(binary[1])[1] !== 37) throw new Error("Binary was not saved");
      const imported = files.get(profile.imports["202"].path);
      if (!imported.includes("![doc.png](<Attachments/501-v2-doc.png>)")) throw new Error("Image is not a local embed");
      attachmentVersion++;
      const preview = await lib.incoming({ vault }, remote, catalog, profile, async () => {}, false);
      if (!files.get(preview.file.path).includes(plugin.t("Attachment changed") + " · doc.png · v2 → v3")) {
        throw new Error("Attachment-only change was not reported");
      }

      const assertion = {
        ok: value => { if (!value) throw new Error("Synthetic assertion failed"); },
        equal: (a, b) => { if (a !== b) throw new Error("Synthetic values differ"); },
      };
      const fixture = loadFixtures().selectionFixture(lib);
      fixture.config.language = language;
      const localFiles = fixture.bodies;
      const localVault = fixture.app.vault;
      fixture.app.workspace = { getLeavesOfType: () => [], getLeaf: () => ({ openFile: async () => {} }) };
      localVault.getFileByPath = path => localFiles.has(path) ? { path, extension: "md" } : null;
      localVault.create = async (path, text) => { if (localFiles.has(path)) throw new Error("Would overwrite fixture");
        localFiles.set(path, text); return { path }; };
      localVault.process = async (file, update) => localFiles.set(file.path, update(localFiles.get(file.path)));
      const context = { client: fixture.remote, profile: fixture.profile, save: async () => {} };
      const publisherPlugin = { app: fixture.app, language, data: { settings: fixture.config, history: [], backups: [], profiles: { [JSON.stringify([fixture.config.origin, fixture.config.folderId, fixture.config.source])]: fixture.profile } },
        t: (message, values) => lib.translate(language, message, values),
        preparePublication: fixture.review, confirm: async () => true,
        withConnection: async task => task(context), operation: async (_action, task) => task(context),
        recordBackup: async receipt => publisherPlugin.data.backups.push(receipt),
        exclusive: async task => task(), recordOperation: async (_action, task) => task() };
      const publication = new lib.PublicationModal(publisherPlugin, await fixture.review());
      publication.open();
      window.__cfsPublicationPreview = publication.contentEl.outerHTML;
      const control = (panel, label) => {
        const element = Array.from(panel.contentEl.querySelectorAll("button")).find(node => node.textContent === publisherPlugin.t(label));
        if (!element) throw new Error("Missing new control " + label);
        return element;
      };
      const perform = async (panel, label) => { const element = control(panel, label); element.click(); await element.pending; };
      if (!control(publication, "Publish selected").disabled) throw new Error("Empty selection should be blocked");
      const row = Array.from(publication.contentEl.querySelectorAll(".setting-item")).find(node => node.textContent.includes("Docs/One.md"));
      row.querySelector("input[type=checkbox]").click();
      await perform(publication, "Publish selected");
      if (Object.keys(fixture.profile.pages).join() !== "file:Docs/One.md") throw new Error("Unselected fixture was published");
      if (fixture.profile.folders["dir:Docs/Nested"]) throw new Error("Unselected folder was created");
      publication.close();
      const entry = fixture.profile.pages["file:Docs/One.md"];
      const remotePage = fixture.remote.records.get(entry.id);
      const prior = structuredClone(remotePage);
      remotePage.version.number++;
      remotePage.body.storage.value = "<p>Remote editor change</p>";
      const basePage = fixture.remote.page;
      fixture.remote.page = async (id, version) => version === prior.version.number ? structuredClone(prior) : basePage(id);
      const conflictReview = await lib.prepareConflict(fixture.app, fixture.remote, fixture.profile, remotePage);
      const conflictPanel = new lib.ConflictModal(publisherPlugin, conflictReview);
      conflictPanel.open();
      if (!conflictPanel.modalEl.classList.contains("cfs-conflict-modal")) throw new Error("Conflict modal class missing");
      const expectedWidth = Math.min(1100, window.innerWidth * 0.92);
      if (Math.abs(conflictPanel.modalEl.getBoundingClientRect().width - expectedWidth) > 1) throw new Error("Conflict modal width changed");
      if (!conflictPanel.contentEl.querySelector('.cfs-text-diff') ||
          !conflictPanel.contentEl.querySelector('.cfs-conflict-baseline') ||
          conflictPanel.contentEl.querySelector('.cfs-conflict-baseline').open) throw new Error("Two-way comparison or collapsed prior baseline missing");
      const editor = conflictPanel.contentEl.querySelector("textarea");
      window.__cfsConflictPreview = conflictPanel.contentEl.outerHTML;
      editor.value = "# One\nMerged text\n"; editor.dispatchEvent(new Event("input"));
      const remoteUpdates = fixture.remote.stats.updates;
      await perform(conflictPanel, "Save resolution locally");
      if (conflictPanel.modalEl.classList.contains("cfs-conflict-modal")) throw new Error("Conflict modal class was not removed");
      if (localFiles.get("Docs/One.md") !== "# One\nMerged text\n" || fixture.remote.stats.updates !== remoteUpdates) {
        throw new Error("Conflict resolution did not stay local");
      }
      if (publisherPlugin.data.backups.length !== 1 || !entry.requiresReview) throw new Error("Conflict backup or manual publication guard missing");
      const history = new lib.HistoryModal(publisherPlugin);
      history.open();
      const earlier=publisherPlugin.data.backups.at(-1);
      const recent=Array.from({length:32},(_,i)=>({...earlier,path:'Docs/Recent '+i+'.md'}));
      publisherPlugin.data.backups.push(...recent);
      history.render();
      const search=history.contentEl.querySelector('input[aria-label="'+publisherPlugin.t('Find a backup by path')+'"]');
      if(history.list.querySelectorAll('.setting-item').length!==31)throw Error('First backup page must be bounded');
      search.value='one.md';search.dispatchEvent(new Event('input',{bubbles:true}));
      if(!history.list.textContent.includes(earlier.path)||history.list.textContent.includes('Recent 0.md'))throw Error('Backup search skipped older notes');
      publisherPlugin.data.backups.splice(1);
      localFiles.set(earlier.path,'Newer local edits');
      await perform(history,"Compare backup");
      if(!control(history,"Restore backup").disabled||!history.list.querySelector('.cfs-text-diff'))throw Error('Later edits should allow comparison only');
      localFiles.set(earlier.path,'# One\nMerged text\n');
      await perform(history, "Compare backup");
      if(history.contentEl.querySelector('.cfs-backup-preview .cfs-diff-header:last-child')?.textContent!==publisherPlugin.t('Local backup') ||
        localFiles.get(earlier.path)!=="# One\nMerged text\n" || publisherPlugin.data.backups.length!==1) throw Error('Local backup preview wrote or used the wrong label');
      await perform(history, "Restore backup");
      if (localFiles.get("Docs/One.md") !== "# One" || publisherPlugin.data.backups.length !== 2) throw new Error("Guarded backup restoration failed");
      history.close();
      const scopedHistory=new lib.HistoryModal(publisherPlugin,earlier.path);
      scopedHistory.open();
      if(scopedHistory.list.children.length!==2||scopedHistory.contentEl.querySelector('[aria-label="'+publisherPlugin.t('Find a backup by path')+'"]'))
        throw Error('Note history must show the restored version and the safety copy for this path');
      scopedHistory.close();

      // Mapping actions use a separate synthetic vault and never touch native documents.
      const managed = loadFixtures().selectionFixture(lib);
      await managed.publish(await managed.review(), ["Docs/Two.md"]);
      const managedId = managed.profile.pages["file:Docs/Two.md"].id;
      delete managed.profile.pages["file:Docs/Two.md"];
      const managedData = { settings: { ...managed.config, autoPublish: true },
        profiles: { [lib.publicationTarget(managed.config)]: managed.profile } };
      let acceptManagement = false;
      const managementPlugin = { app: managed.app, language, data: managedData,
        t: publisherPlugin.t, confirm: async () => acceptManagement,
        withConnection: task => task({ client: managed.remote, config: managed.config,
          profile: managedData.profiles[lib.publicationTarget(managed.config)], save: async () => {} }),
        operation: (_name, task) => managementPlugin.withConnection(task) };
      const management = new lib.MappingModal(managementPlugin);
      management.open();
      await perform(management, "Load connections");
      const choose = (name, value) => {
        const select = management.contentEl.querySelector('select[aria-label="' + managementPlugin.t(name) + '"]');
        if (!select) throw new Error("Management select missing: " + name);
        select.value = value; select.dispatchEvent(new Event("change"));
      };
      choose("Local note", "Docs/Two.md");
      choose("Existing Confluence page", managedId);
      await perform(management, "Preview mapping change");
      if (!management.review) throw new Error(management.status);
      const unchangedBodies = JSON.stringify([...managed.bodies]);
      const unchangedStats = JSON.stringify(managed.remote.stats);
      await perform(management, "Apply mapping change");
      if (managedData.mappingBackups) throw new Error("Cancelled mapping change was applied");
      acceptManagement = true;
      await perform(management, "Apply mapping change");
      if (managedData.settings.autoPublish || managedData.mappingBackups.length !== 1 ||
          managedData.profiles[lib.publicationTarget(managed.config)].pages["file:Docs/Two.md"].id !== managedId) {
        throw new Error("Mapping apply guard or backup missing: " + management.status);
      }
      await perform(management, "Load connections");
      const activeProfile = managedData.profiles[lib.publicationTarget(managed.config)];
      activeProfile.pages["file:Docs/One.md"] = { creating: true, ticket: "ui-durable" };
      const recovered = await managed.remote.create("page", "One", "100", "<p>Confluence Folder Sync pending ui-durable</p>");
      await perform(management, "Load connections");
      choose("Management action", "recover");
      choose("Local note", "Docs/One.md");
      await perform(management, "Preview mapping change");
      if (!management.review) throw new Error(management.status);
      await perform(management, "Apply mapping change");
      if (managedData.profiles[lib.publicationTarget(managed.config)].pages["file:Docs/One.md"].id !== recovered.id) {
        throw new Error("Recovery UI failed: " + management.status);
      }
      // Migration requires an established complete baseline, so use the published Two only.
      delete managedData.profiles[lib.publicationTarget(managed.config)].pages["file:Docs/One.md"];
      const previousTarget = lib.publicationTarget(managed.config);
      for (const file of managed.files) {
        const prior = file.path; file.path = prior.replace(/^Docs\//, "Moved/");
        managed.bodies.set(file.path, managed.bodies.get(prior)); managed.bodies.delete(prior);
      }
      managed.config.source = "Moved"; managedData.settings.source = "Moved";
      const migratedTarget = lib.publicationTarget(managed.config);
      managedData.profiles[migratedTarget] = { pages: {}, folders: {}, imports: {} };
      await perform(management, "Load connections");
      choose("Management action", "migrate"); choose("Previous source profile", previousTarget);
      await perform(management, "Preview mapping change");
      if (!management.review) throw new Error(management.status);
      await perform(management, "Apply mapping change");
      if (managedData.profiles[previousTarget].movedTo !== migratedTarget ||
          managedData.profiles[migratedTarget].pages["file:Moved/Two.md"].id !== managedId) {
        throw new Error("Migration UI failed: " + management.status);
      }
      if (managed.remote.stats.updates !== JSON.parse(unchangedStats).updates ||
          JSON.stringify([...managed.bodies].map(([path, text]) => [path.replace(/^Moved\//, "Docs/"), text])) !== unchangedBodies) {
        throw new Error("Management changed a document");
      }
      management.close();

      const setupFixture = loadFixtures().selectionFixture(lib);
      const setupApp = setupFixture.app;
      setupApp.vault.getName = () => "Synthetic vault";
      setupApp.vault.adapter = { getBasePath: () => "D:\\Notes\\Synthetic vault" };
      setupApp.vault.getAllLoadedFiles = () => [{ path: "Docs", children: [] }, { path: "📁 업무/기존 문서", children: [] }, { path: ".private", children: [] }];
      setupApp.vault.getFolderByPath = path => path === "Docs" ? loadFixtures().fixtureFolder("Docs", setupFixture.files) : null;
      setupApp.vault.getAbstractFileByPath = path => setupApp.vault.getFolderByPath(path) ?? setupApp.vault.getFileByPath?.(path);
      setupApp.secretStorage = { getSecret: id => id === "fixture" ? "synthetic-setup-secret" : null, listSecrets: () => ["fixture"] };
      let setupSaves = 0;
      let setupRequests = 0;
      let rejectSetup = false;
      const setupPlugin = { app: setupApp, language, manifest: { version: "0.8.0" },
        data: { settings: { ...setupFixture.config, language, allowPublish: true, autoCheck: true, autoPublish: true }, profiles: { preserved: setupFixture.profile } },
        t: (message, values) => lib.translate(language, message, values),
        persist: async () => { setupSaves++; }, automatic: { configure() {} } };
      setupPlugin.testSetup = (draft, guard) => lib.verifySetup(setupApp, draft, () => ({
        connect: async () => { setupRequests++; if (rejectSetup) throw new lib.ApiError("GET", 403); },
        get: async () => { setupRequests++; return { results: [] }; },
      }), guard);
      setupPlugin.saveSetup = (...args) => lib.commitSetup(setupPlugin, ...args);
      const beforeSetup = JSON.stringify(setupPlugin.data);
      const beforeSetupBodies = JSON.stringify([...setupFixture.bodies]);
      const setupButton = (panel, label) => {
        const el = [...panel.contentEl.querySelectorAll("button")].find(button => button.textContent === setupPlugin.t(label));
        if (!el) throw new Error("Missing setup control: " + label);
        return el;
      };
      const setupClick = async (panel, label) => { const el = setupButton(panel, label); el.click(); await el.pending; };
      const setupField = (panel, label, value) => {
        const row = [...panel.contentEl.querySelectorAll(".setting-item")].find(item => item.querySelector("span")?.textContent === setupPlugin.t(label));
        const input = row?.querySelector("input,textarea");
        if (!input) throw new Error("Missing setup field: " + label);
        input.value = value; input.dispatchEvent(new Event("input"));
      };
      const setupEntry = new lib.SyncDashboard(setupPlugin);
      setupEntry.open();
      await setupClick(setupEntry, "Open setup wizard");
      const openedSetup = document.querySelector(".cfs-setup");
      if (!openedSetup) throw new Error("Dashboard did not open setup wizard");
      [...openedSetup.querySelectorAll("button")].find(button => button.textContent === setupPlugin.t("Cancel")).click();
      const cancelledSetup = new lib.SetupModal(setupPlugin);
      cancelledSetup.open();
      setupField(cancelledSetup, "Confluence folder URL", "https://other.atlassian.net/wiki/spaces/DOC/folder/101");
      await setupClick(cancelledSetup, "Cancel");
      if (JSON.stringify(setupPlugin.data) !== beforeSetup || setupSaves || setupRequests) throw new Error("Cancelled draft changed stored settings or made requests");
      const readability = new lib.SetupModal(setupPlugin);
      readability.open();
      const longUrl = "https://example.atlassian.net/wiki/spaces/DOC/folder/100/" + "VeryLongTitle".repeat(35);
      setupField(readability, "Confluence folder URL", longUrl);
      const readable = readability.contentEl.querySelector("textarea");
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (readable.value !== longUrl || readable.wrap !== "soft" || readable.scrollWidth > readable.clientWidth + 4) throw new Error("Long URL is clipped horizontally");
      window.__cfsReadablePreview = readability.contentEl.outerHTML.replace("</textarea>", longUrl + "</textarea>");
      readability.close();
      const setupPanel = new lib.SetupModal(setupPlugin);
      setupPanel.open();
      await setupClick(setupPanel, "Next");
      if (!setupPanel.contentEl.textContent.includes("confluence-token") || !setupPanel.contentEl.querySelector('a[href="https://id.atlassian.com/manage-profile/security/api-tokens"]')) throw new Error("Token ID/secret help missing");
      const tokenHelp = setupPanel.contentEl.querySelector("details.cfs-help");
      if (!tokenHelp || tokenHelp.open || !setupPanel.contentEl.innerText.includes("confluence-token")) throw new Error("Token examples should remain visible while detailed instructions are collapsed");
      window.__cfsTokenPreview = setupPanel.contentEl.outerHTML;
      setupField(setupPanel, "Atlassian email", "wizard@example.com");
      await setupClick(setupPanel, "Next");
      const sourcePicker = setupPanel.contentEl.querySelector('[aria-label="' + setupPlugin.t("Choose source folder") + '"]');
      if (!sourcePicker || [...sourcePicker.options].some(option => option.value === ".private")) throw new Error("Folder picker missing or includes hidden paths");
      sourcePicker.value = "📁 업무/기존 문서";
      sourcePicker.dispatchEvent(new Event("change"));
      if (setupPanel.draft.source !== "📁 업무/기존 문서" || !setupPanel.contentEl.textContent.includes("D:\\Notes\\Synthetic vault\\📁 업무\\기존 문서")) throw new Error("Existing-folder picker or Windows location preview failed");
      const folderPreview = setupPanel.contentEl.cloneNode(true);
      for (const [index, element] of [...folderPreview.querySelectorAll("input,select")].entries()) {
        const original = setupPanel.contentEl.querySelectorAll("input,select")[index];
        if (element.localName === "input") element.setAttribute("value", original.value);
        else for (const option of element.options) option.toggleAttribute("selected", option.value === original.value);
      }
      window.__cfsFolderPreview = folderPreview.outerHTML;
      setupField(setupPanel, "Source vault folder", "Docs");
      setupField(setupPanel, "Import vault folder", "Docs/Bad inbox");
      await setupClick(setupPanel, "Next");
      if (setupPanel.step !== 2 || setupPanel.issue !== "FOLDERS") throw new Error("Overlapping folders were accepted");
      setupField(setupPanel, "Import vault folder", "New inbox");
      await setupClick(setupPanel, "Next");
      if (!setupButton(setupPanel, "Save connection").disabled) throw new Error("Setup saved without verification");
      await setupClick(setupPanel, "Run read-only check");
      if (!setupPanel.verified?.ok || setupSaves || setupRequests !== 2) throw new Error("Read-only setup verification failed");
      let clipboard = "";
      const diagnosticsWrite=fixtureActions.clipboard.writeText;
      fixtureActions.clipboard.writeText=async value=>{clipboard=value;};
      await setupClick(setupPanel, "Copy diagnostics");
      if (JSON.parse(clipboard).outcome !== "pass") throw new Error("Diagnostic copy failed");
      fixtureActions.clipboard.writeText=diagnosticsWrite;
      for (const privateValue of ["wizard@example.com", "example.atlassian.net", "New inbox", "synthetic-setup-secret", "tokenHash"]) {
        if (clipboard.includes(privateValue)) throw new Error("Diagnostic report contains a private field");
      }
      await setupClick(setupPanel, "Back");
      setupField(setupPanel, "Import vault folder", "Changed inbox");
      if (setupPanel.contentEl.querySelector(".cfs-setup-report")) throw new Error("Edited draft still displays stale diagnostics");
      await setupClick(setupPanel, "Next");
      if (!setupButton(setupPanel, "Save connection").disabled) throw new Error("Edited draft retained old verification");
      await setupClick(setupPanel, "Run read-only check");
      const profilesBeforeSave = JSON.stringify(setupPlugin.data.profiles);
      await setupClick(setupPanel, "Save connection");
      if (!setupPanel.saved || setupSaves !== 1 || setupPlugin.data.settings.inbox !== "Changed inbox" ||
          setupPlugin.data.settings.allowPublish || setupPlugin.data.settings.autoCheck || setupPlugin.data.settings.autoPublish ||
          JSON.stringify(setupPlugin.data.profiles) !== profilesBeforeSave) throw new Error("Setup save lost guards or mappings");
      await setupClick(setupPanel, "Close");
      if (JSON.stringify([...setupFixture.bodies]) !== beforeSetupBodies) throw new Error("Setup changed a document");
      rejectSetup = true;
      const failedSetup = new lib.SetupModal(setupPlugin);
      failedSetup.step = 3;
      failedSetup.open();
      await setupClick(failedSetup, "Run read-only check");
      if (failedSetup.issue !== "FORBIDDEN" || !setupButton(failedSetup, "Save connection").disabled ||
          !failedSetup.contentEl.textContent.includes(setupPlugin.t("Read access was denied."))) throw new Error("Localized setup permission diagnostic failed");
      await setupClick(failedSetup, "Cancel");

      const connectionFixture = loadFixtures().selectionFixture(lib);
      let templateSecretReads=0, templateReadBaseline;
      connectionFixture.app.secretStorage = { listSecrets: () => ["fixture"], getSecret: () => { templateSecretReads++; return "synthetic-ui-token"; } };
      const connectionPlugin = { app: connectionFixture.app, language,
        t: (message, values) => lib.translate(language, message, values),
        data: { ...lib.loadConnections({ settings: { ...connectionFixture.config, language, autoCheck: false, autoPublish: false } }),
          profiles: { preserved: connectionFixture.profile }, history: [], backups: [] },
        saving: Promise.resolve(), connectionEpoch: 1, applyRenames: async () => {}, saveData: async () => {},
        automatic: { clearTimers() {}, configure() {} }, confirm: async () => true };
      connectionPlugin.persist = () => lib.ConfluenceFolderSync.prototype.persist.call(connectionPlugin);
      connectionPlugin.exclusive = task => lib.ConfluenceFolderSync.prototype.exclusive.call(connectionPlugin, task);
      connectionPlugin.configureAutomaticPublication = (...args) => lib.ConfluenceFolderSync.prototype.configureAutomaticPublication.call(connectionPlugin, ...args);
      connectionPlugin.configure = (...args) => lib.ConfluenceFolderSync.prototype.configure.call(connectionPlugin, ...args);
      const connectionModule = { exports: {} };
      new Function("module", connectionsScenario)(connectionModule);
      const originalConnectionDocs = JSON.stringify([...connectionFixture.bodies]);
      await window.__cfsScenarioStage?.('connectionsScenario');
      const connectionsVerified = await connectionModule.exports(lib, connectionPlugin, { download: true,
        onTemplateStart: () => { templateReadBaseline=templateSecretReads; },
        onTemplateEnd: () => { if(templateSecretReads!==templateReadBaseline)throw new Error("Template UI read credentials"); },
        onPreview: element => {
          const copy = element.cloneNode(true);
          const originals = element.querySelectorAll("input,textarea,select");
          for (const [index, input] of [...copy.querySelectorAll("input,textarea,select")].entries()) {
            const original = originals[index];
            if (input.localName === "textarea") input.textContent = original.value;
            else if (input.localName === "select") {
              for (const option of input.options) option.toggleAttribute("selected", option.value === original.value);
            } else { input.setAttribute("value", original.value); input.toggleAttribute("checked", original.checked); }
          }
          window.__cfsConnectionPreview = copy.outerHTML;
        } });
      if (!Object.values(connectionsVerified).every(Boolean) || JSON.stringify([...connectionFixture.bodies]) !== originalConnectionDocs) throw new Error("Connection UI changed notes");

      const previewModule={exports:{}};new Function('module',previewScenario)(previewModule);
      await window.__cfsScenarioStage?.('previewScenario');
      const previewResults=await previewModule.exports(lib,plugin,{onPreview:async()=>await window.__cfsCaptureConversion(language,innerWidth),onMedia:async()=>await window.__cfsCaptureConversion(language,innerWidth,true)});
      if(!Object.values(previewResults).every(Boolean))throw new Error('Preview UI scenario failed');
      const exclusionModule={exports:{}};new Function('module',exclusionsScenario)(exclusionModule);
      await window.__cfsScenarioStage?.('exclusionsScenario');
      const exclusionResults=await exclusionModule.exports(lib,plugin,{onLoaded:async()=>await window.__cfsCaptureExclusions(language,innerWidth)});
      if(!Object.values(exclusionResults).every(Boolean))throw new Error('Exclusion UI scenario failed');
      const rendererModule={exports:{}};new Function('module',rendererScenario)(rendererModule);
      await window.__cfsScenarioStage?.('rendererScenario');
      await rendererModule.exports(lib);

      const roundtripModule={exports:{}};new Function("module",roundtripScenario)(roundtripModule);
      await window.__cfsScenarioStage?.('roundtripScenario');
      const roundtrip=await roundtripModule.exports(lib,plugin);if(!Object.values(roundtrip).every(Boolean))throw Error("Real DOM round trip failed");console.log(JSON.stringify({roundtrip,language}));
      await window.__cfsScenarioStage?.('structureScenario');
      const structureModule={exports:{}};new Function('module',structureScenario)(structureModule);await structureModule.exports(lib,plugin,{onIdle:async()=>await window.__cfsCaptureAdvanced('structure-idle',language,innerWidth),onMoves:async()=>await window.__cfsCaptureAdvanced('structure-moves',language,innerWidth),onApplied:async()=>await window.__cfsCaptureAdvanced('structure-applied',language,innerWidth),onCleanup:async()=>await window.__cfsCaptureAdvanced('structure-cleanup',language,innerWidth)});
      await window.__cfsScenarioStage?.('folderNameAlignmentScenario');
      const namesModule={exports:{}};new Function('module',folderNameAlignmentScenario)(namesModule);const nameChecks=await namesModule.exports(lib,plugin,{width:innerWidth,capture:async kind=>window.__cfsCapturePaths?.('names-'+kind,language,innerWidth)});if(!Object.values(nameChecks).every(Boolean))throw Error('Folder names scenario failed');
      await window.__cfsScenarioStage?.('freshFolderScenario');
      const freshModule={exports:{}};new Function('module',freshFolderScenario)(freshModule);const freshChecks=await freshModule.exports(lib,plugin,{width:innerWidth,capture:async kind=>window.__cfsCapturePaths?.(kind,language,innerWidth)});if(!Object.values(freshChecks).every(Boolean))throw Error('Fresh scenario failed');
      await window.__cfsScenarioStage?.('localPathsScenario');
      const pathsModule={exports:{}};new Function('module',localPathsScenario)(pathsModule);const pathChecks=await pathsModule.exports(lib,plugin,{width:innerWidth,capture:async(kind)=>window.__cfsCapturePaths?.(kind,language,innerWidth)});if(!Object.values(pathChecks).every(Boolean))throw Error('Local path scenario failed');
      await window.__cfsScenarioStage?.('reconnectHierarchyScenario');
      const reloadModule={exports:{}};new Function('module',reconnectHierarchyScenario)(reloadModule);await reloadModule.exports(lib,plugin,{onConnections:async()=>await window.__cfsCaptureAdvanced('reload-connections',language,innerWidth),onReload:async()=>await window.__cfsCaptureAdvanced('reload-review',language,innerWidth),onFolders:async()=>await window.__cfsCaptureAdvanced('reload-folders',language,innerWidth),onRepair:async()=>await window.__cfsCaptureAdvanced('reload-repair',language,innerWidth),onDuplicate:async()=>await window.__cfsCaptureAdvanced('reload-duplicate',language,innerWidth)});
      await window.__cfsScenarioStage?.('pageOrderScenario');
      const pageOrderModule={exports:{}};new Function('module',pageOrderScenario)(pageOrderModule);await pageOrderModule.exports(lib,plugin,{capture:async(kind)=>window.__cfsCapturePaths?.('order-'+kind,language,innerWidth)});
      await window.__cfsScenarioStage?.('syncRecoveryScenario');
      const syncRecoveryModule={exports:{}};new Function('module',syncRecoveryScenario)(syncRecoveryModule);await syncRecoveryModule.exports(lib,plugin,{capture:async(kind)=>window.__cfsCapturePaths?.('sync-'+kind,language,innerWidth)});
      const remoteItemsModule={exports:{}};new Function('module',remoteItemsScenario)(remoteItemsModule);
      await window.__cfsScenarioStage?.('remoteItemsScenario');
      await remoteItemsModule.exports(lib,plugin,{capture:async(language,width)=>window.__cfsCaptureRemote(language,width)});
      const authorityModule={exports:{}};new Function('module',authoritativeScenario)(authorityModule);
      await window.__cfsScenarioStage?.('authoritativeScenario');
      await authorityModule.exports(lib,plugin,{onLoaded:async()=>await window.__cfsCaptureAdvanced('authoritative',language,innerWidth),onRecovery:async()=>await window.__cfsCaptureAdvanced('authoritative-recovery',language,innerWidth),onForce:async()=>await window.__cfsCaptureAdvanced('authoritative-force',language,innerWidth)});
      const accessModule={exports:{}};new Function('module',accessScenario)(accessModule);
      await window.__cfsScenarioStage?.('accessScenario');
      await accessModule.exports(lib,plugin,{onNormal:async()=>await window.__cfsCaptureAdvanced('access',language,innerWidth),onDenied:async()=>await window.__cfsCaptureAdvanced('access-denied',language,innerWidth)});

      // A's pending consent must not authorize B after the Settings tab re-renders.
      const originalConnectionId = connectionPlugin.data.activeConnectionId;
      connectionPlugin.data.settings.allowPublish = true;
      connectionPlugin.data.settings.autoCheck = true;
      await connectionPlugin.persist();
      const settingsPanel = new lib.SyncSettings(connectionPlugin);
      settingsPanel.containerEl = make("div", document.body);
      settingsPanel.display();
      window.__cfsSettingsPreview = settingsPanel.containerEl.outerHTML;
      connectionPlugin.running = true;
      const originalEmail = connectionPlugin.data.settings.email;
      const emailRow = () => [...settingsPanel.containerEl.querySelectorAll('.setting-item')].find(row => row.textContent.startsWith(connectionPlugin.t("Atlassian email")));
      const blockedEmail = emailRow().querySelector('textarea');
      blockedEmail.value = "blocked@example.com";
      blockedEmail.dispatchEvent(new Event('input'));
      await new Promise(resolve => setTimeout(resolve, 20));
      if (connectionPlugin.data.settings.email !== originalEmail || emailRow().querySelector('textarea').value !== originalEmail) throw new Error("Rejected settings edit stayed visible as a different account");
      connectionPlugin.running = false;
      let approve;
      connectionPlugin.confirm = () => new Promise(resolve => { approve = resolve; });
      const automaticRow = [...settingsPanel.containerEl.querySelectorAll('.setting-item')].find(row => row.textContent.startsWith(connectionPlugin.t("Automatic publication")));
      const automaticToggle = automaticRow.querySelector('input[type=checkbox]');
      automaticToggle.checked = true;
      automaticToggle.dispatchEvent(new Event('change'));
      if (!approve) throw new Error("Settings consent did not open");
      await lib.changeConnection(connectionPlugin, { kind: "create", name: "Approval switch" }, lib.connectionContext(connectionPlugin));
      const switchedId = connectionPlugin.data.activeConnectionId;
      await connectionPlugin.configure("connectionMode", "publisher");
      await connectionPlugin.configure("allowPublish", true);
      await connectionPlugin.configure("autoCheck", true);
      approve(true);
      await new Promise(resolve => setTimeout(resolve, 20));
      if (connectionPlugin.data.settings.autoPublish) throw new Error("A's stale consent enabled B's automatic publication");
      await lib.changeConnection(connectionPlugin, { kind: "switch", id: originalConnectionId }, lib.connectionContext(connectionPlugin));
      await lib.changeConnection(connectionPlugin, { kind: "remove", id: switchedId }, lib.connectionContext(connectionPlugin));
      settingsPanel.containerEl.remove();

      return {
        onboardingVerified: Object.values(onboarding).every(Boolean),
        roundtripVerified: Object.values(roundtrip).every(Boolean),
        newFeaturesVerified: true,
        folderNamesVerified: Object.values(nameChecks).every(Boolean),
        localPathsVerified: Object.values(pathChecks).every(Boolean),
        diffVerified,
        originalProtected: files.get("Docs/One.md") === original.replace("old A", "new A") &&
          files.get("Incoming/Imported pages/One -- 201/v2.md") === "previous import",
        baselinePreserved: profile.pages["file:Docs/One.md"].version === 2,
        savedSnapshots: opened.length,
      };
    }, { source: bundle, language, fixtures, reviewDiagnosticsScenario, onboardingScenario, roundtripScenario, mergeScenario, diffScenario, connectionsScenario, textOnlyScenario, folderPickerScenario, workspaceScenario, changesScenario, manualUploadScenario, preferenceScenario, missingScenario, previewScenario, rendererScenario, exclusionsScenario, structureScenario, reconnectHierarchyScenario, localPathsScenario, freshFolderScenario, folderNameAlignmentScenario, authoritativeScenario, accessScenario, remoteItemsScenario, syncRecoveryScenario, pageOrderScenario });
    assert.deepEqual(result, { onboardingVerified: true, roundtripVerified: true, newFeaturesVerified: true, folderNamesVerified: true, localPathsVerified: true, diffVerified: true, originalProtected: true, baselinePreserved: true, savedSnapshots: 2 });
    if (process.env.CFS_UI_CAPTURE) {
      mkdirSync(process.env.CFS_UI_CAPTURE, { recursive: true });
      await page.evaluate(() => { document.body.innerHTML = window.__cfsConnectionPreview; });
      await page.screenshot({ path: join(process.env.CFS_UI_CAPTURE, language + "-" + width + ".png"), fullPage: true });
      for (const [key, label] of [["__cfsProgressPreview", "progress"], ["__cfsMergePreview", "merge"], ["__cfsResolutionPreview", "resolution"], ["__cfsMergeUploadPreview", "merge-upload"], ["__cfsReadablePreview", "long-input"], ["__cfsFolderPreview", "folders"], ["__cfsTokenPreview", "token"], ["__cfsFolderTreePreview", "folder-tree"], ["__cfsDashboardPreview", "dashboard"], ["__cfsUnifiedPreview", "unified"], ["__cfsMermaidPreferencePreview", "mermaid-preference"], ["__cfsMissingPreview", "missing"], ["__cfsWorkingPreview", "working"], ["__cfsIncomingPreview", "incoming"], ["__cfsPublicationPreview", "publication"], ["__cfsConflictPreview", "conflict"], ["__cfsSettingsPreview", "settings"]]) {
        await page.evaluate(key => { document.body.innerHTML = window[key]; }, key);
        await page.screenshot({ path: join(process.env.CFS_UI_CAPTURE, label + "-" + language + "-" + width + ".png"), fullPage: true });
      }
      await page.evaluate(() => document.body.replaceChildren());
    }
    console.log(language + " " + width + "px Chromium fixture passed: connection-first onboarding, saved connections/templates, stale consent, setup diagnostics, mapping management, selective publication, conflicts, restoration, versions, attachments, authoritative publication/trash recovery, real-DOM unified round trips, access evidence, folder-name alignment/manual-action interception/unknown recovery, local path recovery/root move/listener guards, empty-folder selection and durable resume.");
    }
    }
    assert.deepEqual(errors, [], "Browser page errors");
    assert.deepEqual(externalRequests, [], "Unexpected network requests during UI fixtures");
    timings.finish("passed");
  } catch (error) { timings.finish("failed"); throw error; } finally {
    timings.stage("browser-cleanup");
    await browser.close();
    timings.finish("completed");
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
