# 5선 오선악보 스케치/리드시트 에디터 — SPEC.md

## 1. 제품 목표 및 범위

- **목표**: 뮤즈스코어보다 직관적으로 코드/멜로디 아이디어를 빠르게 스케치하고 A4 PDF로 출력하는 경량 5선 오선악보/리드시트 웹 에디터
- **MVP 포함 범위**:
  - 단선 멜로디 (높은음자리표, `treble`)
  - 곡제목 인라인 편집 (Undo/Redo 포함)
  - 쉼표 (`w`, `h`, `q`, `8`, `16`, `32` 및 점음표 — 점32분음표 뒤 3틱 잔여 구간은 `64`분쉼표 자동 보정)
  - 임시표 (`#` 샵, `b` 플랫, `n` 제자리)
  - 붙임줄 (기본: 인접한 동일 음높이 음표 연결, 줄바꿈 걸친 partial tie 지원)
  - 이음줄 (`SlurSpan`: 시작 음표 → 끝 음표 선택, 3음 이상 및 마디/줄바꿈 걸친 프레이즈 지원)
  - 코드 심볼 (Phase 1 스키마 확보, Phase 2 편집 UI 구현)
  - 송폼 섹션 라벨 (`Intro`, `Verse`, `Chorus` 등 — Phase 1 스키마 확보, Phase 2 편집 UI 구현)
  - 가사 (선택 토글 — Phase 1 스키마 확보, Phase 2 편집 UI 구현)
  - BPM / 조표 / 자유 박자표 직접 입력 (`a/b`, 분자 `1~32`, 분모 `1·2·4·8·16·32`)
  - 악보 중간 조표/박자표 변경 (지정 마디부터 다음 변경 지점까지 전파 + 줄 끝 예고 기호)
  - 특수기호: 도돌이표(`REPEAT_BEGIN`/`REPEAT_END`/`REPEAT_BOTH`), 겹세로줄, 끝세로줄, 세뇨, 코다, `To Coda`, `D.C.`/`D.S.` 계열, `Fine`, 볼타(`1.`, `2.` 등)
  - 못갖춘마디(1마디 `pickupTicks` — 기약 분수 Voice + 관례 마디 번호 `못, 1, 2...`)
  - 마디 복사/붙여넣기(`Ctrl+C`/`Ctrl+V`), 마디 비우기, `+4마디`/`−4마디`
- **MVP 제외 범위 (추후 확장)**:
  - 다성부(Multi-voice)
  - 풀 오케스트라 / 복수 보표
  - 오디오 → MIDI 변환
  - 출판급 자동 조판 / 파트보 분리
  - 계정 / 클라우드 동기화
- **레이아웃 기본값**:
  - **1줄당 4마디 고정**
  - A4 세로 인쇄 기준 가독성 확보 (`@page { size: A4 portrait; margin: 12mm; }`, 4마디 시스템 단위 페이지 분할 방지)

---

## 2. 핵심 UX 원칙

1. **모드리스 입력**: `N`키 같은 별도 입력 모드 전환을 두지 않는다. 빈 오선/쉼표 위에 커서를 올리면 선택된 길이의 반투명 미리보기(ghost note)가 보이고, 클릭/탭하면 즉시 입력된다.
2. **직접 조작**: 기존 음표를 클릭/드래그해 음높이를 이동하고, 우클릭 / 길게 누르기(550ms, 이동 시 취소) / `Delete`·`Backspace` 키로 삭제한다.
3. **최소 UI**: 좌우 팔레트·인스펙터 사이드바를 제거하고 상단 1줄 컴팩트 툴바 + 하단 고정 명령/상태 바만 배치한다.
4. **멀티 환경**: 데스크톱(마우스·단축키)과 태블릿/S펜(터치 타깃 확대, 줌 버튼, 호버 없는 환경 보조 토글 — Phase 3에서 터치 세부 튜닝 강화)을 지원한다.

---

## 3. 기술 스택 및 설치 버전

| 구분 | 패키지 | 설치 버전 | 비고 |
| --- | --- | --- | --- |
| 빌드/개발 서버 | `vite` | `^8.4.6` | 최소 번들 구성, 정적 배포 산출물 `dist/` |
| 언어 | `typescript` | `^7.1.2` | `strict: true`, `noEmit: true` 타입 검사 |
| 악보 렌더링 | `vexflow` | `^5.12.0` | `vexflow/bravura` 엔트리 사용 (Bravura/Academico 내장, SVG 백엔드) |
| 단위 테스트 | `vitest` | `^5.1.2` | 순수 코어 모듈(스키마, 검증기, 히스토리, 좌표 역변환) 검증 |

