# Confluence Folder Sync 기여 안내

[English](CONTRIBUTING.md) · [버그 신고 및 기능 제안](https://github.com/hyun-seung/confluence-folder-sync/issues/new/choose) · [비공개 보안 제보](SECURITY.md)

한국어나 영어로 작성해 주세요. 동기화 오류는 가상의 노트 두 개로 재현해 보세요. 어느 쪽에서 무엇을 수정했고 어떤 항목을 선택했는지, 적용 후 양쪽에 어떤 결과가 남았는지 알려 주세요. 기능을 제안할 때는 어떤 작업을 끝내고 싶은지 설명해 주세요.

## 개발 환경과 검사

저장소를 포크하고 내 포크를 복제한 다음 최신 `main`에서 작업 브랜치를 만드세요. **Node.js 26**과 npm이 설치된 환경에서 저장소 루트를 기준으로 실행합니다. 테스트는 가상 노트와 응답을 사용하므로 Confluence 계정이 필요 없습니다.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run test:functional
```

`src/`의 소스를 수정하세요. 위 테스트 명령은 플러그인을 다시 빌드한 다음 공통 기능을 검사합니다. 예를 들어 업그레이드 동작만 반복해서 확인할 때는 빌드 후 `node --test testing/upgrade.test.cjs`를 실행합니다. 버그 수정에는 재현 테스트를 추가하고, 동기화 변경 시 관련 없는 노트와 아직 올리지 않은 수정본이 보존되는지 확인해 주세요.

| 변경 범위 | 추가 검사 |
| --- | --- |
| 요청 수 또는 성능 | Linux에서 `npm test`로 요청 횟수 제한까지 검사합니다. |
| UI, Markdown, Mermaid | 빌드 후 `npm ci --ignore-scripts --prefix testing --no-audit --no-fund`와 `npm test --prefix testing`을 차례로 실행합니다. [브라우저·데스크톱 검사](testing/README.ko.md)를 참고하세요. |
| 배포 패키지 | `python3 -m unittest discover -s tools -p 'test_*.py' -v`를 실행합니다. |
| 문서 | 링크와 한국어·영어 안내가 일치하는지 확인합니다. |

## PR 보내기

1. 플러그인 동작을 바꿨다면 `npm run build`를 실행하세요. 이때 달라진 `main.js`와 `THIRD_PARTY_NOTICES.txt`도 함께 커밋합니다. [CI](.github/workflows/ci.yml)에서 다시 빌드해 두 파일을 대조합니다.
2. 변경 내역을 검토하세요. 화면 예시는 가상 자료를 넣은 테스트용 보관함에서 만드세요. 토큰, 이메일, 회사 주소, 실제 경로, 문서 내용과 백업이 포함되지 않도록 확인해 주세요.
3. 포크에 푸시하고 `hyun-seung/confluence-folder-sync:main`으로 PR을 보내세요. 사용자가 체감할 변화와 관련 이슈, 실행한 검사와 확인하지 못한 부분을 적어 주세요.

[MIT 라이선스](LICENSE) · [외부 라이브러리 고지](THIRD_PARTY_NOTICES.txt)
