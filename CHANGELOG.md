# Changelog

## 2.4.1

### Repeat scheduled downloads of offline HTML

- Keep scheduled downloads working after the first successful HTML download and after restarting. A verified update uses the same local filename and guide link. Unchanged HTML is not downloaded again.
- Hold unsaved edits before replacing the guide. Excluded or edited guides no longer block unrelated downloads. Incomplete records, ambiguous ownership and inconsistent attachment details still require review.
- Scheduled downloads do not open files or write to Confluence. Reset and cleanup checks remain unchanged.

## 2.4.0

### Open verified offline HTML from Sync

- Choose offline HTML downloads during connection setup or later in settings. The option stays off by default. Use **Open HTML** in Sync to open a trusted local file with its default application. Select the guide when several are available.
- Reduce repeated page and attachment reads when downloading a guide. Keep a final remote check after recording the intended link change.
- Use the explicit attachment reference to distinguish older copies with identical contents. Keep ambiguous references on hold. Preserve link labels even when they display the URL itself.
- Avoid rewriting an already updated guide after a lost save response. Stop when the guide, mapping or related assets change during verification.

## 2.3.0

### Offline HTML, conflict review and upload diagnostics

- Turn on **Download offline HTML with guides** for a connection to save a single verified HTML file beside its guide. Existing web links can migrate in place. Open trusted files manually from the guide. The first download uses the published filename without its hash prefix. Characters lost during publication cannot be recovered.
- Keep edited or unrelated local files. Check the attachment ID, version, size and full digest before saving. Retry interrupted downloads and reconnect verified copies from the guide details.
- Preserve HTML references after Confluence editor changes. Avoid false changes from attachment order and verify equivalent publish responses before retrying.
- Resolve conflicts in sequence, revert outgoing edits to the Confluence version and choose when to keep PC text backups.
- Review suggested steps after an upload denial. Read-only diagnostics help distinguish account access from token scope issues without retrying the write.
- Recognize equivalent Unicode spellings during PC folder moves while blocking ambiguous links.

## 2.2.0

### Review removed notes and empty folders while downloading

- In **Check changes**, choose a note marked **Removed in Confluence** to back it up and move it to Obsidian trash. If the local file is already absent, release just its old link.
- In **Get latest documents**, review eligible notes and folders under **Optional PC cleanup**. All copies are kept by default. Moves and downloads run first. Cleanup checks the actual folder contents again before removing an empty folder.
- Keep open or edited notes and possible replacement pages. A missing listing, access error or 404 cannot authorize moving a note to trash. Use **Open access details** and **Recheck access** for an uncertain result.
- Verify all selected note backups and recheck the Confluence listing before moving the first note. If cleanup stops, review the completed count and check changes again. Automatic downloads and retries never reuse cleanup choices.
- PC cleanup leaves Confluence unchanged.

## 2.1.0

### Publishing titles and guided review

- Keep the same local filename in different folders. Review editable Confluence titles suggested from the parent folder, including several groups in one confirmation. Saving titles does not upload documents.
- Existing links, download-only paths and local-only notes stay protected. When the saved page ID and title still match, downloads and full resets retain the local filename. A new PC without that mapping uses the Confluence title.
- Open the relevant action from **Needs attention**. Check a saved link, inspect access, review a move or resolve a title collision. A matching title never establishes ownership.
- Keep matching selections after a recheck and see which items need review. Check remaining conflicts after resolving a note.
- Reduce repeated title scans and attachment reads during focused checks. Partial checks are labeled and a full check remains available.
- Mark a note with `confluence-sync-publish: false` in frontmatter to prevent publication. This does not exclude downloads.

## 2.0.0

### Team review and transfer

- Resolve multiple conflicts with a different choice per note. Inspect verified, non-overlapping drafts before saving locally.
- Resume matching selections without storing approvals. Group updates by editor, day or kind, and jump from diagnostics to the affected note.
- Keep 100 stashes per connection independently from ordinary backups. Share relative folder rules only by explicit opt-in.
- Keep focused reviews scoped after transfer, reuse identical Markdown parses and index numbered folders once per preview.
- Optional fast automatic checks can defer empty attachment lists for up to 15 minutes. Manual checks and write verification stay fresh. Optional note-open checks and scheduled folder alerts are off by default.

- Plan verified moves, downloads and uploads in one review. Confirm each step separately and recheck the remaining selection.
- Check a note or folder from the explorer, switch between tree and list, and find team edits by path, author or time when available.
- Save named work sets locally. Reopen matching selections after a new review without saving permission to write.
- Stash edits before pulling. Compare a combined draft when a verified baseline permits it.
- Select multiple reviewed PC versions for publication with per-page backups and stale-version protection. Review attachments separately.
- Set manual or pull-only rules per folder. Existing connections start without additional restrictions.

## 1.4.1

- Find notes by path, page ID, version or edit status before restoring several notes from Confluence. Select matching notes together and review any hidden selections before confirmation.
- When a restore stops because a note has changed, return to that note if it is still in the results. Previously verified saves retain their restore copies.

## 1.4.0

### Resolve team edits and follow folder moves

- In **Both edited** or **PC edits kept**, choose **Upload my PC version** or **Take Confluence version** to use one complete note after confirmation. An upload backs up the previous Confluence body and shows its location. A download saves a PC restore copy. Remote backups exclude attachment binaries.
- In **Compare and merge**, review overlapping edits first when a common baseline is verified. Compare each side with that baseline, edit sections and preview the result before saving.
- If a teammate publishes during review, use **Compare latest version** to see what changed and refer to your previous draft. An outdated approval cannot publish the newer version.
- Import the note you are viewing without applying other selections. Recheck remaining selections and keep those that still match.
- Review verified location changes separately or with downloads. Review previous empty PC folders separately after a move. Files and current links stay protected.

### 한국어

- **양쪽 수정**이나 **PC 수정 보존**에서 **내 PC 버전으로 올리기** 또는 **Confluence 버전으로 받기**를 선택하고 문서 한 건만 확인해 적용할 수 있습니다. 올리기 전에는 Confluence 본문을 백업하고 위치를 표시합니다. 받기 전에는 PC 복구 사본을 만듭니다. 원격 본문 백업에는 첨부파일 원본이 포함되지 않습니다.
- **비교·병합**은 공통 기준을 확인할 수 있을 때 겹치는 수정부터 보여 줍니다. 양쪽에서 바뀐 내용을 각각 비교하고 구간을 편집한 뒤 저장 결과를 미리 볼 수 있습니다.
- 검토 중 동료가 다시 올렸다면 **최신 버전으로 다시 비교**에서 추가 변경과 이전 초안을 확인하세요. 이전 승인으로 새 버전을 덮어쓰지 않습니다.
- 여러 문서를 선택한 상태에서도 보고 있는 문서만 가져올 수 있습니다. 나머지 선택은 다시 확인해 그대로인 항목만 유지합니다.
- 검증된 이동은 위치만 맞추거나 최신 문서와 함께 받을 수 있습니다. 이동 후 남은 PC 빈 폴더는 따로 검토해 정리합니다. 파일과 현재 연결은 유지됩니다.

## 1.3.0

### Review conflicting edits and restore selected notes

- Open **Both edited** or **PC edits kept** to compare versions. Keep your PC text, choose Confluence, or combine sections and preview the result. Uploading requires a separate review.
- Save and continue to the next note. Reopen up to 20 unsaved drafts during the same review session. Drafts are held in memory only.
- Use **Restore several from Confluence** to replace only the PC notes you select. Review the paths and versions before confirming. A restore copy is kept for each note, and a stale item stops the batch.
- Refresh the list once after consecutive saves while checking each note before writing. Reuse verified conversions and skip unnecessary historical reads during batch restore.
- This release also includes the numbered page ordering fix from the local 1.2.1 build.

### 한국어

- **양쪽 수정**과 **PC 수정 보존**에서 **비교·병합**을 열고 PC 또는 Confluence 내용을 선택하거나 구간별로 합치세요. 결과를 미리 보고 PC에 저장할 수 있습니다. 올리기는 별도로 승인합니다.
- **저장하고 다음 문서**로 연속해서 검토하세요. 같은 검토 세션에서 최근 초안 20개까지 다시 열 수 있습니다. 초안은 메모리에만 보관합니다.
- **여러 문서 복원**에서 대상 경로와 버전을 확인하세요. 선택한 PC 문서만 교체하고 각 문서의 복구 사본을 남깁니다. 검토 후 변경된 항목을 만나면 중단합니다.
- 문서별로 저장 직전 상태를 확인하고 연속 작업을 마칠 때 목록을 한 번 갱신합니다. 변환 결과를 재사용하고 일괄 복원에서 불필요한 이전 버전 조회를 줄였습니다.
- 로컬 1.2.1의 번호순 문서 정렬 수정도 포함합니다.

## 1.2.1

### Verified document ordering

- Accept minimal child responses by checking each item against current space and parent metadata.
- When numeric positions are absent, verify depth-one descendants in documented tree order across all result pages. Duplicate, moved or inconsistent items still stop ordering. Page IDs, text and attachments are preserved.

### 한국어

- 간략 응답에서 공간·위치 정보가 생략돼도 상세 조회로 같은 공간과 상위 위치를 확인합니다.
- 위치값이 없으면 문서 트리 순서가 보장되는 조회 결과를 모든 페이지에 걸쳐 대조합니다. 중복·이동·불일치는 계속 차단하며 문서 ID·본문·첨부파일은 유지합니다.

## 1.2.0

### Scheduled checks and PC cleanup