### VexFlow 5.12.0 API 확인 메모
- 엔트리: `import { Renderer, Stave, StaveNote, Voice, VoiceMode, Formatter, Accidental, Dot, Beam, StaveTie, Curve, CurvePosition, BarlineType } from 'vexflow/bravura'`
- `vexflow/bravura`는 Bravura + Academico 폰트를 자동 로드·등록하므로 별도 `VexFlow.loadFonts()` 호출이 필요 없다.
- `Voice` 생성자: `{ numBeats, beatValue }` (camelCase).
- `StaveTie` 생성자: `{ firstNote, lastNote, firstIndexes, lastIndexes }` (camelCase). 줄바꿈 시 `lastNote: null` / `firstNote: null` partial tie 지원.
- `Curve` 생성자: `new Curve(from, to, { position, positionEnd, cps, thickness })`. 줄바꿈 시 `from: undefined` / `to: undefined` partial curve 지원.
- `32`, `32.`(점32분음표), `64r`(64분쉼표 보정용) 모두 VexFlow 5.12.0 기본 지원.
- `Dot`: `StaveNote`의 `dots` 옵션만으로는 점 글리프가 그려지지 않으므로 `Dot.buildAndAttach([note], { all: true })`를 함께 호출한다.
- `Accidental`: `new Accidental('#')` / `'b'` / `'n'` 후 `note.addModifier(acc, 0)`.

---

## 4. 단일 데이터 구조 (192틱 정수 기반 JSON 스키마)

Phase 1 수정 요청에 따라 `32분음표`와 `점32분음표`, 박자표 분모 `32`를 오차 없는 정수로 다루기 위해 **4분음표 = 48틱 (4/4 = 192틱)** 해상도로 확장했다.

### 음표 길이-틱 변환표
| 길이 코드 | 점(`dots`) | 음표명 | 틱 수 | 비고 |
| --- | --- | --- | --- | --- |
| `w` | `0` | 온음표/온쉼표 | `192` | `1`–`6` 중 `1` |
| `h` | `1` | 점2분음표/점2분쉼표 | `144` | |
| `h` | `0` | 2분음표/2분쉼표 | `96` | `2` |
| `q` | `1` | 점4분음표/점4분쉼표 | `72` | |
| `q` | `0` | 4분음표/4분쉼표 | `48` | `3` |
| `8` | `1` | 점8분음표/점8분쉼표 | `36` | |
| `8` | `0` | 8분음표/8분쉼표 | `24` | `4` |
| `16` | `1` | 점16분음표/점16분쉼표 | `18` | |
| `16` | `0` | 16분음표/16분쉼표 | `12` | `5` |
| `32` | `1` | 점32분음표/점32분쉼표 | `9` | `6` + `.` |
| `32` | `0` | 32분음표/32분쉼표 | `6` | `6` |
| `64` | `0` | 64분쉼표 (내부 보정 전용) | `3` | 점32분음표 뒤 잔여 `3틱` 자동 채우기 |

> `점64분음표`(`4.5틱`)는 정수 틱이 아니므로 거부한다.

### 박자표 직접 입력 규칙 및 마디 총 틱
$$\text{measureTicks} = \text{numerator} \times \frac{192}{\text{denominator}}$$

- 입력 형식: 단일 분수 `a/b` (예: `4/4`, `7/4`, `12/8`, `11/8`, `15/16`, `7/32`)
- 허용 범위: 분자 **`1~32` 정수**, 분모 **`1, 2, 4, 8, 16, 32`** (`192 % denominator === 0`)
- 예시: `2/4 = 96틱`, `3/4 = 144틱`, `4/4 = 192틱`, `5/4 = 240틱`, `7/4 = 336틱`, `6/8 = 144틱`, `12/8 = 288틱`, `15/16 = 180틱`, `7/32 = 42틱`
- 혼합박자(`2/4+3/8`) 및 비이진 분모(`5/6`)는 추후 확장 범위로 제외한다.

