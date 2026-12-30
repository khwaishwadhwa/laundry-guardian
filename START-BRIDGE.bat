@echo off
rem Double-click this on the laptop that has the Arduino. It connects the Arduino to the ONLINE website.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b)
if not exist node_modules call npm install --no-audit --no-fund
if not exist .env copy .env.example .env >nul
node bridge.js
pause
