# 오선악보 스케치 에디터 (Sheet Sketch Editor)

코드와 멜로디 아이디어를 빠르게 스케치하고 A4 PDF로 출력할 수 있는 경량 5선 오선악보 / 리드시트 에디터입니다.  
웹(Vite + VexFlow 5 SVG)과 Windows 독립 실행 파일(Electron)을 모두 지원합니다.

## 주요 기능
- **모드리스 입력 & 직접 조작**: 빈 오선 hover 미리보기, 클릭 입력, 드래그 음높이 이동, 우클릭/길게 누르기/`Delete` 삭제
- **192틱 정수 스키마 (`4분음표 = 48틱`)**: 온음표~32분음표(점음표 포함), 박자 검증기, 남는 박 쉼표 자동 채우기, 초과 차단
- **리드시트 & 기보**: 곡제목 인라인 편집, 임시표(`#`/`b`/`n`), 붙임줄·이음줄, 자유 박자표(`a/b`), 중간 전조/변박, 도돌이표·세뇨·코다·볼타, 못갖춘마디, 마디 복사/붙여넣기, 코드 심볼, 송폼 섹션 라벨, 가사 표시 토글
- **재생 & 메트로놈**: Web Audio API `AudioContext.currentTime` 기반 lookahead 재생기 및 강/약박 메트로놈(붙임줄 병합 발음)
- **저장 & A4 출력**: `localStorage` 자동 저장, JSON 내보내기/불러오기, 4마디 1줄 A4 세로 인쇄 CSS, 태블릿/S펜 터치 및 줌(75%~150%) 동기화
- **명령 바 & Gemini AI(BYOK)**: 하단 로컬 규칙 파서 + 선택형 Gemini 자연어 변환(192틱 검증기 통과 시에만 단일 Undo 스텝 반영)

## 보안 및 Gemini API 키 정책 (BYOK)
이 저장소와 배포용 `.exe`에는 **어떠한 개인 API 키나 `.env` 파일도 포함되어 있지 않습니다.**

- **Windows 배포용 `.exe` 사용 시 (BYOK)**:
  1. [Releases](../../releases)에서 `SheetSketchEditor-Portable-0.1.0.exe`(무설치) 또는 `SheetSketchEditor-Setup-0.1.0.exe`(설치형)를 내려받아 실행합니다.
  2. 하단 **`AI` → `키`** 버튼을 눌러 본인의 [Google AI Studio API 키](https://aistudio.google.com/apikey)를 등록합니다.
  3. 입력한 키는 Windows DPAPI(Electron `safeStorage`)로 암호화되어 사용자 PC의 `%APPDATA%`에만 보관되며, 렌더러나 외부 중계 서버로 전달되지 않습니다.
  - 미서명 개인 빌드이므로 최초 실행 시 Windows SmartScreen 경고가 뜨면 `추가 정보 → 실행`으로 진행하세요.
- **웹 / Netlify 직접 배포 시**:
  - `.env.example`을 `.env`로 복사해 로컬 테스트하거나, 본인 Netlify 프로젝트의 **환경 변수(Functions 스코프)**에 `GEMINI_API_KEY`를 직접 설정해 사용합니다.

> `.env`, `node_modules/`, `dist/`, `release/`, `*.exe`는 [.gitignore](.gitignore)로 제외되어 있습니다. 절대 본인 API 키를 커밋하지 마세요.

## 개발 및 업데이트 방법
필수 환경: Node.js 20+

```bash
# 1. 의존성 설치
npm install

# 2. 웹 개발 서버 실행
npm run dev

# 3. 타입 검사 / 단위 테스트 / 정적 빌드
npm run typecheck
npm test
npm run build

# 4. Electron 데스크톱 앱 실행 및 Windows 배포용 .exe 빌드
npm run desktop:dev
npm run desktop:build
```

`npm run desktop:build` 실행 시 `release/` 폴더에 아래 파일이 생성됩니다.
- `SheetSketchEditor-Portable-0.1.0.exe` (무설치 단일 파일)
- `SheetSketchEditor-Setup-0.1.0.exe` (설치형)

새 버전을 배포할 때는 `package.json`의 `version`을 올리고 빌드한 뒤 GitHub Releases에 첨부하면 됩니다.

## 프로젝트 구조
```text
src/                 # 프론트엔드 (코어 스키마·검증기·파서·오디오·렌더·UI)
tests/               # Vitest 단위 테스트
electron/            # Electron 메인 프로세스, Preload 브리지, BYOK Gemini 호출기
netlify/functions/   # 웹 배포용 /api/gemini-patch 서버 프록시
scripts/             # Windows 경량 로컬 런처 소스 (SheetSketchLauncher.cs)
SPEC.md              # 전체 로드맵 및 데이터 스키마 명세
```