### JSON 스키마 (`schemaVersion: 2`)
```ts
interface Score {
  schemaVersion: 2;
  title: string;          // 1~80자 (인라인 편집, Undo/Redo 지원)
  keySignature: KeySignature;
  timeSignature: {
    numerator: number;    // 1..32
    denominator: 1 | 2 | 4 | 8 | 16 | 32;
  };
  bpm: number;            // 정수 30..240
  pickupTicks?: number;   // 1마디 못갖춘마디 총 틱 (미지정/0 = 일반 마디)
  measures: Measure[];
  slurs: SlurSpan[];      // 프레이즈 이음줄 목록
}

interface SlurSpan {
  id: string;
  startEventId: string;   // 시간상 앞 음표 ID
  endEventId: string;     // 시간상 뒤 음표 ID (음높이 무관, 마디/줄바꿈 허용)
}

interface Measure {
  index: number;          // 0-based
  section: string | null; // Phase 2 송폼 라벨 슬롯
  chords: ChordEvent[];   // Phase 2 코드 심볼 슬롯
  events: ScoreEvent[];   // 시간순, 총합 === expectedTicks
  keySignature?: KeySignature;          // 중간 조표 변경 (전파)
  timeSignature?: TimeSignature;        // 중간 박자표 변경 (전파)
  barlineStart?: 'single' | 'repeat_begin';
  barlineEnd?: 'single' | 'double' | 'end' | 'repeat_end' | 'repeat_both';
  repetition?: RepetitionMark;          // segno/coda/to_coda/dc/ds/fine
  volta?: { type: 'begin' | 'mid' | 'end' | 'begin_end'; label: string };
}

interface ChordEvent {
  id: string;
  tick: number;           // 0 <= tick < measureTicks
  symbol: string;
}

interface Pitch {
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  octave: number;         // 높은음자리표 편집 범위: G3..A6
  accidental?: '#' | 'b' | 'n';
}

interface ScoreEvent {
  id: string;
  kind: 'note' | 'rest';
  startTick: number;      // 마디 내 시작 틱 (정수, 3의 배수)
  durationTicks: number;  // 192, 144, 96, 72, 48, 36, 24, 18, 12, 9, 6, 3
  duration: 'w' | 'h' | 'q' | '8' | '16' | '32' | '64';
  dots: 0 | 1;
  pitch?: Pitch;          // kind === 'note' 필수, kind === 'rest' 생략
  tieToNext?: boolean;    // 다음 동일 음높이 음표와의 붙임줄
  lyric?: string;         // Phase 2 가사 슬롯
}
```

---

## 5. 모듈 아키텍처

```text
src/
├── main.ts                  # 앱 진입점, 포인터/키보드/이음줄 선택/제목 편집 연결
├── styles.css               # 최소 UI, 라이트/다크/강제색상, 터치 타깃, 반응형 레이아웃
├── core/
│   ├── schema.ts            # 192틱 상수, 타입, 자유 박자표 파서, 틱↔음표/음높이 변환
│   ├── validator.ts         # 규칙 기반 박자/스키마 검증기, 쉼표 채우기, 붙임/이음줄, 코드/섹션/가사 편집
│   ├── commandParser.ts     # 공통 ScoreCommandParser 인터페이스 + 규칙 기반 로컬 명령 파서
│   ├── storage.ts           # localStorage 자동 저장(400ms 디바운스), schemaVersion: 2 JSON 입출력/엄격 검증
│   ├── llmAdapter.ts        # LLMPatchAdapter 스텁 인터페이스 + JSON Patch 경계 검증/적용 파이프라인
│   ├── history.ts           # 불변 스냅샷 기반 Undo/Redo 스택
│   └── coordMap.ts          # 순수 (x, y) ↔ 마디/박/음높이 역변환 (getBoundingClientRect+viewBox 단일 변환)
├── audio/
│   ├── scheduler.ts         # 순수 재생 스케줄 계산 (붙임줄 병합 지속 틱, 강/약박 메트로놈)
│   └── player.ts            # Web Audio lookahead 재생기 및 메트로놈 (오실레이터 + 엔벨로프)
├── render/
│   ├── scoreRenderer.ts     # VexFlow 5.12.0 SVG 렌더러 (1줄 4마디, 코드·섹션·가사 좌표 동기화)
│   ├── printView.ts         # beforeprint 4마디 1줄 viewBox 슬라이싱 인쇄 레이어 생성/해제
│   └── overlay.ts           # 반투명 미리보기, 드래그 가이드, 이음줄 대기 링, 코드 힌트, 재생 커서
└── ui/
    ├── toolbar.ts           # 상단 1줄 컴팩트 툴바 (가로 스크롤, 바로찍기, 코드/가사, 재생/메트로놈, M1 ▾, 파일 ▾, 줌)
    ├── measurePopover.ts    # 마디 설정 팝오버 (도돌이/코다/볼타/섹션/첫박코드/중간 변박·전조/못갖춘마디/복사)
    ├── filePopover.ts       # 파일 팝오버 (새 악보 초기화, JSON 내보내기/불러오기, A4 인쇄/PDF)
    ├── commandBar.ts        # 하단 고정 프롬프트 바 (로컬/AI(미연결) 모드 토글, Enter, ↑/↓, ? 도움말)
    └── inlineEditor.ts      # 코드/섹션/가사용 인라인 플로팅 입력기 (Tab 다음 가사 음표 이동)
tests/
├── schema.test.ts
├── validator.test.ts
├── history.test.ts
├── coordMap.test.ts
├── commandParser.test.ts
├── scheduler.test.ts
├── storage.test.ts
└── llmAdapter.test.ts
```

