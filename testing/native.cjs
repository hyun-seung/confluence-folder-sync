// Runs only an explicitly selected executable with a newly created profile and synthetic vault.
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, existsSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { tmpdir } = require("node:os");
const { spawn, execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const puppeteer = require("puppeteer-core");
const {evidenceWriter}=require("./mermaid-evidence.cjs");
const scenario = require("./native-scenario.cjs");
const root = resolve(__dirname, "..");
const timings = require("./scenario-timing.cjs").scenarioTiming();

(async () => {
  if (!process.env.CFS_NATIVE_CAPTURE && process.env.CFS_UI_CAPTURE) process.env.CFS_NATIVE_CAPTURE = process.env.CFS_UI_CAPTURE;
  const executable = process.env.OBSIDIAN_EXECUTABLE;
  if (!executable || !existsSync(executable)) throw new Error("Set OBSIDIAN_EXECUTABLE to a desktop executable.");
  const temp = mkdtempSync(join(tmpdir(), "cfs-native-"));
  const vault = join(temp, "vault");
  const profile = join(temp, "profile");
  const config = join(vault, ".obsidian");
  mkdirSync(config, { recursive: true });
  mkdirSync(profile);
  mkdirSync(join(vault, "Docs"));
  writeFileSync(join(vault, "Docs", "One.md"), "Intro\nold A\nTail\n");
  writeFileSync(join(config, "app.json"), JSON.stringify({ safeMode: false }));
  writeFileSync(join(config, "community-plugins.json"), JSON.stringify(["cfs-native-probe", "confluence-folder-sync"]));
  const plugin = join(config, "plugins", "confluence-folder-sync");
  mkdirSync(plugin, { recursive: true });
  for (const file of ["main.js", "manifest.json", "styles.css"]) copyFileSync(join(root, file), join(plugin, file));
  const probe = join(config, "plugins", "cfs-native-probe");
  mkdirSync(probe);
  writeFileSync(join(probe, "manifest.json"), JSON.stringify({ id: "cfs-native-probe", name: "Synthetic test probe", version: "1.0.0", minAppVersion: "1.11.4", author: "Test", isDesktopOnly: true }));
  writeFileSync(join(probe, "main.js"), 'const api = require("obsidian"); module.exports = class extends api.Plugin { onload() { window.__cfsTestApi = api; window.__cfsTestNativeRequire = name => { if (["node:fs/promises", "node:path"].includes(name)) return require(name); throw Error("Unexpected synthetic native module"); }; } onunload() { delete window.__cfsTestApi; delete window.__cfsTestNativeRequire; } };');
  writeFileSync(join(profile, "obsidian.json"), JSON.stringify({ vaults: { cfsfixture: { path: vault, ts: Date.now(), open: true } }, updateDisabled: true }));
  const args = [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
    "--disable-gpu", "--disable-background-networking", "--disable-quic", "--disable-sync", "--no-first-run",
    "--proxy-server=127.0.0.1:1", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"];
  // macOS may suspend the disposable renderer while its window is occluded.
  // Keep the real frame timers and renderer time limits active in that case.
  if (process.platform === "darwin") args.push("--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling");
  // The sandbox exception is limited to an unprivileged disposable Linux CI runner without real data.
  if (process.platform === "linux" && process.env.CI === "true") args.push("--no-sandbox");
  // Keep home-relative CLI sockets separate from an open personal vault.
  const env = process.platform === "darwin" ? { ...process.env, HOME: temp } : process.env;
  const child = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: false, env });
  let logs = "";
  child.stderr.on("data", data => { logs = (logs + data).slice(-16000); });
  child.on("error", error => { logs += String(error); });
  let browser;
  let ownedInstance = false;
  try {
    const deadline = Date.now() + 90000;
    let endpoint;
    while (Date.now() < deadline) {
      endpoint = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/.exec(logs)?.[1];
      if (endpoint) break;
      const active = join(profile, "DevToolsActivePort");
      if (existsSync(active)) {
        const [port, path] = readFileSync(active, "utf8").trim().split(/\r?\n/);
        endpoint = `ws://127.0.0.1:${port}${path}`;
        break;
      }
      if (child.exitCode !== null) throw new Error("Desktop exited before CDP connection.\n" + logs);
      await delay(250);
    }
    if (!endpoint) throw new Error("Desktop CDP startup timed out.\n" + logs);
    browser = await puppeteer.connect({ browserWSEndpoint: endpoint, defaultViewport: null, protocolTimeout: 600000 });
    let page;
    while (Date.now() < deadline) {
      for (const candidate of await browser.pages()) {
        if (await candidate.evaluate(() => Boolean(window.app?.vault?.adapter && window.app?.workspace?.onLayoutReady && window.app?.plugins)).catch(() => false)) { page = candidate; break; }
      }
      if (page) break;
      await delay(250);
    }
    if (!page) throw new Error("Synthetic vault did not open.\n" + logs);
    await page.evaluate(async expected => {
      const actual = app.vault.adapter.getBasePath();
      if (actual.replace(/\\/g, "/") !== expected.replace(/\\/g, "/")) throw new Error("Refusing a non-fixture vault.");
      await Promise.race([
        new Promise(resolve => app.workspace.onLayoutReady(resolve)),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Fixture layout readiness timed out: " + JSON.stringify({ready: app.workspace.layoutReady, loaded: Object.keys(app.plugins.plugins), text: document.body.innerText.slice(0,1200)}))), 30000)),
      ]);
    }, vault);
    ownedInstance = true;
    const trustLabels = ["Trust author and enable plugins", "작성자를 신뢰하고 플러그인 사용하기"];
    await page.waitForFunction(labels => Boolean(window.__cfsTestApi) ||
      [...document.querySelectorAll("button")].some(button => labels.includes(button.textContent)), { timeout: 30000 }, trustLabels);
    await page.evaluate(async labels => {
      const trust = [...document.querySelectorAll("button")].find(button => labels.includes(button.textContent));
      if (trust) trust.click();
      await new Promise(resolve => setTimeout(resolve, 250));
      await app.plugins.loadManifests();
      for (const id of ["cfs-native-probe", "confluence-folder-sync"]) {
        if (!app.plugins.plugins[id]) await app.plugins.enablePluginAndSave(id);
      }
    }, trustLabels);
    try {
      await page.waitForFunction(() => Boolean(window.__cfsTestApi && app.plugins.plugins["confluence-folder-sync"]), { timeout: 10000 });
    } catch (error) {
      console.error(await page.evaluate(() => ({ loaded: Object.keys(app.plugins.plugins), manifests: Object.keys(app.plugins.manifests),
        enabled: [...app.plugins.enabledPlugins], text: document.body.innerText.slice(0, 2500) })));
      throw error;
    }
    await page.exposeFunction("__cfsKeyboardToggle", async () => {
      let owner;
      for (const candidate of await browser.pages()) if (await candidate.$('[data-cfs-keyboard-toggle="true"]')) { owner = candidate; break; }
      if (!owner) throw new Error("Keyboard toggle owner missing");
      await owner.focus('[data-cfs-keyboard-toggle="true"]');
      await owner.keyboard.press("Space");
    });
    if (process.env.CFS_NATIVE_CAPTURE) {
      mkdirSync(process.env.CFS_NATIVE_CAPTURE, { recursive: true });
      await page.exposeFunction("__cfsFooterCheck", async language => {
        if (!["en", "ko"].includes(language)) throw new Error("Unexpected footer language");
        let owner;
        for (const candidate of await browser.pages()) {
          if (await candidate.$('[data-cfs-footer-target="true"]')) { owner = candidate; break; }
        }
        if (!owner) throw new Error("Footer owner missing");
        const persistent = await owner.evaluate(() => {
          const rows = document.querySelector(".cfs-sync-rows");
          rows.scrollTop = rows.scrollHeight;
          const box = document.querySelector('[data-cfs-footer-target="true"]').getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
        });
        if (!persistent) throw new Error("Footer left the viewport while scrolling documents: " + language);
        await owner.focus(".cfs-changes button");
        let reached = false;
        for (let step = 0; step < 40; step++) {
          await owner.keyboard.press("Tab");
          reached = await owner.evaluate(() => document.activeElement?.getAttribute("data-cfs-footer-target") === "true");
          if (reached) break;
        }
        const visible = reached && await owner.evaluate(() => {
          const box = document.activeElement.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
        });
        if (!visible) throw new Error("Footer cannot be reached visibly by keyboard: " + language);
        console.log("Native footer keyboard reachable: " + language);
        await owner.screenshot({ path: join(process.env.CFS_NATIVE_CAPTURE, "footer-" + language + ".png") });
      });
      await page.exposeFunction("__cfsCaptureUI", async label => {
        if (!/^(?:onboarding-(?:fresh|cancelled|incomplete|configured|saved-handoff|review-next)-(?:en|ko)|(?:reload-(?:connections|review|folders|duplicate|repair)|structure-(?:idle|moves|applied|cleanup)|authoritative(?:-recovery|-force)?|access(?:-denied)?|settings|progress|unified|link-diff|document-diff|table-diff|dashboard|preferences|missing|conflict|merge|merge-overlap|merge-upload|conversion(?:-media)?|exclusions)-(?:en|ko)|spacing-(?:source|preview))$/.test(label)) throw new Error("Unexpected capture label");
        // Obsidian may host a modal in a separate window. Capture the visible owner.
        const selector = label.startsWith("onboarding-") ? ".cfs-onboarding-capture" : label === "spacing-source" ? ".markdown-source-view" : label === "spacing-preview" ? ".markdown-preview-view" :
          label.startsWith("reload-repair-") ? ".cfs-link-repair" : label.startsWith("reload-connections-") ? ".cfs-dashboard" : label.startsWith("reload-review-") ? ".cfs-reload" : label.startsWith("reload-folders-") || label.startsWith("reload-duplicate-") ? ".cfs-authoritative" : label.startsWith("structure-") ? ".cfs-structure" : label.startsWith("settings-") ? ".cfs-settings" : label.startsWith("authoritative-") ? ".cfs-authoritative" : label.startsWith("access-") ? ".cfs-access" : label.startsWith("exclusions-") ? ".cfs-exclusions" : label.startsWith("conversion-") ? ".cfs-publication-preview" : label.startsWith("dashboard-") ? ".cfs-dashboard" : label.startsWith("merge-upload-") ? ".cfs-publication" : label.startsWith("conflict-") || label.startsWith("merge-") ? ".cfs-conflict" : ".cfs-changes";
        let owner;
        for (const candidate of await browser.pages()) {
          if (await candidate.evaluate(selector => [...document.querySelectorAll(selector)]
            .some(node => node.isConnected && node.getBoundingClientRect().width > 100), selector).catch(() => false)) {
            owner = candidate; break;
          }
        }
        if (!owner) throw new Error("Visible capture owner not found: " + label);
        // Use the same desktop layout for both README screenshots.
        if (label.startsWith("unified-")) await owner.setViewport({width:1280,height:900});
        // Prior synthetic operations leave unrelated success toasts over the next
        // modal. Capture its normal state after dismissing only those test toasts.
        await owner.evaluate(() => document.querySelectorAll(".notice-container .notice").forEach(notice => notice.remove()));
        if (label.startsWith("structure-")) await owner.evaluate(() => {
          const content = document.querySelector(".cfs-structure");
          for (const node of [content, content?.closest(".modal"), content?.querySelector(".cfs-advanced-body")]) node?.scrollTo(0, 0);
        });
        await owner.evaluate(() => {
          // A background pop-out may never deliver animation frames. Screenshots
          // still render its current DOM; do not block the entire suite on visibility.
          if (document.hidden) return;
          return new Promise(resolve => {
            const timeout = setTimeout(resolve, 1000);
            requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }));
          });
        });
        await owner.screenshot({ path: join(process.env.CFS_NATIVE_CAPTURE, label + ".png") });
      });
    }
    await page.exposeFunction('__cfsCapturePaths', async(kind,language,width)=>{
      if(!process.env.CFS_NATIVE_CAPTURE)return;
      const selector=kind.startsWith('view-')?'.cfs-changes-view':(kind.startsWith('sync-')||kind.startsWith('order-'))?'.cfs-changes':kind==='fresh-rename-review'?'.cfs-changes':kind.startsWith('fresh-picker-')?'.cfs-folder-picker':kind.startsWith('fresh-')?'.cfs-fresh-folder':kind.startsWith('names-')?'.cfs-folder-names':kind==='folders'?'.cfs-changes':'.cfs-local-paths';
      let owner;
      for(const candidate of await browser.pages()){
        // A just-closed review popout can outlive its frame in the pages snapshot.
        if(candidate.isClosed()||candidate.mainFrame().detached)continue;
        try {
          if(await candidate.$(selector)){owner=candidate;break;}
        } catch(error) {
          if(!candidate.isClosed()&&!candidate.mainFrame().detached)throw error;
        }
      }
      if(!owner)throw Error('Path capture owner missing');await owner.setViewport({width,height:900});
      await owner.evaluate(()=>document.querySelectorAll('.notice-container .notice').forEach(n=>n.remove()));
      const geometry=await owner.evaluate(selector=>{const c=document.querySelector(selector),m=c.closest('.modal')??c,footer=c.querySelector('.cfs-advanced-footer')??c.querySelector('.cfs-sync-actions')??c.querySelector('button:not([disabled])');const r=footer.getBoundingClientRect();return{horizontal:m.scrollWidth<=m.clientWidth+1,footer:r.top>=0&&r.bottom<=innerHeight};},selector);
      if(kind==='fresh-preview'){
        await owner.evaluate(()=>document.querySelector('.cfs-fresh-folder .cfs-advanced-footer .mod-cta').setAttribute('data-fresh-primary','true'));
        await owner.focus('.cfs-fresh-folder .cfs-advanced-footer button');let reached=false;for(let i=0;i<10;i++){await owner.keyboard.press('Tab');reached=await owner.evaluate(()=>document.activeElement?.hasAttribute('data-fresh-primary'));if(reached)break;}if(!reached)throw Error('Fresh download footer keyboard unreachable');
      }
      if(kind==='names-review'){
        await owner.evaluate(()=>document.querySelector('.cfs-folder-names .cfs-advanced-footer .mod-cta').setAttribute('data-name-primary','true'));
        await owner.focus('.cfs-folder-names .cfs-advanced-footer button');let reached=false;for(let i=0;i<8;i++){await owner.keyboard.press('Tab');reached=await owner.evaluate(()=>document.activeElement?.hasAttribute('data-name-primary'));if(reached)break;}if(!reached)throw Error('Name-alignment native footer keyboard unreachable');
      }
      if(kind==='move'){
        await owner.evaluate(()=>document.querySelector('.cfs-local-paths .cfs-advanced-footer button:last-child').setAttribute('data-path-apply','true'));
        await owner.focus('.cfs-local-paths .cfs-advanced-footer button');let reached=false;for(let i=0;i<8;i++){await owner.keyboard.press('Tab');reached=await owner.evaluate(()=>document.activeElement?.hasAttribute('data-path-apply'));if(reached)break;}if(!reached)throw Error('Path native footer keyboard unreachable');
      }
      await owner.screenshot({path:join(process.env.CFS_NATIVE_CAPTURE,'paths-'+kind+'-'+language+'-'+width+'.png')});
      if(!geometry.horizontal||!geometry.footer)throw Error('Path native overflow: '+JSON.stringify({kind,language,width,geometry}));
      await owner.setViewport({width:1280,height:900});
    });
    const mermaidEvidence=evidenceWriter(process.env.CFS_MERMAID_CAPTURE);
    console.log('Mermaid evidence directory: '+mermaidEvidence.root);
    await page.exposeFunction('__cfsMermaidEvidence',mermaidEvidence.capture);
    page.on('console',message=>{if(message.text().startsWith('Mermaid stage:'))console.log(message.text());});
    await page.exposeFunction("__cfsScenarioStage", name => timings.stage(name));
    timings.stage("native-scenarios");
    console.log("Native host: " + process.platform + ", " + await browser.version());
    const result = await page.evaluate(scenario, { scope: process.env.CFS_NATIVE_SCENARIO ?? 'all', expectedVault: vault, source: readFileSync(join(root, "main.js"), "utf8"),
      reviewDiagnosticsScenario: readFileSync(join(__dirname, "review-diagnostics-scenario.cjs"), "utf8"),
      changesViewScenario: readFileSync(join(__dirname, "changes-view-scenario.cjs"), "utf8"),
      pageOrderScenario: readFileSync(join(__dirname, "page-order-scenario.cjs"), "utf8"),
      syncRecoveryScenario: readFileSync(join(__dirname, "sync-recovery-scenario.cjs"), "utf8"),
      onboardingScenario: readFileSync(join(__dirname, "onboarding-scenario.cjs"), "utf8"),
      roundtripScenario: readFileSync(join(__dirname, "roundtrip-scenario.cjs"), "utf8"),
      folderNameAlignmentScenario: readFileSync(join(__dirname, "folder-name-alignment-scenario.cjs"), "utf8"),
      cleanupScenario: readFileSync(join(__dirname, "local-folder-cleanup-scenario.cjs"), "utf8"),
      freshFolderScenario: readFileSync(join(__dirname, "fresh-folder-scenario.cjs"), "utf8"),
      localPathsScenario: readFileSync(join(__dirname, "local-paths-scenario.cjs"), "utf8"),
      reconnectHierarchyScenario: readFileSync(join(__dirname, "reconnect-hierarchy-scenario.cjs"), "utf8"),
      structureScenario: readFileSync(join(__dirname, "structure-scenario.cjs"), "utf8"),
      authoritativeScenario: readFileSync(join(__dirname, "authoritative-scenario.cjs"), "utf8"),
      accessScenario: readFileSync(join(__dirname, "access-scenario.cjs"), "utf8"),
      exclusionsScenario: readFileSync(join(__dirname, "exclusions-scenario.cjs"), "utf8"),
      previewScenario: readFileSync(join(__dirname, "preview-scenario.cjs"), "utf8"),
      rendererScenario: readFileSync(join(__dirname, "preview-renderer-scenario.cjs"), "utf8"),
      determinismScenario: readFileSync(join(__dirname, 'mermaid-determinism-scenario.cjs'), 'utf8'),
      markdownScenario: readFileSync(join(__dirname, "markdown-scenario.cjs"), "utf8"),
      diffScenario: readFileSync(join(__dirname, "diff-scenario.cjs"), "utf8"),
      mergeScenario: readFileSync(join(__dirname, "merge-scenario.cjs"), "utf8"),
      connectionsScenario: readFileSync(join(__dirname, "connections-scenario.cjs"), "utf8"),
      textOnlyScenario: readFileSync(join(__dirname, "text-only-scenario.cjs"), "utf8"),
      folderPickerScenario: readFileSync(join(__dirname, "folder-picker-scenario.cjs"), "utf8"),
      missingScenario: readFileSync(join(__dirname, "missing-local-scenario.cjs"), "utf8"),
      preferenceScenario: readFileSync(join(__dirname, "mermaid-preferences-scenario.cjs"), "utf8"),
      changesScenario: readFileSync(join(__dirname, "changes-scenario.cjs"), "utf8"),
      manualUploadScenario: readFileSync(join(__dirname, "manual-upload-scenario.cjs"), "utf8"),
      workspaceScenario: readFileSync(join(__dirname, "workspace-scenario.cjs"), "utf8") });
    console.log(JSON.stringify(result));
    if (!result.passed) throw new Error("Native scenario did not pass.");
    timings.finish("passed");
  } catch (error) { timings.finish("failed"); throw error; } finally {
    timings.stage("native-cleanup");
    if (browser) {
      if (ownedInstance) await Promise.race([browser.close().catch(() => {}),delay(5000,undefined,{ref:false})]);
      else browser.disconnect();
    }
    if (process.platform === "win32" && child.exitCode === null) {
      try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    } else if (child.exitCode === null) child.kill("SIGTERM");
    for (let attempt = 0; attempt < 20 && child.exitCode === null; attempt++) await delay(100);
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      for (let attempt = 0; attempt < 20 && child.exitCode === null && child.signalCode === null; attempt++) await delay(100);
    }
    rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    timings.finish("completed");
    console.log("Native disposable cleanup: " + JSON.stringify({ownedInstance,profileRemoved:!existsSync(temp),childExited:child.exitCode!==null||child.signalCode!==null}));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
