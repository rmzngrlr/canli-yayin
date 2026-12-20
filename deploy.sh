#!/usr/bin/env bash
# deploy.sh - Canli Yayin guncelle (cold-start fix).  KULLANIM:  git pull && ./deploy.sh
#
# Neden/fix: goruntux/panel ile AYNI kok neden. cloudflared origin'i cctv_frontend:80 (nginx).
# `docker compose up -d --build` frontend'i YENIDEN YARATINCA canliyayin_tunnel origin'i kaybediyor
# (Docker embedded DNS "lookup cctv_frontend ... server misbehaving" + "connect: connection refused")
# -> ~25s 502. Fix: cctv_frontend GERCEKTEN yeniden yaratildiysa nginx hazir olunca cloudflared'i
# yeniden baslat -> taze DNS + temiz baglanti -> aninda baglanir. Degismedi ise DOKUNMAZ.
# Not: yalniz backend degisirse frontend recreate OLMAZ -> cloudflared origin'i (frontend) etkilenmez,
#      dokunulmaz (backend boot'u sirasinda /api icin kisa gecis nginx tarafinda kendi kendine duzelir).
# Compose/app degismez; gate YOK; geri-alinabilir. Ilgili: [[gx-coldstart-cloudflared-dns]]
set -u
cd "$(dirname "$0")"

OLD=$(docker inspect -f '{{.Id}}' cctv_frontend 2>/dev/null || echo yok)
echo "[deploy] CY build + up..."
docker compose up -d --build
NEW=$(docker inspect -f '{{.Id}}' cctv_frontend 2>/dev/null || echo yok)

if [ "$OLD" = "$NEW" ]; then
  echo "[deploy] cctv_frontend degismedi -> cloudflared yenilemeye gerek yok. Bitti."
  exit 0
fi

echo "[deploy] nginx (frontend) hazir bekleniyor (tunelsiz)..."
ok=0
for i in $(seq 1 60); do
  if docker exec cctv_frontend wget -q -O /dev/null http://127.0.0.1/ 2>/dev/null; then
    echo "[deploy] frontend hazir (${i}. kontrol)."; ok=1; break
  fi
  sleep 0.5
done
[ "$ok" = 1 ] || echo "[deploy][uyari] frontend ~30s'de dogrulanmadi; yine de cloudflared yenileniyor."

echo "[deploy] cloudflared taze baglaniyor..."
docker compose restart cloudflared
echo "[deploy] bitti. canliyayin.rgmedya.tr birkac saniye icinde acilir."