- Choose up to 12 local times in **More sync tools → Scheduled checks on this PC**. Optionally limit checks to weekdays. See the next slot and last result. With Obsidian open, a check reports changes to the active connection without transferring or removing files.
- Review same-ID moves before cleaning up old folders. Missing pages, access failures and confirmed remote removals have separate guidance.
- PC copies stay in place by default. Select confirmed removals, review the paths and approve a backup and move to Obsidian trash. Open or edited notes are protected. A missing file can release its obsolete link after review. Confluence stays unchanged.
- Existing connections and working folders carry over. Scheduling starts off and is independent of interval downloads and automatic uploads.

### 한국어

- **관리 도구 → 이 PC에서 예약 확인**에서 하루 최대 12개 시각과 평일 여부를 설정하고 다음 예약과 지난 결과를 확인하세요. Obsidian 실행 중 활성 연결의 변경 건수를 알려줍니다.
- 이전 폴더를 정리하기 전에 같은 ID로 이동한 문서를 먼저 검토할 수 있습니다. 조회 실패와 원격 삭제를 구분하고 다음 조치를 안내합니다.
- PC 사본은 기본적으로 유지됩니다. 삭제가 확인된 문서를 선택하고 경로를 승인하면 백업 후 Obsidian 휴지통으로 옮깁니다. 열려 있거나 수정된 문서는 보호합니다. 이미 없는 파일은 검토 후 이전 연결만 해제할 수 있습니다. Confluence는 변경하지 않습니다.
- 기존 연결과 폴더를 그대로 사용하세요. 예약 확인은 기본으로 꺼져 있고 자동 올리기·내려받기와 별도로 동작합니다.

## 1.1.0

### Sync workspace

- Keep the current review when cancelling a download. Recheck selected uploads even when nothing was downloaded and show how many selections need another review.
- Show ambiguous connections and changes during review under Needs attention. Opening a path from the explorer clears unrelated type filters.
- Separate preserved PC edits, edits on both sides and unavailable pages. Refresh after a selected transfer and restore unchanged opposite-direction selections for confirmation.
- Read structured Markdown in Document view. Filter by change type, resize the list and collapse folders. Reopening a comparison reuses bounded text analysis within the review. Progress estimates refer to the current step.
- Upload comparisons show the current Confluence page first. Additions from your PC appear in green across text, links and tables.
- Search reviewed paths, IDs or Confluence links locally. Check selection counts across pages, undo a cleared selection and confirm which items will be applied.
- Review renamed or moved files with separate path labels and one retained ID. See the impact of a batch before applying it. Wide tables show changed columns first. Narrow panes stack the compared text.
- Compare note content with long, equivalent link addresses folded. Inspect changes to destinations, text, images and simple table cells, or switch back to the Markdown source. Link checks reuse saved mappings without extra Confluence requests.
- Open a connected workspace directly from the ribbon. Return to your selection without another remote read. Wide windows show filters, files and the comparison together.
- Find account settings and local history in the header. **More sync tools** groups additional checks, recovery, snapshots and Confluence management. Download-only connections hide publishing tools.
- Conflict drafts indicate which version they match. Check the draft before saving locally. Uploads still need separate approval.
- Keep your existing connection, working folder and backups. No reset is required.

### 한국어

- 가져오기를 취소하면 검토 화면과 선택을 유지합니다. 최신 문서를 받을 때 가져올 항목이 없어도 올리기 선택을 다시 확인하고 복원하지 못한 개수를 안내합니다.
- 연결이 모호하거나 검토 도중 문서가 바뀌면 확인 필요로 표시합니다. 탐색기에서 문서를 직접 열면 변경 유형 필터를 해제합니다.
- PC 수정 보존, 양쪽 수정, 조회 실패를 구분합니다. 선택 작업 후 목록을 다시 확인하고 변경되지 않은 반대 방향 선택을 복원합니다. 실행은 다시 승인합니다.
- 문서 비교, 변경 유형 필터, 목록 너비 조절, 폴더 접기와 단계별 예상 시간을 추가했습니다. 같은 검토에서 다시 연 문서의 비교 계산을 재사용합니다.
- 올리기 비교에서 현재 Confluence를 기준으로 PC에서 추가한 문장, 링크, 표의 값을 초록색으로 표시합니다.
- 추가 조회 없이 경로, ID, Confluence 주소로 문서를 찾습니다. 다른 페이지에서 선택한 항목과 이번에 적용할 범위를 확인하고, 실수로 해제한 전체 선택을 복원할 수 있습니다.
- 이름 변경과 이동을 구분하고 이전 경로와 새 경로를 나누어 표시합니다. 여러 항목을 적용하기 전에 경로·ID 변경과 수정 보존 건수를 확인하세요. 넓은 표는 바뀐 열부터, 좁은 창에서는 두 본문을 위아래로 보여 줍니다.
- **내용 보기**에서 같은 문서의 링크 주소 차이를 접고 본문과 링크 대상 변경, 이미지 경로, 단순한 표의 셀 변경을 확인할 수 있습니다. **원문 비교**로 전환할 수 있으며, 링크 판단에는 추가 원격 조회 없이 현재 연결 기록을 사용합니다.
- 연결을 설정한 뒤 리본에서 동기화 탭을 바로 엽니다. 선택한 문서를 유지한 채 추가 원격 조회 없이 돌아올 수 있습니다. 넓은 창에서는 변경 유형, 파일 목록, 본문 비교를 함께 봅니다.
- 상단에서 연결 설정과 작업 기록을 열고 **관리 도구**에서 추가 검사, 복구, 별도 사본, 원격 관리를 선택할 수 있습니다. 내려받기 전용에서는 게시 도구를 숨깁니다.
- 충돌 초안이 현재 어느 쪽과 일치하는지 확인하고 PC에 저장하세요. 원격 게시는 별도로 승인합니다.
- 기존 연결, 폴더, 백업을 유지할 수 있습니다. 초기화할 필요가 없습니다.

## 1.0.0

### First stable major release

- Keep your current connection and working folder. Open **Import / upload → Check changes** to review moves, incoming changes and local edits together. Use **Get latest documents** to download team changes. No reset is required.
- Compared with 0.38.0, rechecking a selection or retrying downloads now batches changed documents even when the folder listing omits page versions. In a synthetic review of 100 documents with 51 changed targets, the content step used three batch calls instead of 51 individual calls.
- The progress display separates page details from content reads. When a batch returns HTTP 403 or 404 during a partial download review, the counter advances as each document is checked. Documents that cannot be verified stay pending.

### 한국어

- 기존 연결과 폴더를 그대로 사용하세요. **가져오기 / 올리기 → 변경사항 확인**에서 문서 이동과 양쪽 수정 내역을 확인하고 **최신 문서 받기**로 팀원의 변경을 받을 수 있습니다. 초기화는 필요 없습니다.
- 선택한 문서를 적용 전에 다시 확인하거나 다운로드를 재시도할 때, 폴더 목록에 버전 정보가 없어도 변경된 본문을 묶어서 조회합니다. 합성 문서 100개 중 변경된 51개를 재확인한 시험에서 본문 조회가 0.38.0의 개별 51회에서 일괄 3회로 줄었습니다.
- 페이지 정보 조회와 본문 읽기 진행률을 구분합니다. 일부 문서를 가져오는 중 일괄 조회에서 HTTP 403·404가 발생하면 개별 확인을 마칠 때마다 진행 숫자가 올라갑니다. 확인할 수 없는 문서는 보류합니다.

## 0.38.0

### Review changes by folder

- Inspect a document beside the change list, select a folder across pages, and check the final selection in **Selected items**. Open the last review from File Explorer or the status bar.
- Use **Get latest documents** to review incoming edits and verified moves together. Moving a folder keeps linked page IDs. Unpublished edits stay on this PC for review. Empty subfolders wait for blocked parent moves.
- Compare a suggested merge with the local note when a verified baseline is available. Saving the result and uploading it are separate decisions. Find backups and review sync exclusions from document details.
- Imports avoid repeated folder requests during local scans. Independent reads run up to four at a time. In a synthetic working-folder import of 58 new documents and 43 folders, simulated GET requests fell from 55,912 to 2,595 compared with the previous development build. Actual times depend on the server and vault.
- Keep your existing working folder and connections when updating. Open **Import / upload → Check changes** and review interrupted work first. The existing upload shortcut opens **To upload**. No reset is required.

### 한국어

- 변경 목록 옆에서 본문을 비교하고 여러 페이지에 걸친 폴더를 선택할 수 있습니다. **선택 항목**에서 적용 범위를 확인하세요. 파일 탐색기와 상태 표시줄에서 마지막 검토를 다시 열 수 있습니다.
- **최신 문서 받기**에서 원격 수정과 검증된 이동을 함께 검토합니다. 폴더를 옮겨도 연결된 문서의 페이지 ID와 이 PC의 미게시 수정을 유지합니다. 상위 폴더 이동이 보류되면 하위 빈 폴더도 함께 기다립니다.
- 비교 기준을 확인할 수 있는 문서는 병합 제안과 로컬 본문을 비교할 수 있습니다. 저장과 올리기는 각각 승인합니다. 문서 상세에서 해당 경로의 백업과 동기화 제외 설정을 확인할 수 있습니다.
- 로컬 파일을 검사할 때 반복하던 폴더 조회를 줄이고 독립적인 읽기를 최대 4개씩 처리합니다. 문서 58개와 폴더 43개를 처음 가져온 합성 시험에서 이전 개발 빌드 대비 모의 GET 요청이 55,912회에서 2,595회로 줄었습니다. 실제 시간은 서버와 보관함에 따라 다릅니다.
- 업데이트 후 기존 연결과 작업 폴더를 그대로 사용하세요. 초기화할 필요가 없습니다. **가져오기 / 올리기 → 변경사항 확인**에서 중단된 작업이 있으면 먼저 확인하세요. 기존 올리기 단축키는 **올릴 문서** 탭을 엽니다.

