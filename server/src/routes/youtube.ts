import { Router, Request, Response } from 'express';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { getDb } from '../db';

const execFileAsync = promisify(execFile);

const router = Router();

// Resolves a YouTube channel's CURRENT live video id so the app can embed live
// streams by a stable channel id instead of a volatile video id.
//
// Primary source: the official YouTube Data API (needs YOUTUBE_API_KEY). This is
// IP-independent and reliable — scraping /channel/<id>/live from a datacenter IP
// returns YouTube's bot/recommendation page (wrong videos), so the API is used
// when a key is present.
//
// TWO API limits to respect:
//  - Daily QUOTA: 100 units/search, 10k/day → long cache keeps us safe.
//  - Short-term RATE limit (HTTP 429): too many *concurrent* calls trip it.
// Defenses: long in-memory cache + PERSISTENT DB cache (survives restarts so a
// restart doesn't re-resolve every channel), negative cache, per-channel dedupe,
// a concurrency gate, and 429 backoff-retry.
const API_KEY = process.env.YOUTUBE_API_KEY;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;  // 6 saat: başarılı id (quota koru)
const NEG_TTL_MS = 30 * 1000;             // 30 sn: başarısızlık (retry API'yi bombalamasın)
const MAX_CONCURRENT = 1;                 // tam sıralı çözümleme (agresif 429'a karşı)
const API_MIN_INTERVAL = 700;             // art arda API çağrıları arası min. gecikme (ms)
const RESOLVE_MIN_INTERVAL = 1500;        // art arda çözümleme (scrape dahil) arası min. gecikme

let lastApiCall = 0;
let lastResolve = 0;

const cache = new Map<string, { videoId: string | null; at: number }>();
const inFlight = new Map<string, Promise<string | null>>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- Kalıcı (DB) cache: restart'ta çözülen id'ler korunur ---
// TTL kontrolsüz ham okuma (hem taze cache hem "bayat fallback" için).
const loadFromDbRaw = async (channel: string): Promise<{ videoId: string; at: number } | null> => {
    try {
        const db = await getDb();
        const [rows]: any = await db.execute(
            'SELECT video_id, updated_at FROM youtube_cache WHERE channel = ?',
            [channel]
        );
        if (rows.length === 0) return null;
        return { videoId: rows[0].video_id, at: Number(rows[0].updated_at) };
    } catch (e) {
        console.error('youtube_cache read error:', e);
        return null;
    }
};

// TTL içindeyse döndürür (taze kalıcı cache).
const loadFromDb = async (channel: string): Promise<{ videoId: string; at: number } | null> => {
    const raw = await loadFromDbRaw(channel);
    if (!raw) return null;
    return Date.now() - raw.at > CACHE_TTL_MS ? null : raw;
};

const saveToDb = async (channel: string, videoId: string): Promise<void> => {
    try {
        const db = await getDb();
        await db.execute(
            'INSERT INTO youtube_cache (channel, video_id, updated_at) VALUES (?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE video_id = VALUES(video_id), updated_at = VALUES(updated_at)',
            [channel, videoId, Date.now()]
        );
    } catch (e) {
        console.error('youtube_cache write error:', e);
    }
};

// --- Eşzamanlılık kapısı: aynı anda MAX_CONCURRENT çağrı; gerisi sıraya girer ---
let active = 0;
const waiters: Array<() => void> = [];
const acquire = (): Promise<void> =>
    new Promise((res) => {
        if (active < MAX_CONCURRENT) { active++; res(); }
        else waiters.push(res);
    });
const release = () => {
    const next = waiters.shift();
    if (next) next();   // slot devredildi (active sabit)
    else active--;      // boşaldı
};

const resolveViaApi = async (channel: string): Promise<string | null> => {
    if (!API_KEY) return null;

    // Art arda çağrılar arası minimum aralık: agresif rate-limit'i (429) önler.
    const gap = lastApiCall + API_MIN_INTERVAL - Date.now();
    if (gap > 0) await sleep(gap);
    lastApiCall = Date.now();

    const url =
        'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live' +
        `&channelId=${channel}&key=${API_KEY}`;

    // 429 / kısa vadeli rate limit → artan bekleme ile 3 kez dene.
    for (let attempt = 0; attempt < 3; attempt++) {
        const r = await fetch(url);
        if (r.ok) {
            const data: any = await r.json();
            return data?.items?.[0]?.id?.videoId || null;
        }
        const body = await r.text().catch(() => '');
        const rateLimited = r.status === 429 || (r.status === 403 && /rateLimit/i.test(body));
        if (rateLimited && attempt < 2) {
            await sleep(800 * (attempt + 1)); // 0.8s, 1.6s
            continue;
        }
        const quota = r.status === 403 && /quotaExceeded/i.test(body);
        console.error(
            `YouTube API error: ${r.status}` +
            (quota ? ' — QUOTA EXCEEDED (günlük 10k birim limiti; Pasifik gece yarısı sıfırlanır)'
                   : rateLimited ? ' — RATE LIMIT (kısa vadeli; eşzamanlı istek fazlalığı)'
                   : ''),
            body.slice(0, 150)
        );
        return null;
    }
    return null;
};

