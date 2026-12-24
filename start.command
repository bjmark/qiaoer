#!/bin/zsh
# 双击我：如果巧儿已经开着，就把页面打开；没有的话，开门并打开浏览器。
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-4317}"

if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "巧儿已经开着，帮你把页面打开。"
  open "http://127.0.0.1:${PORT}" 2>/dev/null || true
  exit 0
fi

( sleep 1; open "http://127.0.0.1:${PORT}" 2>/dev/null || true ) &
exec node server.js
