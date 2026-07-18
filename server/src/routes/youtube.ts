import { Router, Request, Response } from 'express';

const router = Router();

// Resolves a YouTube channel's CURRENT live video id so the app can embed live
// streams by a stable channel id instead of a volatile video id.
//
// Primary source: the official YouTube Data API (needs YOUTUBE_API_KEY). This is
// IP-independent and reliable — scraping /channel/<id>/live from a datacenter IP
// returns YouTube's bot/recommendation page (wrong videos), so the API is used
// when a key is present.
//
// TWO limits to respect:
//  - Daily QUOTA: 100 units/search, 10k/day → long success cache keeps us safe.
//  - Short-term RATE limit (HTTP 429): too many *concurrent* calls (e.g. all
//    channels resolving at once after a restart) trip it. So we cap concurrency,
//    back off + retry on 429, negatively-cache failures, and de-dupe per channel.
const API_KEY = process.env.YOUTUBE_API_KEY;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;  // 6 saat: başarılı id (quota koru)
const NEG_TTL_MS = 30 * 1000;             // 30 sn: başarısızlık (retry API'yi bombalamasın)
const MAX_CONCURRENT = 2;                 // aynı anda en fazla 2 API çağrısı (429 önler)

const cache = new Map<string, { videoId: string | null; at: number }>();
const inFlight = new Map<string, Promise<string | null>>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Basit eşzamanlılık kapısı: aynı anda MAX_CONCURRENT çağrı; gerisi sıraya girer.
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

// Fallback for local dev (no API key): scrape the /live page. Unreliable from
// datacenter IPs, so only used when no key is configured.
const resolveViaScrape = async (channel: string): Promise<string | null> => {
    const upstream = await fetch(`https://www.youtube.com/channel/${channel}/live`, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'tr,en;q=0.9',
            'Cookie': 'SOCS=CAISNQgDEitib3R0b21fY29uc2VudF9wYWdlEgJlbiADGgYIgL2ymgY; CONSENT=YES+',
        },
    });
    const html = await upstream.text();
    const match =
        html.match(/rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/) ||
        html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
    return match ? match[1] : null;
};

// One resolve per channel at a time; concurrent callers share the promise, and
// the actual API call goes through the concurrency gate.
const resolveDeduped = (channel: string): Promise<string | null> => {
    const existing = inFlight.get(channel);
    if (existing) return existing;
    const p = (async () => {
        await acquire();
        try {
            let videoId = await resolveViaApi(channel);
            if (!videoId && !API_KEY) videoId = await resolveViaScrape(channel);
            return videoId;
        } finally {
            release();
        }
    })();
    inFlight.set(channel, p);
    p.finally(() => inFlight.delete(channel));
    return p;
};

router.get('/', async (req: Request, res: Response): Promise<void> => {
    const channel = req.query.channel;

    if (typeof channel !== 'string' || !/^UC[\w-]{22}$/.test(channel)) {
        res.status(400).json({ error: 'Geçerli bir channel id gerekli' });
        return;
    }

    // Cache (success = long TTL, failure = short negative TTL).
    const cached = cache.get(channel);
    if (cached && Date.now() - cached.at < (cached.videoId ? CACHE_TTL_MS : NEG_TTL_MS)) {
        if (cached.videoId) {
            res.set('Access-Control-Allow-Origin', '*');
            res.json({ videoId: cached.videoId });
        } else {
            res.status(404).json({ error: 'Canlı yayın bulunamadı' });
        }
        return;
    }

    try {
        const videoId = await resolveDeduped(channel);
        cache.set(channel, { videoId: videoId || null, at: Date.now() });

        if (!videoId) {
            res.status(404).json({ error: 'Canlı yayın bulunamadı' });
            return;
        }

        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cache-Control', 'no-store');
        res.json({ videoId });
    } catch (error) {
        console.error('YouTube resolve error:', error);
        res.status(502).json({ error: 'Canlı yayın çözümlenemedi' });
    }
});

export default router;