## 0.37.4

- **Check changes** shows folder link issues by path and allows selected uploads from unaffected branches. An alias warning alone no longer marks every unchanged note as a conflict.
- Confirm eligible folder links together on this PC without another reset. The plugin verifies the saved download against the live folder hierarchy before allowing selected uploads. Other roots’ aliases and previous folders stay untouched.
- Automatic uploads, whole-folder publication, reordering and remote cleanup remain restricted while fallback names are in use.

**한국어**

- **변경사항 확인**에서 폴더별 연결 상태를 확인하고 정상 폴더의 문서를 선택해 올릴 수 있습니다. 폴더 별칭 경고만으로 수정하지 않은 문서를 충돌로 표시하지 않습니다.
- **이 PC의 폴더 연결 확인**으로 전체 초기화 없이 검증된 연결을 한 번에 갱신합니다. 이전 다운로드 기록과 현재 폴더 구조를 대조하고 다른 최상위 폴더의 별칭과 이전 폴더를 보존합니다.
- 현재 이름을 대신 쓰는 폴더가 남아 있는 동안 자동 올리기, 전체 올리기, 순서 변경과 원격 정리는 계속 제한됩니다.

## 0.37.3

- **Check changes** recognizes local folder renames after download, including folders with verified name recovery. Select moves by path and review any content changes before uploading. Linked pages keep their IDs. Previous folders remain available for separate cleanup.
- Reversing an unpublished folder rename restores the original links when the return path is unambiguous. Conflicting remote changes and unverified aliases still prevent writes.
- When returning a partially uploaded folder to its original name, only pages already moved need a move back. Local edits remain available for review.

**한국어**

- 내려받은 하위 폴더의 이름을 바꾸면 **변경사항 확인**에서 이전 경로와 새 경로를 비교하고 이동할 문서를 묶어서 선택할 수 있습니다. 검증된 폴더 이름 복구 기록도 인식합니다. 본문 수정 여부를 따로 표시하고 기존 페이지 ID를 유지합니다.
- 올리기 전에 폴더 이름을 원래대로 되돌리면 경로가 명확한 경우 기존 연결을 복원합니다. 다른 사람이 변경한 폴더나 확인되지 않은 별칭은 보호하고 이전 빈 폴더 정리는 별도로 검토합니다.
- 일부 문서만 올린 뒤 폴더 이름을 되돌리면 이미 이동한 문서만 원래 위치로 옮길 수 있습니다. 로컬 수정은 별도로 검토할 수 있습니다.

## 0.37.2

- **Reset and download again** now previews the current Confluence folder names when saved aliases cannot be verified. Check the root ID, example paths and affected document count before approving. This recovery blocks uploads and remote deletions until a new reset verifies the corrected metadata.
- A failed folder lookup is grouped with the items it blocks. Failed identity checks, inaccessible folders and conflicting local paths still stop replacement.

**한국어**

- **전체 초기화 후 다시 받기**에서 저장된 별칭을 확인할 수 없으면 현재 Confluence 폴더 이름으로 받을 수 있습니다. 확인 창에서 최상위 폴더 ID, 경로 예시와 영향받는 문서 수를 확인하세요. 이 방식으로 복구하면 별칭 정보를 바로잡고 다시 초기화할 때까지 올리기와 원격 삭제가 차단됩니다.
- 상위 폴더의 이름 정보 조회가 실패하면 해당 폴더와 영향받는 항목 수를 묶어 표시합니다. 실제 폴더 정보가 일치하지 않거나 조회 권한이 부족하거나 경로가 충돌하면 기존 로컬 폴더를 교체하지 않습니다.

## 0.37.1

- **Get latest documents** can import new documents and subfolders under a moved folder in the same run. It checks the reviewed paths and content again after the move.
- Automatic downloads continue with independent documents after a confirmed local write failure. Uncertain writes still stop the operation. Pause and resume the schedule without losing the interval.
- Download-only results separate retries from items needing review. Open a local note or its Confluence page and compare available versions. A page retry skips unrelated current-format notes while retaining hierarchy and ownership checks.
- When access to a parent page returns, one retry includes its previously listed children. A missing local parent holds its children for review.
- Check the last successful download, elapsed time, new and updated documents, folders, moves, failed saves and items needing review.

**한국어**

- **최신 문서 받기**에서 이동한 폴더의 새 하위 폴더와 문서를 한 번에 받습니다. 이동 후에도 검토한 경로와 내용이 같은지 다시 확인합니다.
- 자동 내려받기 중 로컬 저장 실패가 확인되면 독립된 문서는 계속 받습니다. 저장 결과가 불분명할 때는 중단합니다. 자동 내려받기 간격을 유지한 채 일시정지하고 재개할 수 있습니다.
- 내려받기 전용 화면에서 재시도 가능한 항목과 직접 확인할 항목을 구분합니다. 로컬 문서와 Confluence 페이지를 열고 비교할 수 있습니다. 문서 재시도는 경로와 연결을 확인하면서 관련 없는 최신 형식 문서의 반복 조회를 줄입니다.
- 상위 페이지 접근 권한이 복구되면 기존 목록의 하위 항목도 한 번에 다시 받습니다. 로컬 상위 문서가 없으면 하위 항목도 직접 확인할 대상으로 표시합니다.
- 마지막 정상 내려받기 시각과 소요 시간, 신규·수정 문서, 폴더, 이동, 저장 실패, 직접 확인할 항목 수를 표시합니다.

## 0.37.0

- **Get latest documents** brings changes and verified moves together. Download-only connections can retry remaining items or opt into automatic downloads while Obsidian is open. Local edits wait for review.
- A missing or inaccessible page can be set aside during an incremental download. A full reset still requires a verified replacement. Folder aliases follow moves, both sides of path swaps remain visible and excluding a Markdown file keeps a same-named folder in scope.
- Unchanged current-format notes need fewer body reads. Matching text can update the comparison baseline without rewriting the file. Resets avoid repeated reads of unchanged temporary files and still verify the finished copy.
- A stopped reset can be retired if the original folder was moved before replacement. **History and backups** lists previous folders and lets you select verified temporary notes from stopped downloads for the trash.

**한국어**

- **최신 문서 받기**에서 변경된 문서와 확인된 이동을 함께 반영합니다. 내려받기 전용 연결은 남은 항목만 재시도하거나 자동 내려받기를 켤 수 있습니다. 로컬 수정본은 검토 대상으로 남깁니다.
- 일부 문서에 접근할 수 없어도 다른 문서는 받을 수 있습니다. 전체 초기화는 새 사본을 모두 검증한 뒤에만 교체합니다. 이동한 폴더의 별칭을 반영하고 경로가 맞바뀐 문서 양쪽을 표시합니다. 파일 하나를 제외해도 같은 이름의 폴더는 유지합니다.
- 최신 형식의 변경 없는 문서는 본문 조회를 줄였습니다. 본문이 같으면 파일을 다시 쓰지 않고 비교 기준만 갱신합니다. 초기화 중 임시 파일 반복 읽기를 줄이고 최종 검증은 유지했습니다.
- 초기화 도중 교체 전에 원본 폴더를 옮긴 경우에도 작업을 종료할 수 있습니다. **작업 기록·백업**에서 이전 폴더를 확인하고, 중단된 작업에서 받은 임시 문서 중 검증된 파일만 골라 휴지통으로 보낼 수 있습니다.

## 0.36.5

- **Import / upload → Reset and download again** now recovers renamed or moved folders when their Confluence name metadata is outdated and the root, space and folder IDs match. Review the affected paths before confirming. You can keep the current working folder even on a PC with no previous links.
- The reset verifies recovered links locally, leaves Confluence untouched and turns off automatic uploads after recovery. If you were stuck at the folder name warning, start a new reset after updating.
- Excluded branches are skipped before reading their children, including folders with local aliases. If a conflict or lookup failure blocks the preview, it shows affected names and IDs.

**한국어**

- **가져오기 / 올리기 → 전체 초기화 후 다시 받기**에서 폴더의 이전 이름이나 위치가 남아 있어도 연결 루트·스페이스·폴더 ID가 일치하면 현재 구조로 받습니다. 이 PC에 이전 연결 정보가 없어도 기존 폴더를 그대로 사용할 수 있습니다.
- 폴더 이름 경고가 반복됐다면 업데이트 후 새로 초기화하고 복구 경로를 확인하세요. 복구한 연결은 이 PC에서 다시 검증하며 Confluence에는 쓰지 않습니다. 폴더 연결을 복구한 뒤에는 자동 올리기가 꺼집니다.
- 로컬 별칭으로 제외한 폴더에서도 하위 항목을 조회하지 않습니다. 이름 충돌이나 조회 오류로 미리보기가 중단되면 해당 항목의 이름과 ID를 표시합니다.

## 0.36.4

- Choose **Import / upload → Reset and download again** to start over without resolving individual conflicts. The reset reads Confluence, skips interrupted actions and archives their records after a verified replacement. When it retires pending work, it also disables automatic uploads.
- If the local folder is missing, the reset creates it at the configured path, including missing parent folders. It checks the disk before each move and stops if another file or folder appears at the destination.
- Restart an interrupted reset from a new preview, or resume the existing one. Full folder backup stays off by default. Local edits, personal files and uncertain copies are kept separately.
- Editing an unrelated note outside the working folder no longer interrupts a background location change. The working folder and recovery record remain protected.

**한국어**

