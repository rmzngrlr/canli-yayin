# Faz 5d — Canlı Yayın merkezî p_cy kapısı (DEPLOY)

Kod **hazır ve flag-korumalı**. `CY_IZIN_ZORUNLU` **kapalıyken (varsayılan) CY davranışı
BİREBİR** (kimliği doğrulanan herkes erişir — sıfır değişiklik). Bu bayrak **gerçek Canlı
Yayın kapısıdır**: açıkken `p_cy=1` (veya admin) olmayan kullanıcı CY verisine erişemez —
portal kartı gizli olsa bile **doğrudan URL/API da bloklanır**.

> ÖN KOŞUL: Faz 5a uygulanmış (cctv_db.users'ta `p_cy` kolonu var) — ✅ yapıldı. CY zaten
> `cctv_db`'yi kullanıyor; DB migrasyonu YOK, sadece backend okur + db.ts kolonu idempotent garanti eder.

## Ne değişti (kod)
- **`server/src/config.ts`**: `CY_IZIN_ZORUNLU` bayrağı (env).
- **`server/src/db.ts`**: boot'ta `p_cy`/`approved`/`locked` kolonlarını idempotent ekler (ER_DUP_FIELDNAME yutulur).
- **`server/src/middleware/authMiddleware.ts`**: `requirePcy` middleware'i (requireAdmin deseni) —
  merkezi `p_cy`'yi CANLI okur. Bayrak kapalıyken **no-op**. Açıkken: admin → geç; kilitli → 403
  `locked`; onaysız → 403 `pending`; `p_cy=0` → 403 `pcy` (hepsi `loggedIn:true` — 401 değil, login döngüsü yok).
- **`server/src/routes/auth.ts`**: `/streams` GET+POST'a `requirePcy`; `/me` artık `canliErisim`+`erisimRed` döner
  (bayrak kapalıyken `canliErisim` daima true).
- **`server/src/routes/presetChannels.ts`**: GET `/`'a `requirePcy`.
- **Frontend `AuthContext.tsx`**: `/me`'den `canliErisim`/`erisimRed` okunur (SSO + Bearer yolları).
- **Frontend `ProtectedRoute.tsx`**: `canliErisim=false` → uygulama yerine **"erişim yok" ekranı**
  (p_cy/kilit/onay sebebine göre; markasız; "Panele dön" butonu).

## ⚠️ KRİTİK: Bayrağı açmadan ÖNCE izinleri ver
Bayrak açıldığı anda **`p_cy=0` olan HER kullanıcı CY'den kilitlenir**. Migrasyonla gelen gerçek
CY kullanıcıları (burakyilmaz, mkrky, ovencomer, ynsemr, aczdd) şu an `p_cy=0`. **ÖNCE** `panel.rgmedya.tr/admin`'den
bunların **Canlı Yayın** toggle'ını aç (→ `p_cy=1`), **SONRA** bayrağı aç. (rgurler admin → zaten muaf.)

Hızlı kontrol (sunucuda):
```bash
docker exec xserver sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -D cctv_db -e "SELECT username,is_admin,p_cy FROM users ORDER BY username;"'
```

## .env (canli-yayin) — ASLA commit edilmez
```
CY_IZIN_ZORUNLU=1
```
(Mevcut `DB_*`, `JWT_SECRET`, `SSO_SECRET`, `SSO_KABUL` satırlarına dokunma.)
> ⚠️ `docker-compose.yml` backend `environment:` listesi env'leri AÇIK aktarır (env_file değil).
> `CY_IZIN_ZORUNLU=${CY_IZIN_ZORUNLU:-0}` satırı eklendi; bu olmadan `.env`'deki değer container'a
> GEÇMEZ (bayrak hep kapalı sanılır). `git pull` ile bu düzeltme gelir.

## Deploy + geri alma
```bash
cd ~/canli-yayin && git pull && docker compose up -d --build
```
- Doğrula: `p_cy=1` kullanıcı/admin → CY normal açılır. `p_cy=0` kullanıcı → "Canlı Yayın erişiminiz
  yok" ekranı; `/api/auth/streams` doğrudan çağrısı → **403** (`pcy:false`).
- **Geri alma:** `.env`'de `CY_IZIN_ZORUNLU=0` + rebuild → anında eski davranış (herkes erişir). Yıkıcı adım yok.

## Canlı iptal (kullanıcı CY'deyken toggle kapanırsa)
- **Backend** her `/streams` + preset isteğinde `p_cy`'yi anlık okur → toggle kapanınca sonraki istek **403**.
- **Frontend** `AuthContext` açıkken (`CY_IZIN_ZORUNLU=1`) ~3 sn'de bir `/me` yoklar (+ mount'ta hemen,
  + sekme odağa/görünür gelince anında); `canliErisim` `false` olunca refresh'siz **kilit ekranına**
  geçer. Admin tekrar açarsa (p_cy=1) erişim **kendiliğinden** döner
  (sayfa yenileme gerekmez). Bayrak kapalıyken yoklama HİÇ çalışmaz (sıfır ek trafik). Aynısı hesap
  kilit/onay durumu değişince de geçerli.
- Not: Yoklama, panel SSO ile giren tüm kullanıcılarda devreye girer (açılışta `/me`→`izinZorunlu`).
  Gizli `/login` (Bearer) yedeğiyle girenlerde yoklama bir sonraki sayfa yüklemesinde başlar; o arada
  backend 403 kapısı yine korur.

## Notlar
- `p_cy` paneldeki **Canlı Yayın** toggle'ından CANLI okunur (30 günlük token'da bile anında etkili).
- `/api/stream-proxy`, `/api/segment-proxy`, `/api/youtube-live` zaten auth'suz yardımcı uçlar (kullanıcı
  verisi taşımaz) — kapı asıl `/streams` + `/me` + frontend ekranıyla sağlanır.
- Bu, portal kartı gizlemenin (panel) arkasındaki **gerçek sunucu-taraflı kapıyı** tamamlar: artık
  SSO çerezi olsa da `p_cy` olmadan CY kullanılamaz.

## Sonra
- **D/E:** CY + GörüntüX ayar dişlileri → `panel/ayarlar`.