---

## 6. 단계별 로드맵

### Phase 1 (완료 + 1차/2차 피드백 반영)
- [x] 프로젝트 세팅 (`Vite + TypeScript + VexFlow 5.12.0 + Vitest`) 및 `SPEC.md` 작성
- [x] 192틱 정수 JSON 스키마 (`schemaVersion: 2`, `slurs[]`, `32`/`32.` 및 `64`분쉼표 보정, `pickupTicks`, 마디별 특수기호·중간 변박·전조)
- [x] 곡제목 인라인 편집 (`changeTitle`, 한글 IME 안전 Enter 확정, Undo/Redo)
- [x] 자유 박자표 직접 입력 (`a/b`, 분자 `1~32`, 분모 `1·2·4·8·16·32`, 프리셋 datalist)
- [x] 악보 중간 조표/박자표 변경(표준 전파 + 줄 끝 예고 기호)
- [x] 특수기호: 도돌이표, 겹세로줄, 끝세로줄, 세뇨, 코다, `To Coda`, `D.C.`/`D.S.` 계열, `Fine`, 볼타(`1.`, `2.` 등)
- [x] 못갖춘마디 (`pickupTicks`) + 마디 복사/붙여넣기(`Ctrl+C`/`Ctrl+V`) + 마디 비우기 + `+4마디`/`−4마디`
- [x] 규칙 기반 박자 검증기 + 쉼표 채우기 + 초과 차단 + 편집 연산 (`src/core/validator.ts`)
- [x] VexFlow 5.12.0 SVG 렌더링 (`1줄당 4마디 고정`, 임시표, 점음표, 빔, 붙임줄/이음줄 partial curve)
- [x] 좌표 역변환 모듈 분리 (`src/core/coordMap.ts`) + 모델리스 미리보기/클릭 입력/드래그 이동/삭제
- [x] Undo/Redo (`src/core/history.ts`)

### Phase 2 (완료)
- [x] 하단 고정 프롬프트 명령 바 + 규칙 기반 로컬 명령 파서 (`src/core/commandParser.ts`, `src/ui/commandBar.ts`)
  - 공통 `ScoreCommandParser` 인터페이스 분리 (LLM 연동 코드 미작성)
  - 명령 실행 흐름: 파싱 → 박자 검증기 통과 → 단일 Undo 스텝 반영 (실패 시 원본/Undo 불변)
  - `Enter` 실행(한글 IME 안전), `↑`/`↓` 최근 명령 히스토리 탐색, `?` 도움말 토글(단일 출처 `COMMAND_HELP_LINES`)
- [x] 코드 심볼 편집 및 렌더링 (상단 `코드` 토글 / 기존 코드 클릭 / 마디 팝오버 / 명령 파서)
- [x] 송폼 섹션 라벨 편집 및 렌더링 (`Intro`/`Verse`/`Chorus` 등, 좌측 상단 박스 배지)
- [x] 가사 표시 ON/OFF 토글 및 음표 하단 인라인 입력 (쉼표/붙임줄 뒷음 제외, `Tab` 다음 음표 이동)
- [x] 오선 상/하단 여백 변동 시 실제 그려진 `topLineY`/`lineSpacing` 및 `chordBoxes`/`sectionBox`/`lyricY`를 `ScoreLayout`에 동기화
- [x] Web Audio 경량 재생 및 메트로놈 (`src/audio/scheduler.ts`, `src/audio/player.ts`)
  - `AudioContext.currentTime` lookahead 스케줄러, 피아노 유사 오실레이터+엔벨로프, 강/약박 메트로놈
  - 붙임줄 병합 발음(재어택 없음), 실시간 BPM 반영, 재생 커서 하이라이트, 정지/악보 수정 시 활성 노드 즉시 정리
  - `Space` 단축키(텍스트 입력 포커스 중 제외), 첫 재생 시 `AudioContext.resume()`

