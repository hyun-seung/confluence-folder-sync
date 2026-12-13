# Reproducible desktop and UI checks

English · [한국어](README.ko.md)

These tests use synthetic notes, account identifiers and remote responses. Never point them at a personal vault or copy private plugin data into this directory. Browser test tools live here. Root build dependencies are pinned separately; Markdown and Mermaid are bundled into the shipped runtime, with no runtime download.

From the repository root, using Node.js 26:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm ci --ignore-scripts --prefix testing --no-audit --no-fund
npm test --prefix testing
python3 -m unittest discover -s tools -p 'test_*.py' -v
```

Installing pinned root build and separate testing dependencies needs npm registry access. Lifecycle scripts are disabled. Run `npm run build` before standalone UI/native tests when the source changes.

The shared `roundtrip-scenario.cjs` runs the real `prepareSyncChanges`/`applySyncChanges` route and DOM converter in both browser and native suites. One evolving synthetic fixture covers initial nested/emoji publication, stable same-ID/no-op repeats, exact-source remote import, folder/parent-page hierarchy, supported links/tables/code/entities/spacing, source+PNG Mermaid with restricted image downloads, missing-note restoration, local/remote binary conflicts, exclusions/unowned collisions, and restart after unknown PUT/upload outcomes. Review and publication assert original source-note bytes. It does not prove arbitrary rich macros, complex tables/layouts or every proxy behavior. Node tests separately exercise late-read cancellation/slot retention, confirmed storage normalization, explicit force republishing and manual consent.

The shared `onboarding-scenario.cjs` covers fresh/default, cancelled, incomplete-secret, configured, saved-setup and idle-review states in EN/KO. It uses actual keyboard activation of Connect, checks one primary CTA, rechecks missing/rotated secrets, and tests an explicit stale-proof recheck and delayed saved handoff. `onboarding.test.cjs` covers command/direct-modal routing and zero pre-setup network/history/settings effects. Local readiness reads stored-secret availability only; it does not authenticate, hash or persist credentials. Captured transport guards and post-await callbacks are tested after close/cancel/unload/context change, including no setup focus and deliberate retry after cancellation.

The 0.25.0 `local-paths-scenario.cjs` also runs in both hosts at 1280/390 in English/Korean. It exercises same-ID remote structure recovery with independent local/remote edits, separately selected empty folders, a visible root-link blocker, declined confirmation, real `Vault.rename`, production rename-listener suppression and exact resume after a lost rename response. `paths-*` captures include review/blocked/resume/completed states and keyboard reachability of the new apply footer. Native result JSON records these checks under `results[].localPaths`. Use `CFS_UI_CAPTURE` for a private output directory (the native runner accepts it as an alias of `CFS_NATIVE_CAPTURE`). These are isolated synthetic vaults and API responses; they do not migrate personal content or validate a real Confluence account. Node `local-paths.test.cjs` and `empty-folders.test.cjs` add path/ownership/property/semantic-link/race/save-failure probes. The native API version reported by the isolated app is separate from the user's installed app version.

The shared `sync-recovery-scenario.cjs` uses two independent PC profiles against one synthetic cloud. PC A publishes a move with the original ID; PC B uses normal Check changes and real host Vault APIs to preserve local edits/baselines, apply reviewed paths/links, compare duplicate replacement candidates, confirm identity and retain a separate content conflict. `sync-recovery.test.cjs`, `sync-publishing.test.cjs` and `sync-content-review.test.cjs` add journal/readback/lost-response, ownership, stale-index, retained-original-baseline and no-new-ID-history probes. Browser and isolated native hosts run the same scenario. Native results identify the actual OS/app/API; synthetic Windows-safe path and Korean normalization tests are not a real Windows app result. Real Confluence, personal Vaults and release installation are outside these fixtures.

## Browser fixtures

Install Chrome/Chromium or set `CHROME_PATH` to its executable. `puppeteer-core` does not download a browser. The runner discovers standard macOS, Windows and Linux installations and fails if none exists. It creates a temporary Chrome profile, blocks external page requests, loads the committed runtime and CSS, then runs English and Korean at 1280px and 390px. The narrow viewport verifies responsive desktop dialogs; mobile Obsidian is not supported.

The real Chromium DOM uses a small Obsidian UI shim and an in-memory vault/Confluence service. Scenarios cover selected publication, version differences, selected local edits and backups, conflict resolution, restoration, attachment imports, and mapping reconnection/cancellation/recovery/source migration. Page errors fail the test. These are browser fixtures, not native Obsidian checks or live Confluence integration tests.

## Native desktop fixtures

Set `OBSIDIAN_EXECUTABLE` to an existing Obsidian desktop executable, then run:

```sh
npm run test:native --prefix testing
```

The runner creates a new temporary user-data profile and vault, installs the unchanged plugin assets and a test-only API probe, and connects to that instance through [Puppeteer CDP](https://pptr.dev/api/puppeteer.puppeteer.connect). It verifies the actual vault path before enabling plugins or writing notes. The fixture trust prompt is accepted only in this isolated instance. The probe is never packaged. The profile and vault are removed after the app closes.

The native scenario uses real Plugin, Modal, Setting, Vault, SecretStorage and rename events. It checks English/Korean controls, selected local application, backup contents and guarded restoration, binary attachment bytes, page-ID preservation through a rename, and state/secret access after reloading the plugin. Remote responses and user confirmation are synthetic. SecretStorage checks prove API round trips, not OS keychain security, app-restart persistence or live Atlassian authentication. This suite does not test the Windows installer UI, signing, or every window manager/keyring combination.

CI downloads official Obsidian **1.14.5** [release assets](https://github.com/obsidianmd/obsidian-releases/releases/tag/v1.14.5) with hard-coded SHA256 checksums. Windows uses 7-Zip to extract the verified x64 application without running an installer. Linux extracts the official tarball and uses Xvfb. `--no-sandbox` is added only on disposable Linux CI runners; tests use no credentials or real documents. The downloader refuses to run outside GitHub Actions. Local runs use an explicitly selected installed executable, whose authenticity remains the maintainer's responsibility.

Every push/PR runs Node and Chromium fixtures on all three operating systems plus actual Obsidian on Windows and Linux. macOS CI uses the standard `macos-26-intel` image, retaining macOS checks when the hosted ARM pool has capacity delays. `npm run test:functional` runs every functional Node fixture on macOS and Windows; the eight platform-independent large synthetic GET-budget cases in `fresh-budget.test.cjs` run in full on Linux. `npm test` still runs all cases locally. The shared runner discovers the same `.test.cjs` inventory for both modes. Tag release CI uses the same checks. Runner browser and desktop/API versions appear in logs. A failed or unavailable native run fails CI; it is never silently counted as a pass. See the workflow run for the exact commit and platform results.

## Historical 0.6.3 checkpoint — 2026-11-26

[CI run 45769956255](https://github.com/hyun-seung/confluence-folder-sync/actions/runs/45769956255) passed all nine jobs at commit `db03cf22fea4fee605c55d0a236d0dcb50ffe8f1`:

| Check | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Node checks (60) | Passed | Passed | Passed |
| Chromium: en/ko × 1280/390px | Passed | Passed | Passed |
| Real Obsidian 1.14.5: en/ko | Passed locally | Passed in CI | Passed in CI |

The packaging job also passed all 12 Python checks and package validation. Native logs report API version `1.14.5` and success for SecretStorage round trips, selected edits/restoration, binary imports, rename events and plugin reload. At this checkpoint the public runtime was 0.6.3 and the changes affected development infrastructure only. Native macOS was run separately with the installed official desktop executable and a disposable profile.

Version 0.7.0 extends the suite to 78 Node checks, including bounded retry/cancellation and the 1,000-note read-call budget. See the [performance fixture guide](PERFORMANCE.md) for measurements and reproduction.

Version 0.8.0 adds 96 Node checks and browser/native setup workflows in both languages. They cover draft cancellation, read-only checks, actual SecretComponent in Obsidian, privacy-safe report fields, explicit settings save, stale tokens/settings/folders, elapsed checks and rollback when a window closes during save. Native remote responses remain synthetic; no user clipboard is changed by native tests.

Version 0.9.2 adds 120 Node checks and shared browser/native Markdown fidelity fixtures, offline Mermaid PNG rendering, repeat-render determinism, rejected active syntax, parent/Node isolation and image/source import. The browser also asserts zero external diagram requests. Generated uploads and lost upload/page responses use synthetic remotes. Synchronous layout interruption and cross-machine image identity are not claimed.

Version 0.10.0 adds 163 Node checks and shared browser/native connection/template scenarios. They verify CRUD, old dashboard buttons and settings consent, strict local templates, preserved secrets/maps, failed-save recovery, normalized cross-profile scope checks and connection-owned restoration backups. Optional maintainer captures: `CFS_UI_CAPTURE=/tmp/cfs-ui npm test --prefix testing`. Captures use synthetic data only.

0.11.0 adds 172 Node checks and shared browser/native text-only snapshot fixtures. Synthetic attachment metadata and binary methods throw to prove zero calls in text-only mode; formatting, omission/source links, cancellation, full-mode behavior and unchanged notes/mappings are checked. Browser fixtures exercise both new buttons and existing emoji-folder selection with Windows location previews in English/Korean at 1280/390px. Local and CI tests use no real Confluence content.

0.11.1 expands Node coverage to 181 and exercises the shared native/browser folder-tree picker, explicit creation, stale/closed guards, preserved settings and source notes.

0.12.0 adds 191 Node checks and shared browser/native working-folder round trips: same-ID update after local edit, no-op storage preservation, remote-only backup, two-sided conflict, page-as-directory parenting, journal-save failure and interrupted-create recovery. Long input wrapping and titled snapshots are covered with synthetic content.

0.19.0 adds whole-folder authority and access safety tests plus shared browser/native dialogs in English/Korean. Synthetic cases cover source/remote/exclusion races, unknown ownership, backups, cancel, partial publication, trash401/unknown-result recovery, same-name secret replacement, zero mutation probes and Mermaid image/source. Generic independently fresh renderer caches must match; private diagrams are never fixtures. Optional captures include `authoritative-*`, `access-*`, and `access-denied-*`.

R1 recovery regressions simulate restart plus changed source after staging, confirmed immutable Mermaid upload and completed PUT/final-save failure. Recovery must send zero mutations, retain normal/automatic blockers, preserve source bytes and need fresh approval; unknown/mismatched intents, foreign remote edits, rotated secrets and tampered backups stay blocked. Shared browser/native controls exercise the new action and avoid duplicate images/pages.

CI runs fixtures and browser checks in the same job per OS to avoid duplicate runner allocation. Infrastructure launch/download failures remain failures; reproducible runtime, native desktop, packaging and attestation requirements are not bypassed.

Supported internal-page links import as Confluence URLs with page IDs, not vault-relative links. Source notes are byte-preserved during review/publication; conversion is not a byte-perfect Markdown round trip or a guarantee of offline local-link navigation.

0.26 adds existing-ID guided name-alignment tests: deterministic aliases, owned existing property PUT, verified metadata backups, exact selected scope, pending guards, final API-queue context/owner checks, unknown writes and deserialize recovery. Shared browser/native scenarios exercise English/Korean at 1280/390 with review, missing-proof blocker, empty, awaiting, ready, progress, unknown, resume, reconciled and completed states. Test runtime navigator/window facades fail closed; exact copy/open assertions never need an external browser or clipboard. Settings tests await invoked persistence and replacement controls, including denied/no-op changes and a deterministic delay beyond the former 20ms. Live Confluence title editing, real-account permissions and deployment remain separate evidence.

0.27 adds `fresh-folder.test.cjs` and the shared `fresh-folder-scenario.cjs`: read-only/no-old-original-read import, supported local-path retirement, exact archives, empty roots/folders, baseline and terminal save faults, before/after/unreadable/divergent readback, partial creates/restart, physical hidden/foreign outputs, late token/context/exclusion/peer changes, keep-files finish, ordinary import recovery after serialized reload and acknowledged local-only no-file retirement. Browser and isolated native runs use the same generic remote fixture at EN/KO 1280/390; captures are enabled through the existing private capture environment variables. No real Confluence compatibility, user-vault download or release/install is inferred from these tests.

The v0.27 grouped storage/settings regression also uses actual production `previewFreshFolder`/`downloadFreshFolder`/`withConnection`/`exclusive`/`persist`: before/after-preview disk divergence and safe reopening, legacy/default normalization and new setup, save queue and rename/finally boundaries, stale queued snapshots, both manual mode directions, verified setup, prepared switching with original automation enabled, late confirmation and unknown/malformed markers. Shared DOM/native fixtures open the locked Settings form and re-preview an externally changed untouched storage base while preserving its peer connection/profile.


0.28 adds `fresh-budget.test.cjs`, `fresh-safety.test.cjs` and a generic, serialized `data/fresh-0271.json` produced by the unmodified 0.27.1 runtime. Fresh performance counts every actual GET attempt across preview, start/handoff and resume/final completion. Tests bind the 58-page/43-folder case to 1,985 and exercise flat 100/200-page, 100/200-folder, depth-10/20 and mixed page-parent proof-edge budgets. Deeper chains grow with the sum of ancestor proof edges, not just node count. No-retry counts exclude throttling; retry attempts remain real requests.

The safety suite covers raw hierarchy permission at each root/scaffold/folder/page create, final root proof on empty/existing/folder-only roots, observed structural/body/property/attachment drift, each journal/baseline/receipt save boundary with before/applied/unreadable/divergent outcomes, genuine old pending-state resume, retirement chains, ordinary rename review and guarded synthetic upload. Browser/native fresh captures include durable partial counts, retry display, all-saved final validation, preserved error counts, verified resumed counts, completion and actual rename followed by ordinary review. All Vaults, profiles, credentials and HTTP adapters are disposable synthetic fixtures; no private user Vault or real cloud access is used.


0.28.1 adds `mermaid-determinism.test.cjs` and the shared generic `mermaid-determinism-scenario.cjs`, run once per isolated browser/native host. `node testing/mermaid-determinism.cjs` tests real PNG bytes on long-stadium, compound subgraph/multi-edge/class examples, fresh frames, eviction beyond 32 entries and 39 unique diagram inputs. Actual `preparedNotes`, whole-folder ordinary review, selected conversion preview, revalidation, renderer replacement and guarded synthetic selected upload retain matching input/output hashes; genuine source/asset/mode/mapping/remote/settings changes still block. Host Math.random, crypto and UUID functions are unchanged. Node checks retain per-frame unique CSP nonces, opaque sandbox privileges and the existing entry/byte cache limits. The old public runtime can be observed with `node testing/mermaid-determinism.cjs <old-main.js> --observe`; the generic stadium/compound examples produce different PNG hashes before the fix. No private diagram or actual cloud account is involved. Reproducibility is within a host, not across different fonts/browser platforms.


The 0.28.1 correction also gives RoughJS a fixed internal per-shape seed. A frame-wide seeded stream alone was insufficient: unrelated calls before initialization could shift rounded-node output. The generic `--adversarial` regression consumes 0/1/7 unrelated random values inside test frames and compares actual PNG/RGBA hashes. The shared scenario performs five independent >32-entry eviction cycles before the 39-diagram production path. Before comparing, it persists first/evicted PNG and raw RGBA bytes, PNG chunk/dimension/hash records and rendering-environment metadata. Use `CFS_MERMAID_CAPTURE` for a private evidence directory; otherwise the runner creates and retains a separate synthetic evidence directory under the system temporary directory, including when the native disposable Vault is removed. The failed earlier correction and missing initial independent-native PNG pair are not evidence of a proven root cause; this regression directly closes the demonstrated random-stream-order gap.


0.29.0 adds `manual-upload.test.cjs` and `manual-upload-scenario.cjs`. Legacy import-only/manual flags no longer block reviewed manual selection or writes; explicit diagnostic clients still reject mutations before transport. Tests distinguish actual synthetic HTTP401/403 from local read-only denial, strict/dormant automatic flags, a queued scheduler during a pending/failed consent save, active and peer settings rollback/reload, and exact serialized legacy path-job proof preservation. Browser/native scenarios verify connection-first setup, no removed permission controls, first actionable tabs, retained explicit tab choice, direction-matched primary buttons, final cancellation without cloud writes, and healthy versus pending recovery placement. All fixtures use generic synthetic data. Actual release and local installation are separate delivery checks.

0.30.0 adds producer-path empty-local-folder cleanup and per-operation content-copy tests. The shared native scenario first imports real synthetic folders to establish ownership, then verifies actual nonrecursive OS removal, hidden-file arrival at the syscall boundary, readback-verified journal/restart protection, live progress, acknowledged OFF replacement without a fake backup and same-source Preview without a connection. Its only native mutation is the approved single-argument core Node `rmdir`; ordinary text and metadata use Obsidian APIs. Permission/catalog/ownership failures and 404 ambiguity are separate tests. Matching native CI results are required for each OS; local macOS evidence is not Windows/Linux evidence.

The 0.31.0 read optimization adds `read-optimization.test.cjs` and `check-read-fixture.cjs`. The same 100-document unchanged review uses 205 → 105 GETs; the fresh reference uses 1,985 → 1,488. Body batching retains hash and attachment checks; one-shot fresh reuse retains every raw create fence and the final fresh review. See [current performance budgets](PERFORMANCE.md#current-read-optimization--0310).

Run only the integrated multi-PC actual-app scenario with `CFS_NATIVE_SCENARIO=sync-recovery OBSIDIAN_EXECUTABLE="/Applications/Obsidian.app/Contents/MacOS/Obsidian" node testing/native.cjs`. This keeps the disposable profile/Vault and synthetic-cloud guards; results declare the narrower scope explicitly.

## Numbered page order (0.32.0)

`page-order.test.cjs` covers numeric prefixes, every permutation through six pages with minimal moves, visible foreign-slot preservation, approval-scoped post-upload projection, metadata drift, durable readback, unknown outcomes and ordinary upload integration. `page-order-edge.test.cjs` adds physical/index drift and safe read-only archival after ancestor changes, deletion or lost access. `numbered-download.test.cjs` checks independent PC renumbering, retained drafts/IDs/links, unrelated occupied paths, repeated downloads and interrupted local renames.

`page-order-scenario.cjs` runs the same real normal-review UI and Vault operations in browser and isolated native Obsidian: rename/upload/order, second-PC draft-preserving recovery, order-only lost response and verified resume. Use `CFS_NATIVE_SCENARIO=page-order` with the native runner for this scope. EN/KO and desktop/narrow viewports are declared by each runner; native captures record actual geometry. These fixtures use synthetic Confluence responses; they do not validate live Confluence permissions or the move endpoint against an account.

## Nonmodal review (0.33.0)

`changes-view.test.cjs` covers singleton reuse, sixteen-selection modal promotion, failed/busy/concurrent migration, legacy modal source-close cancellation, deferred approval/cancel/unload races, setup draft retention, privacy of workspace state, unload and explicit handoffs. `changes-view-scenario.cjs` runs in the actual isolated native app: a gated synthetic read stays active while real keyboard input edits a Markdown note, sixteen existing-ID recovery selections move to a native popout, changed local text is re-reviewed before a declined confirmation, and closing/reopening a busy popout retains the same task without duplicate reads. It checks hidden-read completion, deferred confirmation, an approved background local move preserving edits, explicit cancellation and setup verification across close/reopen. It also checks stale connection invalidation and idle restoration with incomplete setup. The full native suite includes this scenario on each language; `CFS_NATIVE_SCENARIO=changes-view` targets EN/KO with wide/narrow popout captures. These are synthetic Vaults and cloud responses, never personal documents or real synchronization.

`remote-locations.test.cjs` verifies unchanged same-ID location batches, fresh same-ID import selection, occupied/dirty/unknown exclusions, a local edit or attachment change after review, and cyclic parent/child dependency pruning. No real remote mutation is performed.

`download-review.test.cjs` checks scoped preparation, no upload actions, fresh local/remote guards, attachment failures/concurrency, parent-page rename descendants, and reports a synthetic latency comparison (not a real-server throughput guarantee). The actual native changes-view scenario also follows download review through location recovery and content import.

`selected-download.test.cjs` verifies that the final import review reads content only for selected pages while retaining every page's current metadata and namespace checks. It covers folder-only imports, parent-page dependencies, cached permission failures, missing-body fallback, cancellation and late body/attachment/local/editor/mapping changes. A 60-note/one-selection fixture reports content-read counts and synthetic latency for this final review separately from total import time; the integrated test confirms unselected attachment inventories are not read again during that final review.

`fresh-hashes.test.cjs` checks exact-string digest reuse, per-invocation isolation, failed/evicted pending entries, capacity limits and fresh file/editor/namespace/archive validation after a cache hit. `review-pages.test.cjs` covers page boundaries, filtering and selections spanning pages. The actual native changes-view scenario checks 101 review rows, current-page and all-matching selection, search resets, close/reopen preservation, busy controls and zero remote reads while browsing pages, with wide/narrow EN/KO captures.

`CFS_NATIVE_SCENARIO=fresh-folder` runs the existing fresh-folder scenarios in a new native fixture at EN/KO and 1280/390. `CFS_NATIVE_SCENARIO=workflows` runs all application workflows while excluding the separate Markdown conversion and Mermaid determinism stress suites. Keep scope-specific results distinct from an `all` result. A crashed capture run remains a failure even when a later isolated run passes.

Mermaid layout regression evidence distinguishes a normal 663×129 PNG from the erroneous 16×16 padding-only result observed in native Electron after cache eviction. The native suite checks fresh frames, five real eviction cycles, prepared inputs, reload and selected publication hashes. Simultaneous identical render requests share work; failed requests are removed for retry. Layout scheduling preserves the existing render-input revision because valid output semantics are unchanged.
