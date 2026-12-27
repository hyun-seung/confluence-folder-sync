# Read efficiency and bounded retries — 0.7.0

[한국어 요약](#한국어-요약) · [Test guide](README.md)

## Optional fast automatic checks — 2.0.0

The 1,000-note, 110-folder in-memory fixture uses unchanged pages with empty attachment lists. The first automatic check made 1,272 requests including 1,000 attachment reads. With fast automatic checks enabled, a subsequent check within 15 minutes made 272 requests. Editing one local note made its next inventory read mandatory. After the deadline, all 1,000 inventories were read again. No remote writes occurred.

The optimization applies only to advisory automatic checks with automatic publishing disabled. A new attachment on an otherwise unchanged page may be reported later. Manual reviews and transfer verification do not use this shortcut. These counts do not measure download time on a live site.

The 84-folder ordering fixture checks one local tree traversal per preview. Writes and interrupted moves still validate current files. Reproduce both cases with `node --test testing/performance.test.cjs testing/team.test.cjs` after building.

## Incoming-review indices — 0.35.0

On the same 300-document/one-folder synthetic fixture, complete page-mapping scans fell from 601 to 6 and visible-folder scans from 300 to 2. Serialized review results and client calls were identical: one catalog call, 12 current-page batches and 300 attachment inventory calls. This measures local review work, not HTTP savings or a real download duration. Reproduce the bounded scans with `node --test testing/review-index.test.cjs` after building.

The indices belong to one review. Mapping, ownership and folder snapshots are checked again after the final awaited folder review; later writes retain their existing live checks. **Time breakdown → Copy timing report** exports numeric timings and response counts for diagnosing actual slow runs without document content or connection details.

## Fresh-import hash computation — 0.33.0

A local CPU profile of the synthetic fresh-import flow showed repeated SHA-256 work on identical strings. One resume invocation now reuses exact full-string digest results, bounded to 256 entries and 16 MiB of retained UTF-16 text. This caches a calculation, not a file read or proof of current state. Files, directories, open editors, settings and journal fields are still read and checked on every existing guard; a different string gets a new digest. Failed calculations are evicted and each resume starts with an empty cache.

A same-fixture full import of 30 pages and 5 flat folders, with no artificial network latency, measured 3,894 ms before and 505 ms after. Instrumented digest computations fell from 120,059 to 734; both runs performed 100,173 local reads, 418 GETs and zero remote writes. These are local synthetic measurements, including the fixture's in-memory storage and scheduling. Actual Confluence/network/disk delays and the user's whole-folder download time were not measured. Reproduce the current operation with `performanceFixture({pages:30,folders:5,shape:'flat'}).run()` from `fresh-performance-fixture.cjs`; pass a separately loaded previous runtime to compare the same fixture. Do not infer that filesystem I/O or network calls were reduced by this change.

Large normal reviews now mount at most 50 document rows. Searching and paging use the existing in-memory review and issue no remote requests; explicit all-matching selection still spans the full filtered result.

## Selected download revalidation — 0.33.0

The final content review before an ordinary import now reads bodies, attachment inventories and local text only for selected pages. It still reads current metadata for every page and checks the full namespace and folder dependencies. The initial unified revalidation and each raw per-file write fence remain separate fresh checks.

In `selected-download.test.cjs`, a synthetic 60-note fixture selecting one changed document produced these counts for **that final review only**:

| Measurement | Full content review | Selected content review |
| --- | ---: | ---: |
| Current page metadata | 60 | 60 |
| Pages requested with bodies | 60 | 1 |
| Attachment inventory requests | 60 | 1 |
| Local note reads | 60 | 1 |

Selected inventories run with at most four concurrent reads. Separating body and metadata batches may add one bulk request (three batches become four in this example). This tradeoff avoids 59 attachment calls and most body transfer/conversion in the example. An 8 ms artificial attachment delay yielded approximately 583 ms versus 13 ms locally; there is no timing assertion or live-server guarantee. These numbers exclude the initial review, backups, actual file writes, per-file final checks and completion review, and do not predict the duration of a full import.

Reproduce after building with `node --test testing/selected-download.test.cjs`. The integrated test also checks that unselected inventories are fetched only during the initial unified revalidation, while selected pages retain independent final write checks. Older release measurements below describe different fixtures and operations.

## Original automatic-check comparison — 0.7.0

The benchmark runs the real automatic-check code against an in-memory HTTP adapter. It uses 1,000 unchanged linked notes in 110 nested folders, paginated descendant responses, and tracked empty attachment inventories. Each synthetic HTTP response incurs a 1ms timer; there is no connection to Atlassian or a personal vault. Setup and initial baseline hashing are outside the timer; the automatic check's own preparation is included.

Measured on 2026-11-26 with Node.js 26:

| Measurement | 0.6.3 | 0.7.0 |
| --- | ---: | ---: |
| Total HTTP calls | 3,162 | 1,162 |
| Individual page metadata | 1,000 | 0 |
| Bulk page requests (25 IDs each) | 40 | 40 |
| Attachment lists | 2,000 | 1,000 |
| Folder detail requests | 110 | 110 |
| Paginated descendant requests | 12 | 12 |
| Remote writes | 0 | 0 |
| Peak concurrent HTTP requests | 4 | 4 |
| Illustrative elapsed milliseconds | 3,167 | 602 |

Call count falls by 63%. Timings include local scheduling, hashing and simulated latency, vary by machine/load, and do **not** predict live Confluence throughput. The comparison is a local fixture benchmark, not an Atlassian load test. A 1,000-note CI regression checks the call budget and absence of writes without timing thresholds.

Reproduce from the repository root:

```sh
npm ci --ignore-scripts --offline --no-audit --no-fund
npm test
git show 0.6.3:main.js > /tmp/cfs-baseline-0.6.3.js
node testing/benchmark.cjs /tmp/cfs-baseline-0.6.3.js 1000
npm run benchmark
```

Use an unused temporary filename for the baseline. `node testing/benchmark.cjs <bundle-path> <note-count>` accepts 1–10,000 notes. It loads only the supplied public bundle and synthetic fixtures.

## Boundaries

- A read view lasts for one review/check. Automatic local and remote comparisons share it; later commands create a new one. Responses are copied so consumers cannot mutate the cached baseline.
- Linked metadata is loaded 25 IDs at a time using the existing [v2 pages endpoint](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-get). A missing item conflicts its note; it does not make other review rows disappear. Write preflight and each Publisher operation still use fresh remote/local checks and independent write-state recovery.
- At most four REST API requests run per connection. This is not a global quota coordinator across devices or plugin instances. Binary import downloads remain sequential.
- GET retries are limited to four total attempts for 429, or 503 with a valid Retry-After. 429 without a valid header uses exponential backoff. Positive jitter is added; a valid server minimum is never shortened. Headers are read case-insensitively and seconds/HTTP-date values are supported.
- Each REST call has a 60-second deadline before a queued send or retry, including elapsed request/queue time before the next wait. Waking after the deadline fails without sending a late retry. Longer server delays return a localized retry-later message without an early retry. The cooldown is shared with queued calls on that connection; a later command starts a new connection.
- Cancellation/unloading is checked before queued requests and at most every 250ms while waiting. A request already sent through Obsidian requestUrl cannot be aborted. In-flight parallel readers drain before an aborted review returns.
- POST/PUT, attachments uploaded by POST, and unknown write responses are never automatically replayed. Existing pending-create/update/upload records continue to govern explicit recovery.
- Tests cover backoff, long/cumulative waits, shared cooldown, bounded concurrency, cancellation, missing bulk results, independent edits after a preview, and unchanged-note call counts. Existing source-scope, stale-edit, attachment/conflict and recovery tests remain required.

The retry policy follows [Atlassian's rate-limit guidance](https://developer.atlassian.com/cloud/confluence/rate-limiting/). Tests use synthetic responses rather than creating rate limits on a tenant.

## 한국어 요약

0.7.0은 연결된 페이지를 25개씩 묶어 읽고, 자동 확인 한 번 안에서 페이지·첨부 조회를 재사용합니다. 다음 확인에는 새 조회 기준을 만들며 발행 직전과 실제 쓰기 단계에서는 원격·로컬 상태를 새로 확인합니다.

합성 문서 1,000개·중첩 폴더 110개의 비교에서 호출은 **3,162 → 1,162회로 약 63% 감소**했습니다. 첨부 목록은 2,000 → 1,000회이며 원격 쓰기는 0회입니다. 1ms 가상 응답 지연에서 측정한 3,167 → 602ms는 로컬 예시이며 실제 Confluence 성능을 보장하지 않습니다.

연결당 REST 요청은 최대 4개입니다. GET만 최대 4회 시도하고 429 또는 유효한 Retry-After가 있는 503에 대기·재시도를 적용합니다. 서버가 지정한 최소 시간을 줄이지 않고 지수 대기와 임의 지연을 추가합니다. 누적 경과 시간을 포함한 60초 대기 한도를 넘기면 기다릴 시간을 안내하며 조기 재시도하지 않습니다. 취소는 대기 중 최대 250ms 간격으로 확인하지만 이미 보낸 요청은 중단할 수 없습니다.

POST·PUT·응답 불명 쓰기는 자동 재전송하지 않습니다. 기존 중단·완료 여부 확인을 통한 복구 절차를 유지합니다. 요청 제한은 연결 단위이며 여러 기기·설치의 한도를 함께 관리하지는 않습니다. 서버를 실제로 제한 상태로 만드는 시험이나 원본 업무 문서 변경은 수행하지 않았습니다.


## Current read optimization — 0.31.0

The same public synthetic fixtures were executed against the captured pre-optimization runtime and the current runtime. These are request counts over synthetic HTTP, not live Confluence latency measurements. All runs issued zero remote writes.

| Complete operation | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Check changes: 100 unchanged flat documents | 205 GETs | 105 GETs | 48.8% |
| Fresh download: 58 documents and 43 folders, preview through final validation | 1,985 GETs | 1,488 GETs | 25.0% |

The unchanged review still checks all 100 attachment inventories and all storage-body hashes. Current [Get pages](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/) supports `id` arrays with `body-format=storage`: each review requests bodies with its existing 25-page metadata batches. Missing body fields fall back to checked individual reads; denied/failed metadata cannot fall back around the failure. Historical versions, new commands and writer fences never inherit this cache.

Fresh download uses five complete independent read views instead of six. The importing invocation consumes its exact reviewed object once, with body, connection, local-state and index checks. Every local creation still performs the uncached root/hierarchy/ancestor/body/attachment fence, and completion still creates a new complete review. The reference phase counts are 149 preview, 298 start/handoff and 1,041 resume/final. Categories are 10 catalog, 102 hierarchy-permission, 529 folder/root, 426 logical-name properties, 15 page-body batches, 58 individual page-body fences and 348 attachment lists.

The current conservative no-retry bound is `5*(C+2F+M+P+Q) + 2E + H + 2P + 2W + 1`, with the same definitions as the historical budget below. It equals 1,488 for the reference topology. Folder-heavy/deep downloads remain expensive because each actual create independently verifies its ancestor proof edges. This optimization does not impose a universal sub-1,000-call promise.

Remote trash retains a fresh complete catalog while fetching details only for the remaining selection and its ancestors. In the deterministic client fixture, deleting one selected child with 40 unrelated pages reduces metadata/body method calls from 129 to 9 and direct-child calls from 128 to 8; both perform three catalog scans. These client-method counts are separate from the HTTP fixture measurements above. Every selected identity, body, attachment inventory and current child set remains checked. New children, ownership/exclusion changes and unknown outcomes still block mutation.

Build, then run `node --test testing/read-optimization.test.cjs testing/remote-items.test.cjs testing/fresh-budget.test.cjs testing/fresh-safety.test.cjs`. The read benchmark exports `checkReadFixture(runtime)` and the fresh benchmark exports `performanceFixture().run(runtime)` for same-input comparisons without committing an old runtime binary.

## Fresh download request budget — 0.28.0

The identical synthetic 58-page/43-logical-folder absent-destination fixture completes preview, start/handoff, resume and final validation using **1,985 actual GETs** versus **7,689** with the unmodified 0.27.1 runtime on the same adapter/topology. Both issue zero remote writes. Root metadata is returned outside the descendant catalog; only bounded permission reads honor `limit=1&depth=1`, leaving the old full catalog unchanged. These are local synthetic request counts, not measurements of Confluence latency or throughput.

| Whole operation category | Actual GETs |
| --- | ---: |
| Full descendant catalogs (pagination included) | 12 |
| Bounded hierarchy permission | 102 |
| Folder/root metadata | 572 |
| Logical-name properties | 469 |
| Batched page metadata | 18 |
| Page bodies/metadata | 406 |
| Attachment lists | 406 |
| Total | 1,985 |

Preview is 207; start/handoff is 414; resume including its apply review, create fences and final validation is 1,364. Each of six independent complete reviews owns its own copied read view. Every actual filesystem create uses an uncached full rooted proof after its final durable journal save; final completion additionally reads raw root metadata. No cache crosses those phases, a command or resume. Ordinary unified reviews retain their existing single shared read owner.

For a no-retry, no-property-detail fixture, the conservative bound is `6*(C+2F+M+2P+Q) + 2E + H + 2P + 2W + 1`: C counts actual catalog pages, F distinct folders, M actual metadata batches, P pages, Q extra ancestor-page metadata, E folder proof edges across creates, H page proof edges and W actual source/scaffold/folder/page creates. Replace the simple property/attachment terms with actual pagination/detail counts on richer fixtures. Page-parent metadata coalescing may use fewer reads than this bound. For the fixed reference case E=211 and W=102; the bound is exactly 1,985. A depth-D chain grows with the sum of path depths, potentially quadratic in node count. The 0.28 tests originally bound these counts; current tests use the 0.31.0 budget above. Weighted larger flat, folder-only, deep and mixed page-parent fixtures remain, and retries add actual attempts beyond the no-retry budget.

Run `npm test` or `node --test testing/fresh-budget.test.cjs testing/fresh-safety.test.cjs` after building. The public synthetic adapter exports `performanceFixture().run(runtime)` so a separately supplied unmodified public 0.27.1 runtime can reproduce the old count without storing an old binary in this repository. Local/remote mutations after their final observation remain possible without server or filesystem locks; late observed drift blocks completion and keeps resumable files rather than claiming an atomic snapshot.

한국어: 위 수치는 미리보기부터 최종 확인까지 동일 가상 자료로 실제 수행한 GET 횟수입니다. 원격 쓰기와 실제 계정 접근은 없으며 실서비스 속도 향상 수치가 아닙니다. 저장 개수는 확인한 저장 완료만 집계하고, 최종 확인은 별도로 표시합니다. 권한·이름·본문·첨부 검증은 쓰기 직전 새로 읽으며, 깊은 경로의 검증 비용은 조상 경로 길이 합으로 계산합니다.

## Connection/location recovery cost (0.31.0)

Unchanged connections add no individual page-body or attachment requests in the recovery classifier; normal Check changes reuses its review-scoped reader. A changed recovery batch intentionally performs fresh selected/ancestor body, attachment and old-ID availability proofs at mutation boundaries and completion. Large recovery batches can therefore still require many reads; the unchanged/fresh-download GET improvements above are not a measured recovery-batch speed guarantee. Attachment evidence is metadata, with no unnecessary binary download.

The isolated flat 200-page fresh-import fixture passed with 1,853 actual GETs and zero remote writes. A combined run with a 60-second test timeout cancelled this case; the separate uncapped repeat passed in about142 seconds in that run. This is synthetic validation cost, not a production service latency or throughput measurement.

On the hosted macOS Intel runner, the 58-page/43-folder synthetic budget case took about 652 seconds despite matching 1,488 GETs, then the combined job reached its 15-minute limit. macOS and Windows CI therefore run all functional fixtures via `npm run test:functional`; Linux retains all eight large GET-budget cases. Windows completed all 808 Node cases and four UI combinations but the combined job limit interrupted final Mermaid revalidation. This changes test scheduling, not production read/write checks or the budget assertions.
