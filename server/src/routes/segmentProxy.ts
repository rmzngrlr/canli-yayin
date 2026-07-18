import { Router, Request, Response } from 'express';

const router = Router();

// DEDICATED, isolated proxy for NTV's video segments (.ts). NTV's segment host
// (dogus-live.daioncdn.net on TR networks) sends no CORS headers, so the browser
// can't fetch segments directly. This endpoint is SEPARATE from /api/stream-proxy
// on purpose: the playlist proxy that other channels (Habertürk) rely on stays
// completely untouched. Only NTV's player routes segments here.
//
// Binary-safe (arrayBuffer, not text) so MPEG-TS bytes pass through intact.
const ALLOWED_HOST_SUFFIXES = ['.daioncdn.net'];

const isAllowed = (target: URL): boolean => {
    if (target.protocol !== 'https:') return false;
    return ALLOWED_HOST_SUFFIXES.some((suffix) => target.hostname.endsWith(suffix));
};

router.get('/', async (req: Request, res: Response): Promise<void> => {
    const raw = req.query.url;

    if (typeof raw !== 'string' || !raw) {
        res.status(400).json({ error: 'url parametresi gerekli' });
        return;
    }

    let target: URL;
    try {
        target = new URL(raw);
    } catch {
        res.status(400).json({ error: 'Geçersiz url' });
        return;
    }

    if (!isAllowed(target)) {
        res.status(403).json({ error: 'Bu adres proxy edilemez' });
        return;
    }

    try {
        // dogus.daioncdn.net intermittently drops concurrent requests from one
        // IP (fetch throws), which is exactly why NTV alone was flaky. Retry a
        // few times with a short backoff so transient failures recover.
        let upstream;
        let lastErr;
        for (let attempt = 0; attempt < 4; attempt++) {
            try {
                upstream = await fetch(target.toString(), {
                    headers: {
                        'User-Agent': 'Mozilla/5.0',
                        'Referer': `${target.origin}/`,
                    },
                });
                break;
            } catch (err) {
                lastErr = err;
                if (attempt < 3) await new Promise((r) => setTimeout(r, 200));
            }
        }
        if (!upstream) throw lastErr;

        const body = Buffer.from(await upstream.arrayBuffer());

        res.status(upstream.status);
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Content-Type', upstream.headers.get('content-type') || 'video/mp2t');
        res.set('Cache-Control', 'no-store');
        res.send(body);
    } catch (error) {
        console.error('Segment proxy error:', error);
        res.status(502).json({ error: 'Segment kaynağına ulaşılamadı' });
    }
});

export default router;
