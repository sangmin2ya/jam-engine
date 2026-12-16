@echo off
chcp 65001 >nul
title JAM ENGINE
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 가 설치되어 있지 않습니다.
  echo LTS 버전을 설치한 뒤 이 파일을 다시 실행하세요. 설치 페이지를 엽니다...
  start "" https://nodejs.org/
  pause
  exit /b 1
)

node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>20||(a===20&&b>=19)?0:1)"
if errorlevel 1 (
  for /f %%v in ('node -v') do echo 현재 Node.js %%v 는 너무 오래됐습니다. 20.19 이상이 필요합니다.
  start "" https://nodejs.org/
  pause
  exit /b 1
)

node scripts\launcher.mjs %*
if errorlevel 1 pause
