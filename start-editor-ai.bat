@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo [오선악보 스케치 에디터 + Gemini AI 프록시] 로컬 실행을 준비합니다...

where node >nul 2>&1
if errorlevel 1 (
  echo [오류] Node.js가 설치되어 있지 않습니다. https://nodejs.org 에서 설치 후 다시 실행하세요.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [안내] 의존성 패키지를 설치합니다...
  call npm.cmd install
  if errorlevel 1 (
    echo [오류] npm install 실패
    pause
    exit /b 1
  )
)

where netlify >nul 2>&1
if errorlevel 1 (
  echo [오류] netlify CLI가 설치되어 있지 않습니다.
  echo 아래 명령으로 한 번 설치한 뒤 다시 실행하세요:
  echo   npm install -g netlify-cli
  echo.
  echo AI 없이 바로 악보 에디터를 실행하려면 start-editor.bat 를 더블클릭하세요.
  pause
  exit /b 1
)

if not exist ".env" (
  echo [안내] .env 파일이 없습니다.
  echo   - 본인 Google AI Studio 키 사용 시: .env.example 을 .env 로 복사하고 GEMINI_API_KEY 를 입력하세요.
  echo   - Netlify AI Gateway 사용 시: 먼저 사이트를 1회 프로덕션 배포(netlify deploy --prod)하세요.
  echo.
)

echo [안내] 브라우저에서 http://localhost:8888/ 를 엽니다.
echo [안내] 이 창을 닫으면 로컬 서버가 종료됩니다.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://localhost:8888/'"
call netlify dev

echo.
echo 서버가 종료되었습니다.
pause
