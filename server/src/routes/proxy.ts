import { Router, Request, Response } from 'express';

const router = Router();

// Reliable same-origin proxy for TV stream playlists (.m3u8) that do NOT send
// CORS headers (e.g. Haberturk / ciner.daioncdn.net, CNN Türk / live.duhnet.tv).
// Segment (.ts) hosts send their own CORS headers, so they are loaded directly
// by the player and never pass through here. The allowlist keeps this from
// becoming an open proxy (SSRF).
const ALLOWED_HOST_SUFFIXES = ['.daioncdn.net', '.duhnet.tv'];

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
        const upstream = await fetch(target.toString(), {
            headers: {
                'User-Agent': 'Mozilla/5.0',
                'Referer': `${target.origin}/`,
            },
        });

        // Keep binary intact (.ts segments) — do not decode as text.
        const body = Buffer.from(await upstream.arrayBuffer());

        res.status(upstream.status);
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Content-Type', upstream.headers.get('content-type') || 'application/vnd.apple.mpegurl');
        res.set('Cache-Control', 'no-store');
        res.send(body);
    } catch (error) {
        console.error('Stream proxy error:', error);
        res.status(502).json({ error: 'Yayın kaynağına ulaşılamadı' });
    }
});

export default router;
