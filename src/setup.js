const SETUP_KEYS = ["folderUrl", "email", "secretId", "source", "inbox"];
const SETUP_PHASES = ["target", "account", "folders", "readAccess"];
const SETUP_ISSUES = {
  TARGET: ["Check the Confluence folder URL.", "Copy an HTTPS folder URL from the Confluence sidebar, including /folder/ and its numeric ID."],
  ACCOUNT: ["Check the account and token selection.", "Enter the Atlassian email that issued the token and select a secret stored in Obsidian."],
  SECRET: ["The selected secret is unavailable.", "Create or select a token in Obsidian SecretStorage. Token values are never stored in connection settings."],
  FOLDERS: ["Check the local folder paths.", "Use separate visible relative folders for source and imports. Hidden, absolute and overlapping paths are not allowed."],
  SOURCE: ["The source folder is unavailable.", "Choose an existing source folder in this vault. The wizard does not create or modify source notes."],
  INBOX: ["A file occupies the import folder path.", "Choose an import folder whose path is not occupied by a file. Missing folders are created only when importing."],
  AUTH: ["Authentication was rejected.", "Check the Atlassian email, token expiration and selected secret, then test again."],
  FORBIDDEN: ["Read access was denied.", "Check the token's Confluence read scopes and the account's folder restrictions with your administrator."],
  NOT_FOUND: ["The folder could not be found or accessed.", "Check the folder URL and account access. A hidden or inaccessible folder may also appear missing."],
  LIMITED: ["Confluence is temporarily limiting requests.", "Wait for the server's retry period, then test again."],
  SERVICE: ["Confluence is temporarily unavailable.", "Try again later. No remote writes were attempted."],
  REQUEST: ["The connection could not be verified.", "Check your network or proxy and try again. Share only the redacted diagnostics if the issue continues."],
  STALE: ["The setup check is no longer current.", "Test again after changing fields or the selected secret. Checks expire after five minutes."],
  SETTINGS_CHANGED: ["The saved settings changed while this wizard was open.", "Close and reopen setup to use the latest settings. No connection settings were replaced."],
  BUSY: ["Another sync operation is running.", "Wait for it to finish before testing or saving this connection."],
  SAVE: ["The connection settings could not be saved.", "The previous settings were restored. Check local write access and try again."],
  SAVE_UNCERTAIN: ["The connection settings could not be saved or restored on disk.", "Previous settings remain in memory. Check local write access and inspect settings before continuing."],
  CANCELLED: ["Setup was cancelled.", "Reopen setup when you are ready. No remaining connection checks will be started."],
};

class SetupIssue extends Error {
  constructor(code) { super(code); this.code = code; }
}

function visibleVaultFolders(vault, current) {
  const folders = new Set();
  for (const file of vault.getAllLoadedFiles?.() ?? []) {
    if (!Array.isArray(file.children)) continue;
    try { vaultPath(file.path); folders.add(file.path); } catch { /* Hidden folders and the vault root are excluded. */ }
  }
  try { if (vault.getFolderByPath(current)) { vaultPath(current); folders.add(current); } } catch { /* Keep invalid drafts editable. */ }
  return Array.from(folders).sort((a, b) => a.localeCompare(b));
}

