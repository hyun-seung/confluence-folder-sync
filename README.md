# Confluence Folder Sync

English · [한국어](https://github.com/hyun-seung/confluence-folder-sync/blob/main/README.ko.md)

**Read, edit and share Confluence documents from Obsidian.**

Connect a vault folder to Confluence Cloud. Review what changed, then choose the documents to import or upload — directly from desktop Obsidian.

![Compare a local note with Confluence beside the list of changed documents](https://raw.githubusercontent.com/hyun-seung/confluence-folder-sync/main/assets/sync-review-en.png)

**2.4.0** · Choose offline HTML during connection setup. Use **Open HTML** in Sync to open a trusted local copy. Downloads make fewer repeated requests and preserve the guide label when reconnecting links.

**2.3.0** · Enable **Download offline HTML with guides** per connection. Review conflicts in sequence, revert edits before uploading and see next steps after an upload denial.

**2.2.0 PC cleanup** — In **Check changes**, back up an unchanged note and move it to Obsidian trash when Confluence confirms its removal. To review several notes and empty folders together, use **Get latest documents → Optional PC cleanup**. All copies are kept by default.

**Publishing titles** — Keep identical filenames in different folders. Choose **Check changes → Review duplicate titles** to review Confluence titles suggested from folder names. Save them on this PC and approve the upload separately. [User guide](GUIDE.md)

**2.0.0 team sync** — Review moves, downloads and uploads together in **Sync plan**. Use **Resolve together** to choose a version per note or check for verified merges. **Stash and pull** sets aside your edits before downloading. [Team guide](GUIDE.md)

**1.2.0 scheduled checks and PC cleanup** — Choose local times in **More sync tools → Scheduled checks on this PC**. Review document moves before cleaning up old folders. PC copies stay in place until you approve cleanup.

**sync workspace** — Once connected, use the ribbon arrows to open the review tab. Keep your current folder and connection. Use **Get latest documents** for team changes, or choose **Select folder** and review **Selected items** before uploading. [Review changes by folder](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md)

## Your notes. Your folders. Your choice.

- **Keep the structure.** Connect documents and nested folders, including empty folders.
- **See what changed.** Separate imports, uploads and conflicts before applying changes.
- **Keep rich content.** Work with tables, code and image references; publish Mermaid as code or a local image with its source retained.
- **Connect directly.** No relay server, paid add-on or external command needed.

## Get started

1. Install **Confluence Folder Sync** in **Settings → Community plugins → Browse**.
2. Open the plugin and choose **Connect Confluence**. Add a Confluence **folder** URL, your Atlassian email and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) stored in Obsidian.
3. Choose your **Sync folder** and a separate **Backup and copy folder** inside the vault. Check and save the connection.
4. Open **Import / upload → Check changes**, choose **To import** or **To upload**, select documents and confirm.

Requires Obsidian Desktop 1.14+ on Windows, macOS or Linux, and access to the selected Confluence Cloud folder. [Manual installation and updates](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md#install-the-release) are also available.

## Stay in control

In regular sync, select and confirm the documents to change. Automatic uploads start off. Working downloads keep attachments as source links. Separate backup copies can include attachment files.

## Downloading from Confluence

Open **Import / upload → Reset and download again** on a standard or download-only connection. Check the working folder path and document count before confirming. The reset reads Confluence and keeps the same target and working folder.

If **Use current names and download** leaves an alias warning, open **Check changes → Folder links** to see the paths and reasons. Choose **Confirm folder links on this PC** to update verified links together without downloading your documents again. You can upload selected documents in unaffected folders immediately. Automatic uploads, whole-folder publication, reordering and remote cleanup remain restricted while any folder uses a fallback name.

- **Reset and download again** verifies a new copy in a temporary folder before replacing the working folder at the same path. If the working folder is missing, reset creates it and any missing parents at the configured path. A new occupant after preview stops installation. An empty remote result stops the reset before creating or replacing the working folder. After an interruption, choose **Resume reset**, **Restore previous folder**, or **Reset and download again**. Starting over ends the previous reset and restores the original folder before a new preview. Temporary files stay at the displayed path.
- **Import / upload → Get latest documents** brings in changed documents and verified moves. Standard connections show a review. **Download only** shows optional cleanup when eligible items exist, asks separately before replacing local edits and offers **Retry remaining downloads** for pending items.
- **Download only** disables uploads. **Automatic downloads** are off by default. Pause and resume without losing the interval. Choose 5, 15, 30 or 60 minutes to download changes while Obsidian is open. Local edits and uncertain links wait for review.

If an operation is running, cancel it and wait for it to stop. You can then reset without resolving individual conflicts. Reset skips old moves, uploads and cleanup requests. On successful replacement it archives interrupted work under `Mappings` in the backup folder and disables automatic uploads. Previous changes already made in Confluence remain in place.

**Keep a backup of the previous folder** starts off for each reset. After verification, replaceable old copies go to the vault trash. Local edits, personal files and items missing from the verified remote set stay in a \`Previous-…\` folder under the configured backup location. Turn the option on to keep the entire previous folder. Both choices retain the connection recovery records.

## Need a little more detail?

[User guide](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md) · [Folder changes and recovery](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md#which-download-should-i-use) · [Troubleshooting](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.md#troubleshooting) · [Releases](https://github.com/hyun-seung/confluence-folder-sync/releases) · [Report an issue](https://github.com/hyun-seung/confluence-folder-sync/issues/new/choose) · [Contributing](https://github.com/hyun-seung/confluence-folder-sync/blob/main/CONTRIBUTING.md) · [Report a vulnerability privately](https://github.com/hyun-seung/confluence-folder-sync/blob/main/SECURITY.md)

Developed by **hyunseung** · [MIT License](https://github.com/hyun-seung/confluence-folder-sync/blob/main/LICENSE) · [Changelog](https://github.com/hyun-seung/confluence-folder-sync/blob/main/CHANGELOG.md) · [Development roadmap](https://github.com/hyun-seung/confluence-folder-sync/blob/main/ROADMAP.md)