#### 지원 로컬 명령 문법 (단일 출처: `COMMAND_HELP_LINES`)
| 구분 | 문법 | 예시 | 설명 |
| --- | --- | --- | --- |
| 마디 추가/삭제 | `<N>마디 추가 / 삭제` | `4마디 추가`, `2마디 삭제` | 끝에 N개 추가(1~32, 최대 64마디) 또는 삭제(최소 1마디 유지) |
| 코드 범위 입력 | `<A>-<B>마디 코드 <c1> \| <c2> ...` | `1-4마디 코드 C \| Am \| F \| G` | `\|`로 마디 구분, 한 마디 공백 구분 복수 코드 가능(`-`는 빈 마디) |
| 코드 단일/삭제 | `<M>마디 코드 <심볼> / 삭제` | `2마디 코드 Dm7`, `2마디 코드 삭제` | 단일 마디 코드 입력 또는 삭제 |
| 섹션 라벨 | `<M>마디 섹션 <라벨> / 삭제` | `1마디 섹션 Verse`, `1마디 섹션 삭제` | 마디 상단 좌측 송폼 섹션 라벨 |
| 멜로디/쉼표 | `<M>마디 <토큰 나열>` | `1마디 C4:4 E4:4 G4:4. R:8` | `음이름(A-G,#/b/n)+옥타브(0-8):분모(1,2,4,8,16,32)+점(.)+붙임줄(~)`, 쉼표 `R:<분모>`. 부족한 박자는 쉼표 자동 채움, 초과 차단 |

### Phase 3 (완료)
- [x] 태블릿/S펜 터치 튜닝 및 줌 좌표 동기화
  - `PointerEvent(mouse | touch | pen)` 통합·분기 (터치 14px / 펜 11px / 마우스 9px 히트 패딩)
  - 호버 없는 환경을 위한 상단 `"바로찍기"` 보조 토글 (OFF 시 첫 탭 미리보기 → 재탭 입력, ON 시 첫 탭 즉시 입력)
  - `.score-stage` 한정 `user-select: none` / `-webkit-touch-callout: none` / `contextmenu` 차단 / 드래그 중 스크롤 방지
  - 줌 버튼 `− / 100% / +` (`75%`, `100%`, `125%`, `150%`), `clientToSvgPointFromElement` 단일 좌표 변환(`getBoundingClientRect()` + `viewBox`)
  - 태블릿 폭에서 상단 1줄 툴바 가로 스크롤(`overflow-x: auto; flex-wrap: nowrap`) 및 터치 타깃 최소 `44px`
- [x] `localStorage` 자동 저장 및 JSON 내보내기/불러오기 (`src/core/storage.ts`, `src/ui/filePopover.ts`)
  - 저장 키: `sheet-sketch-editor:autosave:v2`, 저장 스키마 버전: **`schemaVersion: 2`** (일시적 UI 상태 제외)
  - `400ms` 디바운스 자동 저장 + 상단 저장 상태 배지(`저장됨` / `저장 중…` / `저장 실패`)
  - `QuotaExceededError`/접근 불가 예외 처리, 손상 데이터 로드 시 원본 덮어쓰기 방지·콘솔 경고·화면 알림·빈 악보 폴백
  - `파일 ▾` 팝오버: `새 악보(초기화)`, `JSON 내보내기`(제목 기반 안전 파일명 Blob), `JSON 불러오기`(엄격 검증, 실패 시 기존 상태/Undo 보존)
  - **Undo 정책**: 초기화·불러오기 성공 시 `history.push(...)`로 **단일 Undo 스텝(`Ctrl+Z`)** 복구 지원
- [x] A4 세로 인쇄 CSS 및 시스템 분할 (`src/render/printView.ts`, `src/styles.css`)
  - `@page { size: A4 portrait; margin: 12mm; }`
  - 인쇄 시 툴바·하단 명령 바·팝오버·저장/오류 배지·오버레이·재생 커서·미리보기·인라인 입력 숨김
  - 줌 해제(`transform: none; inline-size: 100%`), SVG `viewBox` 보존 + `width: 100%; height: auto;`
  - `beforeprint` 시 선택 색상 제거 + 4마디 1줄(`print-system`) 단위 `viewBox` 슬라이싱 + `break-inside: avoid; page-break-inside: avoid;`
  - 흑백 인쇄 선명도(텍스트 `#000000`, 흰 배경, 테두리·그림자 제거)
