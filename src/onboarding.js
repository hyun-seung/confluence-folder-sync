// Local readiness is deliberately not an authentication proof. Do not cache it:
// SecretStorage and the active connection may change outside this window.
function connectionReadiness(plugin) {
  const result = (ready, issue = null) => ({ ready, issue, context: connectionContext(plugin) });
  if (plugin.unloaded) return result(false, "CANCELLED");
  const settings = plugin.data.settings;
  try { setupTarget(settings); } catch { return result(false, "TARGET"); }
  try { atlassianAccount(settings.email, settings.secretId); } catch { return result(false, "ACCOUNT"); }
  try { configuredFolders(settings.source, settings.inbox); } catch { return result(false, "FOLDERS"); }
  try { validatedConfig(settings); checkConnectionScopes(plugin.data, settings); } catch { return result(false, "FOLDERS"); }
  try { if (!plugin.app.secretStorage.getSecret(settings.secretId)) return result(false, "SECRET"); }
  catch { return result(false, "SECRET"); }
  // Existing files cannot serve as folders, but absent folders are allowed.
  try {
    for (const [key, issue] of [["source", "FOLDERS"], ["inbox", "INBOX"]]) {
      let prefix = "";
      for (const part of vaultPath(settings[key]).split("/")) {
        prefix = prefix ? prefix + "/" + part : part;
        const entry = plugin.app.vault.getAbstractFileByPath?.(prefix);
        if (entry && !Array.isArray(entry.children)) return result(false, issue);
      }
    }
  } catch { return result(false, "FOLDERS"); }
  // A missing source root is recoverable by importing existing linked notes.
  // Neither existing folders nor page mappings are prerequisites for readiness.
  return result(true);
}

function openConnectionSetup(plugin, onSaved = () => {}) {
  if (hasSyncChangesWorkspace(plugin)) {
    const current = plugin.syncTaskSessions.get('setup');
    return openSyncSetup(plugin, onSaved, { fresh: Boolean(current && !current.busy && (current.saved || current.connectionContext !== connectionContext(plugin) || current.baseline !== JSON.stringify(plugin.data.settings))) });
  }
  if (plugin.unloaded) return;
  const current = plugin.connectionSetup;
  if (current?.opened && current.busy) return current;
  if (current?.opened && current.connectionContext === connectionContext(plugin) &&
      current.baseline === JSON.stringify(plugin.data.settings) && !current.saved) {
    current.contentEl.querySelector("textarea,button")?.focus();
    return current;
  }
  current?.close();
  const modal = new SetupModal(plugin, onSaved);
  modal.open();
  return modal;
}

// Continuations must be pure: abandoned reads still invoke their original guard
// at settlement, even after a modal is closed or a newer activation has started.
function assertRemoteOwner(plugin, owner) {
  if (plugin.unloaded || owner && (!owner.opened || owner.cancelled)) {
    const error = new Error("The operation was cancelled. Completed changes are preserved.");
    error.name = "AbortError";
    throw error;
  }
  owner?.checkConnection();
}

// Only a deliberate entry may navigate to setup. Never call this from an async
// read, confirmation or mutation continuation.
function requireConnectionEntry(plugin, owner) {
  if (plugin.unloaded) return false;
  assertRemoteOwner(plugin, owner);
  if (connectionReadiness(plugin).ready) return true;
  owner?.close();
  openConnectionSetup(plugin);
  return false;
}

function activateRemoteConnection(plugin, owner) {
  // A new click can retry a cancelled operation on a still-open modal. Closing,
  // unloading or switching context cannot be undone by an old callback.
  if ((owner && !owner.opened) || plugin.unloaded) assertRemoteOwner(plugin, owner);
  owner?.checkConnection();
  if (owner) owner.cancelled = false;
  if (!requireConnectionEntry(plugin, owner)) throw new SyncError("Connect Confluence before reviewing documents.");
}

function assertRemoteConnection(plugin, owner) {
  assertRemoteOwner(plugin, owner);
  if (!connectionReadiness(plugin).ready) throw new SyncError("Connect Confluence before reviewing documents.");
}

function renderConnectFirst(container, plugin, onConnect) {
  const t = (message, values) => plugin.t(message, values);
  const section = container.createDiv({ cls: "cfs-connect-first" });
  new Setting(section).setName(t("Connect Confluence first"))
    .setDesc(t("Choose your Confluence folder, account and local folders. Then check read access."))
    .addButton(button => button.setButtonText(t("Connect Confluence")).setCta().onClick(onConnect));
  const issue = connectionReadiness(plugin).issue;
  if (issue && SETUP_ISSUES[issue]) section.createEl("p", { cls: "cfs-field-hint", text: t(SETUP_ISSUES[issue][0]) });
  section.createEl("p", { cls: "cfs-field-hint", text: t("Import or upload only the documents you select. Automatic uploads stay off.") });
  return section;
}
