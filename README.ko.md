# Confluence Folder Sync

[English](https://github.com/hyun-seung/confluence-folder-sync) · 한국어

**Confluence 문서를 Obsidian에서 읽고, 편집하고, 다시 공유하세요.**

보관함 폴더를 Confluence Cloud에 연결하세요. 변경 내용을 확인하고 필요한 문서만 가져오거나 올릴 수 있습니다.

![Obsidian에서 변경 내용을 확인하고 올릴 문서를 선택하는 화면](https://raw.githubusercontent.com/hyun-seung/confluence-folder-sync/main/assets/sync-review-ko.png)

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

수동 작업은 문서 선택과 최종 확인 후 실행합니다. 자동 올리기는 별도 선택이며 기본으로 꺼져 있습니다. 일반 가져오기는 기존 폴더를 지우거나 새 구조로 통째로 교체하지 않습니다. 작업 문서의 첨부는 원본 링크로 가져오며, 별도 백업 사본에는 첨부파일을 포함할 수 있습니다.

## 자세한 사용 방법

[사용 가이드](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md) · [폴더 구조 변경·다시 받기](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md#어떤-가져오기를-사용하나요) · [문제 해결](https://github.com/hyun-seung/confluence-folder-sync/blob/main/GUIDE.ko.md#문제-해결) · [최신 배포](https://github.com/hyun-seung/confluence-folder-sync/releases) · [문제 제보](https://github.com/hyun-seung/confluence-folder-sync/issues)

개발자 **hyunseung** · [MIT 라이선스](https://github.com/hyun-seung/confluence-folder-sync/blob/main/LICENSE) · [변경 이력](https://github.com/hyun-seung/confluence-folder-sync/blob/main/CHANGELOG.md) · [개발 로드맵](https://github.com/hyun-seung/confluence-folder-sync/blob/main/ROADMAP.ko.md)