- **가져오기 / 올리기 → 전체 초기화 후 다시 받기**에서 이전 충돌을 일일이 처리하지 않고 최신 문서를 받을 수 있습니다. Confluence에는 쓰지 않습니다. 중단된 작업은 교체가 끝난 뒤 기록을 보관하고 자동 올리기를 끕니다.
- 기존 폴더가 없으면 설정된 위치에 상위 폴더까지 만듭니다. 이동 직전에 디스크를 확인해 같은 이름의 파일이나 폴더가 생겼으면 중단합니다.
- 초기화가 중단되면 계속하거나 처음부터 다시 받을 수 있습니다. 전체 백업은 기본으로 꺼져 있으며 로컬 수정본과 개인 파일, 확인이 필요한 사본은 별도로 보존합니다.
- 동기화 폴더 밖의 다른 문서를 편집해도 백그라운드 위치 변경이 중단되지 않습니다. 작업 폴더와 복구 기록은 계속 확인합니다.

## 0.36.3

- On a standard connection, open **Import / upload** and choose **Reset and download again** below the review buttons. The reset uses read-only access to Confluence and keeps your upload and automatic sync settings.
- Review the folder path and document count before replacing the working folder. Full folder backup starts off. Local edits and personal files are kept separately.
- Resume an interrupted reset or restore the previous folder in the same connection mode. Canceling the confirmation keeps your current review. A completed reset clears the old selections.

## 0.36.2

- Fix a download that could stop after saving all folders and before saving the first document when Confluence omitted the page type. After updating, choose **Resume reset** to continue an interrupted reset.
- Keep checking page identity, location, version, content and attachments before saving. If the download no longer matches the preview, the reset screen now explains how to start a new review while keeping the temporary files.

## 0.36.1

- Choose **Reset and download again** directly from the interrupted connection and location review, even when **Download only** is off. You can still resume the saved changes instead.
- Keep the interrupted review until the replacement folder is verified. Canceling the reset leaves the review available. Local edits and personal files remain protected.
- Prevent queued renames from changing the new folder's connections after a successful reset.

## 0.36.0

- Enable **Download only** per connection to disable uploads and automatic sync. **Sync latest changes** imports incoming edits and verified moves without preparing an upload review. Replacing local edits requires confirmation and a verified restore copy for each note.
- **Reset and download again** verifies a temporary download before exchanging folders at the original path. Resume after interruption or restore the previous folder offline. Other folders remain editable during the reset.
- **Keep a backup of the previous folder** starts off for each reset. Only verified replaceable notes go to the vault trash. Local edits, personal files and items missing from the verified remote set stay under the configured backup location.
- Preserve older saved connections and interrupted downloads when the new setting is absent.

## 0.35.0

- Index page ownership and visible local folders once per incoming review, then recheck the snapshot after the final awaited folder review. Preserve duplicate ownership, case/Unicode conflicts and live write guards.
- Remember each connection target’s full/download comparison mode across restarts with guarded storage readback. Restore only the mode; reviews, selections and write approval remain transient.
- Separate document reads, attachment metadata, local reads, conversion and diagram rendering in phase timing. Copy a numeric timing report without document names, paths, URLs, bodies or credentials.
- Log fixed scenario names and elapsed durations in browser/native verification, including cleanup, without changing timeouts or checks.

## 0.34.1

- Index document IDs and local paths when combining incoming and outgoing reviews, avoiding repeated scans of unrelated documents. Preserve transitive link conflicts, original row ordering and existing action eligibility.
- Index review keys once for bulk selection revalidation while preserving selection order, deduplication and all fingerprint, context and local-input checks.

## 0.34.0

- Review routine same-ID location changes and incoming content together. Bind approval to page IDs, destinations, content and attachment proofs, preserve local edits, keep existing recovery journals, and show a fresh comparison after applying. Do not replay content approval after restart.
- Group exceptional recovery tools, explain known conflict causes with local-document navigation, retain the connection's review mode for the app session, and offer remaining-change review after failure. Replace outdated pinned installation links with the latest release page.
- Move repeated fresh-import disk scans out of transport polling while retaining live intent checks, full pre/post-write fences, awaited row verification and completion checks. Detect missing committed files. The 30-page/5-folder synthetic fixture reduces local read calls from 100,173 to 1,600 with the same 418 GETs; this is not a live Confluence timing result.
- Recompute the post-import comparison baseline for the imported document only. Revalidate approved local attachment inputs immediately before replacing content and before saving its baseline, while preserving journal-based download resume.
- Reuse only exact-input conversion results in a bounded session cache. Keep fresh remote bodies, attachment inventories, permissions and writer checks. Adapt read concurrency below its existing ceiling of four after throttling or repeated slow responses.
- Show phase timing and a separate non-overlapping wait/retry/other breakdown, keeping only numeric summaries in memory after completion.

## 0.33.0

- Display large changes reviews in pages of 50, retain selections across pages, and distinguish current-page selection from selecting all search/category matches. Reopen an existing task using its last tab or separate-window host.
- Reuse exact-string hash calculations within one fresh-download resume, with a bounded in-memory cache released on completion, handoff or failure. Keep every filesystem read, namespace/editor check, current journal comparison and remote write fence.

- Limit the final import content review to selected documents, while retaining the full remote namespace, local path checks, folder dependencies and fresh per-file write guards. Batch selected bodies separately from other page metadata and read selected attachment inventories with bounded concurrency.

- Wait for the isolated Mermaid frame to establish layout before measuring SVG text, preventing intermittent empty geometry in Electron. Share simultaneous renders of identical diagrams and retry failed work without retaining failed cache entries. Preserve valid existing diagram comparison hashes.

- Add download-focused review that prepares only existing import/recovery candidates, skips upload ordering, and bounds attachment inventory reads to four concurrent requests. Keep review-mode binding and fresh pre-write checks.

- Open ordinary changes review in a nonmodal workspace tab with native popout support, preserving the active review, selected items and backup choice during window migration. Keep explicit final confirmations and current-input revalidation.
- Keep workspace restoration idle and exclude private review state from serialization. Keep plugin-owned checks, setup verification and approved ordinary sync running while tabs/windows are hidden; reconnect progress on reopen, provide explicit cancellation and defer hidden confirmations. Cancel on plugin unload; invalidate old connection consent and protect populated or busy review handoffs.

- Separate proven unchanged same-ID remote location changes into one reviewed batch, including required folders. Recheck local inputs before approval, preserve document text and select only affected fresh content imports afterward.

## 0.32.0

- Review numbered sibling page positions in normal Check changes and apply them after approved uploads or as an order-only action, preserving page IDs and all document/attachment content. Use minimal moves with fresh visible sibling, ancestor, ownership and physical file-index guards.
- Save and verify move checkpoints, reconcile unknown responses without blind retries, and offer explicit read-only archival of stale/inaccessible jobs. Block competing saved-connection operations while ordering is unfinished.
- Direct renamed-document downloads to existing connection/location recovery; preserve local drafts, baselines and unrelated occupied paths. Add numeric permutation, two-PC roundtrip, loss/restart and UI/native synthetic scenarios.
- Folder sibling moves, interspersed unmanaged items and permission-hidden absolute positions remain outside the supported ordering scope. New parents need a subsequent reviewed order action.

## 0.31.1

- Ship the collaborative connection/location recovery, independent remote item management and read-efficiency improvements detailed in 0.31.0 below.
- Keep every functional Node fixture and browser check on Linux, macOS and Windows. Run the eight platform-independent large synthetic GET budgets on Linux so their CPU cost does not prevent Windows/macOS renderer verification from finishing. All production guards and budget assertions remain intact.
- Preserve the 0.31.0 source tag. Its release was not published after hosted-runner capacity and runtime limits; no existing published assets are replaced.

## 0.31.0

- Pin all reviewed local files and folder paths through recovery approval; invalidate late edits to stationary inbound links. Limit confirmation link updates to selected moves and disable unverified local-copy candidates.
- Integrate reviewed connection/location recovery into normal Check changes, including same-ID remote moves, verified external local-move candidates, explicit replacement-ID identity confirmation and separate content-conflict resolution. Preserve local edits and original comparison baselines; recovery sends no Confluence mutations.
- Preserve page IDs during ordinary reviewed structural publication. Compare the physical folder with Obsidian's index before publication; invalidate stale plans, verify backups and durable per-action progress, and recheck local/remote state after recovery. Review supported internal-link rewrites with the move; retain old folders for separately approved cleanup.
- Keep copied/ambiguous/unavailable candidates blocked until explicit review; matching titles and 404 responses do not prove identity or deletion. Case/Unicode-equivalent paths and unsupported affected links remain guarded limitations. Platform and synthetic test evidence are reported separately.

- Reduce duplicate reads with review-scoped storage-body batches, one-shot internal fresh review reuse and selected/ancestor-only remote trash details. On identical synthetic HTTP fixtures, unchanged 100-document checks use 205 → 105 GETs and fresh 58-document/43-folder downloads use 1,985 → 1,488. Preserve body/attachment checks, denied-read blockers, every raw write fence and final validation.
- Recognize verified terminal remote-cleanup metadata during fresh retirement while preserving the full original history in its archive; active and unknown operations stay blocked.

- Add independent Confluence item management, including remote-only folders/pages, reviewed import handoff and explicitly selected trash without whole-PC publication.
- Verify all backups before child-first trash, recheck shared content before every request, retain durable per-item results and reconcile unknown outcomes with reads only. Preserve local files and active links to prevent automatic recreation.
- Add separately approved local link release and restored-ID acknowledgement with verified two-phase metadata recovery; keep old comparison baselines and require manual review for new publication. Add English/Korean UI and isolated failure/restart regressions.
- Remote listings remain visibility-filtered and DELETE is not an atomic conditional operation. Confirmed-link release requires this installation’s trash history; no cross-PC shared transaction service is introduced.

