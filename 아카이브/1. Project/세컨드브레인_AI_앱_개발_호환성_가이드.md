# 세컨드 브레인 AI 앱 개발 호환성 가이드

:::core
다른 AI(ChatGPT, Claude, Gemini 등)에게 세컨드 브레인 OS 안에서 바로 실행할 새 앱(HTML)을 만들어 달라고 요청할 때 참고·복사해 전달하는 공식 호환성 규격서입니다. 생성된 코드는 상단 `앱 ▾ → ＋ 앱 추가 → ✨ AI 새 앱 붙여넣기`에 붙여넣으면 즉시 등록·실행됩니다.
:::

## 1. AI에게 복사해서 붙여넣을 프롬프트 템플릿

```text
아래 "세컨드 브레인 OS HTML 앱 호환 규격"을 100% 준수하는 단일 HTML 파일 앱을 만들어줘.
- 모든 HTML, CSS, JavaScript를 단일 .html 파일 하나에 인라인으로 포함할 것 (외부 CDN/폰트/스크립트 링크 금지, 완전 오프라인 동작).
- 앱은 sandboxed iframe (Blob URL) 안에서 실행되므로 window.top / window.parent 접근, target="_top" / target="_parent" 링크, 상대경로 페이지 이동(location.href = "index.html")을 절대 사용하지 말 것.
- 내부 단계/섹션 이동은 <a href="#section-id"> 또는 버튼 클릭 시 DOM 표시/숨김(display/class 토글) 및 element.scrollIntoView()로 처리할 것.
- 상태 저장이 필요하면 localStorage 키에 고유 접두사(예: sb_app_<앱이름>_)를 사용하고 try/catch로 감쌀 것.
- iframe 창 크기가 자유롭게 리사이즈되므로 반응형 레이아웃(width: 100%, min-height: 100vh, box-sizing: border-box)과 깔끔한 타이포그래피를 적용할 것.
- 내가 원하는 앱 기능: [여기에 원하는 앱 설명 입력]
```

## 2. 필수 호환성 규격 체크리스트

| 항목 | 필수 규칙 | 금지 사항 |
|---|---|---|
| 파일 구조 | 단일 `<!DOCTYPE html>` 파일에 `<style>` + `<script>` 모두 인라인 포함 | 외부 CSS/JS 파일 분리, 외부 CDN(`unpkg`, `jsdelivr`, Google Fonts 등) 필수 의존 |
| 오프라인 동작 | 100% 로컬 브라우저(오프라인·폐쇄망)에서 즉시 실행 | 로그인·외부 API 서버가 없으면 화면이 깨지는 구조 |
| 내부 링크/이동 | `#id` 앵커 스크롤 또는 JS 상태 기반 탭/스텝 전환 (`button` 권장) | `target="_top"`, `window.top.location`, 상대경로 이동(`href="page2.html"`) |
| 데이터 저장 | `localStorage` 사용 시 `sb_app_<영문앱명>_*` 고유 키 + `try/catch` | `brainOS_*` 시스템 예약 키 덮어쓰기 |
| 레이아웃/UI | `100%` 유동 폭, 다크/라이트 가독성 확보, 깔끔한 미니멀 스타일 | 고정 폭(`width: 1400px`)으로 가로 스크롤 유발 |
| 내보내기/불러오기 | 데이터 백업이 필요하면 JSON/CSV 다운로드 및 파일 입력(`<input type="file">`) 제공 | 서버 DB 저장 전제 |

## 3. 세컨드 브레인 OS 실행 환경 명세

- **실행 방식**: `Blob URL` 기반 `<iframe>` 윈도우 (`openHtmlWindow`)
- **허용 권한(`sandbox`)**: `allow-scripts`, `allow-same-origin`, `allow-forms`, `allow-modals`, `allow-popups`, `allow-downloads`
- **보안 차단**: `allow-top-navigation` 비활성화 (앱 내부 링크나 스크립트가 메인 OS 창을 덮어쓰는 현상 원천 차단)
- **등록 위치**: `앱 ▾ → ＋ 앱 추가 → ✨ AI 새 앱 붙여넣기`에 코드 붙여넣기 → 물리 저장소 `내 앱` 폴더에 `.html` 자동 저장 및 앱 메뉴 고정

## 4. 최소 호환 템플릿 예시

```html
<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>내 미니 앱</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; }
    .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }
  </style>
</head>
<body>
  <div class="card">
    <h1 style="margin-top:0;">🧩 내 미니 앱</h1>
    <p>오프라인에서 바로 동작하는 단일 HTML 앱 템플릿입니다.</p>
  </div>
  <script>
    const STORAGE_KEY = "sb_app_demo_v1";
    // 여기에 앱 로직 작성
  </script>
</body>
</html>
```