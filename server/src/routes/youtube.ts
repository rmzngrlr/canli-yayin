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
// was being bot-detected on this VPS).
// FALLBACK: the official Data API (quota) → then the persistent DB cache.
//
// İKİ KANAL TÜRÜ:
//  - 7/24 kanallar (varsayılan): canlı bulunamazsa "home'daki ilk video"ya düşer
//    (eski davranış; geçici Canlı-sekmesi hatalarına karşı emniyet ağı).
//  - live_only kanallar (ör. Anadolu Ajansı): çoğu zaman YAYINDA DEĞİL. Bunlarda
//    o yedeğe düşmek, biten/eski bir videoyu canlıymış gibi göstermek demektir →
//    bu kanallarda yedek ATLANIR ve açıkça "kapalı" (live:false) döndürülür.
const API_KEY = process.env.YOUTUBE_API_KEY;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;  // 6 saat: başarılı id (7/24 kanallar)
const NEG_TTL_MS = 5 * 60 * 1000;         // 5 dk: başarısızlık (tekrar-tekrar denemeyi keser)
// live_only kanallar olaya dayalıdır: yayın başlayınca hızlı yakalanmalı, biten
// yayın uzun süre servis edilmemeli. Bu yüzden çok daha kısa ömürler:
const LIVE_ONLY_TTL_MS = 2 * 60 * 1000;   // başarı: biten yayın en fazla ~2 dk yaşar
const LIVE_ONLY_OFF_TTL_MS = 90 * 1000;   // kapalı: yayına girişi ~90 sn içinde yakala
const MAX_CONCURRENT = 3;                 // InnerTube quota-free ve hafif; yine de nazik kal
const API_MIN_INTERVAL = 700;             // Data API fallback çağrıları arası min. gecikme
// force=1: panel açıkken periyodik tazeleme önbelleği aşar → canlı-id rotasyonu 6 saat
// beklemeden yakalanır. Yine de kanal başına bir TABANA kadar: çok kullanıcı aynı anda
// yoklasa bile (inFlight dedup + bu taban) kanal başına en fazla ~3 dk'da bir gerçek çözüm.
const FORCE_FLOOR_MS = 3 * 60 * 1000;

type ResolveResult = { videoId: string | null; offline: boolean };

const cache = new Map<string, { videoId: string | null; at: number }>();
const inFlight = new Map<string, Promise<ResolveResult>>();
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

// live_only kanal kapandığında kaydı sil: yoksa "bayat cache" yolu biten yayının
// id'sini ileride diriltir ve kanal bir daha asla "kapalı" diyemez.
const deleteFromDb = async (channel: string): Promise<void> => {
    try {
        const db = await getDb();
        await db.execute('DELETE FROM youtube_cache WHERE channel = ?', [channel]);
    } catch (e) {
        console.error('youtube_cache delete error:', e);
    }
};

// --- live_only bayrağı: SUNUCUDA okunur (istemciden GELMEZ) ---
// Böylece kullanıcı kanalı nasıl eklediyse eklesin (hazır kanal düğmesi, elle
// link) bayrak geçerli olur; admin Ayarlar'dan değiştirince anında etkir; ve
// istemciden sahte bayrak gönderilemez. 60 sn memo sıcak yolu yormaz.
const liveOnlyMemo = new Map<string, { v: boolean; at: number }>();
const isLiveOnly = async (channel: string): Promise<boolean> => {
    const m = liveOnlyMemo.get(channel);
    if (m && Date.now() - m.at < 60_000) return m.v;
    try {
        const db = await getDb();
        const [rows]: any = await db.execute(
            'SELECT live_only FROM preset_channels WHERE channel_id = ? LIMIT 1',
            [channel]
        );
        const v = rows.length > 0 && Number(rows[0].live_only) === 1;
        liveOnlyMemo.set(channel, { v, at: Date.now() });
        return v;
    } catch {
        return false; // DB sorunu → bugünkü davranış (asla yanlışlıkla "kapalı" deme)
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

// SİNYAL 1 — izleyici sayacı: {videoId: izleyici}. Konuma dayalı (sayaçtan geriye
// doğru en yakın videoId), bu yüzden tek başına kırılgan.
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

// SİNYAL 2 — CANLI rozeti: rozet kendi video id'sini taşır (yapısal bağ, konum
// tahmini yok, dile bağlı değil).
const liveBadgeIds = (text: string): Set<string> => {
    const out = new Set<string>();
    const re = /"badgeStyle":"THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE"[\s\S]{0,400}?"animationActivationTargetId":"([\w-]{11})"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) out.add(m[1]);
    return out;
};

// İki sinyalin BİRLEŞİMİ. YouTube düzen A/B testlerinde bazen biri kayboluyor;
// ikisi birden kaybolmadan yanlışlıkla "kapalı" demeyiz. Rozetten gelen ama
// sayacı olmayan id 0 izleyici sayılır (tek aday ise yine de seçilebilsin).
const liveCandidates = (text: string): Map<string, number> => {
    const map = liveViewerMap(text);
    for (const id of liveBadgeIds(text)) if (!map.has(id)) map.set(id, 0);
    return map;
};

// KESİN doğrulama — /youtubei/v1/next yanıtında videoViewCountRenderer içindeki
// "isLive":true yalnız GERÇEK canlıda bulunur (VOD'da bu anahtar hiç yok). Bu uç
// nokta bu sunucuda zaten üretimde kullanılıyor (presetChannels kanal çözümü),
// yani erişilebilir olduğu kanıtlı. Sadece live_only kanallarda, cache-miss
// başına 1 ek quota-free istek. null = belirsiz (kararı çağırana bırak).
const confirmIsLive = async (videoId: string): Promise<boolean | null> => {
    try {
        const r = await fetch('https://www.youtube.com/youtubei/v1/next?prettyPrint=false', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ context: IT_CTX_EN, videoId }),
            signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) return null;
        const text = await r.text();
        return /"videoViewCountRenderer":\{[\s\S]{0,300}?"isLive":true/.test(text);
    } catch {
        return null;
    }
};

