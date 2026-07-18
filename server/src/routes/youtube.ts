import { Router, Request, Response } from 'express';

const router = Router();

// Short-lived cache so repeated views / refreshes don't re-scrape YouTube for
// every channel (avoids rate limiting). A live id rarely changes within minutes.
const CACHE_TTL_MS = 4 * 60 * 1000;
const cache = new Map<string, { videoId: string; at: number }>();

// Resolves a YouTube channel's CURRENT live video id by scraping its /live page
// server-side. Lets the app embed live streams by stable channel id instead of a
// volatile video id (which changes every time the channel restarts a broadcast).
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
        const upstream = await fetch(`https://www.youtube.com/channel/${channel}/live`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept-Language': 'tr,en;q=0.9',
                // Skip YouTube's cookie-consent interstitial. Without this, some
                // server IPs get the consent page, whose HTML carries unrelated
                // promo videoIds — which is how wrong channels ended up embedded.
                'Cookie': 'SOCS=CAISNQgDEitib3R0b21fY29uc2VudF9wYWdlEgJlbiADGgYIgL2ymgY; CONSENT=YES+',
            },
        });

        const html = await upstream.text();
        // Prefer the canonical (main) video id over the first "videoId" in the
        // page, which on a channel/consent page can be a recommendation.
        const match =
            html.match(/rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/) ||
            html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);

        if (!match) {
            res.status(404).json({ error: 'Canlı yayın bulunamadı' });
            return;
        }

        cache.set(channel, { videoId: match[1], at: Date.now() });

        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cache-Control', 'no-store');
        res.json({ videoId: match[1] });
    } catch (error) {
        console.error('YouTube resolve error:', error);
        res.status(502).json({ error: 'Canlı yayın çözümlenemedi' });
    }
});

export default router;