// /channel/<id>/live sayfasının canonical linkinden canlı video id'sini çıkarır.
// QUOTA KULLANMAZ. Node'un fetch'i (undici) bu sunucu IP'sinde YouTube tarafından
// bot algılanıp consent sayfası alıyordu; gerçek `curl` ise normal sayfayı alıyor
// (aynı IP'de curl ile test edildi → çalışıyor). Bu yüzden curl'ü çağırıyoruz.
// channel zaten ^UC[\w-]{22}$ ile doğrulanmış; execFile (shell yok) → injection yok.
// Yalnızca canonical'a bakar — kanal canlı değilse null döner.
const resolveViaScrape = async (channel: string): Promise<string | null> => {
    try {
        const { stdout } = await execFileAsync(
            'curl',
            [
                '-sL', '--max-time', '15',
                '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                // AB/GDPR IP'lerinde YouTube consent sayfası zorluyor. "accept" durumundaki
                // SOCS çerezi + bpctr parametresi consent redirect'ini aşar (kullanıcının AB
                // sunucusunda test edildi → A Haber canlı id döndü).
                '-H', 'Cookie: SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg; CONSENT=YES+',
                `https://www.youtube.com/channel/${channel}/live?bpctr=9999999999&has_verified=1`,
            ],
            {
                maxBuffer: 12 * 1024 * 1024,
                encoding: 'utf8',
                timeout: 18000,
                // KRİTİK: Node process.env'ini curl'e GEÇİRME. Backend env'inde curl'ü
                // YouTube consent sayfasına sokan bir ayar var (muhtemelen proxy);
                // aynı curl komutu shell'den (temiz env) çalışıyor. Sadece PATH ver →
                // curl doğrudan/temiz bağlanır, tıpkı shell'deki gibi.
                env: { PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' },
            }
        );
        const m = stdout.match(/rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/);
        if (m) {
            console.log(`YouTube scrape OK: ${channel} -> ${m[1]}`);
            return m[1];
        }
        // Teşhis: YouTube'un ne döndürdüğünü ayırt et (consent/bot mu, boş mu).
        const consent = /consent|sorry\/index|before you continue|CONSENT/i.test(stdout);
        console.warn(`YouTube scrape başarısız: ${channel} — ${stdout.length}b consent=${consent}`);
        return null;
    } catch (e: any) {
        console.warn(`YouTube scrape hata: ${channel} — ${e?.message || e}`);
        return null;
    }
};

// One resolve per channel at a time; concurrent callers share the promise, and
// the actual API call goes through the concurrency gate.
const resolveDeduped = (channel: string): Promise<string | null> => {
    const existing = inFlight.get(channel);
    if (existing) return existing;
    const p = (async () => {
        await acquire();
        try {
            // Art arda çözümlemeler arası gecikme: YouTube kısa sürede aynı IP'den
            // gelen istek patlamasına consent/bot sayfası veriyor (tek isteğe normal).
            const gap = lastResolve + RESOLVE_MIN_INTERVAL - Date.now();
            if (gap > 0) await sleep(gap);
            lastResolve = Date.now();

            // Önce QUOTA-FREE scrape (datacenter'da da canonical doğru id veriyor);
            // olmazsa (bot/consent sayfası vb.) güvenilir API'ye düş.
            let videoId = await resolveViaScrape(channel);
            if (!videoId) videoId = await resolveViaApi(channel);
            return videoId;
        } finally {
            release();
        }
    })();
    inFlight.set(channel, p);
    p.finally(() => inFlight.delete(channel));
    return p;
};

const sendOk = (res: Response, videoId: string) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'no-store');
    res.json({ videoId });
};

router.get('/', async (req: Request, res: Response): Promise<void> => {
    const channel = req.query.channel;

    if (typeof channel !== 'string' || !/^UC[\w-]{22}$/.test(channel)) {
        res.status(400).json({ error: 'Geçerli bir channel id gerekli' });
        return;
    }

    // 1) In-memory cache (success = long TTL, failure = short negative TTL).
    const cached = cache.get(channel);
    if (cached && Date.now() - cached.at < (cached.videoId ? CACHE_TTL_MS : NEG_TTL_MS)) {
        if (cached.videoId) sendOk(res, cached.videoId);
        else res.status(404).json({ error: 'Canlı yayın bulunamadı' });
        return;
    }

    // 2) Persistent DB cache — restart sonrası API'ye hiç gitmeden döner.
    const fromDb = await loadFromDb(channel);
    if (fromDb) {
        cache.set(channel, { videoId: fromDb.videoId, at: fromDb.at });
        sendOk(res, fromDb.videoId);
        return;
    }

    // 3) Live resolve (API), then persist.
    try {
        const videoId = await resolveDeduped(channel);
        if (videoId) {
            cache.set(channel, { videoId, at: Date.now() });
            saveToDb(channel, videoId); // fire-and-forget kalıcılaştırma
            sendOk(res, videoId);
            return;
        }

        // 4) API çözemedi (429/quota/boş) → DB'de bayat da olsa son bilinen id
        //    varsa onu kullan. 7/24 kanallarda id uzun süre sabit olduğundan,
        //    quota tükense bile yayın açık kalır ("hiç yok"tan iyi).
        const stale = await loadFromDbRaw(channel);
        if (stale) {
            cache.set(channel, { videoId: stale.videoId, at: Date.now() });
            console.warn(`YouTube ${channel}: canlı çözüm başarısız, bayat cache kullanılıyor (${stale.videoId})`);
            sendOk(res, stale.videoId);
            return;
        }

        // 5) Hiç veri yok.
        cache.set(channel, { videoId: null, at: Date.now() });
        res.status(404).json({ error: 'Canlı yayın bulunamadı' });
    } catch (error) {
        console.error('YouTube resolve error:', error);
        const stale = await loadFromDbRaw(channel);
        if (stale) { sendOk(res, stale.videoId); return; }
        res.status(502).json({ error: 'Canlı yayın çözümlenemedi' });
    }
});

export default router;