## 0.30.0

- Review empty linked PC folders separately from ordinary import. A missing/hidden remote folder is never inferred deleted from a 404: unproven local cleanup needs its own acknowledgement and an exact-path confirmation. Hidden files, document parents, excluded/shared paths, permission failures and uncertain recovery remain protected. Interrupted cleanup has durable readback-verified records.
- Choose whether to keep a restore copy for each local text replacement, default on, across imports, conflicts, selected edits, reloads and backup restoration. Skipping a copy requires acknowledgement and creates no fake backup/history entry. Connection recovery records and remote destructive-operation snapshots remain required.
- Explain an existing connection folder before a new-folder download makes any network request. Offer an explicit idle change-review entry to restore missing documents; valid interrupted fresh downloads retain their resume path.
- Keep the plugin desktop-only. Empty-folder removal uses one narrowly checked, nonrecursive core Node rmdir because the Obsidian 1.15.1 Adapter nonrecursive call rejects even empty directories. Normal content and recovery records continue through Obsidian APIs.

## 0.29.0

- Remove the separate manual-upload permission setting and consent prompt. Connected users can select and confirm uploads in the document review; actual Confluence permissions, reviewed scope, conflict/version checks, backups and final confirmation remain. Existing saved settings and interrupted folder-change proofs keep their original representation.
- Keep automatic uploads a separate, default-off opt-in. Reject dormant legacy flags and pause queued checks while consent is saving; failed saves restore both active settings and the saved connection. Setup and access diagnostics use an explicit read-only execution capability.
- Open the first review on its clear import/upload direction, or on conflicts/unchanged content when appropriate, without selecting documents. Keep the chosen tab on refresh, show the active connection and PC folder, and place healthy recovery tools under Advanced while keeping interrupted recovery visible.
- Update English/Korean setup and upload instructions and add legacy settings, permission-denied, pending-save, recovery-proof and browser/native interaction regressions.

## 0.28.1

- Stabilize local Mermaid PNG bytes within the same rendering host, including long rounded nodes, fresh renderer instances and cache eviction. The opaque iframe receives a reproducible non-security random stream before Mermaid loads, and each RoughJS shape receives its own fixed internal seed so unrelated random calls cannot shift rounded-node geometry; host randomness, cryptographic APIs, CSP nonces and sandbox/network restrictions are unchanged.
- Keep actual PNG hashes and every source/remote publication guard. This prevents unchanged diagrams from repeatedly invalidating review, conversion preview and selected publication. The existing 32-entry/32 MiB cache limit remains.
- The renderer revision can cause a one-time reviewed output change for existing Mermaid notes. It does not publish extra notes automatically. Font or browser differences across devices may still produce different PNGs; image plus original Mermaid source is preserved.

## 0.28.0

- Fresh downloads reuse reads within each independent review, then perform uncached root permission, hierarchy, logical-name, page-body and attachment checks directly before each local creation. The identical synthetic 58-document/43-folder operation uses 1,985 GETs, down from 7,689, with no Confluence writes; this is a request count, not a live-network speed claim.
- English and Korean progress show documents and logical folders saved after confirmed persistence. Source containers do not count; final validation remains incomplete until the completion receipt is confirmed. Errors retain the last verified counts.
- Fix ordinary Import/Upload change review after a completed fresh download and local rename. Verify historical retirement archives before skipping retired profiles, preserve live rename semantics and unknown-save blockers, and keep malformed records queued with a recovery explanation.
- Preserve 0.27.1 intent/archive formats, partial-finish and cancellation, automatic-sync defaults and existing source/peer files. New synthetic budget, drift, save/readback, serialized-restart and browser/native scenarios cover the changed boundaries.

## 0.27.1

- Keep everyday sync and fresh-folder download on the main screen. Move current-folder reload and quiescent path recovery into Advanced tools, while keeping interrupted operations visible with explicit resume actions. Remove a duplicate connection-management entry.
- Show the real occupied items, including hidden files such as `.space`, when a fresh destination is not empty. Keep every existing item protected. Create and select a new subfolder directly in the folder picker; keep errors above its scrollable content and actions reachable.
- Add persistent vault-relative destination examples, distinguish current-folder recovery from a fresh download and separate backup-copy wording. Align English/Korean connection settings and upload-permission instructions with the actual single allowed-actions control.

## 0.27.0

- Add **Download to a new folder / 새 폴더에 다시 받기**: choose an empty or absent vault folder, review current documents and empty folder hierarchy, then explicitly download editable working copies using the existing account and read scopes. Previous local files are kept; known interrupted local folder changes do not need to be repaired first.
- Archive the exact previous selected connection, mappings and understood local-only journals before a recoverable source/ownership handoff. Preserve other connections and reject ambiguous ownership, hidden/occupied destinations, missing backup proof and unknown external writes. The archive contains settings and link metadata; it is not a copy of previous document files.
- Resume the same durable download after interruption. Cancel a prepared download, or **Keep downloaded files and finish** after handoff to make ordinary sync/recovery available while retaining every file and unfinished item journal. A later fresh download explicitly acknowledges archival of understood local-only journals. Unknown save outcomes are reconciled by exact readback and globally hold writers when storage cannot be proved.
- Verify the initial durable data base before any fresh write, including startup defaults and legacy settings. An untouched external change is retained and reconciled on reopening. Keep pending settings/switches immutable until cancel/finish, including manual access and verified setup saves.
- Keep automatic checks/uploads off after handoff; ordinary review-before-upload remains available. Reuse existing Markdown/Mermaid conversion and linked attachments; no binary snapshot or Confluence mutation is added.
- 아래 진행 표시 개선은 미배포 내부 0.26.1 검증본을 통합한 것이며, 0.26.1 별도 배포는 없습니다.

- Show a live activity indicator, current phase, elapsed time and actual GET response timing during PC folder moves/reconnection, structure recovery, reload, snapshots, versions, diagnostics and mapping management. Extend the same status to setup, conversion preparation, legacy publication, conflict saves, exclusion review and backup restore. Counts reflect completed work only; observers and timers are cleared on success, failure and close.
- Distinguish interrupted-plan blockers for changed remote names/locations, local mappings, settings, destination ownership and concurrent editor changes. Keep saved plans and all validation/write protections intact; do not automatically discard or rebase an interrupted operation.
- Label folder application as **Apply folder change** and explain that recovery records are saved automatically. These records contain paths, saved connections and comparison state rather than a full document-file archive. Required backup verification and interrupted-operation protection remain unchanged.
- 진행 상태가 없던 긴 작업에 단계·경과 시간·서버 응답 표시를 연결했습니다. 폴더 변경 버튼은 **폴더 변경 적용**으로 정리하고 복구용 연결 기록을 자동 보관함을 안내합니다.

## 0.26.0

- Review old cumulative Confluence folder titles and prepare a selected, backed-up name plan. Copy the planned name, open that exact folder, edit its title in Confluence, then verify and reconcile its existing versioned logical-name property. All folder/page IDs, local paths, note bytes and content/attachment baselines remain stable.
- Keep durable per-folder intents and receipts across close/restart, unknown property responses and uncertain local saves. Pending plans block affected sync/settings writers while unrelated saved connections remain usable. An uncertain write is verified by reading, never blindly retried.
- Add bilingual progress, actionable blockers, safe untouched-remainder ending and existing-reader upgrade guidance. No folder rename API, recreation, trash, page rewrite or automatic local link rewrite is used.
- Stabilize Mermaid/manual-access UI scenarios by awaiting actual settings persistence and a newly rendered control; retain exact denied/no-op and description assertions.

## 0.25.0

- Add reviewed local path recovery after same-ID Confluence folder/page title or parent changes. Keep local bytes, IDs and all prior content/attachment comparison baselines; check source-wide link targets before moving notes.
- Add draft PC sync-root move, provable already-moved reconnect and missing-root relocation. Use a verified connection/path backup, durable exact resume and one bytes-preserving `Vault.rename`; commit settings, new ownership and old tombstone together, with automatic checking/uploads off.
- Import separately selected empty folder hierarchies, including folder-only roots, with parent-page dependencies, container-only reuse and durable folder-create intents.
- Show PC ↔ Confluence context, counts, actionable blockers and actual remote folder titles versus local names/intentional aliases/old cumulative prefixes in English and Korean. Recovery and import never mutate Confluence.
- Keep unsafe links, ambiguous copies, exclusions/collisions and shared saved connections guarded. Physical Confluence folder-title normalization and automatic link rewriting remain outside this release. Snapshot copies remain page-based.

## 0.24.1

- Use **Connection wizard / 연결 마법사** consistently in setup entry points and titles.
- Show the working folder name for legacy default connections in the dashboard, selectors and name editor; preserve custom names and all saved synchronization state.
- Clarify connection switching, allowed sync actions and separate backup-copy downloads; shorten the dashboard guidance.


## 0.24.0

- Keep local folder names. Distinguish duplicate folder names in Confluence and restore original names when downloading notes or snapshots.
- Apply folder structure and name metadata without uploading document bodies, including empty local folders.
- Preview and back up missing-path link repairs after offline folder changes; preserve page IDs, local text and comparison baselines. Choose renamed note paths explicitly.
- Guard folder-name metadata, exclusions, partial selections and interrupted writes.


## 0.23.0

