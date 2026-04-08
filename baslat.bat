@echo off
cd /d "%~dp0"

if not exist "node_modules" (
    echo Frontend node_modules eksik. Kurulum yapiliyor...
    call npm install
)

if not exist "server\node_modules" (
    echo Backend (server) node_modules eksik. Kurulum yapiliyor...
    call npm install --prefix server
)

echo Backend baslatiliyor...
start /B "" npm run start --prefix server

echo Frontend baslatiliyor...
npm run dev -- --open
