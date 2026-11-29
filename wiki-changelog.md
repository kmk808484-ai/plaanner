# 나무위키 업데이트 이력 자동 정리 규칙

이 프로젝트(`myplanner-main`, Second Brain OS)에서 기능 추가, UI/UX 개선, 버그 수정 등 **코드 업데이트를 수행할 때마다 항상 아래 절차를 함께 실행**한다:

1. **`js/store.js`의 나만의 나무위키 버전 이력 시드 문서 갱신**
   - `js/store.js`의 `ensureSecondBrainProjectAndChangelog()` 하단에 최신 버전(예: `세컨드브레인_v1.5_요구사항_및_수정사항.md` 등, 기존 최신 버전 다음 번호 또는 동일 버전 업데이트)의 마크다운 문서를 추가/갱신한다.
   - 문서에는 반드시 다음 항목을 포함한다:
     - `:::core ... :::` 핵심 요약 박스 및 `wikiCoreSummary`
     - `| 번호 | 요청 사항 | 구현 내용 | 검증 |` 형식의 구현 및 검증 표
     - 수정된 파일 목록
   - `cardRole: 'S'`, 적절한 `customTags` (`#vX.Y`, `#업데이트` 등)를 지정해 나만의 나무위키에 자동 노출되도록 한다.
2. **캐시 버전 갱신**
   - `index.html`에서 `js/store.js?v=...` 및 수정된 JS/CSS 파일의 쿼리 버전을 함께 올려 브라우저가 즉시 반영하도록 한다.
3. **PowerShell 스크립트 인코딩 주의**
   - `local-bridge/local-bridge.ps1` 등 한글이 포함된 `.ps1` 파일을 수정할 때는 Windows PowerShell 5.1 호환을 위해 반드시 **UTF-8 with BOM (`EF BB BF`)**으로 저장한다.
