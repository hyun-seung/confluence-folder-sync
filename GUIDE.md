# Confluence Folder Sync — User guide

[Overview](https://github.com/hyun-seung/confluence-folder-sync) · [한국어](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md)

## Team workflows in 2.4.0

Choose **Get latest documents** to download only. Choose **Sync plan** for a two-way review. Checked items across all pages take priority. If nothing is checked, the plan covers all tabs and pages matching the current search and type filter.

1. Check paths, directions and held items. **Start step-by-step sync** asks for each applicable phase separately. Follow verified team moves, pull, then push.
2. Changes between phases are held for review. Confirm the remaining exact matches. Changing the connection or an uncertain write stops the run. **Review unfinished plan** rechecks up to 10,000 pending pull and push selections locally. No approval is retained. New changes exposed by a move may need another review. Resolve conflicts or uncertain links separately.
3. Use **Moves and connections** to find a previous or new path, select verified moves or inspect an individual decision. Cleanup remains separate.

| Goal | Action |
| --- | --- |
| Narrow a review | Right-click a folder or note and choose **Review in Confluence Sync**. A scoped check can skip unrelated bodies and attachment inventories. Naming, parent paths and link validation can still require connection-wide data. |
| Find team edits | **Team updates** searches names, dates and paths. Editor names and times appear when supplied. Automatic and scheduled checks can alert you to a newer version of the active note. |
| Resume a selection | Name a **Work set**. After restarting, check changes again and use **Add to selection**. Only matching imports and uploads return. Up to 20 sets of 1,000 items per connection are stored locally. No transfer approval is saved. |
| Resolve multiple notes | **Restore several from Confluence** changes PC text. **Publish several PC versions** backs up and replaces the reviewed server bodies. No notes start selected. Review uploads with attachments or diagrams separately. |
| Set aside edits | **Stash and pull** saves local text before downloading. Use **History and backups → Stashes**. Preview the combined draft when a verified baseline supports a non-overlapping merge. Restoring the original stash replaces the complete text. |

Each connection keeps the latest 100 stash records separately from ordinary restore copies. Copies live in the configured backup folder. A changed page link or newer PC text blocks direct restoration. Open a backup to copy selected edits manually.

Under **More sync tools**, open **Folder rules**. Paths are relative and restrictions apply to descendants. **Manual only** skips unattended transfers. **Pull only** blocks uploads from that path and broad operations such as full publication, structure updates and remote trash on the connection. Numbered pages in unrelated folders can still be ordered. Use **Sync exclusions** to skip both directions. Changing a folder’s transfer rule disables automatic uploads and downloads. Changing watches, fast checks, on-open checks or ordering alone keeps automatic transfers configured. Check the rules after moving folders. These options do not change Confluence permissions.

### Resolving team changes

- Click a previous count on the home screen to refresh that category. **Diagnostics** groups issues by action and opens the matching inspector. Reviews started from the explorer keep their scope through **Get latest documents** and the follow-up check. Choose **Check entire folder** for moves or link updates outside that path.
- After a full check, `=` on a folder means the last review found no changes. `↓` marks downloads, `↑` uploads, `!` items needing attention and `·` local activity since the check.
- Choose **View edit history** in a note’s details to see available editor names and dates. Compare a revision with the previous available revision without changing either copy.
- Group **Team updates** by day, editor or change type. Opening a change from this list marks it as seen locally. The last 2,000 digests are kept.
- **Resolve together** starts with every item skipped. Choose a direction per note or across the whole list. **Check for safe merges** selects previously skipped notes with verified non-overlapping drafts. Review the draft and directions before confirming. Merges stay on this PC until a separate upload. Review attachments separately.

Optional settings start off. **Fast automatic checks** can reuse empty inventories for unchanged notes for 15 minutes after a full automatic check, with automatic publication off. Attachment-only additions can appear later. Use **Check changes** to refresh now. Uploads and downloads always use fresh verification. **Check version when opening a note** uses recent results or reads metadata after a short pause. Rapid tab switches and active operations can skip a check. **Watch folder** adds a separate alert to scheduled checks. Enable the schedule separately.

Enable **Include team folder rules** in template sharing to include relative paths, exclusions, restrictions and page order preferences. Review folder names before sharing. Watch lists and automatic checks remain local.

### Review unchanged notes with diagrams

**Unchanged source · Check diagram** flags unchanged Markdown with a previous Mermaid image and different conversion inputs. Rendering can vary across PCs and links may also have changed. Open **Review diagrams** to inspect them separately. The changed items and upload lists omit them. Page, folder and search-result bulk selection, automatic uploads and sync plans started without a selection skip them. Check a note individually to upload it.

### Recheck a selection

Run **Check changes** again in the same connection, scope and mode to retain verified import and upload selections. If the initial comparison before applying detects changes, the batch stops before writing and refreshes the review. **Review again** shows previously selected items that need another look. Missing items and changed identities are never selected automatically. Check your choices and confirm again.

If the refresh fails, choose **Retry selection check** in the same review session. This repeats the comparison in the same scope and mode. It never repeats a completed transfer. Ending the review session or switching connections discards the temporary selection information.

For ordinary edits to existing pages, the pre-apply check focuses content conversion and attachment inventory reads on the selected notes for both import and upload, including reviews opened from the file explorer. Names and paths across the folder still participate in collision and link checks. Moves, unpublished dependencies and page ordering can require a broader comparison.

When importing updates to existing notes, the plugin fetches the page body and attachment list in parallel. It checks for changes before saving a backup and again just before replacing the local file. The final check also runs when backups are off.

### Keep local filenames and use distinct Confluence titles

1. Choose **Check changes → Review duplicate titles** or open a **Duplicate document title** item in **Needs attention**. The review groups paths that share a title.
2. For example, `01. Alpha/00. Overview.md` suggests `00. Alpha Overview`. If that title is taken, the suggestion can include another parent folder. Edit the suggestions as needed. Linked pages, local-only notes and notes in download-only folders keep their titles. Choose **Check entire folder** if the review covers only some paths.
3. Choose **Include other duplicate titles** to edit several groups at once. Choose **Review this title only** to exclude those groups from the save. An invalid title shows a reason under its field.
4. Turn off automatic publication if enabled. Choose **Review Confluence titles → Save titles and recheck**. This saves the preference for this connection on this PC. Local filenames, content and links stay unchanged.
5. Review the publishing titles, select the notes to upload and approve the upload.

**Publishing title already in use** can appear even with a single local note if Confluence already uses that title. Choose a new publishing title for a separate document. If the existing page is the same document, choose **Review saved document links** to compare the path and page. When a file already occupies the same path, review its connection first. Even if the local note is preselected, you must choose and review the remote page yourself.

Downloads and full resets keep the local filename when the saved page ID and published title still match. A new PC without this mapping uses the Confluence title as its filename.

### Keep private notes out of uploads

Set `confluence-sync-publish: false` in a note's frontmatter or add `<!-- cfs:local-only -->` to its body to hold the whole note back from publication. Use **Sync exclusions** to skip downloads as well. Existing remote content stays in place.

## Sync workspace

Once connected, use the two-arrow ribbon icon to open the sync tab or return to your existing review. Opening the tab does not read or transfer documents. Click the connection name to switch connections.

| Goal | Action |
| --- | --- |
| Compare both sides | Choose **Check changes**, select a document and inspect the differences. |
| Download team edits and moves | Choose **Get latest documents**. Download-only connections hide upload actions. |
| Publish your edits | Choose **Review uploads**, select files or folders, then check **Selected items**. |
| Restore a local backup | Open **History and backups** in the header. |
| Check permissions or adjust exclusions | Open **More sync tools → Check scope and exclusions**. |
| Repair a link or download into a new folder | Open **More sync tools → Recovery and new copies**. |
| Compare earlier page versions or save separate copies | Open **More sync tools → Page versions and snapshots**. |
| Replace the working folder after verifying a fresh copy | Choose **Reset and download again** on the start screen. During review, look under **More sync tools → Recovery and new copies**. |

A wide view shows the change categories, file tree and comparison side by side. In a narrow pane, scroll the category strip horizontally or use the arrow keys. Conflict drafts indicate whether the text matches the PC or Confluence, combines edits or contains custom text. Choosing a draft, saving locally and uploading are separate actions.

## Read text and link changes

Select a note under **Check changes**. **Document view** formats supported headings, lists, quotes and emphasis. **Content view** focuses on text, links and table differences. Plain text can open directly. Code and unsupported syntax stay visible as source. Use **Compare source** to inspect the original Markdown paths and Confluence addresses. Switching views preserves selections and drafts.

For **To upload**, compare the current Confluence page with the PC note to upload. A green **+** marks additions from your PC. A red **−** marks what the upload would remove. For **To import**, the PC note comes first and Confluence supplies the changes. Tables and links follow the same order.

![Text edits and changed destinations above a collapsed group of equivalent links](assets/link-diff-en.png)

- Expand folded links to inspect both addresses. Folding requires a unique saved page ID and file mapping in this connection and matching fragments. A matching label alone is insufficient. This check makes no additional server requests.
- **Link destination changed** shows the previous and new files or page IDs. Unverified links show **Check link destination** or their original markup. Label edits and changes to surrounding text remain visible.
- Simple tables highlight changed cells. Code blocks keep their literal text. For changed image references, compare filenames and expand **Preview PC image** for supported local images. The viewer never fetches external images.
- Folding only changes the display. The original sync checks, conflict decisions and saved content still apply. Review the source for complex Markdown or uncertain mappings.

### Read table and path changes

- Tables keep the column names beside the values. Simple tables with 5–32 columns show changed fields first, with the first value above them when it stayed the same. Expand **Full row** for all columns. Complex tables or changes to the column structure fall back to source.
- Whitespace comparisons use `·` for spaces and `⇥` for tabs. These are display marks only. Narrow panes stack the two versions with a label for each side.
- Path comparisons show the common folder once above the old and new paths. A retained ID appears once. Check both IDs for a replacement. For a batch of connection changes, review the counts for paths, IDs, preserved edits and separate content reviews. One item can count toward multiple totals.

![Two changed columns in a six-column table](assets/table-diff-en.png)

## Review changes by folder

Keep your existing connection and working folder after upgrading. You can skip resetting and downloading the folder again. On a two-way connection, open **Sync tab → Check changes** and review any interrupted work first. To receive team changes, choose **Get latest documents**. Check the paths before approving a move.

When the counter restarts at **Reading page content** after the page details check, the plugin is checking changed content. If a batch is denied during a partial review, the counter advances as each page is checked. Unverified documents stay pending. Check their location and access permissions before retrying.

The existing **Check documents to upload** shortcut opens the **To upload** tab in the same list. Opening the tab does not publish anything. Click the connection name in the header or use **Add or manage connections** in settings to add or switch connections. Expand **Confluence management and full publication** in settings to review remote items or publish the entire folder.

| Goal | Action |
| --- | --- |
| Download team edits | Choose **Get latest documents**, review verified moves and text changes, then approve. |
| Upload a folder | Choose **Review uploads**, expand the folder and choose **Select folder**. Check the final paths before uploading. |
| Inspect one path | Right-click a note or folder in Obsidian and choose **Review in Confluence Sync**. This checks the connection and filters the results to that path. |
| Resolve edits on both sides | Open **Both edited → Compare and merge** to review overlapping changes first. Saving and publishing each require confirmation. |

In **Changed items**, click a filename to see paths, connection details and available text differences. These appear on the right in a wide window. In a narrow window, choose **Back to list** to return. With a filename focused, press ↑ or ↓ to browse and Space to toggle selection.

**PC edits kept** lists local-only edits that were preserved. **Both edited** identifies changes to both bodies. **Could not check** means the lookup failed. Check access, then use **Recheck access**. If the note is still in the list, the review opens its details. The app keeps only import and upload selections it can verify are unchanged. Select any newly accessible notes yourself.

Use **All types** to filter additions, edits, moves or renames. **Collapse folders** and **Expand folders** affect this page. Drag the divider in a wide pane or focus it and use the arrow keys. Double-click or press Enter to reset it. The pane remembers the width and comparison mode during the session.

From the list or comparison pane, use Ctrl+F (⌘F on Mac) to search. Alt+↓ or Alt+↑ (Option on Mac) moves between notes edited on both sides. This clears search and type filters while retaining selections.

Search the loaded review by name, old or new path, page ID, or a Confluence page or folder URL from the connected site. Use `id:501` for an exact ID match. Search uses no extra server requests. Category counts follow the search while **Selected items** counts all checked items. If the current category has no matches, choose **Show results in all groups**.

Open **Selected items** to clear the previous search and review checked items across folders and pages. Inspecting a file leaves its checkbox unchanged. You can also choose **Select item** in the detail pane. Review and apply imports, uploads and connection changes separately.

A means added, M modified, R moved or reconnected, D missing locally, ! needs attention and ? unavailable. D and ? never authorize remote deletion.

**Select folder** includes eligible descendants on every page matching the current search and category. Other selections are retained. Choose **Clear all selections** first to work on just one folder. Use **Undo clear** in the same review before making another selection. Apply each direction separately.

### Match Confluence locations

1. In **Check changes**, look for **Match Confluence locations**. It appears for verified same-ID moves with unchanged local inputs. Clear search and filters and open the connection and location changes group.
2. **Review locations only** updates verified paths and affected internal links. Choose **Review moves and downloads** to bring in content updates as well. Both actions cover the whole connection. Check the old and new paths before confirming. Review local edits and uncertain connections separately.
3. Open **Previous folders still on this PC → Review empty folders**. Removing an old location requires a match between the most recent completed move, its backup and current mappings. Include any verified empty subfolders in your selection. Folders with files and the new destinations stay in place. This cleanup leaves Confluence untouched.

For one note, switch between **Differences**, **PC note** and **Confluence vN** in its details. These views reuse the reviewed snapshots. On eligible incoming notes, choose **Import just this note** and confirm the path and version. Other import and upload selections are restored only if they still match after rechecking.

### Use one complete version

In **Check changes**, open a note under **Both edited** or **PC edits kept**. If you want to keep working locally, you can simply close the review.

| Goal | Action | Result after confirmation |
| --- | --- | --- |
| Share my note with the team | **Upload my PC version → Back up and publish** | Back up the current Confluence body and publish to the same page ID. |
| Use the team version | **Take Confluence version** | Check the backup option and replace just this PC note. |
| Keep parts of each | **Compare and merge** | Review the draft, save it locally and approve any upload separately. |

Check the path and version before confirming. Other checked notes are excluded. Uploading replaces any teammate edits missing from your copy. The remote body backup goes under `Remote backups` in the configured backup folder. Related attachments may be uploaded. The backup excludes attachment binaries. Download-only connections cannot publish. Resolve pending moves, mapping issues and unpublished dependencies in the regular review first.

After uploading one note, expand **Confluence vN body backup location** to copy the path of the previous version’s backup.

### When a teammate publishes during review

If the pre-write check for an ordinary import or upload detects a newer version of the same note, the operation stops. The list refreshes and opens the changed note when available. Other selections are restored only if they still match.

In the comparison window, finish any open section edits with **Apply section**, then choose **Compare latest version**. Expand **Changes since** to review the two Confluence versions. Choices carry over only for identical sections at the same positions on a verified common baseline. Copy any manual edits you still need from **Previous draft**. These drafts are temporary and belong to the current review. If the PC file, attachments or connection also changed, copy your draft somewhere safe and check changes again.

### Merge edits on both sides

- **Compare and merge** preselects one-sided edits when the historical Confluence version matches the PC baseline and the edits can be located reliably. Identical edits appear once. Review each difference manually when moves, deletions, attachments or uncertain baselines prevent automatic choices.

Suppose you changed the owner and date while a colleague changed the date and location. If these are distinct sections, the draft keeps the new owner and location and shows just the date for review.

1. Expand **Before both edits** to see the original date. Choose **Use PC section** or **Use Confluence section**. To combine both versions, choose **Edit section** and then **Apply section**. Saving waits for open section edits.
2. Use **Next undecided section** to find remaining decisions. With at least two left, **Use Confluence for N undecided sections** fills the remaining sections while keeping your choices. **Show all differences** lets you change the preselected choices.
   Expand **Compare edits and preview the result** to see **PC edits** and **Confluence edits** against the same earlier version. Check **What changes on this PC** before saving. If the common version cannot be verified, use **Preview saved result** to compare the draft with the PC note.
3. **Save chosen text on this PC** accepts the current Confluence version as the new comparison baseline. A restore copy is enabled by default. To share your draft, choose **Save and review upload** and approve the upload separately. Download-only connections save locally.

Expand **Choose or edit the whole note** for whole-document actions. Editing the entire draft directly fills undecided sections with PC text, so review the full result. **Reset to suggested choices** replaces your selections and manual edits. **Undo draft change** returns to the previous draft before saving.

### Review or restore several notes

- On a standard connection, **Take Confluence version** or **Upload my PC version** advances to the next eligible note in the same filtered list. Each action checks the note again before applying. Remaining rows come from the last check. The list refreshes at the end or when you choose **Finish and recheck**. Pending ordering or held items can require an earlier refresh.
- In **Both edited** or **PC edits kept**, check multiple notes to resolve together. Changing tabs or filters clears these choices. Regular upload selections are separate.
- In **To upload**, use **Revert to Confluence version** or **Revert several PC edits** to discard local text edits without uploading. These actions require a verified link and exclude new notes, moves and renames.

In **Both edited** and **PC edits kept**, the PC note stays on the left and Confluence stays on the right. **Preview saved result** shows headings, lists and tables without loading images or running diagrams. Check exact links and source text in the editor.

1. In **Compare and merge**, choose sections and use **Save and open next note** to continue in the same category. **Skip for now** leaves the note untouched. **Previous note** returns to an earlier unresolved note. Standard connections refresh the list when you finish.
2. With at least two eligible notes in the list, use **Restore several from Confluence**. Nothing starts selected. Search by name, path, page ID or version (for example, `v3`), or filter by status. **Select results** adds only visible matches. If any selections are hidden, **Review all selected notes** shows the complete selection first. Check paths and versions before confirming. Check the backup option. Only PC notes change. If interrupted, keep verified saves and recheck remaining items.
3. Use **Undo draft change** before saving. If you kept a backup, expand **Review or undo saved changes** and choose a note. If the note has changed since the save, open the backup and compare manually.

Reopen the comparison and choose **Resume unsaved draft** to retrieve an unfinished edit. The review keeps up to 20 drafts in memory. Drafts are unavailable after the relevant content or connection changes, the review session ends or the app restarts.

Outside the editor, use Alt+1 or Alt+2 for the PC or Confluence section and Alt+↑/↓ to change notes. Ctrl+Enter or ⌘+Enter opens the save confirmation.

### Compare and restore a note

Choose **Note backups** in the document details to see local backups for the same path and connection, newest first. **View history and backups** searches filenames and paths across all retained records, including those beyond the first 30.

Choose **Compare backup** to see the current note beside the local backup. If you edited the note after that replacement, open the backup and copy the parts you need. **Restore this backup** requires the note to match its state immediately after the replacement. A restore applies locally. Check changes again afterward.

### Choose the sync scope

Use checkboxes for a single operation. To exclude a path from future checks, choose **Exclude a file or folder from sync → Review exclusion** in the document details. Resolve pending moves or reconnections first. Choose **Preview exclusions** and check the affected descendants before selecting **Save exclusion rules**. Saving turns off automatic uploads and clears the review and selections. Existing files and links are kept.

Regular checks can skip remote bodies for verified notes whose version, local text, attachment inventory and connection still match. Attachment metadata is checked separately. Choose **More sync tools → Check scope and exclusions → Check all content** for a full comparison. Open **History and backups** from the header.

### When items change after review

Selected imports and uploads recheck the connection, destination, document ID and reviewed changes. Both selected imports and latest downloads check local attachments and conversion settings before replacing text. If an attachment changed during a download, inspect any applied edits and backups, then check changes again.

Two moves to paths that differ only in case or Unicode normalization are held for review. Check their old and new paths and page IDs in the location review. Give the documents distinct paths in Confluence and refresh. Independent downloads can proceed separately.

### After a transfer

A successful selected import or upload refreshes the review. Transferred pages get a body check. Other pages use the usual change checks. Selections for the opposite direction return only when the same connection, IDs, paths and comparison evidence still match. Confirm again to apply them. Review moves and reconnections separately.

If you selected uploads before choosing **Get latest documents**, the plugin rechecks both directions even when there is nothing to download. If any selections could not be restored, review **Changed items** and select the documents you still want to upload. Cancelling at the download confirmation keeps your previous review and selections.

If refresh fails, check the completed count before retrying. Recheck remaining changes or use **Review interrupted task** for a recorded interruption. Progress estimates cover only the current step and appear once enough items have completed. Estimates disappear during pauses and extended waits.

### Reading the counts after reopening

**Last full check** shows the time and counts for downloads, uploads, connection or location changes, and items to review. If you subsequently checked downloads only, **Last download check** appears separately. The upload count still refers to the full check. Retrying selected items preserves those results.

The summary is local to this PC, vault and connection. It excludes document names, paths, content, selections and approvals. Choose **Check changes** for a current list. Interrupted operations take priority over these counts.

### Changes in File Explorer

After a review, Obsidian's File Explorer shows the last known state of the active connection. Folder counts include changes to the folder itself and its descendants.

| Mark | Meaning |
| --- | --- |
| ↓ / ↑ | Download / upload |
| R / ! | Move or reconnect / needs attention |
| • | Several kinds of changes in a folder |
| · | Local activity detected. Refresh the review. |

Notes that do not yet exist on this PC contribute to their parent folder's count. For connections using the two-way review screen, you can return to a review in several ways.

- Click a **note badge** for its details or a **folder badge** for changes under that folder. Choose **Back to list** and then **Show all changes** to clear the path filter.
- Right-click a note or folder and choose **Show last Confluence review for this path**. For the open note, use **Show last Confluence review for active note** in the command palette.
- Click the **selected count** in the status bar to clear the search and see selections across folders. During a task or pending confirmation, click the task status to return to it.

These shortcuts reuse the current session without contacting Confluence or changing documents. Run **Check changes** for the latest remote state, after local activity on the path or when no review is available. The **Review in Confluence Sync** context menu action runs a fresh connection check. Apply or clear outstanding selections first. Badges on download-only connections are informational.

### Pause and resume

- In a workspace tab or popout, **Pause task** is available while checking for changes and downloading multiple documents. Active reads or the current document save finish first. While Obsidian is running, reopen the task from the status bar and choose **Resume task**.
- **Cancel** stops the task and keeps completed work. After an interrupted apply, choose **Review interrupted task**, even after restarting Obsidian. History keeps identifiers and comparison details for the last tracked operation per connection, up to 10,000 items.
- For selected imports and uploads, only items that still match the previous selection are checked again for you. For **Get latest documents**, review the remaining changes in the original scope. A new confirmation is required before applying anything. Dedicated move and reset recovery screens take priority.
- Before importing selected pages, the plugin rechecks attachment inventories for those pages, their ancestors and items whose status has changed. All names and locations remain subject to validation. Choose **Check changes** for a fresh inventory across the connection.

## Get latest documents

Choose **Sync tab → Get latest documents** to update notes and verified locations in the same folder. Use a reset when you want to replace the folder with a fresh copy.

### Download-only connections

Use **Get latest documents** for daily updates. To replace the whole folder, expand **Reset and download again** and review the backup option before starting.

- Enable **Download only** in settings to disable uploads. Review the backup option before confirming replacement of local edits. Scheduled downloads leave local edits in place.
- **Automatic downloads** are off by default. After connecting, select 5, 15, 30 or 60 minutes and confirm. The plugin checks at startup and at that interval while Obsidian is open. Edited notes, missing local notes and uncertain links wait for review.
- **Pause automatic downloads** keeps the interval and stays paused after restart. Use **Resume automatic downloads** on the same connection when ready. Wait for an active download to finish before changing its schedule.
- If automatic saving fails, independent notes can still download when the new file is absent or the existing text is unchanged. The failed note and its descendants wait. An uncertain write or changed connection stops the operation.
- Expand **Can retry** or **Needs your review**. Open the local note or Confluence page with the available buttons. Where both texts are available, expanding the comparison reads the latest versions without modifying the note.
- **Last successful download** records a full pass with no outstanding items. A partial retry keeps this timestamp. A page retry can skip unrelated current-format notes and their attachment lists. Use **Get latest documents** to check all attachments.
- Expand the remaining items to check the cause. After resolving access or connection issues, choose **Retry remaining downloads**. Completed downloads and unrelated new changes are skipped. A 404 response alone never authorizes deletion.
- Open **History and backups → Previous folders and temporary files** to check previous folders and backup size. You can select unchanged temporary notes recorded by stopped downloads and move them to the trash. Previous folders and files without a matching record are kept.

### Standard connections

In **Sync tab → Get latest documents**, review eligible downloads and same-ID location changes with unchanged local inputs together. Confirmation lists old/new paths, page IDs and versions, content replacements, internal-link changes and the backup policy. This reviews all eligible changes in the connection, not just the current search or selection. Use the existing selected-item import for a smaller scope.

After approval, the existing recovery writer updates locations and links. A fresh comparison then imports only approved content. Changed remote bodies, attachments, local edits or connections stop the operation; completed moves remain. Use **Review remaining changes** for a new review. Two-sided edits, replacement IDs, inaccessible connections and occupied paths require separate attention. Confluence pages and folders stay unchanged. Only old PC folders you select under **Optional PC cleanup** can be removed, after an empty-folder check. Restarting the app does not replay a content approval.

The final comparison remains in the review with location/import/remaining counts. Each connection target's last full/download review mode is saved across app restarts, without changing permissions or automatic publication. A new remote target or local source without a remembered mode uses the default; no review, selection or write approval is restored. Exceptional tools share **Advanced tools → Recovery and new copies**. Conflict rows explain known causes and offer the local document alongside existing text comparison and connection review.

Fresh imports no longer scan all saved files at every network poll. Start, actual write boundaries, row commits and completion retain disk verification. A bounded memory cache reuses only conversions with identical inputs between reviews; remote bodies, attachment inventories and access are still read afresh. Read concurrency stays at most four and decreases on throttling or repeated slow responses.

**More sync tools → Last automatic check** shows the longest stage of the last successful automatic run. For completed saves, the slowest folder by total save time appears locally. Parallel reads are excluded from folder totals.

**Time breakdown** shows phase durations and a separate, non-overlapping read-wait/retry-wait/other breakdown of the same elapsed time. Do not add the two breakdowns. Other time is not measured CPU time. Use **Copy timing report** to share numeric elapsed time, phase durations and GET response counts after a slow run. The report excludes document names, paths, URLs, content and credentials; clipboard denial leaves it uncopied and shows an explanation. Only numeric summaries remain in memory after completion. Synthetic measurements are not live-server timing guarantees.


## Which download should I use?

**Import keeps your existing files and folders. It does not erase the old tree and replace it with Confluence.**

| What you need | Choose | What happens |
| --- | --- | --- |
| New documents or updated text | **Sync documents → Check changes → To import** | Adds selected documents/folders or updates linked notes after review. Local edits and remote edits together need conflict review. |
| Existing pages moved or renamed in Confluence | **Check changes → Connections and locations** | Review old/new paths together, then apply without replacing local text or its comparison baseline. |
| Confluence was rebuilt with new page IDs | **Check changes → Connections and locations** | Compare replacement candidates and confirm document identity explicitly. Connection repair preserves local text; differing bodies require a separate content review. |
| A fresh copy in the same folder | **Sync tab → Reset and download again** | Installs a verified copy at the configured path in either mode, creating the folder if missing. If there is interrupted work, reset archives it and disables automatic uploads. Full folder backup starts off. Local edits and personal files are kept separately. |
| A fresh copy in another folder | **Download to a new folder** | Downloads into an empty new location and uses it as the working folder. Previous files remain. |

**Reset and download again** can recover renamed or moved folders when the connection root, space and folder IDs still match, even on a PC with no previous links. A move that keeps the Confluence title also keeps the local alias. Review the folder count and sample paths before confirming. Recovery leaves Confluence content and metadata untouched and turns off automatic uploads.

If saved aliases refer to another root, space or folder ID, or have an invalid format, reset can still verify the actual folders and paths. Check the root ID, example paths and affected document count before choosing **Use current names and download**. Downloads use the visible Confluence names without copying settings from another PC. To upload from a regular connection, follow these steps.

1. Expand **Check changes → Folder links** to see paths, folder IDs and reasons. You can upload selected documents in unaffected folders immediately.
2. Choose **Confirm folder links on this PC** to approve verified links together. When a stored root ID differs, the plugin checks the live space, folder ID, ancestry, unique ownership, reset receipt and unchanged alias metadata. It keeps using the current name. A corrected or removed alias can also be reconciled if the local name matches. This step changes only local connection records.
3. Choose documents to upload from the refreshed review. For renamed folders, compare the old and new paths. Pages keep their IDs and previous folders stay in Confluence.

Mismatched folder or space IDs, malformed aliases, shared ownership and failed reads can block a branch. Check the connection root and access before reviewing again. Automatic uploads, whole-folder publication, reordering and remote cleanup remain restricted even after confirmation while any folder uses a fallback name.

One failed folder lookup can affect many documents. Check the displayed folder ID, parent and access in Confluence. A conflicting path or mismatched live folder ID also stops replacement. Keep the existing folder and retry without linking each document individually.

Remote moves are reviewed in the same check-changes window before importing or uploading those documents. Recovery and reload keep previous folders for a separately approved cleanup. A local note deleted before upload cannot be recovered from Confluence unless its content was previously published.

Publish a selected Obsidian vault folder to Confluence Cloud. Preview remote edits and save new Confluence pages as local Markdown copies. Processing runs in desktop Obsidian and connects directly to Atlassian. The plugin requires no external command, Python runtime, paid Obsidian add-on, or relay server.

Source and development history are available on [GitHub](https://github.com/hyun-seung/confluence-folder-sync). Developed by **hyunseung**. Released under the [MIT License](LICENSE). Submitted and published to [Obsidian Community](https://community.obsidian.md/plugins/confluence-folder-sync) on 2026-11-26. The listing shows the current automated review and installation status. Automated review and publication are separate from manual review by Obsidian staff.

## Review moves and replacement connections (0.31.1)

Use **Check changes → Connections and locations → Review connection changes**. The review shows each old/new path, old/new page ID, preserved local edits and any separate content review. Select related parent/child changes together. Nothing is selected automatically. Applying recovery changes only this PC's files, links and connection records; it does not publish Confluence bodies or delete pages. Opening the review does not move files.

Normal reviewed publication follows tracked local moves and title changes with the existing page ID. An external file move offers an explicit candidate only when the stored source and publication-input hashes can verify it. A changed or ambiguous copy needs further review; the plugin never deletes/recreates a mapped page merely because move tracking is missing. If Obsidian's index differs from the physical folder, wait for its file list to refresh and check again before publishing.

A replaced page ID is never linked automatically from title or body similarity. Compare the candidate URLs, paths, body and attachment evidence, then explicitly confirm identity. Matching attachment metadata does not prove identical bytes; copied documents can have identical content. A missing old page is unavailable, not proven deleted. Permission/read failures remain blocked. When retained local text differs, connection repair keeps it and its original baseline and requires **Needs attention → Compare both versions** before publication. If the old baseline is unavailable, that absence is shown instead of reading an unrelated version from the replacement ID.

Supported internal Markdown and wiki links within the configured source are projected and reviewed with each move; aliases, anchors, code and frontmatter are preserved. Ambiguous or unsupported affected syntax blocks application. Links outside that source are not rewritten. Case-only and Unicode-equivalent path changes require an explicit intermediate rename before recovery to avoid platform-dependent overwrites.

A verified connection/path backup and durable per-action record precede local changes. Interrupted moves resume from verified files and saved results; changed settings, remote state or local edits invalidate continuation. Completion rechecks the remote snapshot and local paths, then reloads normal changes with remaining connections, conflicts, uploads and imports counted. Old files/folders require their own local cleanup review; remote old folders require the existing ownership/backup/empty-folder trash review. Recovery itself never performs either cleanup. **Download to a new folder** remains an exceptional clean-copy option, and PC-specific plugin data files do not need copying between machines.

## Review changes alongside other work (0.33.0)

**Check changes** opens a nonmodal workspace tab beside the editor. Reopening reuses the current review and selections. Choose **Open in separate window**, or the **Open sync changes in separate window** command, to detach it. Moving the review retains its results, selections, candidate confirmations and backup choice. An existing idle modal can also transfer through **Open in separate window**.

Opening or moving a review starts no remote request or synchronization. Run **Check changes** explicitly. Workspace restoration starts idle. Reopen interrupted selections through a fresh review. The workspace stores no document text or write approval. While Obsidian stays open, closing the tab or popout hides the task: checks, connection verification and already-approved imports/uploads/location changes continue. Reopening reconnects to the same progress, draft, review and selections without another request. Use the Confluence status-bar item to reopen active work or its result. **Cancel** requests cancellation; plugin unload/app exit stops the session and existing durable recovery records preserve completed or uncertain writes. Restarted apps start idle and never automatically resume writes.

If preparation reaches a new final confirmation while hidden, the status bar shows **confirmation needed**. Reopen the task and choose **Review prepared changes** to approve or decline it. The hidden task never approves changes or opens a blocking confirmation on its own.

You can edit documents during review; applying still revalidates current files and remote state. A connection change invalidates old selections, candidate choices and backup consent and requires an explicit recheck. Final write/content-replacement confirmations remain explicit.

## Download-focused review (0.33.0)

Choose **More sync tools → Check scope and exclusions → Check downloads** in the changes tab when this PC mainly downloads. Remote structure/content and local edits are still checked, while upload conversion for unrelated local notes and page-order review are skipped. Existing import candidates and location-recovery notes retain publication-input validation. An empty local destination needs no upload conversion. Use **Check changes** for a full review before uploading.

When applying downloads, the final content and attachment review is limited to selected documents. Names, locations and folder dependencies still include unselected pages so destination collision checks remain in place.

Large reviews display 50 items per page and retain selections across pages. **Select this page** and **Deselect this page** affect eligible items on the current page, including collapsed folders. **Select all matching changes** includes every eligible item matching the current search and category across pages. Page and folder toggles and bulk selection leave individual diagram review checkboxes as they are. Choose **Review selection** in the footer to check selections outside this page. Import and upload confirmations count off-page items included in this action separately from selections for other actions. Changing the search or category returns to the first page without querying the server. Reopening the same task retains its last tab or separate-window host, page and selections.

Attachment inventories are read with at most four concurrent requests and reused within that review. Fresh checks before writes remain mandatory. This reduces serial waiting and conversion work; it does not promise fewer requests or a fixed completion time. Local edits, changed assets, occupied paths and uncertain connections remain protected.

## Follow remote locations without local edits

The integrated **Get latest documents** includes same-ID moves whose local text, attachments and conversion inputs still match their baseline, together with their required folders. Use **Connections and locations** to review and apply locations alone while keeping the local body. Changed remote bodies can then be imported separately or through the integrated flow described above.

Occupied paths, local edits, missing baselines, replacement IDs and uncertain ownership remain in individual review. No unrelated file or old folder is deleted.

## Numbered document order (0.32.0)

Use filenames such as `01. Document.md`, then expand **Numbered document order** in the normal **Check changes** review to compare each folder's current and numeric order. Numbers are never assigned automatically. Use Obsidian's name sort for the local file list.

- **Upload:** the default **Order numbered pages after upload** applies reviewed positions in affected folders after the selected title changes/new pages publish successfully. Final confirmation includes this ordering. Partial uploads defer order when other titles still differ. New parents or parent moves need a subsequent ordinary change review before ordering.
- **Order only:** select several ready folder orders and choose **Apply selected page orders**, even when their bodies are unchanged. Only positions change; page IDs, text, attachments and local files remain intact.
- **Download:** renamed numbered documents follow existing page IDs through **Connections and locations**. Review that recovery before downloading; existing files, comparison baselines and local edits are retained. Unrelated occupied paths never get overwritten or silently linked. Independent body edits retain separate conflict review. A remote position-only change creates no duplicate imports.

Numeric prefixes (`00.`, `02.`, `10.`) are compared within one parent. `02.` and `2.` are duplicates and block that order. Numbered managed pages must form one contiguous run: an intervening unmanaged page, unnumbered item or folder blocks ordering, preserving other visible slots. Folder sibling positions are not supported.

Changed titles, sibling order, ancestor positions, mappings or physical local filenames invalidate a review. The saved before-order and move checkpoints are verified before writes. Lost responses are reconciled from exact remote state; uncertain moves are never blindly retried. **Check and continue page order** resumes unstarted moves. Explicit **Keep current order** archives the before-state, uncertainty and current read results and releases the saved operation without moving anything back.

Ordering observes items visible to the account. It cannot guarantee absolute positions around permission-hidden items or atomic exclusion of simultaneous edits. Inspect Confluence's default tree view; other views such as recently updated follow their own sort rules.

## Download again into a new folder

Choose **More sync tools → Recovery and new copies → Download to a new folder**. Enter a vault-relative empty or absent destination, or use **Choose or create a folder** to create a new subfolder. Select **Preview download**, then confirm **Download**. The current Confluence documents and hierarchy, including empty folders, become editable working copies with current comparison baselines. Existing local files are kept, even when the old folder is missing or a known local folder-change plan is stale. The existing account/token and read permissions are sufficient.

Hidden items such as `.space` count as existing content. An occupied-folder error shows the items found; keep those files and create a new subfolder.

Connection recovery records are saved automatically before changing the source. They preserve the exact previous settings and mappings, including understood local-only pending work; they do not contain copies of previous document files. Other connections, occupied destinations and unknown external-write intents remain protected. Automatic checking and publication are switched off for the new source.

Reopen the same entry to **Resume download**. Before source handoff you can **Cancel prepared download**. After handoff **Keep downloaded files and finish** retains all downloaded bytes and item journals and opens normal working-folder sync/recovery again. Finishing a partial download does not mark those item journals complete. A subsequent fresh download asks **Keep previous files and start a new download** before archiving understood local-only journals. Connection settings and switching stay locked until cancellation or finish. If separately saved connection data changes before the first write, reopen the fresh-download window and preview again; those saved peers are retained. If storage cannot be verified, reopen the window for reconciliation; never delete files or recovery records to bypass the hold.


## Install the release

1. Open [Releases](https://github.com/hyun-seung/confluence-folder-sync/releases) and choose the newest release. Download `confluence-folder-sync-<version>.zip`, then extract its `confluence-folder-sync` folder into your vault's `.obsidian/plugins/` folder. Alternatively, download the three individual assets `main.js`, `manifest.json`, and `styles.css` from the same release into `.obsidian/plugins/confluence-folder-sync/`. Enable **Confluence Folder Sync** in Obsidian's Community plugins settings. To update, disable the plugin, replace `main.js`, `manifest.json` and `styles.css` in its existing folder, then enable it again. Preserve the existing `data.json`, which holds document links and settings.

GitHub's automatically generated **Source code (zip)** is for development and has a different directory structure.
2. Use Obsidian Desktop 1.14 or later. Open **Connect to Confluence → Connection settings** from the plugin settings or dashboard. The command palette has the same setup command.
3. Complete the four steps below, run the read-only check, then select **Save connection**.
4. Open the sync tab from the arrow icon in the left ribbon or choose **Open sync home** in the command palette. Choose **Check changes → To import**, select documents, then **Import selected** to download editable notes. To upload local edits, choose **To upload**, select the documents and confirm **Upload selected**.

Use a new Confluence test folder on first setup. This plugin maintains its own ID map. Existing pages are reported as conflicts when titles match an unrelated page. Use **Check document links** to explicitly reconnect an exact matching page. Different formatter output still requires a separately verified baseline migration.

## Recover remote structure and change the PC folder

Use **Folder and document connection recovery** in **Sync changes**, **More sync tools → Recovery and new copies** or the dashboard after an existing Confluence folder/page was renamed or reparented. Review the old/new PC paths and blockers, then apply. Existing IDs and all previous content/attachment comparison baselines are kept; local drafts stay byte for byte intact. Check document changes afterwards: independent local and remote edits remain a conflict. Existing old directories and unrelated files are kept. Links in all source notes are checked against the complete projected move graph; changed or unprovable targets block the move. Fix those links first; this feature does not rewrite note bodies.

Use **Move or reconnect PC folder** to change an owned source. The destination is a draft until reviewed apply. For **Move current folder**, choose an existing parent plus a new folder name, or enter an absent path. One Obsidian `Vault.rename` moves the complete source tree, including local edits, attachments and hidden files. **Reconnect already moved folder** accepts only provable exact baseline input; modified/unowned copies without identity proof are blocked. Restore those copies to the old path and use the move action. **Choose new path for missing source** changes the missing working-copy location before a later download. Shared or overlapping saved connections are listed and blocked; other connections, history and backup locations are retained. Automatic checking and uploads stay off after apply.

A verified JSON connection/path backup is stored under the configured backup folder's `Mappings/` directory before the durable intent and filesystem changes. This records paths/settings/mappings, not a full binary archive. If a move or final save is interrupted, **Continue interrupted folder change** rechecks the exact saved plan and resumes without blind rollback, deletion or a second rename. Changes to files, editors, remote ancestry, name metadata, exclusions or settings require attention. Ordinary sync and affected connection edits are blocked while the intent is pending; unrelated connections can still be selected.

**To import** now includes separately selectable folder rows. Empty nested branches and entirely empty remote roots can create the local source container without inventing a remote-root mapping. Selecting a child folder includes its folder ancestors; a parent page must also be explicitly selected/imported before its directory is owned. Existing local directories are reused as containers and unrelated files remain unowned. Folder creation has a durable restart intent. Snapshot copies remain page-based.

**Local and actual Confluence folder names** shows local names alongside actual remote titles, distinguishing intentional duplicate aliases from old cumulative prefixes such as `02-00`. Trusted logical-name properties can preserve local names. When a genuine remote title/parent edit made an exactly previously owned property stale, explicit recovery pins a local override bound to that exact property/current identity; recovery sends no remote writes. Malformed or unowned properties remain blocked. A later reviewed publication can reconcile the official name property. Version 0.25 performs local connection recovery only. In 0.26, **Folder names in Confluence** separately guides a manual title edit in Confluence and verifies the existing-ID result before reconciling metadata. The official Folder API has no rename/move method. Root-qualified links that would break, unproved moved copies and shared-source transfers also remain guarded limitations.

## Connect for the first time

Open the ribbon dashboard and choose **Connect Confluence**, or open **Connection settings** in plugin settings / **Connect to Confluence** in the command palette. Fresh or incomplete connections show Connect first; remote commands also lead to setup until the current account, stored secret, target and local paths are configured. Enabling the plugin alone does not open setup. Start with a test Confluence folder.

1. **Confluence folder address**: paste the HTTPS folder URL from the Confluence sidebar. A page URL will not work.
2. **Email and token**: enter your Atlassian email and select a token issued by that account. The settings link opens [Atlassian token management](https://id.atlassian.com/manage-profile/security/api-tokens).
3. **Folders on this PC**: choose a **Sync folder** and a separate **Backup and copy folder**. Empty folders work; use **Choose or create a folder** to make one.
4. Select **Check connection**, then **Save connection**. Checking never changes documents. After saving, choose **Review document changes**, then **Check changes** to review before selecting documents. Saving or opening review never imports, uploads or deletes anything. Automatic uploads remain off after saving.

After connecting, imports and manual uploads are available. Select documents and confirm the destination before each upload. Automatic uploads remain a separate opt-in.

The first review opens on the clear import or upload direction; mixed changes keep both directions visible. Documents are never selected automatically. Your chosen tab stays selected on refresh. Healthy folder-repair tools are under **More sync tools**; interrupted recovery remains visible.

<details>
<summary>What connection checks and saving do</summary>

The check verifies account/folder read access and one descendants response, without following pagination, reading document bodies or attachments, creating a test page, or proving upload permissions. It counts visible Markdown entries in the sync folder without reading their bodies.

Before saving, changed fields or secrets, or checks older than five minutes, require another check. After saving, idle review remains available without rerunning the draft check; a changed secret or connection requires reopening setup. Reopen setup if saved settings changed in another window. Saving updates only the five connection fields and retains document links/history. Automatic checks and automatic uploads remain off.

Closing setup preserves its draft in the current app session and lets verification or saving continue. Cancel requests a stop. Cancelling during a save restores the previous connection after in-flight file writes finish; restore failures are reported. Secret edits in Obsidian's secret store are separate and remain after cancellation. Explicitly created folders remain too; entering fields or checking alone creates no folders or notes. Individual settings and the existing connection-check button remain available. Saved local details do not prove current server authentication or permissions; actual requests check those. Existing complete connections need no new setup marker, and an empty or deleted working folder does not invalidate the saved connection or block restoration. Local history and backups remain available before connection setup.

Failures show guidance for addresses, folders, secrets, authentication, permissions and server limits. **Copy troubleshooting info** contains only plugin ID, versions, check/error codes and optional HTTP status. Site/account details, vault paths, connection/secret IDs, token values/hashes and document contents are excluded. It is not automatically uploaded or saved in notes.

</details>

## Saved connections and setup templates

Choose the active connection at the top of the dashboard or settings. Add a connection for each Confluence target and local working folder; use the manager to rename or remove saved connections. Each connection keeps its own account and stored-secret reference. Only the selected connection runs.

Click the connection name in the header or choose **Add or manage connections** in plugin settings, or open **Saved connections and sharing** from the command palette. Save up to 32 named connections and select **Use this connection** to activate one. Each saves its Confluence folder, account/SecretStorage reference, source/import folders and publication preferences. Language stays global. Only the active connection runs. Switching, creating, importing, renaming or removing a connection turns background checks and automatic publication off; enable them again deliberately. Running commands and settings saves block switching, and older review windows must be reopened.

Existing installations show the local working folder name for an unnamed default connection and retain custom connection names, preserving page IDs, comparison baselines, history and secrets. This in-memory upgrade does not immediately rewrite `data.json`. Older releases do not manage named connections; keep a private copy of `data.json` before downgrading. Templates are not synchronization-state backups. Connections using the same source folder and Confluence destination share their existing page links, even when the account changes. Import folders cannot overlap any saved connection's source folder. Removing an inactive saved connection removes its configuration only; its notes, Confluence pages, links, history, backups and stored secret remain. Switch away from it first. This feature does not coordinate distributed publisher ownership: continue to designate one publishing PC per Confluence folder.

New and existing connections can import or manually upload after setup. There is no separate upload permission setting. Selecting documents and confirming the destination are still required, and the account/token must have the necessary Confluence permissions. Automatic uploads start off. Historical template role fields remain compatible but do not limit manual actions or enable automation.

To share a template:

1. On the active connection, select **Check shared settings**. The default contains only the template schema, legacy role field, Mermaid mode and check-interval preference. It excludes tokens, secret names, email, connection names, local paths, page mappings, hashes, history and document content.
2. Optionally enable **Also include the Confluence address** and preview again. This intentionally includes organization site and space/folder IDs; query strings, fragments and trailing titles are removed. Share that file only with its intended recipients.
3. Select **Save settings file** to save `confluence-folder-sync-template.json`. To use it, enter a **New connection name**, choose the file or paste its JSON, **Check settings file**, then **Add as a new connection** and confirm. It creates a new connection without replacing an existing one. Use **Connection settings** to select your own account, secret and local folders.

Import/export validation runs locally without fetching notes, credentials or Confluence content. Templates use a strict versioned schema and an 8 KiB UTF-8 limit; unknown fields and unsupported values are rejected. They never contain credentials, so each person must authorize their own account. `data.json` remains private local synchronization state and is not a shareable template. Save failures preserve the prior connection with automation off; an uncertain rollback is reported explicitly.

## Collaboration and Confluence items

Use **Check changes** for everyday collaboration: import colleagues' Confluence edits, upload selected local changes, and review conflicts when both sides changed. **Publish the whole folder from this PC** remains a separate deliberate replacement tool.

Open **Sync documents → Confluence items**, plugin settings, or **Manage Confluence items** in the command palette. The list includes remote folders and pages that have never been downloaded or linked on this PC. Local absence never selects or deletes an item.

- Choose **Review selected imports** to open the normal incoming review. Only eligible incoming items are selected; actual import still needs its own confirmation. Unselected remote items stay unchanged.
- Explicitly select cleanup items, then **Review selected trash**. A parent requires every descendant to be explicitly selected too. Search shows hidden selection counts; the final review lists the complete paths, types and IDs.
- Acknowledge the shared-content impact, then confirm **Back up and move to trash**. All selected storage bodies, attachment inventories and mapping evidence are verified locally before the first DELETE. Attachment binaries are not archived. Requests run deepest first, without recursive deletion or permanent purge.

The configured root, unsupported content, exclusions, shared ownership and unfinished changes are protected. Titles, ancestry, versions, bodies, attachments and direct children are checked again before each request. New children or independent edits stop remaining work for another review. Manual trash is independent of automatic-publication consent and unavailable on a read-only connection.

Confluence [only returns children the account can view](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-children/). Its [trash API](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-folder/) does not expose an atomic version or empty-container condition. Hidden content and concurrent changes after the last check cannot be guaranteed protected; coordinate cleanup with collaborators. Large batches perform repeated verification and can require many reads.

After interruption, **Check interrupted Confluence cleanup → Check cleanup result** performs remote reads only. A lost response, 404 or missing catalog entry never proves deletion and never triggers another DELETE. Unknown requests remain pending. Once only confirmed, rejected or proven-unstarted items remain, **Finish this cleanup** archives the history and backups; remaining cleanup requires a new selection.

Local files and active mapping IDs are kept after trash. A linked item missing remotely cannot be automatically recreated by normal or automatic publication. Other PCs must retain their existing links for this protection.

After finishing a confirmed cleanup on this installation, open **Local copies of removed Confluence items → Review removed-item links**. **Keep local copies** is the default. **Release selected old links** verifies and archives the old mappings without changing local text. Removed parent folders and linked descendants must be selected together. **Review publication** then opens normal change review; new pages require separate manual approval and are never created automatically. If Confluence restored the same IDs, **Accept restored links** clears only the removal markers; the previous comparison baselines remain so colleagues' edits still need ordinary change/conflict review.

Local release requires this installation's confirmed trash history and verified backups. Items deleted from another PC or directly in Confluence are not inferred deleted or released merely because they are absent: retain their existing links and check remote status and access. Histories and backups are private local recovery data.

## Apply local folder structure

### Rename a downloaded subfolder

With uploads enabled, rename the subfolder in Obsidian while the plugin is running. Open **Check changes → To upload**. Search by the original name or the new path. **Select these moves** selects matching documents with the same source and destination folders across the filtered results. Review the selection and any content updates before uploading. Check again for remaining moves after a partial upload.

The plugin creates destination folders as needed and moves linked pages with their IDs and history intact. It leaves the previous folders in Confluence. After the moves, check changes again and use **More sync tools → Confluence management and full publication → Review old empty folders** to review cleanup separately. Documents added by other users remain in place.

Returning an unpublished branch to its exact, unambiguous original path restores the links. After a partial upload, if both parent links can be verified, only pages already moved need to move back. Review edits to the remaining documents separately. Download-only connections block uploads. For alias warnings, review **Folder links** in **Check changes**. For empty folders, review **Apply folder structure only** in the whole-folder review.

On the other PC, open **Get latest documents**. Review verified moves with the same page IDs and incoming edits together. If local edits hold a parent move, its dependent empty folders wait too. Review the related paths together in **Check changes → Connections and locations**. Compare any edits made on both PCs separately. Old local folders and unrelated files stay in place.

### Review structure separately

With the plugin enabled, move notes or subfolders **within the currently linked local source**. Open **More sync tools → Confluence management and full publication → Review folder structure**. Settings and the command palette offer the same tool.

1. **Review folder structure** shows needed folders, old → new note paths and content updates. Existing page IDs, URLs and history are preserved.
2. Select notes, including required parent notes or unpublished link targets, then confirm **Back up and apply**.
3. Open **Review old empty folders** after publication. Nothing is selected initially. Select owned empty retired folders to move to trash. Review again for parents that became empty after cleaning up children.

The Confluence root, unrelated content and local originals are kept. This workflow never deletes a remote page because its local note is missing. Nonempty, excluded, out-of-scope or ambiguously owned folders are protected.

If a moved subfolder shares a name with its old remote container, the new Confluence folder receives an automatic alias. Local folder names stay unchanged. A verified imported page that also serves as its child directory remains one remote page, not a second folder with the same title.

For an imported `Parent.md` + `Parent/Child.md` hierarchy, move the containing folder that includes **both the parent note and its child directory**. Moving only one half is blocked. Moves made while the plugin was disabled, or source-root changes, need **Check document links** recovery first.

Independent remote edits remain conflicts. Resolve them, or use **Publish the whole folder from this PC** for separately reviewed local-content replacement. Finish pending structural-parent moves in this tool first. A new review can reconcile a proven lost update response; an unconfirmed server-normalized body remains blocked rather than being treated as proof.

Before updates, backups preserve remote storage bodies and attachment inventories, not attachment binaries. Cancellation stops subsequent requests and retains completed work and durable recovery records.

## Publish the whole folder from this PC

Whole-folder publication includes empty local folders. To create hierarchy without uploading notes, review the whole folder and choose **Apply folder structure only**. Check the folder count and destination before confirming. This also works when the source contains no Markdown files. Hidden and excluded folders remain outside the publication scope.

Folder cover banners belong to Confluence. Its [public folder-creation API](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-folder/) has no header-visibility parameter, so this plugin does not promise banner-free creation. [Default/bulk header customization](https://jira.atlassian.com/browse/CONFCLOUD-84782) remains an Atlassian feature request; use Confluence's own header controls where available.

Duplicate titles are checked before publication. Confluence requires unique names within a space, including folders at different depths ([Atlassian explanation](https://community.atlassian.com/forums/discussion/2755263/beta-folders-in-confluence)). Duplicate folder names receive Confluence-only aliases; local folder names stay unchanged. Duplicate document titles need a short topic or module name to distinguish them. Visible destination content is checked too; a search cannot prove the absence of content hidden by permissions or not yet indexed.

Open **More sync tools → Confluence management and full publication → Review whole folder**, or the same action in plugin settings. **Review whole folder** reads the configured source and current target. Check the full paths, new/replacement/unchanged/blocked counts and selected notes, then confirm **Back up and publish**. Blocked or unchecked notes are omitted; unpublished linked dependencies must be included. Existing IDs are preserved, including deliberately replacing remote edits on owned mapped pages. PC source notes are never saved or rewritten by this action. Normal sync and automation keep their conservative conflict rules.

**Also clean up linked notes deleted on this PC** defaults off for every review. It separately lists missing local mappings in this source and target. Confirming moves only selected, verified owned items to Confluence trash using the V2 page/folder DELETE APIs; it never permanently purges content. Excluded, unknown, outside, ambiguous and structural-parent pages stay protected. Folders must already be empty; after page cleanup, review again to include newly empty missing folders. No automatic cleanup is added.

Before replacement or trash, the plugin verifies a backup under **Backup and copy folder / Remote backups / batch**. It saves the **storage body and attachment inventory**, not attachment binary archives. This supports body replacement even when attachment downloads are restricted. Open recorded backup paths from **Activity and backups → Remote page backups**. Treat backups and `data.json` as private local recovery data.

Changed inputs, versions, attachment inventories, exclusions, ownership or connection details require another review. Interrupted publication stays journaled. If you changed the source after interruption, select **Check previous publication** on its blocked row. The read-only check reconciles a proven unstarted update, a positively confirmed own update, or exact immutable attachment uploads; it never retries or deletes remote content. Original/current source bytes stay untouched. Then **Review whole folder** and approve the current content separately. Normal/automatic publishing remains blocked until that fresh approval completes; unknown outcomes or mismatching uploads keep their journals. Verified old backups remain discoverable in Activity history. Cleanup stops on the first failed request while completed publication stays intact, with separate published/trash/remaining counts. **Recover pending cleanup** performs remote reads only: confirmed trash is reconciled, and rejected/not-started requests become reviewable again. Unknown mutation results stay blocked for inspection; no request is blindly repeated.

## Connection and access

Setup verifies read access only. A normal connection supports manual uploads with automatic uploads off. Existing download-only connections keep that mode. The completion screen shows the actual state. Use **Open access details → Use manual uploads** to change the local mode. This grants no Confluence account or token permissions.

After HTTP 401 or 403, follow the recovery steps beside the failed operation. A denied page update automatically triggers a GET for that page's permitted operations. Denied page or folder creation checks permitted creation operations in the space. Results distinguish a permitted operation, one not listed and an inconclusive check. These reads do not establish write-token scope. The optional space lookup may need read:space:confluence, but this scope is not required just for diagnostics. No test content is created, changed or deleted, and the failed write is not automatically repeated. Check the token owner account, expiration and revocation for 401. For 403, sign into the browser with that same account and ask the space administrator to check space access and page editing restrictions, then compare the token scopes with those listed for the failed operation. **Copy access request** includes only the operation, HTTP status and required scopes. Add the affected page and account separately and never send the token. Recheck changes and review the remaining uploads after access is corrected.

See Atlassian's [space access guide](https://support.atlassian.com/confluence-cloud/docs/add-change-or-remove-peoples-access-from-your-space/) and [page restrictions guide](https://support.atlassian.com/confluence-cloud/docs/add-or-remove-page-restrictions/).

Open **Connection and access** from plugin settings or **More sync tools → Check scope and exclusions → Open access details**. It shows the selected **Obsidian stored-secret name** and presence, current account/target, read verification, and each last actual successful/denied/failed operation separately. **Check read access** reads only the configured folder hierarchy and a known descendant page and attachment inventory. Empty targets leave page/attachment checks unverified. Diagnostics never create, update, upload or delete probe content.

Tokens are opaque. The plugin cannot list an issued token's actual scopes or expiry; check them manually in [Atlassian token management](https://id.atlassian.com/manage-profile/security/api-tokens). Account permissions are different from token scopes. Expand **Required scopes by operation** for read/publication/optional-trash groups. Trash additionally needs `delete:page:confluence` and/or `delete:folder:confluence`. HTTP 401/403 guidance names the actual operation and required scopes; it does not prove a missing scope. A successful page update/attachment upload remains a success when a separate trash request is rejected.

Evidence is held in memory only, bound to the current connection, settings and opaque secret value; changing a secret under the same name clears prior badges. Token values, authorization headers, token fingerprints and private document bodies are excluded from access diagnostics, operation history and setup-template exports. Read checks do not prove write/trash access, and operation success does not enumerate token scopes.

Whole-folder review defaults to changed documents. Confirmed server storage normalization keeps its stored-body and desired-output baselines separate, avoiding repeated uploads. **Force republish unchanged documents** deliberately starts a fresh review and still requires backup and final confirmation. Search by title/path or filter a folder; **Select visible eligible items** and **Clear visible selection** affect eligible visible rows while hidden selections remain counted. Row selection keeps keyboard focus and scroll.

## Import and upload documents

| Goal | Action | Destination |
| --- | --- | --- |
| Download editable notes | **Sync documents → Check changes** | **Sync folder** |
| Keep a separate export | **Save copies with attachments / Save body and link copies** | **Backup and copy folder / Snapshots** |

Check buttons show document lists. Choose documents before importing or uploading them. Set the sync folder on each PC and check the displayed destination. Changing it does not move existing copies or change their separate destination.

Open **Sync documents → Check changes** for counted **To import / To upload / Needs attention** tabs, plus **All** and **Unchanged** views. Search by title or folder and select documents. The visible **Import selected** and **Upload selected** actions each apply only their own direction. Hidden selections remain counted; completed operations require a fresh review. Conflicting text opens a PC/Confluence comparison. Choose PC or Confluence content for each section; paragraphs, tables, lists and code blocks stay together. You can also choose a whole version or edit the draft directly. Direct editing disables section choices until you refill the draft with a whole version. **Save and review upload** saves locally with your restore-copy choice, then opens a fresh review with only that document selected. Uploading still requires confirmation. If the review cannot open, retrying it does not save the note again. Unpublished linked notes require an explicit wider review.

Documents use paths such as `Working folder/01. Overview/Procedure.md`. Edit that same file and upload it to keep its existing Confluence page ID. Connected users can review and import, or select and confirm manual uploads. Actual Confluence account and token permissions still apply. Local input comparison includes referenced attachments and diagrams. A missing comparison baseline is treated conservatively rather than assumed to be remote-only.

If linked notes or the sync folder were deleted on this PC, **Check changes** lists the missing notes under **Incoming**. Select the notes (or **Select this page**) and choose **Import selected documents**. The confirmation states how many missing notes will be recreated from the latest Confluence content at their recorded paths. Previewing or cancelling does not create folders. Existing page IDs and per-note Mermaid preferences are retained; occupied paths and unfinished publication records still require review. Unpublished edits that were only in a deleted local file cannot be recovered from Confluence. Restored notes retain source links for attachments and require manual review before publishing.

The sync tab's connection controls are visible at the top. Use **More sync tools** for snapshots, page versions and link recovery. Open **History and backups** from the header. Existing command-palette entries remain available.

Working downloads convert the page body to Markdown and keep image/file references as ordinary source links. They read attachment metadata for a verified comparison baseline but do not request attachment binaries. An unchanged working note preserves the original Confluence storage. Editing and publishing converts Markdown, so review rich content and image links before uploading. Table/code conversion has the existing documented limits. A remote-only edit is explicitly reviewed; your restore-copy choice applies before updating the local note. When both sides changed, **Compare both versions** opens the existing comparison/resolution flow; it does not silently overwrite either side.

The **Sync folder** is the shared editable document folder. **Backup and copy folder** remains separate for backups, reports and snapshots; its prior location is preserved. Changing folder settings does not move existing notes, mappings or previous snapshots. Different-case/unsafe filenames, occupied destinations, independent page moves/titles and other ownership conflicts are blocked. In-progress imports retain a durable ticket before writing a note; retry only resumes the exact recorded copy and baseline. If the owned note or remote version changed before retry, **Repair import link** restores the recorded comparison baseline without changing the current note; then review local/remote conflicts normally. Recovery requires its original local ownership marker and readable recorded Confluence version. Filenames are checked for both character and UTF-8 byte limits. Parent pages can be represented as `Parent.md` and `Parent/Child.md`; their structural directory links preserve the existing parent page ID. Use **Apply local folder structure** for paired parent-note/directory subtree moves. Moving one half or migrating those structural links across source roots remains blocked.

URL and email fields now wrap and grow to display their complete values. Other local folder names and destinations wrap as needed; setup examples remain below the fields while typing. No secret values are exposed by these changes.

## Reload into the same working folder

Deleting a local file does not remove its saved page link. Normal import restores missing notes when those Confluence page IDs still exist. If the Confluence hierarchy was rebuilt with new IDs, choose **More sync tools → Recovery and new copies** in the dashboard or working-folder review.

1. Check the active connection, target and existing sync folder.
2. Review the current Confluence documents and the stale links to be archived. Reviewing changes nothing.
3. Confirm the import. Approved stale links are archived within this profile, and current documents are imported using the normal recovery journal. Overwritten linked notes keep a restore copy by default; unrelated occupied paths stay blocked.

The action does not delete old local files or change Confluence. Other connections and current page links remain protected. Inspect unuploaded local edits before reloading; deleting an unpublished local file cannot recover its contents from Confluence.

Reload still protects current-ID remote moves, title changes and two-sided local edits for manual review. Imports create the folders required by downloaded notes; downloading Confluence folders that contain no notes is not included in this release. Empty **local** folder publication is supported separately.

## What the backup folder is for

The **Sync folder** holds editable working notes. New connections use **Confluence backups** in English or **Confluence 백업** in Korean as the default backup folder. This separate folder stores local-note backups, remote storage backups, exported snapshots and reports. It is created when an operation actually saves recovery data, not merely when you connect or check changes. Existing configured names such as `Confluence inbox` remain unchanged, along with their contents. Do not delete that folder just because its old name resembles an import destination.

## Publish and update an offline HTML file

On a **Download only** connection, scheduled downloads can refresh the same HTML path after an Obsidian restart. Bookmarks keep working when the local path stays the same. Review PC edits separately. Scheduled downloads never open the file.

Enable **Download offline HTML with guides** in the **Folders on this PC** setup step or under **Settings → Confluence Folder Sync** for an existing connection. The option defaults to off per connection. Use **Get latest documents** to download files or migrate existing web links in place.

Use **Open HTML** in Confluence Sync or the relative link in the guide only if you trust the publisher. If several guides are available, select one by its path. Keep a copy of any local edits before reviewing differences. The plugin never launches it automatically or changes extension settings.

- One referenced UTF-8 HTML attachment is checked against its ID, version, size and full published SHA-256 digest. Multiple candidates or a missing digest require review. Integrity checks do not authenticate the publisher.
- The first download uses the attachment name without its hash prefix. Replaced characters and truncated names cannot be reconstructed. Updates require the same page and filename and an unchanged local copy. Unrelated files are kept.
- Retry **Get latest documents** after network or storage errors. A partially saved guide can retain a web link. For an interrupted link repair, verify the same copy under **Choose local HTML**. Turning the option off keeps downloaded files.

Place `reader.html` next to a Markdown guide, add `[Download the latest HTML](reader.html)` and publish the guide. An HTML file alone does not create a page. If Confluence opens an attachment preview, choose **Download**. A self-contained file with embedded diagrams needs no separate image downloads.

- When pulling the guide on the publishing PC, the plugin checks the relative path, recorded publication inputs, HTML contents and the attachment ID, version and size on that page. If they match, the link stays local. After editing only the HTML, use **Check changes → To upload** to publish the guide again.
- If you moved or excluded the file or someone replaced the attachment, check the original link and file. Unverified links can hold a remote update for review. On a new PC, regular downloads keep web links for unknown attachments. A matching filename alone cannot establish a link.
- Open the guide under **To upload** to see the HTML file name, size and whether the attachment will be reused. On a second PC, keep the `#cfs-html-…` suffix in the web link. It identifies the attachment on that page so editing the instructions can reuse it.
- If an older import left a plain page URL, check incoming changes for a reference repair. This is offered only when the guide and page are otherwise unchanged. Save any PC edits separately. To resume publishing a local HTML file, verify the file and put its relative path back in the guide.
- To reconnect downloaded HTML on another PC, save the file inside the connection folder, open the guide details and choose **Choose local HTML → Verify HTML file → Apply HTML link**. The review checks the attachment ID, version, size and full content hash, then shows the relative path. A renamed download can reuse the verified attachment. This changes only the guide link and preserves existing guide edits and HTML bytes, with no Confluence update.
- Guidance distinguishes missing paths, changed contents or attachments, missing comparison inputs and unsupported attachment formats. If a link change was interrupted, choose the same file and verify and apply again. Changes during review stop the operation. An edited HTML copy will not match its published attachment and must be reviewed through the publication flow.
- Changed HTML adds a new attachment with a content hash in its name. Follow the link in the current guide to find the latest version. Older attachments stay on the page.

## Attachment download options

Open **More sync tools → Page versions and snapshots → Save body and link copies** to save every page as Markdown, or select a page and use **Save this page · text only**. These explicit actions read page bodies without requesting attachment metadata or binary files. Attached images and file references become ordinary links to their source Confluence page; remote images remain ordinary links. Every note states that attachments were omitted. Tables and code blocks use the existing Markdown conversion, with the same rich-content limitations. The Confluence page API must still be accessible; this mode does not change network policy.

Snapshot copies are saved in a new timestamped subfolder under the support folder's `Snapshots`, using the parent hierarchy and page title as the Markdown filename. Version numbers remain inside each copy rather than becoming its filename. Earlier snapshots are preserved. Existing notes, page links and import/version baselines are retained. This is a fresh export, so repeated downloads create additional copies. **Save copies with attachments**, **Save this page · with attachments** and **Save new-page copies** keep their existing attachment downloads; they do not silently fall back to text-only mode.

## Choosing folders and registering a token

Small examples remain visible below each URL, email and folder input while you type. **Choose or create a folder** opens the current vault hierarchy. Select an existing folder and **Use this folder**, or select a parent (including the vault root), enter one new folder name, and choose **Create folder here**. Creation is explicit, validates the separate source/import scopes and does not create notes. A created folder remains even if you cancel the picker or setup; selecting/creating a folder alone does not save the connection. Setup also shows the token issuance route and the read scopes to select.

Use the **Choose an existing folder…** list in setup or settings to select folders already visible in the current vault. You can also type a vault-relative folder path. The screen names the open vault and previews the folder's location on this PC; this local preview is not added to setup diagnostics or shared templates. If the file tree is `Vault → 📁 Work → Project`, enter `📁 Work/Project`, preserving actual emoji and spaces and omitting the vault name. Use `/` between folders on Windows too; do not include drive letters or an absolute path. Decorative icons are not part of the folder name. To use a directory outside the open vault, open that directory as an Obsidian vault first.

The source folder holds notes to upload and must exist before verification (an empty folder works even when you only download; you can explicitly create it in the picker). The separate import folder holds downloaded copies; an existing folder works and a missing folder is created on download. The two folders cannot be the same or contain one another. On another PC, choose folders in that PC's open vault.

In **Add secret**, **ID** is an alias you choose, such as `confluence-token`. **Secret** is the actual Atlassian API token, not the account password. Select an existing saved secret when available. A matching ID on another PC does not copy its token; register the token in that PC's local Obsidian secret store. Setup includes a link to the official token page. Atlassian shows newly issued token values only once, so an unsaved value requires a new token.

## Everyday workflow

While reviewing or applying changes, the dialog shows the current stage, document, completed items in that stage, elapsed time, and age of the last actual read response. **Read responses** counts GET replies only; write progress is shown by its stage. The progress bar is per stage; unknown totals have no percentage. Fresh revalidation, backups, publication links, attachments, page updates and final checks have separate stages. Slow responses and rate-limit waits are identified separately. Reads stop waiting promptly when cancelled or after a 60-second waiting budget. Obsidian’s request transport cannot be aborted: late read results are ignored and retain their network slot until they settle. An active write still waits for its response; an uncertain write keeps its recovery journal.

| Goal | Recommended steps |
| --- | --- |
| Publish local edits | **Check changes → To upload → Select this page → Upload selected**. Check the count and destination before confirming. |
| Bring in new remote pages | Use **Create Confluence change report** and **Save copies of new Confluence pages** in the command palette. Copies are saved in the separate import folder. |
| Get a fresh current export | **Save copies with attachments**, or choose a page and **Save this page · with attachments**. Existing originals and prior copies remain available. |
| Apply remote edits to a linked note | Load the page and use **Check changes to apply on this PC** for individual matching changes. Use **Compare both versions** when you need to choose the full resolution and accept a new remote baseline. |
| Check or repair links | **Check document links → Show document links → choose action → Check document link changes → Change document links**. |
| Recover a local change | **View history and backups → Open backup**. Use **Restore this backup** only when the current note still matches the recorded result. |

Start with manual review. Automatic checking and automatic publication are independent options and default to off. Neither automatic mode imports remote edits into existing local notes.

## Exclude files and folders

Open **Settings → Sync exclusions → Choose exclusions**, or **Sync exclusions** in the main change review. Choose existing source items or enter working-folder-relative paths, then **Preview exclusions → Save exclusion rules**. `Personal/` includes its children; `Draft.md` matches just that file. Up to 100 exact paths support Unicode and spaces and compare without case sensitivity. Absolute, hidden, parent and wildcard paths are rejected.

The same document scope applies to publication, imports, automatic checks and snapshots. Remote pages are checked against both their projected working path and retained local mappings. Exclusion keeps existing files, pages, mappings and interrupted journals; removing a rule makes them reviewable again. Saving turns automatic uploads off and invalidates prior reviews. Rules belong to each local saved connection and are omitted from shared setup templates.

References to excluded local attachments block upload rather than silently dropping images. Existing page links to excluded notes remain usable; an excluded unlinked note blocks publication. Full copies download attachments of allowed pages without guessing original PC paths. Explicit local backup restoration remains available. Preview reads names only and falls back to a labelled PC-only list when Confluence cannot be reached. The source picker is bounded to 10,000 metadata entries.

**Select this page** selects eligible rows on this page, including those below the scroll viewport. Conflicts and unchanged rows remain unselected. The screen shows the eligible count in the current list.

## Language

The interface follows the Obsidian application language by default. In this plugin's settings, choose **Language → Follow Obsidian / English / 한국어**. Settings, dashboard controls, confirmations, notifications, plugin error messages, and generated report text support both languages. The command palette and ribbon label update when you change this setting. Other Obsidian languages use English. Original note content, Confluence titles, technical diagnostics from the host, and stable import directory names retain their own language. The same release and ZIP support both languages.

## Upgrade an existing installation

Disable this plugin in Obsidian, replace the three release assets, and enable it again. When upgrading with the ZIP, copy its files into the existing plugin folder instead of deleting the old folder. Keep the installation's `data.json` and its Obsidian secret entry so existing page IDs and version baselines remain available.

Migrating from an external publisher requires verifying each page's ID, parent, title, and version and transferring the baseline locally. A migrated baseline can preserve unchanged page contents even when the publishers use different formatters. If a source note changes, subsequent publishing uses this plugin's documented conversion coverage. Test the connection, preview changes, then select and confirm the documents to upload.

## Sync tab and command palette

Open **More sync tools → Page versions and snapshots** to compare earlier versions or save separate copies. For everyday downloads into the working folder, use **Get latest documents**.

| Menu or command | What it does |
| --- | --- |
| **Connection settings** | Edit a draft connection, check read access, save explicitly with automation off, or copy redacted diagnostics. |
| Command palette → **Create Confluence change report** | Compare remote page and attachment versions with the recorded versions. Flag edits on both sides and attachment additions, changes, and removals even when page versions match. |
| Command palette → **Save copies of new Confluence pages** | Save previously unlinked pages as Markdown with binary attachments under `Imported pages`. Use this on the first run to record imported versions for later previews. |
| **Save copies with attachments** | Save every current page in a fresh subfolder under `Snapshots`. Use this for a one-time export or a fresh copy even if pages are already tracked. |
| **Show documents → Show previous versions → Show differences** | Pick a page and two available Confluence versions. Added and removed Markdown lines appear in the comparison. |
| **Check changes to apply on this PC** | Compare the linked page's last published version with its current Confluence version. Choose individual text changes with a unique matching location, then confirm local application. |
| **Save this page · with attachments** | Save the selected page's current version under `Snapshots`, including when a copy already exists. |
| **Review uploads** | Choose eligible notes in **To upload** and confirm your selection. Review conflicts in **Needs attention**. Unselected pages and folders are preserved. |
| **Compare both versions** | Compare the previous baseline, local note and Confluence text. Keep local text, use remote text or edit a resolution, then choose whether to keep a restore copy and save locally. Review and publish the resolution separately. |
| **Check document links** | Inspect linked, unlinked, missing and interrupted items; preview verified reconnection, source-root migration or completed-operation recovery. |
| **History and backups** | View recent operations and recorded backups. Open a backup or restore it after checking that the note has not changed since that operation. |

Snapshots preserve local originals and previous copies and leave tracked versions unchanged. Downloads save files in an `Attachments` folder with versioned filenames. Previously tracked pages from older plugin versions first record the current attachment inventory when previewed.

Local application saves a restore copy by default, with the explicit per-operation opt-out, under `Backups`, checks the remote version again, and applies the selected lines only when the local file and open editor still match the review. Changes with missing or ambiguous context stay disabled. Selective application is available for linked published notes and leaves the last published version in place. If Confluence was edited directly, subsequent publication continues to surface that conflict, so unselected remote edits remain protected.

## Selective publication and tracked moves

The publication review reads changes before any upload. Select notes individually or use **Select all ready to upload**. A new linked note must also be selected when another selected note references it. Existing mapped targets remain valid links without being selected. The plugin rechecks the destination, disk contents, open editor text, attachment bytes and remote revisions before writes. Refresh the review if these inputs change. Cancellation stops before the next write request; completed changes and resumable state remain recorded.

While the plugin is enabled, note and folder renames within the configured source preserve page IDs. The next selected publication updates page titles and parents. New destination folders are created as needed; old folders are retained and owned folders can be reused when moving back. Moves outside the configured source are excluded. Rename collisions appear as conflicts; undo the move or move to a free path. For offline moves and source-root changes, use the management workflow below before publishing.

Conflict resolution accepts the displayed current remote version as the new comparison baseline after explicit confirmation. It never uploads immediately. Keeping local text or editing a merged resolution can replace the accepted remote text in the next manual publication. Selecting the converted remote text preserves the current Confluence body until another local edit. Attachments stay on Confluence. Resolving a conflict requires a manual publication before unattended uploads resume for that note.

Click **Preview conversion** beside a new or changed note in **To upload** or the publication review. This read-only view uses the actual upload conversion for tables, code, callouts, local raster images and Mermaid images/source. It leaves selection unchanged. External files and unsupported images are labelled placeholders, links are inactive, and Confluence’s theme may look different. If the note, attachment or page changes, check changes again. Large documents have a preview limit; the existing upload workflow is unchanged.

## Connections and recovery

Open **More sync tools → Recovery and new copies → Check document links** or **Repair document links (advanced)** from the command palette. **Show document links** reads the active source and destination without changing documents. Search the status list and choose one action:

- **Reconnect to an existing page**: select an unlinked note and an existing in-scope page. For a move made while the plugin was disabled, also select its previous missing link. A new connection requires the same title, folder hierarchy, exact generated body and matching referenced attachments; dependencies must already be linked. Offline moves require the previous local input and remote baseline to remain unchanged. A different formatter or edited note/page must be reconciled first. Existing or duplicate page ownership is refused.
- **Move document links to another folder**: first set the new source in settings, then select the previous source profile for the same Confluence site and root folder. The current mapping must be empty. Every mapped note, referenced asset and remote baseline must match; unresolved moves, pending operations and retired folders block migration. The preview lists the transferred paths and IDs. The previous profile becomes a migration marker so it cannot publish; its previous metadata is retained in the backup. This transfers ownership to the new root and preserves IDs and remote contents.
- **Recover interrupted upload record**: recover an unknown page create only when a unique version-1 page has the exact recorded placeholder. A lost update response can be acknowledged only with the recorded version message, body hash, location and verified attachment inventory. An update not confirmed as completed stays pending: resume it using **Check documents to upload**. Unknown folder creates and absent, ambiguous or independently edited outcomes require inspection; the management screen never clears their markers to retry a create.

**Check document link changes** performs read-only verification. **Change document links** asks for confirmation and rechecks the inputs before saving metadata. It does not change local Markdown, attachments, remote bodies, titles or parents. After applying, automatic publication is disabled and affected notes require manual review. Publication may subsequently perform a separately confirmed relocation or update. The latest 10 pre-change profile snapshots remain in private local `data.json` as `mappingBackups`; there is no automatic metadata-restore action. These snapshots contain private paths and IDs and must not be shared. Save failures restore the in-memory profiles and leave automatic publication disabled.

## History and local restoration

Local plugin data keeps the last 100 operations and 100 ordinary backup receipts. Each connection also retains 100 stash receipts. History initially shows up to 30 entries per list. Backup contents remain as Markdown under the import folder's `Backups` directory and are never automatically removed. Backups made before this version remain on disk, but have no receipt in the new history screen.

Restoration checks the source/destination, backup hash, current note and open editor, then applies your current-text restore-copy choice before restoring. If either the note or backup was edited, open the backup and merge it manually. Restoring a note does not roll back Confluence versions or change the accepted remote baseline.

## Optional automatic operation

Open **More sync tools → Scheduled checks on this PC** or plugin settings. Enter up to 12 local times in 24-hour format, such as `09:00, 13:30, 18:00`. Choose **Weekdays only** if needed, then **Save schedule**. Scheduling starts off. Configure it separately for each PC, vault and connection configuration.

Obsidian checks the active connection while open. After sleep or another operation, only the latest missed slot today runs. Scheduled checks report counts and leave files and Confluence unchanged. Separately enabled interval downloads and automatic uploads still run. After a failure, verify access and use **Check changes** to retry. Each time slot runs once.

**Automatic checks** is off by default. When enabled, changes under the source folder trigger a debounced check; periodic checks run every 5, 15 or 60 minutes while Obsidian is open. Checks compare page and tracked attachment versions and show notifications/history without creating report files, importing pages or deleting anything. Repeated source changes are throttled to at least one minute between checks.

**Automatically upload edited documents** is a separate setting. It requires **Automatic checks** and a separate explicit destination confirmation. It uploads local edits only to established linked pages with a known baseline. New pages, moves, pending publishes, unresolved conflicts and conflict resolutions awaiting manual publication stay in the review workflow. Disabling automatic checks or changing the account, secret, source or folder URL disables unattended uploads. The local installation starts with automatic options off.

## Atlassian account and scopes

You need an Atlassian account with access to the selected Confluence Cloud folder. Create a scoped token in [Atlassian API token settings](https://id.atlassian.com/manage-profile/security/api-tokens). The publisher additionally requires the user's permission to create/update the relevant content.

- Preview and import use `read:folder:confluence`, `read:hierarchical-content:confluence`, `read:page:confluence`, and `read:attachment:confluence`.
- Publishing additionally uses `write:folder:confluence`, `write:page:confluence`, `write:attachment:confluence`, and `read:content-details:confluence`.

The token is retrieved from Obsidian SecretStorage. The plugin stores your settings, secret name, and synchronization metadata in its local plugin data.

## Network and vault access

- The selected `*.atlassian.net` site supplies the tenant's Cloud ID. The plugin sends authenticated REST requests to `api.atlassian.com` for the selected tenant.
- Preview and import read page and attachment metadata and page contents. Downloads use the desktop HTTPS client to request a specific attachment version from `api.atlassian.com`. The binary is then fetched from `api.media.atlassian.com` using the signed redirect, without forwarding the account token. Manual publication sends selected source note content, page/folder names and referenced in-scope attachments after preflight and confirmation. Optional unattended publication sends eligible linked-note changes only after its separate setting is explicitly enabled.
- References to online images are emitted as links so the plugin does not fetch them. The plugin has no analytics. Normal content and recovery records use Obsidian APIs; reviewed empty-directory removal has the narrow desktop native exception described below. Source enumeration walks only the configured folder branch; hidden source paths and hidden attachment targets are excluded.
- Existing notes are modified only after confirmation of selected changes, conflict resolution or backup restoration. Neither side's files or pages are automatically deleted. For any single Confluence folder, keep one designated publishing installation and let other installations preview or import.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No notes can be selected | **Unchanged** and **Needs attention** rows are disabled. Save open editor changes, refresh the review and inspect the row's explanation. |
| A selected note needs another note | Select its unpublished link targets too. Already mapped link targets do not need to be selected. |
| A page or attachment changed remotely | Refresh the review. For a linked page's text conflict, use **Compare both versions** after checking the current version. Independent title/parent changes and unfinished publishes must be resolved before that text workflow is available. |
| Publication was cancelled or interrupted | Completed changes stay recorded. Refresh and retry verifiable mapped notes. If a create result is unknown, inspect the destination and retain `data.json`; deleting the mapping can cause duplicates. Use **Check document links** for verified completed operations. Unproved outcomes remain blocked. |
| A local rename conflicts with an existing mapping | Undo the move or choose an unoccupied path, then refresh. Use **Check document links** for offline moves or source-root migration when their baselines are unchanged. |
| Attachment upload reports an XSRF error | Update to 0.12.5 or later. Desktop uploads identify the plugin rather than using Obsidian's default browser User-Agent. |
| Connection fails with HTTP 401 or 403 | Check the account email, token selection/validity, configured scopes and the account's access to the target folder. Do not include tokens in an issue or screenshot. |
| An attachment fails to transfer | The current limit is 25 MiB per file. Transfers with an unexpected host or mismatched size are rejected; keep the original file and review the error. |
| Automatic publication does nothing | Obsidian must be open. Enable **Automatic checks** and separately confirmed **Automatically upload edited documents**. New/moved notes, conflicts and pending operations remain manual. |
| Mermaid appears as code | Source code is the default. In plugin settings choose **Upload Mermaid diagrams → Image and source code**, then review and publish. Invalid or unsupported diagrams block that note before writes. |

## Coverage

- Publish supports styled/duplicate heading anchors, emphasis/strikethrough, nested lists with ordered starts, static task checkmarks, aligned Markdown tables, fenced code (including nested fences), source-folder links and referenced attachments up to 25 MiB. Leading YAML frontmatter stays local; raw HTML is escaped and remote images remain links.
- Obsidian info/note/tip/warning callouts map to standard Confluence macros. Common success/caution/danger/error callouts normalize to tip/warning; other kinds normalize to note. Collapsed callouts use an expand macro. Imported macros become callouts; custom icons, colors and interactive checkboxes are not preserved.
- Import preserves these supported structures and same-page heading links. Title-only Confluence page references without a resolvable URL remain labeled text. Merged, nested or block-rich tables are retained as fenced storage HTML for manual review, rather than silently flattened. This is a supported subset, not a lossless editor conversion.

### Local Mermaid images

**Settings → Upload Mermaid diagrams → Image and source code** opts into offline PNG generation. This disables automatic publication until separately re-enabled. Use **Check documents to upload** to approve the affected notes. The original note is read only; Confluence receives a PNG attachment and an expandable Mermaid code macro. Import restores the source as a native Mermaid block. A verified generated PNG is omitted from the Markdown, so the diagram can render without downloading that image. Older or independently edited PNGs remain as links alongside the source. Switching back to **Source code** removes the image reference on the next approved update; old attachments are retained.

For a linked note, open its **Mermaid settings** in **Check changes** to choose the connection default, image and source, or source only. Preferences stay in local page-link metadata; Markdown files are unchanged. Changing a preference invalidates prior reviews and disables automatic publication. Source-only publication requires explicit selection and confirmation. Rendering failure never silently downgrades an image publication to code.

A leading `%%{init: ...}%%` must contain **strict JSON**. Only `flowchart.nodeSpacing`/`rankSpacing` (1–200), `padding` (0–50), and `themeVariables.fontSize` (`8px`–`32px`) are accepted. These are a bounded subset of [Mermaid layout settings](https://mermaid.js.org/config/schema-docs/config-defs-flowchart-diagram-config.html); security, HTML and external-resource settings remain blocked. The original directive stays in the published source. Redacted errors distinguish settings, type, syntax, size and timeout without exposing diagram text or library error details.

The bundled official [Mermaid Tiny](https://mermaid.js.org/config/usage.html#tiny-mermaid) renderer uses a separate opaque-origin sandbox with network access blocked. It checks that parent-app and Node capabilities are absent, validates the generated SVG inside the sandbox and exports only raster PNG bytes. No renderer website, CDN or runtime package download is used. Flowcharts, sequence and class diagrams have round-trip fixtures; other accepted built-in types depend on syntax and renderer support. Mindmaps, architecture diagrams, HTML labels, unsupported configuration directives and YAML frontmatter, interactive links, images/icons, math, ELK layout and external resources are deliberately unsupported in image mode. Source code mode can retain such examples without rendering.

Bounds are 20,000 characters, 500 lines, 600 word tokens, 200 edge operators, 4,096px per dimension, 8 million pixels and 8 MiB PNG, with a 15-second asynchronous timeout and bounded memory cache. Preflight limits bound work, but a JavaScript timeout cannot interrupt synchronous layout in the same renderer process. Very large diagrams should be split. Fonts differ between PCs, so PNG hashes are not promised to match across machines. Keep one publishing installation per target.

Previously imported, unedited working notes can show **Formatting update** under **Incoming** in **Check changes**. Review the difference and apply it to refresh special characters, Mermaid formatting and duplicate blank lines between blocks; the existing file keeps a restore copy by default, with an explicit per-operation opt-out. Locally edited notes require comparison instead. PNG-only pages without source must first be republished from the original Mermaid note.

Confluence adds macro IDs and attachment version metadata when saving. The plugin records the confirmed stored version separately from the generated output, so these server changes do not trigger another upload. Interrupted updates retain their ownership journal until that version can be verified.

An upgrade alone preserves linked notes whose source and attachment input hash match their recorded publication baseline. The new formatter applies when that input changes; upgrading does not mass-reformat unchanged pages. A pre-upgrade note with unchanged source but different attachment detection or rendering is held for manual review, even if automatic publication is enabled.
- Import saves new page bodies and attachments under the separate import folder. Attachments up to 25 MiB each are downloaded, with size verification. Earlier page-body comparisons and selective application cover the converted text, while attachment changes appear separately in the report.
- The runtime uses Obsidian desktop APIs, web APIs, and the desktop HTTPS client for binary downloads. The 0.6.0 macOS installation, SecretStorage access, account connection and localized management screen were verified against 85 existing links in Obsidian 1.14.5. The earlier 0.5.0 read-only publication review and activity checks remain covered. Selected writes, conflict resolution, restoration and management actions are covered by synthetic fixtures in both languages; earlier native synthetic attachment imports were also verified. Native synthetic checks also passed in Obsidian 1.14.5 on macOS, Windows and Linux: actual UI/API loading, SecretStorage round trips, selected local edits and backup restoration, binary imports, rename events and plugin reload. The [test guide](testing/README.md) links the exact CI evidence. Windows uses the extracted official desktop build; installer UI, OS keychain guarantees and live Atlassian authentication on Windows/Linux are outside these checks.

## Build and review

Read-only reviews batch linked page metadata and reuse page/attachment responses within that check. Every later review and all write preflight checks fetch fresh state. Commands in one plugin instance share a limit of four actual REST requests, including cancelled reads still in flight. GET waiting and retries respect server Retry-After delays and a 60-second budget; POST/PUT and unknown writes are never replayed. See the [synthetic performance comparison](testing/PERFORMANCE.md) for limits and reproduction.

Run `npm ci --ignore-scripts --no-audit --no-fund` to install the pinned build dependencies, then `npm run build` to generate `main.js` deterministically. Run `npm test` to build and execute fixture tests. The Markdown parser and official prebundled Mermaid Tiny distribution are included into `main.js`; Node.js and npm registry access are only needed by maintainers for building and testing. Complete notices are embedded in `main.js` and listed in `THIRD_PARTY_NOTICES.txt`, including inline vendor notices and the matching Mermaid upstream dependency license inventory (some optional upstream features are omitted by Tiny). The full Mermaid build dependency supplies that license inventory; it is not shipped as a second renderer. The license inventory is not a runtime SBOM or a complete audit of the prebundled code; the explicitly identified DOMPurify and Lodash versions are pinned for notices. Plugin-owned source stays readable. The build refuses a runtime above 5,000,000 bytes for Obsidian Sync Standard compatibility.

The separate [UI and native test guide](testing/README.md) describes the public bilingual Chromium suite and isolated Obsidian desktop runner. The browser test tools have a separate lockfile under `testing/` and are not included in the plugin download.

For Community submission, the repository needs its usage guide, `LICENSE`, the manifest and a matching GitHub release. Submit through [Obsidian Community](https://community.obsidian.md/) after checking the official requirements. Native synthetic desktop checks cover macOS, Windows and Linux; their scope and limitations are documented in the test guide. Include `main.js`, `manifest.json`, and `styles.css` as release assets. The release tag matches `manifest.json` exactly, without a `v` prefix. `versions.json` records the minimum supported Obsidian version. The optional installation ZIP contains the plugin folder, the three assets, both language guides, changelog, `LICENSE` and `THIRD_PARTY_NOTICES.txt`. `SHA256SUMS.txt` verifies the downloads. A release must contain generated code from the exact tagged source. Confirm the public plugin ID is available before submitting. See the [official submission guide](https://docs.obsidian.md/plugins/releasing/submit-plugin).

CI installs the pinned root build dependencies with scripts disabled, runs Node checks and bilingual Chromium fixtures together in one job per operating system on Linux, macOS and Windows, checks that the generated runtime matches committed `main.js`, and validates release metadata and packaging. Separate jobs download checksum-pinned official Obsidian builds and run native Windows/Linux tests in disposable synthetic vaults. Build and test dependency installation needs npm registry access; installed plugin operation does not. The shared real-DOM round-trip matrix exercises the actual unified review/apply route, same-ID publishing, exact-source imports, nested folder/parent-page structures, supported Markdown, source+PNG Mermaid recovery, binary conflicts and interrupted writes. All remote Confluence responses are synthetic; this does not establish parity with arbitrary Confluence macros, complex layouts or proxies. Maintainers use Node.js 26 and Python 3 for the packaging tools; users need neither runtime.

To publish a new version, update `manifest.json`, `package.json`, `package-lock.json`, `versions.json`, `CHANGELOG.md` and installation links, build and commit the result, then push an exact `x.y.z` tag. The release workflow waits for CI, packages only the three runtime assets, both guides, changelog, MIT license and bundled dependency notices, and attests all downloadable assets. It creates a draft, downloads and verifies its bytes, ZIP whitelist, signing workflow, source tag and commit, then publishes. Existing release assets are never replaced; a retry can resume an existing draft bound to the same commit after verifying every existing asset, uploading only missing assets and verifying provenance. A changed tag or mismatched draft is refused. Ordinary CI and pull requests have read-only permissions; only the tag release job can publish and request provenance certificates.

Local packaging checks: `python3 -m unittest discover -s tools -p 'test_*.py' -v`. Build a fresh package with `python3 tools/release.py --tag 0.19.0 --output /tmp/confluence-folder-sync-0.19.0`. Download the standard assets, optional ZIP and checksums from the same release. Verify checksums, then use `gh attestation verify main.js --repo hyun-seung/confluence-folder-sync --signer-workflow hyun-seung/confluence-folder-sync/.github/workflows/release.yml --source-ref refs/tags/0.19.0`; repeat for each other asset. Add `--source-digest <full-tag-commit>` to enforce an exact commit. See [GitHub's provenance documentation](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

Use synthetic notes and test identifiers in public materials. Keep personal configuration, vault content, account tokens, synchronization state, and organizational paths in local storage.

See [CHANGELOG.md](CHANGELOG.md) for released changes and verification coverage, and [ROADMAP.md](ROADMAP.md) for proposed development and submission preparation. Release binaries are built from their exact tagged source.

Supported internal-page links import as Confluence URLs with page IDs, not vault-relative links. Source notes are byte-preserved during review/publication; conversion is not a byte-perfect Markdown round trip or a guarantee of offline local-link navigation.

### Folder names and offline moves

Local folders can share names at different depths. Confluence Folder Sync automatically distinguishes new Confluence folder titles and stores the original basename with the official folder-properties API. Ordinary publication keeps existing linked Confluence titles stable; use the separate guided name cleanup below to change them. Note downloads and snapshots restore the original local folder names; use **Review duplicate titles** to give same-named notes distinct publishing titles. These metadata calls use the existing `read:folder:confluence` and `write:folder:confluence` scopes.

Use **Publish entire folder from this PC → Apply folder structure only** to apply empty folders and name metadata without sending document bodies. Expand **Confluence folder names** to inspect local and remote names. To import remote-only empty folders, open **Sync tab → To import items**, select the folder items and choose **Import selected items**. Backup snapshots remain page-based.

After moving folders while the plugin was inactive, open **Repair local folder links** from the dashboard or whole-folder review. Preview the old and current paths; choose a current note explicitly if its filename changed. Apply the reviewed repair, then review publication again. A mapping backup is saved under your configured backup folder. IDs and comparison baselines are preserved, so later content changes still need review. Ambiguous paths and unfinished create operations remain blocked. A lost folder-create response cannot be recovered from its name alone.

[Official folder-properties API](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-properties/).


### Confluence folder names and existing working folders (0.26)

Open **Folder names in Confluence** to review actual titles against preserved local names. Select folders, choose **Back up and prepare changes**, then use **Copy new name** and **Open Confluence**. Click the folder title in Confluence, paste and save it. Return to **Check renamed folders**, then finish. The plugin only updates the existing logical-name property after observing the exact approved title and stable ID/parent/space; it does not call a folder-title rename API. A missing name proof requires folder-structure publication and connection recovery first.

Close/cancel keeps the durable plan and completed work. Reopen **Continue name changes** and verify before continuing. An uncertain property/save result stays pending for read verification; do not retry uploads or delete its backup. **End remaining work** is available only when remaining folders are untouched and all changed folders are confirmed. Automatic actions remain off.

For readers with an older download:

1. Wait until the maintainer finishes name cleanup. Update to the latest plugin (at least 0.25 for same-ID recovery).
2. Keep the configured working folder and back up local edits. **Do not delete the working folder** or replace it with unrelated snapshot copies.
3. Open **Folder and document connection recovery**. Review and apply eligible same-ID identity/path repairs. Original comparison baselines and document text are preserved.
4. If a local link would change, or old and new copies coexist, follow the blocker. Restore or merge deliberately; do not force an overwrite. Older physical-path copies may need guarded path recovery; automatic link rewriting is not promised.
5. Open working-folder sync, review **Incoming** items and select wanted empty folders and actual incoming document edits. Resolve two-sided content conflicts separately.

During manual title changes and before metadata reconciliation, clients may block on mismatched name metadata. Wait for the maintainer to finish. Folder IDs, parents and page IDs stay stable.

During folder moves/reconnection, reload, snapshots, versions and diagnostics, a live indicator shows the current phase, elapsed time and actual GET response timing. Unknown totals stay indeterminate. **Review folder change → Apply folder change** automatically retains verified connection/path recovery records under `Mappings`; these required records are not a full document-file archive. Existing write guards and interrupted-change recovery remain in effect.


Fresh downloads show **Saved documents** and **Saved folders** after their mapping saves have been confirmed. The chosen source container and any scaffolding are excluded. Full item counts still require **Final validation**; an error keeps those counts and the resumable download. **Keep downloaded files and finish** remains available if remote access is revoked.

Completed fresh downloads preserve historical mapping archives. Ordinary Import/Upload review validates those archives before applying queued local renames to current mappings. A missing or changed recovery record stops review with an explanation; keep the files and restore the verified record. Rename events are held in memory, so this release does not add automatic recovery of events missed while the plugin was disabled.


Mermaid PNG conversion in 0.28.1 is reproducible on the same rendering host after a new renderer or cache eviction. Renderer-internal non-security randomness and per-shape geometry are seeded inside the opaque sandbox; cryptographic randomness and network restrictions stay unchanged. Existing Mermaid notes can show a one-time reviewed output change after this renderer revision. Select only the notes you intend to upload; the update does not force publication of other notes. Different browser, OS or fonts can still produce different PNGs. Original Mermaid source remains alongside each image, and source-only mode is unchanged.

## Empty PC folders and restore copies

If a previous folder is missing from the remote list, use **Review related moves** in **Check changes**. Apply verified same-ID moves first. Check again and open **Review previous PC items → Review empty folders** for remaining folders.

PC copies are kept by default. Save and close open notes before running **Check changes** again.

- **One note** — Open the details of a note marked **Removed in Confluence** and choose **Back up and move to Obsidian trash → Apply PC cleanup**. If the file is already absent, only its old link is released.
- **Several notes** — Select notes in **Review previous PC items** and choose **Review PC cleanup → Apply PC cleanup**.
- **During a download** — Choose **Get latest documents** for the full connection. Under **Optional PC cleanup**, start with nothing selected. Pick individual paths or choose **Select confirmed removals**, then check the paths and counts before applying. Moves and downloads run first. Selected notes are backed up and moved to Obsidian trash. Select all eligible children to include a parent folder. The plugin checks that each folder is empty before removing it.

PC cleanup leaves Confluence unchanged. The plugin verifies all selected note backups first. If any backup fails, every original stays in place. Only unchanged notes with a confirmed remote removal qualify. Open notes, edits, possible replacement pages, access failures and 404 responses block note removal. In **Check changes**, use **Open access details** and **Recheck access** when the removal cannot be verified. Automatic downloads, scoped downloads and retries do not use cleanup selections. After an interruption, check changes again and select any remaining items.

Ordinary **Import** restores or updates documents and creates folders; it does not erase an old PC directory structure. After **Check changes**, use **Empty PC folders → Review empty folders** to review linked folders no longer visible in Confluence. A 404 does not prove deletion or distinguish access changes. Unproven rows require your own Confluence check and acknowledgement, then individual selection. Confirm the exact paths before cleanup. Nothing is selected automatically.

Only empty, uniquely linked folders inside the current PC folder qualify. Files (including hidden files), unlinked child folders, linked-document parents, excluded/shared paths, incomplete catalogs and permission errors protect the folder. Select each managed child before a parent. Already absent folders only release their obsolete connection record. Interrupted cleanup preserves progress: **Reconcile removed folders** confirms absent paths; present folders require **End this review**, then a new review. No file or Confluence content is removed by this action. Empty directory removal has no system-trash restoration copy.

### PC text backups

Choose a default for this connection on this PC under **Settings → Confluence Folder Sync → PC text backups**.

| Choice | Behavior |
| --- | --- |
| **Keep existing defaults** | New and existing connections keep the previous behavior for each operation. |
| **Only PC edits** | Regular and scheduled downloads skip copies of unedited PC text. Conflict resolution and reverting PC edits still start with backups on. |
| **Back up manually** | Optional copies start off, including when resolving conflicts or reverting edits. Turn on the backup switch in the confirmation to keep a copy for that operation. |

In a note’s details, open **Back up this note** or **Note backups**, then choose **Back up now**. If a matching manual backup for this note and connection is still in history, the plugin verifies and reuses the file. Choose **Manual backups** to show only manually saved copies for this connection. Choose **Compare backup** to review differences before restoring.

History keeps the most recent 100 manual records per connection separately from automatic copies. Large downloads cannot push them out of the list. Older files stay in place even when records reach the limit or you change the setting.

You cannot undo replacements from history without a copy. If a requested copy fails, replacement stops. Required backups for stashes, trash and remote overwrites remain in place. A full reset has a separate folder backup option. **Connection recovery records** and snapshots that prove approved remote changes remain required; they are not ordinary document copies. Interrupted reloads keep their original choice.

If **Download to a new folder → Preview download** points to your current connection folder, a local explanation offers **Check changes in current folder**. Clicking Preview does not connect or navigate; the explicit action opens an idle review. Choose **Check changes**, then import missing documents. A valid interrupted fresh download still resumes normally.

The desktop-only empty-folder operation verifies filesystem identity, containment and symlink-free ancestry, then calls core Node `fs.promises.rmdir(path)` without recursive options. This is the sole native filesystem write; normal text and recovery records use Obsidian APIs. The OS rejects nonempty folders, including a file arriving at removal. Path-based checks cannot atomically lock an inode: a concurrent empty-directory replacement in the final check/syscall gap is not transactionally protected. Windows/Linux behavior is covered by CI when its matching runtime job completes; a macOS check does not certify those hosts.
