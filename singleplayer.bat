@echo off
rem Start a local single-player world, then open http://localhost:8080/rs2.cgi
cd /d "%~dp0"
if not exist .env copy .env.singleplayer .env
call npm i
call npm run quickstart