function vaultFolderLocation(vault, value) {
  const path = vaultPath(value);
  let base;
  try { base = vault.adapter?.getBasePath?.(); } catch { /* Non-filesystem adapters use the vault name. */ }
  if (typeof base !== "string" || !base) return (vault.getName?.() || "Vault") + "/" + path;
  const separator = base.includes("\\") ? "\\" : "/";
  return base.replace(/[\\/]+$/, "") + separator + path.replace(/\//g, separator);
}

function renderHelp(container, t, title, messages) {
  const details = container.createEl("details", { cls: "cfs-help" });
  details.createEl("summary", { text: t(title) });
  for (const message of messages) details.createEl("p", { cls: "cfs-field-hint", text: t(message) });
  return details;
}

function renderVaultFolderField(container, plugin, t, key, value, onChange, disabled = false, settings = () => plugin.data.settings, parentCheck = () => {}) {
  const app = plugin.app;
  if (key === 'source' && ownedSetupSource(plugin, settings())) {
    new Setting(container).setName(t('Source vault folder')).setDesc(value)
      .addButton(button => button.setButtonText(t('Review PC folder change')).setDisabled(disabled).onClick(() => { parentCheck(); new RootTransferModal(plugin).open(); }));
    container.createEl('p', { cls: 'cfs-field-hint', text: t('Use Move or reconnect PC folder to change an owned source.') });
    return;
  }
  let current = value;
  const source = key === "source";
  const paths = visibleVaultFolders(app.vault, value);
  let field;
  let picker;
  const row = new Setting(container).setName(t(source ? "Source vault folder" : "Import vault folder"))
    .setDesc(t(source ? "Download and publish editable notes here." :
      "Store backups, reports and snapshots in a separate folder."));
  container.createEl("p", { cls: "cfs-field-hint", text: t(source ? "Example: 📁 Work/Project · relative to this vault; emoji and spaces are allowed." : "Example: 📥 Confluence backups · separate from the working folder.") });
  const preview = container.createEl("p", { cls: "cfs-folder-location", attr: { "aria-live": "polite" } });
  const show = next => {
    try { preview.textContent = t("Location: {path}", { path: vaultFolderLocation(app.vault, next) }); }
    catch { preview.textContent = t("Enter a folder path inside the current vault, for example 📁 Work/Project. Do not enter a drive letter or an absolute path."); }
  };
  const change = next => {
    current = next;
    field?.setValue(next);
    picker?.setValue(paths.includes(next) ? next : "");
    show(next);
    return onChange(next);
  };
  row.addDropdown(dropdown => {
    picker = dropdown;
    dropdown.addOption("", t("Choose an existing folder…"));
    for (const path of paths) dropdown.addOption(path, path);
    dropdown.setValue(paths.includes(value) ? value : "").setDisabled(disabled || !paths.length)
      .onChange(next => { if (next) return change(next); });
    dropdown.selectEl.setAttribute("aria-label", t(source ? "Choose source folder" : "Choose import folder"));
  });
  row.addText(input => {
    field = input;
    input.setValue(value).setPlaceholder(source ? "📁 Work/Project" : "Confluence backups").setDisabled(disabled)
      .onChange(change);
  });
  row.addButton(button => button.setButtonText(t("Browse or create folder")).setDisabled(disabled).onClick(() => {
    try {
      parentCheck();
      const fingerprint = setupFingerprint(settings());
      const ownerCheck = () => {
        parentCheck();
        if (setupFingerprint(settings()) !== fingerprint) throw new SyncError(CONNECTION_STALE);
      };
      new VaultFolderPicker(plugin, current, path => {
        vaultPath(path);
        const candidate = { ...settings(), [key]: path };
        let otherValid = true;
        try { vaultPath(candidate[key === "source" ? "inbox" : "source"]); } catch { otherValid = false; }
        if (otherValid) configuredFolders(candidate.source, candidate.inbox);
        checkConnectionScopes(plugin.data, candidate);
      }, change, ownerCheck).open();
    } catch (error) { new Notice(localizedError(error, plugin.language)); }
  }));
  show(value);
}

function renderVaultFolderHelp(container, app, t) {
  container.createEl("p", { text: t("Current vault: {name}", { name: app.vault.getName?.() || "Vault" }) });
  renderHelp(container, t, "Folder path help", [
    "Choose a folder in this vault, or browse to create one.",
    "Use / between folder names, including on Windows. Enter a vault-relative path, not the full location shown below.",
    "On another PC, choose folders in that PC's open vault. Open an external directory as a vault first. Working and backup folders must not overlap.",
    "Folders created with Browse or create folder remain if setup is cancelled.",
  ]);
}

function renderSetupExample(container, t, key) {
  const example = key === "folderUrl" ? "Example: https://example.atlassian.net/wiki/spaces/DOC/folder/1234 · folder URL, not a page URL." :
    "Example: name@example.com · the account that issued the token.";
  container.createEl("p", { cls: "cfs-field-hint", text: t(example) });
}

function renderConnectionText(container, t, name, key, value, onChange, disabled = false) {
  const row = new Setting(container).setName(t(name));
  row.addTextArea(field => {
    const resize = () => { field.inputEl.style.height = "auto"; field.inputEl.style.height = Math.max(64, field.inputEl.scrollHeight + 4) + "px"; };
    field.setValue(value).setDisabled(disabled).onChange(next => { resize(); return onChange(next); });
    field.inputEl.rows = key === "folderUrl" ? 3 : 2;
    field.inputEl.wrap = "soft";
    field.inputEl.spellcheck = false;
    field.inputEl.setAttribute("aria-label", t(name));
    field.inputEl.setAttribute("autocomplete", "off");
    field.inputEl.classList.add("cfs-connection-text");
    field.inputEl.addEventListener("focus", resize);
    requestAnimationFrame(resize);
  });
  renderSetupExample(container, t, key);
}

function renderWorkspaceFolders(container, plugin, t, values, change, disabled = false, check = () => {}) {
  renderVaultFolderHelp(container, plugin.app, t);
  renderVaultFolderField(container, plugin, t, "source", values().source, value => change("source", value), disabled, values, check);
  const advanced = container.createEl("details", { cls: "cfs-support-folder" });
  advanced.createEl("summary", { text: t("Backups and historical copies (advanced): {path}", { path: values().inbox }) });
  advanced.createEl("p", { cls: "cfs-field-hint", text: t("Backup folders are created only when a backup, snapshot or report is saved. Editable documents go in the working folder.") });
  renderVaultFolderField(advanced, plugin, t, "inbox", values().inbox, value => change("inbox", value), disabled, values, check);
}

function renderTokenHelp(container, t) {
  container.createEl('p',{text:t('To upload as well as download, add these Confluence token scopes when issuing the token:')});
  container.createEl('p',{cls:'cfs-scope-list',text:ACCESS_SCOPES.publish.join(', ')});
  container.createEl("p", { cls: "cfs-field-hint", text: t("ID: a name such as confluence-token. Secret: your API token, not your password.") });
  container.createEl("a", { text: t("Create or manage an Atlassian API token"),
    attr: { href: "https://id.atlassian.com/manage-profile/security/api-tokens", target: "_blank", rel: "noopener noreferrer" } });
  renderHelp(container, t, "Token setup help", [
    "Security → Create and manage API tokens → Create API token with scopes → Confluence. Copy the issued token into Secret.",
    "For preview and download, select read:folder:confluence, read:hierarchical-content:confluence, read:page:confluence and read:attachment:confluence. Publication additionally needs the write scopes listed in the usage guide.",
    "Register the token separately on each PC. Atlassian shows a new token only once; create another if you no longer have its value.",
  ]);
}

function setupDraft(settings) {
  const draft = Object.fromEntries(SETUP_KEYS.map(key => [key, typeof settings[key] === "string" ? settings[key] : ""]));
  if (typeof settings.downloadHtml === 'boolean') draft.downloadHtml = settings.downloadHtml;
  return draft;
}

function setupFingerprint(settings) { return JSON.stringify(setupDraft(settings)); }

function setupIssueCode(error) {
  if (error instanceof SetupIssue && Object.hasOwn(SETUP_ISSUES, error.code)) return error.code;
  if (error?.name === "AbortError") return "CANCELLED";
  if (error instanceof RetryWaitError) return "LIMITED";
  if (error instanceof ApiError) {
    return ({ 401: "AUTH", 403: "FORBIDDEN", 404: "NOT_FOUND", 429: "LIMITED", 503: "SERVICE" })[error.status] ?? "REQUEST";
  }
  if (error?.message === "A Confluence command is already running in this vault.") return "BUSY";
  return "REQUEST";
}

function setupTarget(draft) {
  try { return confluenceTarget(draft.folderUrl); } catch { throw new SetupIssue("TARGET"); }
}

function setupAccount(app, draft) {
  let account;
  try { account = atlassianAccount(draft.email, draft.secretId); } catch { throw new SetupIssue("ACCOUNT"); }
  try {
    if (!app.secretStorage.getSecret(account.secretId)) throw new Error();
  } catch { throw new SetupIssue("SECRET"); }
  return account;
}

function setupFolders(app, draft) {
  let paths;
  try { paths = configuredFolders(draft.source, draft.inbox); } catch { throw new SetupIssue("FOLDERS"); }
  const source = app.vault.getFolderByPath(paths.source);
  if (!source) throw new SetupIssue("SOURCE");
  let noteCount;
  try { noteCount = sourceMarkdownFiles(source, paths.source).length; } catch { throw new SetupIssue("SOURCE"); }
  let prefix = "";
  for (const part of paths.inbox.split("/")) {
    prefix = prefix ? prefix + "/" + part : part;
    if (app.vault.getAbstractFileByPath(prefix) && !app.vault.getFolderByPath(prefix)) throw new SetupIssue("INBOX");
  }
  return { ...paths, noteCount, inboxMissing: !app.vault.getFolderByPath(paths.inbox) };
}

function inspectSetup(app, draft) {
  const checks = [];
  const values = {};
  for (const [id, inspect] of [["target", () => setupTarget(draft)], ["account", () => setupAccount(app, draft)],
    ["folders", () => setupFolders(app, draft)]]) {
    try { Object.assign(values, inspect()); checks.push({ id, status: "pass" }); }
    catch (error) { checks.push({ id, status: "fail", code: setupIssueCode(error) }); }
  }
  return { ok: checks.every(check => check.status === "pass"), checks, values };
}

async function verifySetup(app, draft, createClient, check = async () => {}) {
  const snapshot = setupDraft(draft);
  await check();
  const local = inspectSetup(app, snapshot);
  const result = { ok: false, checks: local.checks, fingerprint: setupFingerprint(snapshot), checkedAt: Date.now() };
  if (!local.ok) return result;
  try {
    const config = { ...snapshot, ...local.values, allowPublish: false, autoCheck: false, autoPublish: false };
    const token = app.secretStorage.getSecret(config.secretId);
    if (!token) throw new SetupIssue("SECRET");
    const tokenHash = await digest(token);
    await check();
    const client = createClient(config, token, check);
    await client.connect();
    await check();
    const descendants = await client.get(API + "/folders/" + config.folderId + "/descendants", { limit: 1, depth: 1 });
    if (!Array.isArray(descendants.results)) throw new Error();
    await check();
    const current = inspectSetup(app, snapshot);
    if (!current.ok) return { ...result, checks: current.checks };
    if (await digest(app.secretStorage.getSecret(config.secretId) ?? "") !== tokenHash) throw new SetupIssue("STALE");
    await check();
    return { ...result, ok: true, checks: [...current.checks, { id: "readAccess", status: "pass" }],
      tokenHash, noteCount: current.values.noteCount, checkedAt: Date.now() };
  } catch (error) {
    if (error?.name === "AbortError" || error instanceof SetupIssue && error.code === "SETTINGS_CHANGED") throw error;
    const status = error instanceof ApiError && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : undefined;
    return { ...result, checks: [...result.checks, { id: "readAccess", status: "fail", code: setupIssueCode(error), httpStatus: status }] };
  }
}

function setupDiagnostics(plugin, result, issue) {
  const version = value => typeof value === "string" && /^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(value) ? value : "unknown";
  const report = { schema: 1, plugin: "confluence-folder-sync", pluginVersion: version(plugin.manifest?.version),
    obsidianVersion: version(apiVersion), outcome: result?.ok === true ? "pass" : "not-verified", checks: [] };
  for (const item of result?.checks ?? []) {
    if (!SETUP_PHASES.includes(item.id)) continue;
    const entry = { check: item.id, outcome: item.status === "pass" ? "pass" : "fail" };
    if (Object.hasOwn(SETUP_ISSUES, item.code)) entry.code = item.code;
    if (Number.isInteger(item.httpStatus) && item.httpStatus >= 100 && item.httpStatus <= 599) entry.httpStatus = item.httpStatus;
    report.checks.push(entry);
  }
  if (Object.hasOwn(SETUP_ISSUES, issue)) report.issue = issue;
  return report;
}

function requireSetupProof(draft, verified) {
  if (!verified?.ok || verified.fingerprint !== setupFingerprint(draft) || !Number.isFinite(verified.checkedAt) ||
      Date.now() - verified.checkedAt < 0 || Date.now() - verified.checkedAt > 300000) throw new SetupIssue("STALE");
}

async function commitSetup(plugin, draft, verified, baseline, check = async () => {}) {
  assertFreshConnectionWrite(plugin);
  assertNoLocalPathJob(activePathProfile(plugin));
  if (plugin.setupSaving) throw new SetupIssue("BUSY");
  plugin.setupSaving = true;
  try {
    await check();
    if (JSON.stringify(plugin.data.settings) !== baseline) throw new SetupIssue("SETTINGS_CHANGED");
    requireSetupProof(draft, verified);
    const local = inspectSetup(plugin.app, draft);
    if (!local.ok) throw new SetupIssue(local.checks.find(item => item.status === "fail").code);
    const token = plugin.app.secretStorage.getSecret(draft.secretId) ?? "";
    if (await digest(token) !== verified.tokenHash) throw new SetupIssue("STALE");
    await check();
    if (JSON.stringify(plugin.data.settings) !== baseline) throw new SetupIssue("SETTINGS_CHANGED");
    requireSetupProof(draft, verified);
    const current = inspectSetup(plugin.app, draft);
    if (!current.ok) throw new SetupIssue(current.checks.find(item => item.status === "fail").code);
    if (plugin.app.secretStorage.getSecret(draft.secretId) !== token) throw new SetupIssue("STALE");
    assertFreshConnectionWrite(plugin);
    const previous = structuredClone(plugin.data.settings);
    plugin.data.settings = { ...previous, ...setupDraft({ ...draft, ...current.values }), folderUrl: draft.folderUrl.trim(),
      allowPublish: false, autoCheck: false, autoPublish: false };
    delete plugin.data.downloadSchedule;
    const savedFingerprint = JSON.stringify(plugin.data.settings);
    try {
      await plugin.persist();
      await check(savedFingerprint);
      requireSetupProof(draft, verified);
      if (JSON.stringify(plugin.data.settings) !== savedFingerprint) throw new SetupIssue("SETTINGS_CHANGED");
      const final = inspectSetup(plugin.app, draft);
      if (!final.ok) throw new SetupIssue(final.checks.find(item => item.status === "fail").code);
      if (plugin.app.secretStorage.getSecret(draft.secretId) !== token) throw new SetupIssue("STALE");
    } catch (error) {
      plugin.data.settings = previous;
      if (plugin.data.connections) {
        plugin.data.settings.autoCheck = plugin.data.settings.autoPublish = false;
        plugin.automatic?.configure();
      }
      try { await plugin.persist(); } catch { throw new SetupIssue("SAVE_UNCERTAIN"); }
      if (error instanceof SetupIssue || error?.name === "AbortError") throw error;
      throw new SetupIssue("SAVE");
    }
    plugin.automatic?.configure();
  } finally { plugin.setupSaving = false; }
}

class SetupModal extends ConnectionScopedModal {
  constructor(plugin, onSaved = () => {}) {
    super(plugin);
    this.plugin = plugin;
    this.t = (message, values) => plugin.t(message, values);
    this.taskKind = "setup";
    this.baseline = JSON.stringify(plugin.data.settings);
    this.draft = setupDraft(plugin.data.settings);
    this.step = 0;
    this.onSaved = onSaved;
  }

  onOpen() {
    if (this.plugin.connectionSetup !== this) this.plugin.connectionSetup?.close();
    this.plugin.connectionSetup = this;
    this.opened = true; this.contentEl.addClass("cfs-setup"); this.render();
  }
  onClose() { if (this.transferringToView) return; this.opened = false; if (this.plugin.connectionSetup === this) this.plugin.connectionSetup = null; stopReviewProgress(this); this.contentEl.empty(); }

  change(key, value) {
    this.draft[key] = value;
    this.verified = null;
    this.issue = null;
    this.report = null;
    this.reportContainer?.remove();
    this.issueContainer?.remove();
  }

  guard(fingerprint, settings = this.baseline) {
    this.checkConnection();
    if (!this.opened || this.plugin.unloaded || this.cancelled) { const error = new Error(); error.name = "AbortError"; throw error; }
    if (setupFingerprint(this.draft) !== fingerprint) throw new SetupIssue("STALE");
    if (JSON.stringify(this.plugin.data.settings) !== settings) throw new SetupIssue("SETTINGS_CHANGED");
  }

  render() {
    if (!syncTaskRender(this)) return;
    const { contentEl, t, plugin } = this;
    contentEl.empty();
    this.reportContainer = null;
    this.issueContainer = null;
    contentEl.createEl("h2", { text: t("Connection setup and diagnostics") });
    if (this.taskOwned) {
      renderSyncTaskControls(this, contentEl);
      if (this.connectionContext !== connectionContext(plugin) || this.baseline !== JSON.stringify(plugin.data.settings) && !this.saved) {
        contentEl.createEl('p', {text:t('The connection changed. Start a fresh setup review when this task stops.')});
        new Setting(contentEl).addButton(button=>button.setButtonText(t('Review current connection setup')).setDisabled(this.busy).onClick(()=>openSyncSetup(plugin,this.onSaved,{fresh:true})));
        return;
      }
    }
    const connectionLock=freshConnectionWriteReason(plugin);
    if(connectionLock){contentEl.createEl('p',{text:t(connectionLock),attr:{role:'status'}});renderFreshFolderEntry(contentEl,plugin);new Setting(contentEl).addButton(b=>b.setButtonText(t('Close')).onClick(()=>this.close()));return;}

    contentEl.createEl("p", { text: t("Active connection: {name}", { name: activeConnectionName(plugin) }) });
    if (this.saved) {
      contentEl.createEl("p", { text: t("Connection saved. Review changes for this connection.") });
      contentEl.createEl('p',{text:t(manualUploadState(plugin.data.settings))});
      contentEl.createEl('p',{text:t('Setup verified read access only. Check account access and token scopes if an upload is denied.')});
      contentEl.createEl('p',{text:t('Automatic uploads remain off unless you enable them separately. Read checks do not grant or verify Confluence write access.')});
      new Setting(contentEl).addButton(button=>button.setButtonText(t('Open access details')).onClick(()=>{
        this.checkConnection();new AccessModal(plugin).open();
      }));
      if (this.issue) contentEl.createEl("p", { text: t(SETUP_ISSUES[this.issue][0]), attr: { role: "alert" } });
      new Setting(contentEl).addButton(button => button.setButtonText(t(this.issue ? "Recheck connection" : "Review document changes")).setCta().setDisabled(this.busy)
        .onClick(() => {
          if (this.issue) { this.close(); return openConnectionSetup(this.plugin); }
          return this.openReview();
        }))
        .addButton(button => button.setButtonText(t("Close")).onClick(() => this.close()));
      return;
    }
    const titles = ["Confluence target", "Account and token", "Local folders", "Verify and save"];
    contentEl.createEl("p", { text: t("Step {step} of 4: {title}", { step: this.step + 1, title: t(titles[this.step]) }), attr: { "aria-live": "polite" } });
    contentEl.createEl("p", { text: t("Changes apply only when you save the connection.") });
    const text = (name, key) => renderConnectionText(contentEl, t, name, key,
      this.draft[key], value => this.change(key, value), this.busy);
    if (this.step === 0) {
      text("Confluence folder URL", "folderUrl", "https://example.atlassian.net/wiki/spaces/DOC/folder/1234");
    } else if (this.step === 1) {
      text("Atlassian email", "email", "name@example.com");
      new Setting(contentEl).setName(t("Confluence API token"))
        .addComponent(el => new SecretComponent(plugin.app, el).setValue(this.draft.secretId)
          .onChange(value => this.change("secretId", value ?? "")));
      renderTokenHelp(contentEl, t);
      contentEl.createEl("p", { text: t("Secret edits are saved even if setup is cancelled.") });
    } else if (this.step === 2) {
      renderWorkspaceFolders(contentEl, plugin, t, () => this.draft, (key, value) => this.change(key, value), this.busy,
        () => this.guard(setupFingerprint(this.draft)));
      renderOfflineHtmlSetting(contentEl, t, this.draft, this.busy, value => this.change('downloadHtml', value));
    } else {
      for (const [label, key] of [["Confluence folder URL", "folderUrl"], ["Atlassian email", "email"],
        ["Source vault folder", "source"], ["Import vault folder", "inbox"]]) {
        new Setting(contentEl).setName(t(label)).setDesc(this.draft[key]);
      }
      if (this.draft.downloadHtml) contentEl.createEl('p', {text:t('Download offline HTML with guides')});
      contentEl.createEl("p", { text: t("Checks read access only; creates no test pages. Publishing permissions are checked when publishing.") });
      contentEl.createEl('p',{text:t(manualUploadState(plugin.data.settings))});
      new Setting(contentEl).addButton(button => button.setButtonText(t("Run read-only check")).setDisabled(this.busy)
        .onClick(() => this.verify()));
      if (this.verified?.ok) contentEl.createEl("p", { text: t("Read access verified. {count} source Markdown notes found.", { count: this.verified.noteCount }) });
    }
    mountReviewProgress(this, contentEl);
    if (this.issue) {
      this.issueContainer = contentEl.createDiv();
      this.issueContainer.createEl("p", { text: t(SETUP_ISSUES[this.issue][0]), attr: { role: "alert" } });
      this.issueContainer.createEl("p", { text: t(SETUP_ISSUES[this.issue][1]) });
    }
    if (this.report) {
      this.reportContainer = contentEl.createDiv();
      this.reportContainer.createEl("p", { text: t("Diagnostics contain versions and check outcomes only. Site, account, paths, connection identifiers, tokens and content are excluded.") });
      this.reportContainer.createEl("pre", { text: JSON.stringify(this.report, null, 2), cls: "cfs-setup-report" });
      new Setting(this.reportContainer).addButton(button => button.setButtonText(t("Copy diagnostics")).setDisabled(this.busy)
        .onClick(async () => {
          try { await navigator.clipboard.writeText(JSON.stringify(this.report, null, 2)); new Notice(t("Redacted diagnostics copied.")); }
          catch { new Notice(t("Could not copy diagnostics. Select the displayed report manually.")); }
        }));
    }
    const navigation = new Setting(contentEl);
    navigation.addButton(button => button.setButtonText(t(this.taskOwned ? "Close" : "Cancel")).onClick(() => this.close()));
    if (this.step > 0) navigation.addButton(button => button.setButtonText(t("Back")).setDisabled(this.busy)
      .onClick(() => { this.step--; this.issue = null; this.render(); }));
    if (this.step < 3) navigation.addButton(button => button.setButtonText(t("Next")).setDisabled(this.busy)
      .onClick(() => this.next()));
    else navigation.addButton(button => button.setButtonText(t("Save connection")).setCta()
      .setDisabled(this.busy || !this.verified?.ok).onClick(() => this.save()));
  }

  next() {
    try {
      if (this.step === 0) setupTarget(this.draft);
      else if (this.step === 1) setupAccount(this.app, this.draft);
      else setupFolders(this.app, this.draft);
      this.step++;
      this.issue = null;
    } catch (error) { this.issue = setupIssueCode(error); }
    this.render();
  }

  async verify() {
    if (this.busy || !this.opened) return;
    this.cancelled = false; this.busy = true;
    this.issue = null;
    this.verified = null;
    startReviewProgress(this); this.render();
    const fingerprint = setupFingerprint(this.draft);
    try {
      this.checkConnection();
      const result = await this.plugin.testSetup(this.draft, () => this.guard(fingerprint), modalProgressOptions(this));
      this.guard(fingerprint);
      this.verified = result;
      this.issue = result.checks.find(item => item.status === "fail")?.code;
    } catch (error) { this.issue = setupIssueCode(error); }
    finally {
      this.report = setupDiagnostics(this.plugin, this.verified, this.issue);
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
    }
  }

  async openReview() {
    if (!this.saved || this.busy) return;
    this.busy = true;
    try {
      this.guard(setupFingerprint(this.draft), this.savedSettings);
      // Opening idle review grants no permission and starts no request. A saved
      // setup need not be reverified solely because its five-minute draft proof expired.
      if (await digest(this.app.secretStorage.getSecret(this.draft.secretId) ?? "") !== this.verified.tokenHash) throw new SetupIssue("STALE");
      this.guard(setupFingerprint(this.draft), this.savedSettings);
      if (!requireConnectionEntry(this.plugin, this)) return;
      this.close();
      return await openSyncChanges(this.plugin);
    } catch (error) { this.issue = setupIssueCode(error); }
    finally { this.busy = false; if (this.opened) this.render(); }
  }

  async save() {
    if (this.busy || !this.opened) return;
    this.cancelled = false; this.busy = true;
    this.issue = null;
    startReviewProgress(this); this.progressLocalOnly = true; this.scanProgress.report({ phase: "pathCommit" }); this.render();
    const fingerprint = setupFingerprint(this.draft);
    try {
      this.checkConnection();
      await this.plugin.saveSetup(this.draft, this.verified, this.baseline, expected => this.guard(fingerprint, expected));
      this.connectionContext = connectionContext(this.plugin);
      this.savedSettings = JSON.stringify(this.plugin.data.settings);
      this.saved = true;
      this.onSaved();
    } catch (error) { this.issue = setupIssueCode(error); this.verified = null; }
    finally {
      this.report = setupDiagnostics(this.plugin, this.verified, this.issue);
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
    }
  }
}