- Add explicitly reviewed **Reload from Confluence** into the existing working folder after a hierarchy was rebuilt. Archive approved stale links and keep backups, unrelated local files, current mappings and other connections protected; no remote mutations or automatic local deletion.
- Include empty local directories in whole-folder publication and offer **Create folder structure only**, including sources without Markdown notes. Hidden and excluded paths stay excluded.
- Check duplicate folder/page names before publication and show conflicting paths with practical naming guidance. Recheck visible destination metadata before writes.
- Move active connection selection and add/manage controls to the dashboard and settings top; keep account/secret/folder settings separate, with automation off after switching.
- Give new connections explicit backup folder names: **Confluence backups** in English and **Confluence 백업** in Korean. Preserve existing configured paths and create recovery folders only when saving data.
- **Confluence 기준으로 다시 가져오기**, **폴더 구조만 만들기**, 중복 이름 안내와 연결 선택을 보완했습니다. 기존 폴더명·백업은 유지하며 새 연결의 기본 백업 폴더명을 명확히 표시합니다.

## 0.22.0

- Add manual **Apply local folder structure**: preview needed folders, stable-ID page moves/renames and content updates, with verified remote storage/attachment-list backups before applying. Local originals stay unchanged.
- Support imported parent-page subtrees when their paired parent note and child directory move together. Unmatched moves and independent remote edits remain blocked; ordinary/automatic publishing cannot bypass structural review.
- Offer old owned empty retired-folder cleanup through a separate fresh review with no initial selection. Preserve the root, nonempty/unrelated/excluded/shared content and structural parent pages. Journal uncertain requests and reconcile proven results without blind retries.
- Add shared EN/KO browser/native structure scenarios and regressions for nested moves, links/assets, stale inputs, backup failure, destination collisions, interrupted updates and guarded cleanup.
- **로컬 폴더 구조 반영**에서 이동 경로·본문 수정을 확인하고 페이지 주소·이력을 유지하며 반영합니다. 완료 후 **이전 빈 폴더 정리**에서 필요한 폴더만 선택해 휴지통으로 옮깁니다. 로컬 원본과 최상위 폴더는 유지합니다.

## 0.21.0

- Guide fresh/incomplete connections to a single **Connect Confluence** action before sync, upload, import or remote tools. Recheck current settings and secret availability at activation; opening the dashboard performs no network request or document/settings write.
- Keep late cancelled/closed read callbacks free of setup/navigation side effects; deliberate retry remains available on an open review.
- Reuse verified read-only setup, then offer **Review document changes** to open an idle review. Nothing imports, uploads or deletes automatically; publication and automation remain separate opt-ins. Cancelled, failed or stale setup cannot resume an operation.
- Preserve complete legacy connections, permissions, page mappings, empty first-import destinations and deleted-source restoration. Local configuration is not a server authentication proof; no new mandatory setup marker is introduced.
- Add shared EN/KO browser/native onboarding scenarios and readiness/routing regressions, retaining core real-DOM round trips and uncertain-write protection.
- 처음·미완성 연결에는 **Confluence 연결하기**를 먼저 표시합니다. 확인 후 저장하면 **문서 변경 확인하기**로 이동하며 자동 가져오기·올리기·삭제는 하지 않습니다. 기존 연결과 복구 경로를 보존합니다.

## 0.20.0

- Recheck the original cancellation/context/deadline guard at read settlement before telemetry or failure evidence, including tenant discovery and responses arriving before the monitor poll. Preserve the original guard failure and ignore late metadata.
- Clarify the GET-only read-response counter, visible eligible selection label and mode-specific Mermaid hint in English/Korean.
- Bound pending GET waiting and stop cancelled reads promptly. Ignore late results while retaining actual network slots; requestUrl transport itself is not aborted. Keep uncertain write/upload/trash journals and never blindly replay mutations.
- Preserve confirmed desired-output versus stored-body baselines in PC-authoritative review. Default to changed documents; add separately confirmed, freshly revalidated force republishing.
- Replace the two manual access controls with one confirmed **Import only / Import and upload** choice, retaining legacy storage and independent automatic-publication consent. Explain body, binary/settings and missing-baseline blockers separately.
- Add whole-folder search, folder filtering, select/clear visible eligible changes and honest counts. Preserve row focus/scroll and the persistent footer. Extend progress through revalidation, backups, attachments, updates and final checks.
- Exercise the real unified route and DOM converter in a coherent synthetic round-trip matrix. Keep OS/native/reproducible-runtime/packaging/attestation gates while combining fixture/browser jobs per OS.
- 읽기 대기·취소, 비교 기준선, 명시적 다시 올리기, 단일 수동 권한 선택과 전체 폴더 선택 UX를 보완했습니다. 통합 왕복 시험은 합성 자료로만 실행하며 실제 계정·복잡한 Confluence 콘텐츠 전체 호환을 주장하지 않습니다.

## 0.19.1

- Show live, per-stage review counts and the current document/Markdown, attachment or Mermaid preparation step in change review and whole-folder review.
- Display elapsed time, real server-response count/age, slow-response hints and retry countdowns without inventing an overall percentage or implying that a heartbeat proves remote progress.
- Explain the separate manual-upload permission gate above the review and link to settings; preserve manual confirmation and conflict protection.
- Stop review timers when finished, cancelled, closed or unloaded. Check cancellation during the initial connection as well as document reads.

## 0.19.0

- Add **Publish entire folder from this PC** in Changes/Settings. Review all source notes, deliberately replace remote edits only on owned mappings after verified storage-body/attachment-inventory backups, and publish through the existing guarded Publisher without processing source notes.
- Add default-off manual missing-note cleanup to Confluence trash, empty-folder review, durable mutation/recovery journals and separate partial-publication/cleanup results. Keep normal/automatic sync conservative; no permanent purge or automatic deletion. Backup batch paths remain in Activity history.
- Add read-only **Check previous publication** for changed source after interrupted staging, confirmed upload or completed PUT/final-save failure. Retain uncertain journals and require fresh approval without source rollback or normal/automatic authorization bypass.
- Add **Connection and access** with stored-secret/account context, read-only checks, required scope groups and transient per-operation evidence. Same-name secret replacement invalidates badges. Opaque tokens do not expose issued scopes/expiry; link official Atlassian management and explain401/403 without guessing the cause.
- **내 PC 기준으로 전체 올리기**와 선택적 휴지통 정리, **연결·권한 확인**을 추가했습니다. 원본은 유지하며 백업 후 기존 게시 경로를 사용합니다. 게시 성공·정리 거절·결과 불명을 구분하고 실제 토큰 권한은 공식 관리 화면에서 확인합니다.

## 0.18.0

- Add connection-scoped exact file/folder exclusions with a source-only picker, manual relative paths, local and remote metadata preview, reviewed save and rollback. Keep files, pages, links and interrupted journals; disable automatic uploads when rules change.
- Apply document scope before content/binary reads across upload, working-folder imports, snapshots, automatic checks and individual sync actions. Block references to excluded local attachments or unlinked excluded notes; retain existing page links. Fresh rule guards stop stale work before subsequent writes.
- Clarify bulk selection with eligible counts and upload-permission reasons. Select available documents applies to the current tab/search, including below the viewport; it never enables publishing.
- **동기화 제외**에서 파일·폴더를 골라 미리 확인한 뒤 저장할 수 있습니다. 기존 파일·페이지·연결은 유지합니다. 일괄 선택에는 현재 선택 가능한 개수와 올리기 허용이 필요한 개수를 표시합니다.

## 0.17.0

- Add per-note **Preview conversion** to the main upload tab and publication review, including focused post-save reviews. Prepare only the selected note with the real publication converter and freshly validate its reviewed local/remote inputs. Selection and publication consent stay separate.
- Render headings, tables, lists, callouts, literal code, local raster images and Mermaid PNG/source in a bounded, scriptless preview. External files, unsupported images and macros use labelled placeholders; links cannot navigate and no remote binaries are downloaded.
- Preview works in read-only connections, rejects stale notes/pages and cleans up image URLs when closed. Rename/move previews use the preserved server body when the writer keeps it; closing preparation stops subsequent reads. The view approximates conversion rather than the Confluence theme; oversized documents retain the existing upload workflow.
- **변환 미리보기**에서 올리기 전에 표·코드·PC 이미지·Mermaid 결과를 확인할 수 있습니다. 원본·문서 연결·선택을 바꾸거나 자동 발행하지 않으며, 외부 파일은 내려받지 않습니다.

## 0.16.0

- Choose PC or Confluence content per Markdown section, preserving complete paragraphs, tables, lists, frontmatter and fenced code/Mermaid with exact raw whitespace and line endings. Large/unsupported comparisons keep the full-text editor.
- Protect manually edited drafts by disabling section choices until a whole version is chosen again. Keep compact differences, folded context and muted theme colors in the existing comparison screen.
- Add **Save and review upload**: use the existing guarded backup/local save, then freshly review the same mapped document with no unrelated selections. Publication remains separately confirmed. Failed handoff retries never repeat the local save; post-save edits, changed connections and read-only permissions are rechecked.
- 구간별로 양쪽 내용을 합치고 **저장 후 올리기 검토**로 이어갈 수 있습니다. 직접 편집한 초안과 최신 문서·연결을 보호하며, 저장한 문서 하나만 선택해 검토합니다. 자동 병합이나 원격 삭제는 추가하지 않았습니다.

## 0.15.0

- Separate reviewed documents into counted **To import**, **To upload** and **Needs attention** tabs. Keep search, hidden-selection counts and import/upload actions visible while the document list scrolls.
- Compare PC and Confluence text side by side with word emphasis, folded unchanged lines and previous/next changed-region navigation. Keep the previously synced text available on demand.
- Resolution still saves locally with a backup; publication remains a separate reviewed action. Large comparisons use a bounded, labelled fallback. No automatic merge or remote deletion is introduced.
- 가져올 문서·올릴 문서·확인 필요 탭과 고정 실행 영역을 추가했습니다. 양쪽 내용은 달라진 단어와 구간을 중심으로 비교하며, 선택·편집한 내용은 백업 후 PC에 저장합니다. Confluence 반영은 문서 올리기에서 진행합니다.

