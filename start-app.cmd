@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 시간외 근무 및 명령부 로컬 서버를 시작합니다 (http://localhost:8080)...
start "" http://localhost:8080
node server.js
pause
