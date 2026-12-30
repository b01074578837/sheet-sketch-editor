# 오선악보 스케치 에디터 (Sheet Sketch Editor)

코드와 멜로디 아이디어를 빠르게 스케치하고 A4 PDF로 출력할 수 있는 경량 5선 오선악보 / 리드시트 에디터입니다.  
웹(Vite + VexFlow 5 SVG)과 Windows 독립 실행 파일(Electron)을 모두 지원합니다.

## 주요 기능
- **모드리스 입력 & 직접 조작**: 빈 오선 hover 미리보기, 클릭 입력, 드래그 음높이 이동, 우클릭/길게 누르기/`Delete` 삭제
- **192틱 정수 스키마 (`4분음표 = 48틱`)**: 온음표~32분음표(점음표 포함), 박자 검증기, 남는 박 쉼표 자동 채우기, 초과 차단
- **리드시트 & 기보**: 곡제목 인라인 편집, 임시표(`#`/`b`/`n`), 붙임줄·이음줄, 자유 박자표(`a/b`), 중간 전조/변박, 도돌이표·세뇨·코다·볼타, 못갖춘마디, 마디 복사/붙여넣기, 코드 심볼, 송폼 섹션 라벨, 가사 표시 토글
- **재생 & 메트로놈**: Web Audio API `AudioContext.currentTime` 기반 lookahead 재생기 및 강/약박 메트로놈(붙임줄 병합 발음)
- **멀티 디바이스 & A4 출력**:
  - 상단 **`4마디 / 2마디`** 전환 버튼 (스마트폰 세로 화면 자동 `2마디/줄`, A4 인쇄는 항상 `4마디/줄` 유지)
  - `localStorage` 자동 저장, JSON 내보내기/불러오기, 태블릿/S펜 터치 및 줌(75%~150%) 동기화
  - **PWA 지원**: `manifest.webmanifest` + 오프라인 캐시 Service Worker(`sw.js`)
- **명령 바 & Gemini AI(BYOK)**: 하단 로컬 규칙 파서 + 선택형 Gemini 자연어 변환(192틱 검증기 통과 시에만 단일 Undo 스텝 반영)

## 플랫폼별 사용 및 Gemini API 키 정책 (BYOK)
이 저장소와 모든 배포 파일(`.exe`, `.apk`, 웹)에는 **어떠한 개인 API 키나 `.env` 파일도 포함되어 있지 않습니다.**  
모든 환경에서 하단 **`AI` → `키`** 버튼에 본인의 [Google AI Studio API 키](https://aistudio.google.com/apikey)를 직접 등록해 사용합니다.

- **Windows PC (`.exe`)**: [Releases](../../releases)에서 `Portable` / `Setup` `.exe` 실행 → **Windows DPAPI(Electron `safeStorage`)** 암호화 저장
- **Android / Galaxy Tab (`.apk`)**: GitHub Actions([Build Android APK](../../actions/workflows/build-android-apk.yml))로 자동 빌드되는 `.apk` 설치 → **Android 보안 저장소(Keystore)** 암호화 저장 (`최초 1회 알 수 없는 앱 설치 허용`)
- **iPad / iPhone / 웹 (PWA)**: [https://sheet-sketch-editor.netlify.app](https://sheet-sketch-editor.netlify.app)에 Safari/Chrome으로 접속 → `공유 → 홈 화면에 추가` → 이 기기 브라우저 `localStorage`에 키 보관 (공용 기기에서는 사용 후 삭제 권장)

> `.env`, `node_modules/`, `dist/`, `release/`, `*.exe`, `*.apk`는 제외되어 있습니다. 절대 본인 API 키를 커밋하지 마세요.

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

# 5. Capacitor Android 웹 에셋 동기화
npm run android:sync
```

`Build Android APK` GitHub Actions 워크플로는 `workflow_dispatch` 수동 실행 또는 `v*` 태그 푸시 시 자동으로 `.apk`를 빌드합니다.

## 프로젝트 구조
```text
src/                 # 프론트엔드 (코어 스키마·검증기·파서·오디오·렌더·UI·BYOK)
public/              # PWA manifest, 앱 아이콘, Service Worker(sw.js)
tests/               # Vitest 단위 테스트
electron/            # Windows Electron 메인 프로세스, Preload 브리지, DPAPI BYOK
android/             # Capacitor Android 프로젝트 (GitHub Actions APK 빌드)
netlify/functions/   # 선택형 /api/gemini-patch 서버 프록시
scripts/             # Windows 경량 로컬 런처 소스 (SheetSketchLauncher.cs)
.github/workflows/   # Android APK 클라우드 자동 빌드 워크플로
SPEC.md              # 전체 로드맵 및 데이터 스키마 명세
```