## 0.14.2

- Merge duplicate paragraph/list/heading separators during import while preserving literal code, Mermaid and explicit intra-paragraph line breaks.
- Offer reviewed formatting refreshes for unchanged older working imports, with a local backup and no Confluence write.
- 가져온 문서의 문단 사이에 빈 줄이 과도하게 늘어나는 문제를 수정했습니다. 기존 작업 문서는 양식 개선으로 검토·백업 후 적용할 수 있습니다.

## 0.14.1

- Restore missing linked notes and deleted sync folders through the existing incoming review and explicit import confirmation. Preserve page IDs and per-note preferences.
- Persist a resumable ownership journal before recreating files; reject occupied or stale destinations and keep Confluence unchanged. Replace stale publication baselines so later edits are detected.
- PC 문서나 연결 폴더를 삭제한 뒤에도 변경사항 확인에서 선택해 다시 가져올 수 있습니다. 기존 연결을 유지하며 최신 Confluence 내용을 원래 경로에 복원합니다.

## 0.14.0

- Render bounded flowchart spacing, padding and font-size settings from a leading JSON Mermaid init block. Keep the complete original code in image/source publications.
- Share strict input validation between the host and isolated renderer; keep offline rendering, fixed security settings, SVG checks and image limits. Return redacted, actionable failure reasons.
- Add explicit per-document Mermaid publication preferences for linked notes. Keep source-only publishing opt-in and invalidate older reviews when preferences change.
- Mermaid 설정 때문에 이미지 생성이 막히던 문제를 수정했습니다. 문서별 발행 방식과 실패 이유를 확인할 수 있으며, 이미지 발행 실패를 코드만으로 자동 대체하지 않습니다.

## 0.13.0

- Combine incoming/outgoing/conflict/unchanged documents in one searchable review with directional filters, explicit selection counts and progress.
- Revalidate both directions and complete local inputs before applying a selection. Keep publication recovery, backups, ownership checks and directional confirmation; invalidate both selections after an operation.
- Keep primary sync/setup actions on the dashboard and move exports, saved connections, versions, history and mapping recovery into Advanced tools. Existing commands remain available.
- 가져오기·올리기 변경 목록을 통합하고 기본 화면을 정리했습니다. 이미지 파일만 바뀐 충돌도 확인하며, 선택한 방향만 실행합니다.

## 0.12.5

- Identify attachment uploads as the desktop app so Confluence's browser XSRF checks do not reject authenticated file uploads.
- Restore native Mermaid from Cloud storage containing `ri:version-at-save`, retaining images with unknown or independently edited versions.
- Keep the generated output hash separate from the confirmed server-stored body hash. Confirm the exact published version before saving a baseline, including interrupted-publication recovery.
- 실제 Confluence 저장 형식과 첨부 업로드 호환성을 보완했습니다. 저장 직후 반복 발행·허위 변경 표시를 막고, Mermaid를 접힌 영역 없이 복원합니다.

## 0.12.4

- Avoid a collision with Obsidian 1.15 modal selection state that interrupted publication rendering and could affect text-review closure.
- Keep note and change selections separate from the host's editor selection snapshot. Add real-modal lifecycle and checkbox checks.
- Obsidian 1.15에서 발행 목록과 실행 버튼이 표시되지 않는 호환성 오류를 수정했습니다.

## 0.12.3

- Decode named HTML entities once when importing, preserving literal entity examples and code blocks.
- Restore generated Mermaid source as native Markdown instead of a collapsed callout. Bind new PNG/source pairs with hashes and retain images whose provenance cannot be verified.
- Offer a reviewed, backed-up formatting refresh for unchanged older working imports. Preserve local edits, published originals and interrupted-import ownership journals.
- HTML 특수문자와 Mermaid 왕복 변환을 수정했습니다. 기존 작업 문서는 **가져온 문서 양식 개선**에서 차이를 확인하고 백업 후 적용할 수 있습니다.

## 0.12.2

- Rewrite Korean and English action labels around importing documents, uploading edits and saving separate copies. Separate list checks from confirmed writes and document-link repair from saved account connections.
- Use consistent folder, status, comparison and recovery terms. Keep destination, backup, attachment, privacy and automation consent details while shortening repeated explanations.
- Update bilingual usage instructions to match the on-screen labels. Stable command IDs, synchronization status keys, saved data and sync behavior remain unchanged.
- 가져올 문서 확인·올릴 문서 확인을 중심으로 버튼과 설정 문구를 쉽게 다듬었습니다. 사본 저장·문서 연결 복구·오류 안내도 정리하고 사용 설명을 맞췄습니다.

## 0.12.1

- Shorten setup and settings copy in English and Korean. Keep examples and key warnings visible; fold token steps and folder-path details into optional help.
- Put working-folder sync first and show its destination. Label snapshot actions as separate backup copies with their own visible destination; do not relocate files or change saved paths.
- Verify custom emoji working paths and distinct snapshot destinations in shared browser/native fixtures.
- 연결 화면의 반복 안내를 줄이고 긴 도움말을 접었습니다. 작업 문서와 별도 사본의 버튼·저장 위치를 구분했습니다. 기존 파일과 설정은 이동·변경하지 않습니다.

## 0.12.0

- Add a working-folder review that downloads selected new Confluence pages into titled Markdown files and binds them to their existing page IDs. Edit and publish the same files; unchanged imports preserve original storage, remote-only updates create backups, and independent edits remain conflicts. Imports store durable ownership tickets and resume verified interrupted creates. No attachment binaries are fetched.
- Preserve folder and parent-page hierarchy. Parent pages can also act as structural directory links; local moves/renames and mapping migration involving those links remain blocked rather than relocating remote content implicitly.
- Expand URL/email inputs to full-width, wrapping, auto-growing text areas. Keep folder examples visible and place backup/snapshot location under advanced settings without moving any existing files.
- Store new snapshots as titled Markdown files below parent folders instead of page-folder/vN.md. Keep prior snapshots intact and distinguish attachment-inclusive copies from body/link-only copies in English and Korean.
- Add same-file round-trip, remote backup, conflict, journal recovery and parent-page tests. Existing source notes, mappings and tokens are retained.
- 한 폴더에서 내려받기·편집·올리기를 검토하는 흐름과 긴 입력 전체 표시, 문서 제목 기반 사본 저장을 추가했습니다. 첨부파일 다운로드 제한 안내와 버튼 이름을 명확히 했습니다.

## 0.11.1

- Keep small examples visible below URL, email and folder inputs rather than relying on placeholders or a collapsed example box. Add the official token issuance route and required read scopes.
- Add a vault folder hierarchy picker and explicit single-folder creation with emoji support, separate-folder validation, existing-name protection and stale/closed-operation guards. Creation does not write notes and remains after cancelling setup.
- Add 9 Node checks and shared browser/native folder-tree, creation, cancellation and scope regression fixtures.
- 입력란 아래 작은 예시·토큰 발급 순서와 폴더 트리 선택·새 폴더 만들기를 추가했습니다.

## 0.11.0

- Add explicit full-folder and selected-page text-only snapshot buttons for restricted networks. Skip attachment metadata and binary requests, retain non-embedded source links and omission notices, and preserve existing notes and mapping/version baselines. Full downloads and imports retain attachment behavior.
- Add existing visible-folder selectors, current-vault explanations, live local destination previews, emoji/Windows path examples and guidance for another PC in setup and settings. Keep existing draft verification, save/rollback and separate-folder rules.
- Explain secret ID versus actual API token, per-PC registration and the official token creation page without reading or exporting secret values.
- Add Node and shared browser/native regressions for text-only snapshots, zero attachment requests, default full behavior, cancellation, folder selection and original-state preservation.
- 내부망용 본문 전용 사본 다운로드와 토큰·기존 폴더 선택 안내를 추가했습니다. 원본 문서와 기존 연결·설정은 유지합니다.

## 0.10.1

- Set the displayed plugin developer name to **hyunseung**. Runtime behavior and private synchronization data are unchanged.
- 플러그인에 표시되는 개발자명을 **hyunseung**으로 변경했습니다.

## 0.10.0

- Add up to 32 named connections with local create, rename, switch and inactive removal. Preserve legacy settings and mapping/history/secret data; keep language global and disable background automation after connection management.
- Add Confluence read-only mode enforced at publication and transport boundaries. Publisher mode still requires explicit publish opt-in. Bind settings callbacks, confirmations, modals and request guards to the active connection and revision, including lock-acquisition races.
- Add local, allowlisted setup-template preview/download/import with an 8 KiB UTF-8 limit. Default templates omit addresses, accounts, secrets, local paths and synchronization data; target site/space/folder IDs require explicit opt-in and are canonicalized. Imports create a new offline connection with account and paths to configure locally.
- Reject import-folder overlap with any saved source after path normalization, including backup restoration. Preserve the owning connection on restoration backups and keep prior settings consistent after failed saves.
- Extend Node checks to 163 and bilingual browser/native fixtures for connection CRUD, template privacy, old buttons/consent, rollback and preserved notes/secrets. Templates and connection management do not publish test documents.
- 여러 연결 설정과 안전한 템플릿 공유 UI를 추가했습니다. 기존 연결을 보존하고 읽기 전용·프로필 전환·이전 화면의 승인·경로 겹침·저장 실패 경계를 합성 시험으로 검증합니다.

## 0.9.2

