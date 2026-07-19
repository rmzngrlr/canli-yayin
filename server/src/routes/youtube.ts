import { Router, Request, Response } from 'express';
import { getDb } from '../db';

const router = Router();

// Resolves a YouTube channel's CURRENT live video id so the app can embed live
// streams by a stable channel id instead of a volatile video id.
//
// PRIMARY: YouTube's internal InnerTube API (POST /youtubei/v1/browse). It is a
// JSON API, so — unlike the /live HTML page — it is NOT blocked by the cookie
// CONSENT wall that YouTube serves to EU/datacenter IPs, needs no API key,
// costs NO quota, and works over plain Node fetch (no curl/child_process, which
// was being bot-detected on this VPS). A live channel puts its live stream first
// on its channel home, so the FIRST videoId in the browse response is the live
// video (verified live via the player API for 7/24 news channels).
// FALLBACK: the official Data API (quota) → then the persistent DB cache.
const API_KEY = process.env.YOUTUBE_API_KEY;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;  // 6 saat: başarılı id
const NEG_TTL_MS = 5 * 60 * 1000;         // 5 dk: başarısızlık (offline kanalda tekrar-tekrar denemeyi keser)
const MAX_CONCURRENT = 3;                 // InnerTube quota-free ve hafif; yine de nazik kal
const API_MIN_INTERVAL = 700;             // Data API fallback çağrıları arası min. gecikme

const cache = new Map<string, { videoId: string | null; at: number }>();
const inFlight = new Map<string, Promise<string | null>>();
let lastApiCall = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- Kalıcı (DB) cache: restart'ta çözülen id'ler korunur ---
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

// --- Eşzamanlılık kapısı ---
let active = 0;
const waiters: Array<() => void> = [];
const acquire = (): Promise<void> =>
    new Promise((res) => {
        if (active < MAX_CONCURRENT) { active++; res(); }
        else waiters.push(res);
    });
const release = () => {
    const next = waiters.shift();
    if (next) next();
    else active--;
};

// --- Birincil: InnerTube (quota-free, consent-free, Node fetch) ---
const IT_CTX = { client: { clientName: 'WEB', clientVersion: '2.20240101.00.00' } };
// hl:en → izleyici rozetini "watching" (İngilizce) tutar; TR IP'de "izleyici" gelirse de tararız.
const IT_CTX_EN = { client: { clientName: 'WEB', clientVersion: '2.20240101.00.00', hl: 'en', gl: 'US' } };
// Kanalın "Canlı" (streams) sekmesi params'ı.
const LIVE_TAB_PARAMS = 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D';

const browseText = async (channel: string, ctx: any, params?: string): Promise<string | null> => {
    const body: any = { context: ctx, browseId: channel };
    if (params) body.params = params;
    const r = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) { console.warn(`YouTube innertube HTTP ${r.status}: ${channel}`); return null; }
    return r.text();
};

const parseCount = (s: string): number => {
    const m = s.match(/([\d.,]+)\s*([KMB]?)/i);
    if (!m) return 0;
    const mult: any = { K: 1e3, M: 1e6, B: 1e9 };
    return parseFloat(m[1].replace(/,/g, '')) * (mult[m[2].toUpperCase()] || 1);
};

// Live-tab yanıtından {videoId: izleyici} — yalnız GERÇEKTEN canlı olanlar
// (izleyici sayacı = "N watching"/"N izleyici" bilgisi olan videolar).
const liveViewerMap = (text: string): Map<string, number> => {
    const ids: Array<{ id: string; pos: number }> = [];
    const idRe = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
    let m: RegExpExecArray | null;
    while ((m = idRe.exec(text))) ids.push({ id: m[1], pos: m.index });
    const map = new Map<string, number>();
    const wRe = /"content":"([\d.,]+[KMB]?)\s*(?:watching|izleyici)"/gi;
    let w: RegExpExecArray | null;
    while ((w = wRe.exec(text))) {
        let vid: string | null = null;
        for (const it of ids) { if (it.pos < w.index) vid = it.id; else break; }
        if (vid && !map.has(vid)) map.set(vid, parseCount(w[1]));
    }
    return map;
};

