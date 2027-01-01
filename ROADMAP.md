# Development roadmap

English · [한국어](ROADMAP.ko.md) · [Usage guide](GUIDE.md)

This redesign starts from **0.37.4**. See [CHANGELOG.md](CHANGELOG.md) for previous releases.

## 2.3.0

The [guide](GUIDE.md) covers opt-in offline HTML downloads and access diagnostics. PC folder moves preserve links when equivalent Unicode spellings identify a unique file.

## Change review redesign

Version 1.0.0 marks the stable release of folder-based review and incremental sync. Selection rechecks and download retries batch changed content even when the hierarchy omits page versions. In a synthetic review of 51 changed targets among 100 documents under those conditions, 51 individual content calls in 0.38.0 became three batch calls. Metadata and attachment inventory calls are counted separately.

Version 0.38.0 uses existing connection records to prioritize changed content. Inspect one document alongside the change list and review selections across pages in **Selected items**. The [user guide](GUIDE.md) covers folder selection, keyboard navigation and merging edits from a verified baseline.

In a synthetic two-way connection, one remote edit among 100 notes was downloaded and verified. Compared with 0.37.4, the cumulative number of bodies requested fell from 304 to 7 and attachment inventory calls fell from 304 to 205. Batched page calls rose from 17 to 20. These counts come from the simulated client. Actual network requests and elapsed time require separate measurements.

The second development build adds File Explorer badges, pause and resume, and fresh review of interrupted selections. A separate synthetic test of importing one selected page out of 100 measured 105 attachment inventory calls from review through apply, down from 204 in the first development build. A full check still reads all eligible inventories because attachments can change independently of the page version.

Open the last review for a note or folder from File Explorer and return to selected changes from the status bar. In a synthetic review of 16 moved documents, switching between explorer badges, the context menu, the active note command and the status bar made no additional remote reads.

Document details now link to backup comparisons and exclusion review for that path. Suggested merges can also handle identical edits on both sides and insertions between unique, unchanged blocks when the baseline is verified. Saving and uploading require separate confirmation.

### Existing commands and redesign scope

| Purpose | Command IDs | Direction |
| --- | --- | --- |
| Entry and review | `dashboard`, `workspace`, `workspace-window`, `review-active-note` | Share one change list across tabs and windows |
| Setup and diagnostics | `setup`, `saved-connections` | Retain per-connection settings and templates |
| Upload review | `publish` | Keep the existing shortcut and review selections in the To upload tab |
| Structure | `structure` | Keep separate reviews and approvals for structure changes and full publication |
| Incoming reports and new pages | `preview`, `import` | Keep reports and copies in the backup folder separate from working-folder sync |
| Remote management, recovery and backups | `remote-items`, `connections`, `history` | Review routine moves in the change list and confirm deletion and restoration separately |

Incoming review and move recovery index saved paths by ID, retaining duplicate owners for validation. Each review rebuilds the index. Full and download check times and counts survive restarts on this PC. Current document states require a fresh check.

Selected imports, selected uploads and latest downloads share preflight validation. Both import paths use the same local attachment checks and file writer. Remote publication, connection recovery and folder resets retain their respective persistence and resume procedures.

Legacy single connections upgrade in memory and use connection schema 1 on the next normal save. Tests with synthetic records saved by 0.37.4 cover switching and restarting with page links, interrupted work, backup lists and per-connection extensions. Unsupported storage versions or malformed record lists stop startup and leave the file intact.

For one selected edit among 100 linked synthetic notes, attachment inventory calls from review through publication fell from 303 to 105. One existing page was updated and no pages or folders were created. Moves, new notes, unpublished dependencies and ordering plans require broader checks.

With versions absent from a synthetic hierarchy listing and 51 remote edits among 100 notes, four metadata calls were followed by three body batches in place of 51 individual body reads. Attachment inventory calls remained at 100. These are simulated client counts. Run `node --test testing/incremental-review.test.cjs` to reproduce the check.

### Download performance

Local index scans check paths and connection records on this PC. The importer rechecks Confluence paths and aliases before creating files or folders and before committing their mappings. Independent reads run up to four at a time.

