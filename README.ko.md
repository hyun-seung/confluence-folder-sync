# Confluence Folder Sync

[English](https://github.com/hyun-seung/confluence-folder-sync) · 한국어

**Confluence 문서를 Obsidian에서 읽고, 편집하고, 다시 공유하세요.**

보관함 폴더를 Confluence Cloud에 연결하세요. 변경 내용을 확인하고 필요한 문서만 가져오거나 올릴 수 있습니다.

![변경사항 확인 화면에서 문서 목록 옆에 로컬 본문과 Confluence 본문을 비교한 모습](https://raw.githubusercontent.com/hyun-seung/confluence-folder-sync/main/assets/sync-review-ko.png)

**2.4.0** · 연결 마법사에서 오프라인 HTML 함께 받기를 선택하고 Sync의 **HTML 열기**로 신뢰하는 로컬 파일을 열 수 있습니다. 다운로드 중 중복 조회를 줄이고 링크 복구 시 표시 문구를 보존합니다.

**2.3.0** · 연결별로 **안내 문서와 오프라인 HTML 함께 받기**를 켤 수 있습니다. 충돌을 차례로 검토하고 올리기 전 수정을 되돌릴 수 있습니다. 올리기 권한 오류가 발생하면 다음 조치를 안내합니다.

**2.2.0 삭제된 문서 정리** — **변경사항 확인**에서 Confluence가 삭제를 확인한 문서를 선택해 백업 후 Obsidian 휴지통으로 옮길 수 있습니다. **최신 문서 받기 → PC 정리 (선택)**에서 여러 문서와 빈 폴더를 함께 정리할 수도 있습니다. 기본값은 모두 유지입니다.

**중복 제목 해결** — 같은 파일명을 여러 폴더에서 쓸 수 있습니다. **변경사항 확인 → 중복 제목 해결하기**에서 폴더명을 반영한 Confluence 제목을 검토하세요. 제목은 이 PC에 저장되고, 올리기를 승인하면 게시됩니다. [사용 가이드](GUIDE.ko.md)

**2.0.0 팀 동기화** — **동기화 계획**에서 위치 변경과 받을 문서, 올릴 문서를 한 번에 검토하세요. 두 사람이 수정한 문서는 **충돌 한 번에 해결**에서 문서별로 버전을 고르거나 안전하게 병합할 수 있는 구간을 확인합니다. **내 수정 임시 보관 후 받기**로 원문을 보관한 뒤 팀 문서를 받을 수도 있습니다. [협업 가이드](GUIDE.ko.md)

**1.2.0 예약 확인과 PC 정리** — **관리 도구 → 이 PC에서 예약 확인**에서 평일과 확인 시각을 설정하세요. 이전 폴더는 문서 이동을 먼저 검토한 뒤 **이전 항목 정리**에서 확인하세요. PC 사본은 승인 전까지 유지됩니다.

**동기화 탭** — 연결을 설정한 뒤 리본의 화살표를 누르세요. 기존 폴더와 연결을 그대로 사용하세요. **최신 문서 받기**에서 팀원의 변경을 받거나, **폴더 선택** 후 **선택 항목**에서 올릴 문서를 검토하세요. [폴더별 변경 검토 안내](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md)

## 익숙한 문서 작업을 그대로

- **폴더 구조 그대로** — 문서와 하위 폴더, 빈 폴더까지 연결합니다.
- **차이를 보고 선택** — 가져올 문서·올릴 문서·충돌을 구분해 확인합니다.
- **Markdown과 다이어그램** — 표·코드·이미지 링크를 지원하고, Mermaid는 코드 또는 원본 코드를 포함한 이미지로 올립니다.
- **PC에서 직접 연결** — 별도 중계 서버·유료 플러그인·외부 명령어가 필요 없습니다.

## 시작하기

1. **설정 → 커뮤니티 플러그인 → 탐색**에서 **Confluence Folder Sync**를 설치합니다.
2. 플러그인을 열고 **Confluence 연결하기**를 누릅니다. Confluence **폴더 주소**, Atlassian 이메일, Obsidian에 저장한 [API 토큰](https://id.atlassian.com/manage-profile/security/api-tokens)을 지정합니다.
3. 보관함 안의 **동기화할 폴더**와 별도의 **백업·사본 폴더**를 고른 뒤, 연결을 확인하고 저장합니다.
4. **가져오기/올리기 → 변경사항 확인**에서 가져올 문서나 올릴 문서를 선택하고 실행을 확인합니다.

Windows·macOS·Linux의 Obsidian Desktop 1.14 이상과 해당 Confluence Cloud 폴더의 접근 권한이 필요합니다. [직접 설치·업데이트 방법](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md#설치)도 제공합니다.

## 확인한 내용만 반영하세요

일반 동기화에서는 반영할 문서를 선택하고 확인합니다. 자동 올리기는 기본으로 꺼져 있습니다. 작업 문서의 첨부는 원본 링크로 가져오며, 별도 백업 사본에는 첨부파일을 포함할 수 있습니다.

## Confluence에서 다시 받기

일반 연결과 내려받기 전용 연결 모두 **가져오기 / 올리기 → 전체 초기화 후 다시 받기**를 선택할 수 있습니다. 확인창에서 기존 폴더 경로와 문서 수를 확인하세요. 연결 대상과 작업 폴더는 유지됩니다. 초기화는 Confluence에서 읽기만 합니다.

**현재 이름으로 다시 받기** 이후 별칭 경고가 보이면 **변경사항 확인 → 폴더 연결**에서 경로와 보류 사유를 확인하세요. **이 PC의 폴더 연결 확인**으로 검증된 연결만 한 번에 갱신할 수 있습니다. 로컬 문서를 다시 받을 필요가 없습니다. 다른 정상 폴더의 문서는 바로 선택해 올릴 수 있습니다. 현재 이름을 대신 쓰는 폴더가 남아 있으면 자동 올리기, 전체 올리기, 순서 변경과 원격 정리는 제한됩니다.

- **전체 초기화 후 다시 받기**는 새 사본을 임시 폴더에 내려받아 검증한 뒤 기존 경로에 교체합니다. 기존 폴더가 없으면 설정된 경로에 상위 폴더까지 자동으로 만듭니다. 미리보기 이후 같은 경로에 파일이나 폴더가 생기면 덮어쓰지 않고 중단합니다. Confluence에서 받을 문서가 없으면 작업 폴더를 만들거나 교체하지 않습니다. 중단되면 같은 화면에서 **초기화 계속**, **이전 폴더 복원**, **전체 초기화 후 다시 받기** 중 하나를 선택하세요. 처음부터 다시 받으면 이전 초기화를 종료하고 원래 폴더를 복원한 뒤 최신 내용을 다시 확인합니다. 임시 파일은 표시된 위치에 남습니다.
- **가져오기 / 올리기 → 최신 문서 받기**에서 변경된 문서와 확인된 위치 변경을 함께 받습니다. 일반 연결은 먼저 검토하고, **내려받기 전용**은 정리 가능한 항목이 있으면 PC 정리 선택을 표시합니다. 로컬 수정본 교체는 따로 확인합니다. 다시 받을 항목이 남으면 **남은 다운로드만 재시도**를 사용하세요.
- **내려받기 전용**은 올리기를 차단합니다. **자동 내려받기**는 기본으로 꺼져 있습니다. 정한 간격을 유지하면서 일시정지하거나 재개할 수 있습니다. 5·15·30·60분 중 하나를 선택하면 Obsidian이 켜져 있는 동안 변경사항을 받습니다. 로컬 수정과 불확실한 연결은 직접 검토할 수 있도록 남겨 둡니다.

**이전 작업이 남아 있어도** 개별 충돌을 먼저 해결할 필요가 없습니다. 초기화는 이전 이동·올리기·정리 요청을 재시도하지 않습니다. 교체가 끝나면 중단된 작업 기록을 백업 위치의 `Mappings`에 보관하고 자동 올리기를 끕니다. 이미 Confluence에 반영된 변경은 그대로 유지됩니다. 실행 중인 작업은 먼저 취소하고 중단될 때까지 기다리세요.

**기존 폴더 백업**은 초기화할 때마다 기본으로 꺼져 있습니다. 교체가 확인되면 다시 받을 수 있는 기존 사본만 보관함 휴지통으로 옮깁니다. 로컬 수정본, 개인 파일, 원격에서 확인하지 못한 항목은 설정한 백업 위치의 \`Previous-…\` 폴더에 보존합니다. 옵션을 켜면 기존 폴더 전체를 남깁니다. 복구에 필요한 연결 기록은 두 경우 모두 보관합니다.

## 자세한 사용 방법

[사용 가이드](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md) · [폴더 구조 변경·다시 받기](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md#어떤-가져오기를-사용하나요) · [문제 해결](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md#문제-해결) · [최신 배포](https://github.com/hyun-seung/confluence-folder-sync/releases) · [문제 제보](https://github.com/hyun-seung/confluence-folder-sync/issues/new/choose) · [기여 안내](https://github.com/hyun-seung/confluence-folder-sync/blob/main/CONTRIBUTING.ko.md) · [비공개 보안 제보](https://github.com/hyun-seung/confluence-folder-sync/blob/main/SECURITY.md)

개발자 **hyunseung** · [MIT 라이선스](https://github.com/hyun-seung/confluence-folder-sync/blob/main/LICENSE) · [변경 이력](https://github.com/hyun-seung/confluence-folder-sync/blob/main/CHANGELOG.md) · [개발 로드맵](https://github.com/hyun-seung/confluence-folder-sync/blob/main/ROADMAP.ko.md)