- Replace the full renderer with the official same-version Mermaid Tiny distribution, retaining offline sandbox rendering, source code and vendor notices. Keep the runtime below a 5,000,000-byte build budget to resolve the official Obsidian Sync Standard size warning.
- Use Dagre layout; image mode excludes mindmaps, architecture diagrams, math and ELK. Source code mode preserves unsupported diagrams. Unchanged source with a changed pre-upgrade rendering input remains manual review.
- 경량 공식 Mermaid 배포판으로 실행 파일 크기를 줄여 Obsidian Sync Standard 경고를 해결합니다. 네트워크 차단·원본 코드·라이선스 고지와 기존 문서를 보존합니다.

## 0.9.1

- Discover bundled dependency licenses by their actual filename casing on Linux. The 0.9.0 tag failed CI before publishing any release assets; runtime bytes are unchanged by this build fix.

- Bundle pinned markdown-it and Mermaid libraries with complete third-party license notices and reproducible esbuild packaging. Standard plugin installation still needs only the three runtime assets.
- Preserve aligned tables, nested/ordered lists, static tasks, styled/duplicate heading anchors and standard callouts. Improve reverse conversion; retain merged/nested tables as fenced storage HTML and avoid invented links for unresolved title-only page references.
- Add opt-in offline Mermaid PNG publishing with an expandable source code macro. The original note stays read only; import keeps both image and source. Image mode disables automatic publication until separately enabled.
- Isolate rendering behind an opaque-origin, network-blocked sandbox with native-capability checks, input/output limits, sanitized SVG rasterization and frame cleanup. Generated content-addressed PNGs use the same attachment conflict, upload-intent and response-loss recovery safeguards.
- Preserve unchanged prior publication baselines through formatter upgrades. Add 119 Node checks and browser/native round-trip, sandbox, cancellation and Mermaid fixtures using synthetic data only.
- Markdown 표·중첩 목록·Callout·앵커와 역변환을 보강했습니다. Mermaid는 외부 서버 없이 선택적으로 이미지와 원본 코드를 함께 발행하며 원본 문서와 기존 연결을 보존합니다.

## 0.8.0

- Add a bilingual four-step setup wizard from settings, dashboard and command palette. Draft edits stay separate until explicit save; existing mapping/history data is retained and publication/automatic options are disabled on save.
- Verify secrets, local folder scope and authenticated folder/descendant read access without reading note bodies, creating folders, writing test pages or claiming publication permissions.
- Show actionable fixed diagnostics and copy a strict allowlist report without sites, accounts, paths, connection IDs, token values/hashes or content.
- Recheck draft/settings/secret/folder/verification age at commit boundaries. Cancelled or stale saves restore the previous settings; uncertain disk restoration is reported.
- Extend synthetic Node checks to 96 and bilingual browser/native Obsidian checks to cover setup, actual SecretComponent, cancellation, saved mappings and diagnostic privacy.
- 영문·한글 연결 설정 마법사와 읽기 전용 진단을 추가했습니다. 토큰·설정 변경과 저장 중 취소를 확인하고 기존 연결·원본 문서를 보존합니다.

## 0.7.0

- Batch mapped page metadata in groups of 25 and reuse page/attachment reads within one read-only check. Rebuild the read view for every review and retain direct fresh checks in all publication writes.
- Bound API concurrency to four; retry GETs at most four attempts with exponential backoff/jitter, honor Retry-After without truncation, stop after the 60-second waiting deadline, and check cancellation during backoff. Never replay POST/PUT or unknown write responses.
- Add a 1,000-note/110-folder synthetic comparison: 3,162 → 1,162 HTTP calls (63% fewer), with no remote writes. Simulated timings are not production throughput measurements.
- 페이지 일괄 조회·검토 내 조회 재사용과 동시 요청 제한을 추가했습니다. 서버 대기 시간을 존중하며 쓰기 재전송과 오래된 검토 결과로의 발행을 막습니다.
- Publish a portable synthetic UI harness with separate locked test dependencies: English/Korean at desktop and narrow viewport widths.
- Add native Obsidian 1.14.5 checks with disposable profiles/vaults, pinned official Windows/Linux downloads, actual UI/Vault/SecretStorage APIs, restoration, binary imports, rename events and plugin reload.
- Run all three OS browser/Node jobs and both native desktop jobs in CI; refuse unrelated vaults without closing their app instance. The native runner checks the same shipped runtime assets.
- 공개 UI 시험과 실제 Windows·Linux Obsidian의 합성 시험을 CI에 연결했습니다. 로컬 macOS에서도 검증했으며 원본 문서·설정·인증·연결 상태를 유지합니다.

## 0.6.3

- Replace the conflict dialog's CSS `:has` selector with a class attached to that modal only; remove the class when the dialog closes and retain the same width and responsive columns.
- Commit the dependency-free npm lockfile, use offline `npm ci` in CI/release jobs, and reject a missing or mismatched lockfile during packaging.
- CSS 성능 경고를 명시적 모달 클래스로 정리하고 의존성 없는 lockfile로 독립 빌드 검증을 준비했습니다. 동기화 범위와 발행 동작은 유지합니다.

## 0.6.2

- Enumerate Markdown through the selected source folder's children instead of the vault-wide file registry. Exclude hidden branches and hidden attachment targets; reject malformed or changed hierarchies before publication.
- Add cross-platform Node fixture CI and packaging regression checks using read-only pull-request permissions.
- Build exact semantic release tags, verify the committed generated runtime, package an explicit public-file whitelist, and generate deterministic ZIPs with checksums.
- Attest every release asset with GitHub build provenance, verify downloaded draft assets against their tagged source and signing workflow/ref/commit, then publish. Existing releases are not overwritten.
- 원본 폴더 안의 파일만 순회하고 숨김 경로를 제외합니다. 태그 기반 CI에서 배포 파일과 빌드 출처 증명을 검증한 뒤 공개합니다. 실행 환경은 Obsidian 데스크톱이며 Windows·Linux 실제 앱 검증은 별도입니다.

## 0.6.1

- Add the owner-approved MIT license to the source repository and installation ZIP.
- Update bilingual installation and Community submission documentation to the current account-based submission process.
- Keep runtime behavior unchanged from 0.6.0; retain the 52 regression fixtures and existing platform-verification limits.

## 0.6.0

- Add bilingual Connections and recovery UI with scoped status filtering and explicit preview/confirmation.
- Reconnect exact matching existing pages and unchanged offline moves; refuse duplicate ownership and unrelated content.
- Transfer verified mappings to a new source root without changing page IDs or documents; preserve a previous-profile migration marker.
- Recover provable placeholder creates and completed lost-response updates. Unproved creates, folder creates and pending updates keep their recovery markers.
- Recheck disk/editor inputs, remote body/version/location/attachments and profile state before saving; retain ten private metadata snapshots and roll back profiles on save failure.
- Disable automatic publication after management changes and require manual review of affected notes.
- Verify 52 Node fixtures and management actions/cancellation in both language Chromium workflows. Independent review reproduced and verified asset-baseline, overlapping-root ownership and migration-entry fixes.
- Verify the macOS Obsidian 1.14.5 management screen with 85 existing links; preserve all original files, profiles, settings and authentication. Native Windows/Linux checks remain pending.

## 0.5.0

- Review new, changed, unchanged and conflicting notes, then publish an explicit selection with unpublished-link dependency checks.
- Recheck saved text, unsaved editors, binaries, destination and remote versions before write requests; support progress and cancellation.
- Resolve three-way text conflicts locally with a backup and explicit remote-baseline acceptance, followed by manual publication.
- Preserve page IDs for tracked local renames and folder moves; protect mapping collisions and reuse owned prior folders.
- Record bounded operation history and backup receipts; restore only unchanged notes and unmodified backups, with a recovery backup first.
- Add optional source-change and periodic checks, plus separately confirmed unattended uploads for established linked notes. All automatic settings default to off.
- Verify native macOS installation, read-only publication review and local activity persistence in Obsidian 1.14.5.
- Verify 37 automated fixtures and both language dashboards. Independent review reproduced and verified fixes for stale writes, unsaved editors, rename collisions, and interrupted attachment publication recovery.

## 0.4.0

- Follow the Obsidian interface language, with English and Korean overrides in settings.
- Translate settings, dashboard controls, confirmations, notices, known plugin errors, and generated report text.
- Add a full Korean usage guide and bilingual release notes.
- Distribute the three standard Obsidian release assets plus an optional installation ZIP and SHA-256 checksums.
- Verify 14 automated fixtures, both languages in the Chromium dashboard workflow, and native macOS language/command switching in Obsidian 1.14.5.

## 0.3.1

- Preserve unchanged page bodies when a verified baseline is migrated from a different Markdown formatter.
- Document release installation, upgrades, migration, current limits, and pending platform checks.
- Verify macOS installation in Obsidian 1.14.5, including SecretStorage access, direct account connection, page listing, version comparison, and change preview.
- Verify an actual synthetic page import and check its downloaded files against their expected SHA-256 hashes.

## 0.3.0

- Apply selected incoming text changes to linked local notes after matching the context and rechecking both versions.
- Save a local backup before applying a selection.
- Detect attachment additions, version changes, renames, and removals during preview.
- Download versioned attachment binaries into imported copies and snapshots.

## 0.2.0

- Open the dashboard from a ribbon button or command.
- Compare two Confluence page versions.
- Download a full current snapshot or one page's latest copy.
- Retain source originals and existing imported copies.

## Verification

- Automated fixture coverage includes publishing, conflict handling, version comparison, selective local updates, attachment metadata changes, and credential boundaries.
- Chromium fixture checks cover the dashboard controls, selection application, backups, snapshot cancellation, and local attachments.
- Downloads of synthetic Confluence attachments were checked against their expected SHA-256 hashes.
- Native Windows and Linux installation and workflow verification are pending.
