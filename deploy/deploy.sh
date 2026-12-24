#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

APP=qiaoer
PORT="${PORT:-8010}"
PREFIX="${PREFIX:-qiaoer}"
REMOTE="${REMOTE:-yijv-server}"
TARGET="/var/www/$APP"
DOMAIN="${DOMAIN:-wenqing.online}"
SITE_URL="https://$DOMAIN/$PREFIX/"

echo "==> Check subpath-safe frontend"
grep -q 'href="\./style.css"' public/index.html
grep -q 'api('\''api/state'\'')' public/app.js
grep -q '"start_url": "\./"' public/manifest.webmanifest
if grep -Eq '(href|src)="/' public/index.html; then
  echo "ERROR: index.html still has an absolute asset URL; refusing to deploy under /$PREFIX/" >&2
  exit 1
fi

echo "==> Prepare $REMOTE:$TARGET (keep existing .data)"
ssh "$REMOTE" "sudo -n install -d -m 755 -o ubuntu -g ubuntu '$TARGET' && sudo -n install -d -m 700 -o ubuntu -g ubuntu '$TARGET/.data'"

echo "==> Sync files"
rsync -az --delete \
  --exclude .git \
  --exclude node_modules \
  --exclude screenshots \
  --exclude .data \
  --exclude .DS_Store \
  --exclude .work \
  --exclude .npm-cache \
  --exclude .npm-logs \
  --exclude .npmrc \
  ./ "$REMOTE:$TARGET/"
ssh "$REMOTE" "chmod -R u+rwX,go+rX '$TARGET' && chmod 700 '$TARGET/.data' && find '$TARGET/.data' -type f -exec chmod 600 {} +"

echo "==> Ensure DeepSeek API key env"
ssh "$REMOTE" 'bash -s' <<'REMOTE_ENV'
set -euo pipefail
if ! sudo -n test -s /etc/qiaoer/qiaoer.env; then
  KEY=$(sudo -n awk -F= '/^DEEPSEEK_API_KEY=/{print $2}' /var/www/word_explorer/.env | tr -d '"\r')
  if [ -z "$KEY" ]; then echo 'ERROR: no DeepSeek key found in word_explorer/.env' >&2; exit 1; fi
  sudo -n install -d -m 700 /etc/qiaoer
  printf 'DEEPSEEK_API_KEY=%s\n' "$KEY" | sudo -n tee /etc/qiaoer/qiaoer.env >/dev/null
  sudo -n chmod 600 /etc/qiaoer/qiaoer.env
  echo 'qiaoer.env created (600)'
else
  echo 'qiaoer.env already exists; left untouched'
fi
REMOTE_ENV

echo "==> Install systemd unit"
sed "s/__PORT__/$PORT/g" deploy/qiaoer.service | ssh "$REMOTE" "sudo -n tee /etc/systemd/system/$APP.service >/dev/null"
ssh "$REMOTE" "sudo -n systemctl daemon-reload && sudo -n systemctl enable $APP >/dev/null && sudo -n systemctl restart $APP"

echo "==> Install nginx snippet and include"
sed "s/__PORT__/$PORT/g" deploy/qiaoer.nginx.conf | ssh "$REMOTE" "sudo -n tee /etc/nginx/snippets/$APP.conf >/dev/null"
ssh "$REMOTE" 'sudo -n python3 -' <<'REMOTE_NGINX'
from datetime import datetime
from pathlib import Path

site = Path('/etc/nginx/sites-enabled/wenqing_www')
text = site.read_text()
include_line = '  include /etc/nginx/snippets/qiaoer.conf;'
if include_line in text:
    print('nginx include already present')
else:
    marker = '  location = /junqi {'
    if marker not in text:
        raise SystemExit('cannot find the junqi location; refusing to guess where to insert the qiaoer include')
    backup = Path('/etc/nginx/backups') / ('wenqing_www.bak-qiaoer-' + datetime.now().strftime('%Y%m%d-%H%M%S'))
    backup.parent.mkdir(exist_ok=True)
    backup.write_text(text)
    site.write_text(text.replace(marker, include_line + '\n\n' + marker, 1))
    print(f'nginx include inserted; backup: {backup}')
REMOTE_NGINX

ssh "$REMOTE" "sudo -n nginx -t && sudo -n systemctl reload nginx"

echo "==> Health check"
for _ in $(seq 1 30); do
  body=$(curl -fsS --max-time 5 "https://$DOMAIN/$PREFIX/api/health" 2>/dev/null || true)
  if [ -n "$body" ] && printf '%s' "$body" | grep -q '"aiConfigured":true'; then
    echo "$body"
    if curl -fsS --max-time 5 "$SITE_URL" | grep -q '巧儿'; then
      echo "Deployed: $SITE_URL"
      exit 0
    fi
  fi
  sleep 1
done

echo "Health check failed; recent logs:" >&2
ssh "$REMOTE" "sudo -n journalctl -u $APP -n 50 --no-pager" >&2 || true
exit 1
