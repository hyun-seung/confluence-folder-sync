# Confluence Folder Sync

English · [한국어](https://github.com/hyun-seung/confluence-folder-sync/blob/main/README.ko.md)

**Read, edit and share Confluence documents from Obsidian.**

Connect a vault folder to Confluence Cloud. Review what changed, then choose the documents to import or upload — directly from desktop Obsidian.

![Review changes and choose documents to upload in Obsidian](https://raw.githubusercontent.com/hyun-seung/confluence-folder-sync/main/assets/sync-review-en.png)

## Your notes. Your folders. Your choice.

- **Keep the structure.** Connect documents and nested folders, including empty folders.
- **See what changed.** Separate imports, uploads and conflicts before applying changes.
- **Keep rich content.** Work with tables, code and image references; publish Mermaid as code or a local image with its source retained.
- **Connect directly.** No relay server, paid add-on or external command needed.

## Get started

1. Install **Confluence Folder Sync** in **Settings → Community plugins → Browse**.
2. Open the plugin and choose **Connect Confluence**. Add a Confluence **folder** URL, your Atlassian email and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) stored in Obsidian.
3. Choose your **Sync folder** and a separate **Backup and copy folder** inside the vault. Check and save the connection.
4. Open **Sync documents → Check changes**, choose **To import** or **To upload**, select documents and confirm.

Requires Obsidian Desktop 1.14+ on Windows, macOS or Linux, and access to the selected Confluence Cloud folder. [Manual installation and updates](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md#install-the-release) are also available.

## Stay in control

In regular sync, select and confirm the documents to change. Automatic uploads start off. Working downloads keep attachments as source links. Separate backup copies can include attachment files.

## Downloading from Confluence

Open **Import / upload → Reset and download again** on a standard or download-only connection. Check the working folder path and document count before confirming. The reset uploads nothing and keeps your connection settings.

- **Reset and download again** verifies a new copy in a temporary folder before replacing the working folder at the same path. An empty remote result stops the reset. After an interruption, resume or restore the previous folder from the same screen.
- **Sync latest changes** appears when you enable **Download only** in settings. This mode disables uploads and automatic sync. It imports changes and verified moves, asks before replacing local edits and creates a verified restore copy for each approved replacement.

If a location change stops, open **Import / upload** and choose **Verify and continue saved changes** or **Reset and download again**. Reset is available here in both connection modes. It skips the remaining moves and retires the interrupted task only after the replacement is verified. Cancelling the confirmation keeps the original task.

**Keep a backup of the previous folder** starts off for each reset. After verification, replaceable old copies go to the vault trash. Local edits, personal files and items missing from the verified remote set stay in a \`Previous-…\` folder under the configured backup location. Turn the option on to keep the entire previous folder. Both choices retain the connection recovery records.

## Need a little more detail?

[User guide](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md) · [Folder changes and recovery](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md#which-download-should-i-use) · [Troubleshooting](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md#troubleshooting) · [Releases](https://github.com/hyun-seung/confluence-folder-sync/releases) · [Report an issue](https://github.com/hyun-seung/confluence-folder-sync/issues)

Developed by **hyunseung** · [MIT License](https://github.com/hyun-seung/confluence-folder-sync/blob/main/LICENSE) · [Changelog](https://github.com/hyun-seung/confluence-folder-sync/blob/main/CHANGELOG.md) · [Development roadmap](https://github.com/hyun-seung/confluence-folder-sync/blob/main/ROADMAP.md)
