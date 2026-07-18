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
// Long cache to stay well within the free API quota (search costs 100 units of
// the 10k/day free tier). A 24/7 channel's live id is stable for hours.
const API_KEY = process.env.YOUTUBE_API_KEY;
const CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const cache = new Map<string, { videoId: string; at: number }>();

const resolveViaApi = async (channel: string): Promise<string | null> => {
    if (!API_KEY) return null;
    const url =
        'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live' +
        `&channelId=${channel}&key=${API_KEY}`;
    const r = await fetch(url);
    if (!r.ok) {
        console.error('YouTube API error:', r.status, await r.text().catch(() => ''));
        return null;
    }
    const data: any = await r.json();
    return data?.items?.[0]?.id?.videoId || null;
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

router.get('/', async (req: Request, res: Response): Promise<void> => {
    const channel = req.query.channel;

    if (typeof channel !== 'string' || !/^UC[\w-]{22}$/.test(channel)) {
        res.status(400).json({ error: 'Geçerli bir channel id gerekli' });
        return;
    }

    const cached = cache.get(channel);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
        res.set('Access-Control-Allow-Origin', '*');
        res.json({ videoId: cached.videoId });
        return;
    }

    try {
        // Prefer the API; only fall back to scraping if no key is configured.
        let videoId = await resolveViaApi(channel);
        if (!videoId && !API_KEY) {
            videoId = await resolveViaScrape(channel);
        }

        if (!videoId) {
            res.status(404).json({ error: 'Canlı yayın bulunamadı' });
            return;
        }

        cache.set(channel, { videoId, at: Date.now() });

        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cache-Control', 'no-store');
        res.json({ videoId });
    } catch (error) {
        console.error('YouTube resolve error:', error);
        res.status(502).json({ error: 'Canlı yayın çözümlenemedi' });
    }
});

export default router;