- [x] LLM 어댑터 스텁 및 JSON Patch 검증 파이프라인 (`src/core/llmAdapter.ts`)
  - `LLMPatchAdapter` 인터페이스 + `DisabledLLMPatchAdapter` + `createStubAICommandParser` (외부 요청·API 키 없음)
  - JSON Patch 타입: `operation: 'replace_measures' | 'append_measures' | 'update_meta'`, `meta`, `measures`, `error`
  - 경계 검증기 `validateAndApplyLLMPatch`: `error` 필드 존재·박자 초과·잘못된 음이름·없는 마디 번호 거부(원본/Undo 불변), 남는 박 쉼표 자동 채우기
  - 하단 프롬프트 바 `"로컬"` / `"AI(미연결)"` 모드 토글

#### LLM 어댑터 연결 아키텍처 (Option 1: Netlify Function 프록시 구현 완료)
- 서버 프록시: `netlify/functions/gemini-patch.mts` (`POST /api/gemini-patch`, `netlify.toml`의 `[functions]` 설정)
- SDK/모델: `@google/genai` 공식 SDK (`new GoogleGenAI({})`), 기본 모델 `gemini-3.5-flash-lite` (`GEMINI_MODEL` 환경 변수로 재정의 가능; `503`/`429`/타임아웃 시 `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` 자동 폴백, 전체 예산 25초로 `netlify dev` 30초 한도 내 안전 응답)
- 실행 파일:
  - 경량 로컬 런처: `SheetSketchEditor.exe` (`scripts/SheetSketchLauncher.cs`, Node.js/`netlify-cli` 필요)
  - **배포용 독립 `.exe` (BYOK)**: `electron/` (`main.mjs`, `preload.cjs`, `geminiService.mjs`) + `electron-builder.yml` (`npm run desktop:build`) → `release/SheetSketchEditor-Portable-0.1.0.exe`, `release/SheetSketchEditor-Setup-0.1.0.exe`. API 키는 배포본에 포함되지 않으며, 앱 하단 `키` 버튼에서 사용자가 입력한 키를 Windows DPAPI(`safeStorage`)로 암호화 보관하고 메인 프로세스에서만 복호화해 Gemini API를 직접 호출한다.
- 비밀 키 보호: 클라이언트 번들(`dist/`)에는 API 키를 절대 포함하지 않는다. Netlify AI Gateway(1회 프로덕션 배포 후 자동 주입되는 `GEMINI_API_KEY` + `GOOGLE_GEMINI_BASE_URL`) 또는 사용자가 Netlify 환경 변수(Functions 스코프) / 로컬 `.env`에 설정한 `GEMINI_API_KEY`를 서버 측 `Netlify.env.get()`으로 확인한다.
- 프록시 클라이언트: `src/core/llmAdapter.ts`의 `createProxyLLMAdapter()`가 `VITE_LLM_PROXY_URL`(기본 `/api/gemini-patch`)에 토큰 절약형 악보 요약과 자연어 지시를 전송한다.
- 양방향 스키마 호환: `validateAndApplyLLMPatch()`는 기존 포맷과 Gemini 프롬프트 JSON Patch 포맷(`operation`, `meta.timeSignature: "4/4"`, `measures[].index` 0-based, `chords[].beat` 소수 1-based, `events[].type`, `events[].pitch: "C4" | "F#4" | "Bb3"`, `events[].dotted`, `error: null`)을 모두 검증·변환해 192틱 정수 스키마에 단일 Undo 스텝으로 원자 반영한다.
- 로컬 실행 파일:
  - `start-editor.bat`: Node.js 정적 미리보기 서버(`http://127.0.0.1:4173/`) 자동 실행 및 브라우저 열기 (수동 편집/재생/인쇄 전용)
  - `start-editor-ai.bat`: `netlify dev`(`http://localhost:8888/`) 실행으로 `/api/gemini-patch` 포함 로컬 테스트

---

## 7. 정적 배포 및 보안 원칙
- 일반 편집·재생·저장·인쇄 처리는 모두 클라이언트 브라우저에서만 수행되며, AI 모드(`POST /api/gemini-patch`) 실행 시에만 요약 악보 JSON과 지시문이 서버 프록시를 거쳐 Gemini API로 전송된다.
- 배포 산출물은 `dist/` 정적 파일만 포함하고 `SPEC.md`, `tests/`, `netlify/`, `.env.example`, `.bat` 실행 파일은 공개 산출물 밖에 둔다.