The synthetic fixture has 12 pages and 10 folders with an 8 ms delay per request. Times are medians of three alternating runs per build, comparing `376de46` with the development build.

| Operation | Before | After | Simulated GET requests |
| --- | ---: | ---: | ---: |
| Import new documents into the working folder | 21.98 s | 2.61 s | 2,430 → 390 |
| Download to a new folder | 2.82 s | 1.54 s | 297 → 297 |
| Reset and download again | 2.19 s | 1.31 s | 264 → 264 |

Run `node testing/benchmark-download.cjs 8` after building. In a separate initial working-folder import of 58 pages and 43 folders, `node testing/benchmark-download.cjs 0 large` measured a decrease from 55,912 to 2,595 requests. Real elapsed time depends on server latency, rate limits, document sizes and local storage.

### Folder moves and interrupted recovery

After building, run `node testing/benchmark-moves.cjs` with an optional path to an earlier `main.js`. The fixture applies 16 remote renames locally with 5 ms per attachment inventory and no preview conversion cache. Compared with stage 8, inventory reads fell from 592 to 336 and conversions remained at 32. The plugin avoids a redundant check before recording intent and still checks all selected body hashes and inventories before each write and at completion.

`node testing/benchmark-moves.cjs main.js folder` moves and renames a folder while its 16 child pages retain their titles, versions and direct parent IDs. Attachment inventory reads fell from 656 to 368. Page IDs and local text stayed intact and the original local folder remained in place.

`node testing/benchmark.cjs main.js 3000` ran an automatic check of 3,000 unchanged notes and 110 folders. The synthetic client made 3,372 requests including 3,000 attachment inventory reads and no remote writes. Attachments can change independently of the page version. Live server latency and rate limits require separate measurements.

In a disposable vault on macOS Obsidian 1.14.5, one simulated PC published a subfolder rename and parent change. The second preserved page IDs, local edits, comparison baselines and internal links. Synthetic tests also covered creating the parents of an empty folder and resuming after a lost save response. Actual moves between Windows and macOS remain unverified.

## Earlier versions

Version 0.27.0 adds a direct reviewed fresh-folder download, verified old mapping archives, same-ticket resume and explicit keep-files finish. It includes the live progress fixes from the unreleased 0.26.1 checkpoint. Existing originals and peer connections remain protected; unknown storage/write outcomes remain held.

Version 0.20.0 adds bounded/cancellable read waiting, separate confirmed storage/output baselines, explicit force republishing, a single confirmed manual access choice, whole-folder search/folder selection and apply-stage progress. Shared real-DOM unified round-trip fixtures cover supported Markdown and recovery; arbitrary Confluence rich-content parity and live proxy/account compatibility remain outside those synthetic checks. CI combines equivalent fixture/browser jobs while retaining every OS, native desktop, reproducible-runtime, packaging and attestation gate.

Version 0.21.0 adds connection-first entry routing, current secret/configuration rechecks and a verified-setup handoff to idle change review. Existing configured connections and missing-source restoration stay available; no automatic document action or new permission is granted.

0.22.0 adds manual local hierarchy reflection with stable page IDs, paired imported-parent subtree moves, verified backups and separate default-off owned empty-folder cleanup. Local source files and the remote root remain unchanged.

0.23.0 adds reviewed same-folder reload after page recreation, empty local folder publication, duplicate-name preflight, prominent saved connections and explicit localized backup folder defaults. Unrelated files are retained and the Confluence banner remains controlled by Confluence.

0.25.0 adds reviewed same-ID remote structure recovery, guarded PC-root move/reconnect with durable resume, and empty remote folder import. Local/actual folder name comparison exposes old prefixes and intentional aliases. Version 0.26 adds the separate guided Confluence UI title alignment described below. Shared-source transfer and automatic rewriting of links that would break remain separate work.

## Recommended order

The following development and test records predate the change review redesign.

