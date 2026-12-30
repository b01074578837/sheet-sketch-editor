@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo [오선악보 스케치 에디터] 로컬 실행을 준비합니다...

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

if not exist "dist\index.html" (
  echo [안내] 프로덕션 정적 번들을 빌드합니다...
  call npm.cmd run build
  if errorlevel 1 (
    echo [오류] npm run build 실패
    pause
    exit /b 1
  )
)

echo [안내] 브라우저에서 http://127.0.0.1:4173/ 를 엽니다.
echo [안내] 이 창을 닫으면 로컬 서버가 종료됩니다.
echo [참고] Gemini AI 모드(/api/gemini-patch)까지 로컬 테스트하려면 start-editor-ai.bat 를 실행하세요.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:4173/'"
call npm.cmd run preview -- --host 127.0.0.1 --port 4173 --strictPort

echo.
echo 서버가 종료되었습니다.
pause
