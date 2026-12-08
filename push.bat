@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"

if not exist ".git" (
    echo [!] Git 저장소가 아닙니다. git init을 진행합니다...
    git init
    git branch -M main
    set /p REPO_URL="GitHub 저장소 URL 입력 (예: https://github.com/아이디/저장소.git): "
    if "%REPO_URL%"=="" (
        echo [X] URL이 비어있어 취소합니다.
        pause
        exit /b 1
    )
    git remote add origin "%REPO_URL%"
)

if not exist ".gitignore" (
    (
        echo node_modules/
        echo .env
        echo .env.*
    ) > .gitignore
    echo [+] .gitignore 생성 완료
)

set /p COMMIT_MSG="커밋 메시지 입력 (엔터 시 기본값 'update bot'): "
if "%COMMIT_MSG%"=="" set "COMMIT_MSG=update bot"

echo.
echo [+] 변경사항 스테이징 중...
git add .

echo [+] 커밋 중: %COMMIT_MSG%
git commit -m "%COMMIT_MSG%"

echo [+] 원격 저장소(main)로 푸시 중...
git push -u origin main

if %errorlevel% neq 0 (
    echo.
    echo [X] 푸시 실패. 원격 변경사항이 있으면 pull 후 다시 시도하거나 인증 상태를 확인하세요.
    pause
    exit /b 1
)

echo.
echo [V] GitHub 업로드 완료!
pause