Public UI fixtures and native synthetic platform checks completed on 2026-11-26: local macOS Obsidian 1.14.5 plus official Windows/Linux desktop builds. All [nine CI jobs](https://github.com/hyun-seung/confluence-folder-sync/actions/runs/45769956255) passed. The [test guide](testing/README.md) records scope and limits. Version 0.7.0 adds large-folder read efficiency and rate-limit handling. A 1,000-note/110-folder automatic check reduces calls from 3,162 to 1,162; see the [benchmark scope and reproduction guide](testing/PERFORMANCE.md). Version 0.8.0 adds connection setup and diagnostics UI. Version 0.9.2 adds Markdown fidelity and optional offline Mermaid PNG/source publishing. Version 0.10.0 adds named local configurations and private setup templates. Version 0.13.0 unifies change review, search, directional filters, selection and progress; secondary dashboard actions move into Advanced tools. Version 0.14.0 adds bounded Mermaid layout settings and publication preferences for linked notes. Version 0.15.0 adds directional tabs and word-level conflict navigation. Version 0.16.0 adds explicit Markdown block selection and focused post-save upload review. Version 0.17.0 adds per-note **conversion preview**. Version 0.18.0 adds **file/folder exclusions** and clearer eligible-selection counts. Version 0.19.0 adds reviewed PC-authoritative whole-folder publication, optional owned missing-note trash, durable remote backups/recovery and truthful per-operation access evidence. Cross-PC publisher ownership coordination remains future work. Mapping/recovery management shipped in 0.6.0; CI and tag-based attested packaging shipped in 0.6.2.

## Community directory status

The [official submission guide](https://docs.obsidian.md/plugins/releasing/submit-plugin) is the source for directory requirements. This repository currently has public source, bilingual usage guides, a manifest and a matching GitHub release. Current status:

- MIT licensing is complete: the repository and installation ZIP include `LICENSE`.
- The initial submission accepted the ID/name and created the [official listing](https://community.obsidian.md/plugins/confluence-folder-sync) on 2026-11-26.
- Public UI fixtures, native synthetic platform checks and packaging checks are complete. Live account authentication and installer UI remain outside those checks.
- Submission and publication are complete. Automated review of 0.7.0, reproducible builds and artifact attestations were reconfirmed on 2026-11-27. Manual staff review is not claimed; monitor the official listing for subsequent versions and review findings.

Cross-platform checks are this project's readiness goal; directory acceptance depends on the official requirements and review.

## Later decisions

Unattended remote-to-local updates, broader automatic two-way merging and synchronization deletion policies require separate product decisions. They are not enabled by the existing automatic-publication option. Current automatic checks are read-only, and optional automatic uploads handle eligible existing linked pages only.

Maintain the current boundaries while adding features: explicit destination/scope, protected unrelated content, no automatic deletion, backups before confirmed local changes, opt-in automation, direct Atlassian connections and private local credentials/state. Changing these defaults is not implied by this roadmap.

## Initial directory review checkpoint

The submitted 0.6.1 release has no vulnerable dependencies reported. Initial recommendations cover missing GitHub artifact attestations, whole-vault path enumeration, and extra release assets. The installation ZIP and checksum file are intentional manual-install downloads; Obsidian itself downloads only the standard runtime assets. The scan was incomplete at this checkpoint, so recommendations do not constitute final acceptance or an installation guarantee.

The 0.6.2 review completed and no longer reported missing attestations or vault-wide enumeration. It flagged a CSS `:has` performance warning and could not attempt independent build verification without a lockfile. The 0.6.3 review passed, removed the CSS warning, and reproduced `main.js` byte-for-byte in its independent build. The official listing remains the source for current findings. The extra ZIP/checksum recommendation is intentional for manual installation.

0.19.0 delivers manual reviewed overwrite and default-off owned-item cleanup; unattended deletion, binary attachment archives, automatic remote restore and actual token-scope introspection remain outside this release.

0.26.0 adds guided existing-ID Confluence folder-title alignment with a reviewed backup, manual Confluence UI edit, versioned metadata reconciliation and durable recovery. Cross-PC ownership coordination and automatic link rewriting remain separate work.