// Kanalın canlı video id'sini çöz. Çoğu kanal canlıyı home'un en başına koyar; ama
// tv100/Haber Global gibi bazıları koymaz → o zaman "ilk videoId" canlı OLMAYAN bir
// videoya düşer. Çözüm: home'daki ilk video gerçekten canlıysa onu kullan (çalışan
// kanallarda hiçbir değişiklik yok); değilse "Canlı" sekmesindeki en çok izlenen
// gerçek canlı yayını seç. Tümü InnerTube (quota-free).
const resolveViaInnertube = async (channel: string, liveOnly: boolean): Promise<ResolveResult> => {
    try {
        const [home, liveTab] = await Promise.all([
            browseText(channel, IT_CTX),
            browseText(channel, IT_CTX_EN, LIVE_TAB_PARAMS),
        ]);
        const liveMap = liveTab ? liveCandidates(liveTab) : new Map<string, number>();
        const homeFirst = home ? (home.match(/"videoId":"([a-zA-Z0-9_-]{11})"/)?.[1] || null) : null;

        // 1) Home ilk videosu gerçekten canlıysa onu kullan.
        if (homeFirst && liveMap.has(homeFirst)) {
            console.log(`YouTube innertube home-live OK: ${channel} -> ${homeFirst}`);
            return { videoId: homeFirst, offline: false };
        }
        // 2) Değilse: Canlı sekmesinde en çok izlenen gerçek canlıyı seç.
        if (liveMap.size) {
            let best: string | null = null, bestN = -1;
            for (const [id, n] of liveMap) if (n > bestN) { bestN = n; best = id; }
            console.log(`YouTube innertube live-tab OK: ${channel} -> ${best} (${bestN} izleyici)`);
            return { videoId: best, offline: false };
        }
        // 3a) live_only kanal: "home'daki ilk videoya düş" YEDEĞİ YOK — açıkça kapalı.
        //     KRİTİK KORUMA: kapalı diyebilmek için Canlı-sekmesi isteğinin BAŞARILI
        //     olması şart. İstek hata verdiyse (liveTab === null) bunu "kapalı" saymak,
        //     YouTube'daki anlık bir kesintide canlı kanalı kapalı göstermek olurdu.
        if (liveOnly) {
            if (liveTab !== null) {
                console.log(`YouTube ${channel}: live_only — şu an canlı yayın yok (kapalı)`);
                return { videoId: null, offline: true };
            }
            console.warn(`YouTube ${channel}: live_only ama Canlı sekmesi alınamadı → "kapalı" DENMEDİ`);
            return { videoId: null, offline: false };
        }
        // 3b) Normal (7/24) kanal: eski davranış yedeği.
        if (homeFirst) {
            console.log(`YouTube innertube home-fallback: ${channel} -> ${homeFirst}`);
            return { videoId: homeFirst, offline: false };
        }
        console.warn(`YouTube innertube: ${channel} canlı bulunamadı (home boyut=${home?.length ?? 0})`);
        return { videoId: null, offline: false };
    } catch (e: any) {
        console.warn(`YouTube innertube hata: ${channel} — ${e?.message || e}`);
        return { videoId: null, offline: false }; // hata ASLA "kapalı" demek değildir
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
const resolveDeduped = (channel: string, liveOnly: boolean): Promise<ResolveResult> => {
    const existing = inFlight.get(channel);
    if (existing) return existing;
    const p = (async (): Promise<ResolveResult> => {
        await acquire();
        try {
            const it = await resolveViaInnertube(channel, liveOnly);  // birincil: quota-free
            if (it.offline) return it;               // kapalı → Data API'ye gitme (quota harcamaz)
            if (it.videoId && liveOnly) {
                // live_only'de adayı kesinleştir: "canlı sanılan" bir VOD'u elemek için.
                const ok = await confirmIsLive(it.videoId);
                if (ok === false) {
                    console.log(`YouTube ${channel}: aday ${it.videoId} canlı değil (isLive yok) → kapalı`);
                    return { videoId: null, offline: true };
                }
            }
            if (it.videoId) return it;
            const viaApi = await resolveViaApi(channel);               // yedek: quota
            return { videoId: viaApi, offline: false };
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
    res.json({ videoId, live: true });
};

// live_only kanal şu an yayında değil. Bu bir HATA DEĞİL, başarılı ve kesin bir
// cevap → 200 + live:false. (İstemci non-ok'u "geçici hata, tekrar dene" sayar;
// bu ise "şu an kapalı, yavaş yoklamaya geç" demek.)
const sendOffline = (res: Response) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'no-store');
    res.json({ videoId: null, live: false });
};

router.get('/', async (req: Request, res: Response): Promise<void> => {
    const channel = req.query.channel;
    if (typeof channel !== 'string' || !/^UC[\w-]{22}$/.test(channel)) {
        res.status(400).json({ error: 'Geçerli bir channel id gerekli' });
        return;
    }

    const liveOnly = await isLiveOnly(channel);
    let okTtl = liveOnly ? LIVE_ONLY_TTL_MS : CACHE_TTL_MS;
    let offTtl = liveOnly ? LIVE_ONLY_OFF_TTL_MS : NEG_TTL_MS;
    // Panelin periyodik tazelemesi ?force=1 gönderir: 6 saatlik başarı önbelleğini
    // TABANA (FORCE_FLOOR) kadar kısaltır → 15 dk / 5 dk yoklamalar gerçekten yeniden
    // çözer; ardışık hızlı çağrılar yine önbellekten döner (yük sınırlı). live_only
    // ömürleri zaten tabandan kısa olduğundan etkilenmez.
    if (req.query.force === '1') {
        okTtl = Math.min(okTtl, FORCE_FLOOR_MS);
        offTtl = Math.min(offTtl, FORCE_FLOOR_MS);
    }

    // 1) In-memory cache
    const cached = cache.get(channel);
    if (cached && Date.now() - cached.at < (cached.videoId ? okTtl : offTtl)) {
        if (cached.videoId) sendOk(res, cached.videoId);
        else if (liveOnly) sendOffline(res);
        else res.status(404).json({ error: 'Canlı yayın bulunamadı' });
        return;
    }

    // 2) Kalıcı DB cache — tazelik ölçüsü kanal türüne göre (live_only'de 2 dk,
    //    yoksa 6 saat). Aksi halde biten bir yayının id'si saatlerce servis edilir.
    const fromDb = await loadFromDbRaw(channel);
    if (fromDb && Date.now() - fromDb.at < okTtl) {
        cache.set(channel, { videoId: fromDb.videoId, at: fromDb.at });
        sendOk(res, fromDb.videoId);
        return;
    }

    // 3) Canlı çöz → kalıcılaştır
    try {
        const { videoId, offline } = await resolveDeduped(channel, liveOnly);
        if (videoId) {
            cache.set(channel, { videoId, at: Date.now() });
            saveToDb(channel, videoId);
            sendOk(res, videoId);
            return;
        }
        if (offline) {
            // Kesin kapalı: bayat id'ye ASLA düşme (biten yayını diriltirdi) ve
            // DB kaydını sil ki ileride de dirilmesin.
            cache.set(channel, { videoId: null, at: Date.now() });
            deleteFromDb(channel);
            sendOffline(res);
            return;
        }
        // 4) Belirsiz (çözüm başarısız): live_only'de "kapalı" DEME — bu bir hatadır,
        //    istemci tekrar denesin. Negatif cache'lemiyoruz ki hızla toparlasın.
        if (liveOnly) {
            console.warn(`YouTube ${channel}: live_only çözüm belirsiz → hata döndürüldü (kapalı denmedi)`);
            res.status(503).json({ error: 'Canlı durum belirlenemedi' });
            return;
        }
        // 7/24 kanal: bayat da olsa son bilinen id (eski davranış).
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
        if (!liveOnly) {
            const stale = await loadFromDbRaw(channel);
            if (stale) { sendOk(res, stale.videoId); return; }
        }
        res.status(502).json({ error: 'Canlı yayın çözümlenemedi' });
    }
});

export default router;