// Kanalın canlı video id'sini çöz. Çoğu kanal canlıyı home'un en başına koyar; ama
// tv100/Haber Global gibi bazıları koymaz → o zaman "ilk videoId" canlı OLMAYAN bir
// videoya düşer. Çözüm: home'daki ilk video gerçekten canlıysa onu kullan (çalışan
// kanallarda hiçbir değişiklik yok); değilse "Canlı" sekmesindeki en çok izlenen
// gerçek canlı yayını seç. Tümü InnerTube (quota-free), 8 kanalda doğrulandı.
const resolveViaInnertube = async (channel: string): Promise<string | null> => {
    try {
        const [home, liveTab] = await Promise.all([
            browseText(channel, IT_CTX),
            browseText(channel, IT_CTX_EN, LIVE_TAB_PARAMS),
        ]);
        const liveMap = liveTab ? liveViewerMap(liveTab) : new Map<string, number>();
        const homeFirst = home ? (home.match(/"videoId":"([a-zA-Z0-9_-]{11})"/)?.[1] || null) : null;

        // 1) Home ilk videosu gerçekten canlıysa onu kullan.
        if (homeFirst && liveMap.has(homeFirst)) {
            console.log(`YouTube innertube home-live OK: ${channel} -> ${homeFirst}`);
            return homeFirst;
        }
        // 2) Değilse: Canlı sekmesinde en çok izlenen gerçek canlıyı seç.
        if (liveMap.size) {
            let best: string | null = null, bestN = -1;
            for (const [id, n] of liveMap) if (n > bestN) { bestN = n; best = id; }
            console.log(`YouTube innertube live-tab OK: ${channel} -> ${best} (${bestN} izleyici)`);
            return best;
        }
        // 3) Canlı sekmesi boş → home ilk videosu (eski davranış yedeği).
        if (homeFirst) {
            console.log(`YouTube innertube home-fallback: ${channel} -> ${homeFirst}`);
            return homeFirst;
        }
        console.warn(`YouTube innertube: ${channel} canlı bulunamadı (home boyut=${home?.length ?? 0})`);
        return null;
    } catch (e: any) {
        console.warn(`YouTube innertube hata: ${channel} — ${e?.message || e}`);
        return null;
    }
};

// --- Fallback: resmi Data API (quota harcar) ---
const resolveViaApi = async (channel: string): Promise<string | null> => {
    if (!API_KEY) return null;
    const gap = lastApiCall + API_MIN_INTERVAL - Date.now();
    if (gap > 0) await sleep(gap);
    lastApiCall = Date.now();

    const url =
        'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live' +
        `&channelId=${channel}&key=${API_KEY}`;
    for (let attempt = 0; attempt < 3; attempt++) {
        const r = await fetch(url);
        if (r.ok) {
            const data: any = await r.json();
            return data?.items?.[0]?.id?.videoId || null;
        }
        const body = await r.text().catch(() => '');
        const rateLimited = r.status === 429 || (r.status === 403 && /rateLimit/i.test(body));
        if (rateLimited && attempt < 2) { await sleep(800 * (attempt + 1)); continue; }
        const quota = r.status === 403 && /quotaExceeded/i.test(body);
        console.error(`YouTube API error: ${r.status}${quota ? ' — QUOTA EXCEEDED' : rateLimited ? ' — RATE LIMIT' : ''}`, body.slice(0, 120));
        return null;
    }
    return null;
};

// Kanal başına tek çözüm; eşzamanlı çağrılar promise'i paylaşır.
const resolveDeduped = (channel: string): Promise<string | null> => {
    const existing = inFlight.get(channel);
    if (existing) return existing;
    const p = (async () => {
        await acquire();
        try {
            let videoId = await resolveViaInnertube(channel);  // birincil: quota-free
            if (!videoId) videoId = await resolveViaApi(channel); // yedek: quota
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

    // 1) In-memory cache
    const cached = cache.get(channel);
    if (cached && Date.now() - cached.at < (cached.videoId ? CACHE_TTL_MS : NEG_TTL_MS)) {
        if (cached.videoId) sendOk(res, cached.videoId);
        else res.status(404).json({ error: 'Canlı yayın bulunamadı' });
        return;
    }

    // 2) Kalıcı DB cache
    const fromDb = await loadFromDb(channel);
    if (fromDb) {
        cache.set(channel, { videoId: fromDb.videoId, at: fromDb.at });
        sendOk(res, fromDb.videoId);
        return;
    }

    // 3) Canlı çöz → kalıcılaştır
    try {
        const videoId = await resolveDeduped(channel);
        if (videoId) {
            cache.set(channel, { videoId, at: Date.now() });
            saveToDb(channel, videoId);
            sendOk(res, videoId);
            return;
        }
        // 4) Çözülemedi → bayat da olsa son bilinen id
        const stale = await loadFromDbRaw(channel);
        if (stale) {
            cache.set(channel, { videoId: stale.videoId, at: Date.now() });
            console.warn(`YouTube ${channel}: canlı çözüm başarısız, bayat cache (${stale.videoId})`);
            sendOk(res, stale.videoId);
            return;
        }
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
