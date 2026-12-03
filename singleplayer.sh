#!/bin/sh
# Start a local single-player world, then open http://localhost:8080/rs2.cgi
cd "$(dirname "$0")"
[ -f .env ] || cp .env.singleplayer .env
npm i
npm run quickstart
