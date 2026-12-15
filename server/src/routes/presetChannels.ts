import { Router, Response } from 'express';
import { getDb } from '../db';
import { authenticate, requireAdmin, requirePcy, AuthRequest } from '../middleware/authMiddleware';

// Hazır (preset) kanallar. GET herkes (giriş yapmış) → ControlPanel butonlarını besler.
// POST/PUT/DELETE/reorder yalnız admin. Bir preset'in linki değişince, o preset'i
// eklemiş TÜM kullanıcıların `streams` JSON'undaki ilgili yayının url/id'si güncellenir.
const router = Router();

// Frontend HLS id'si ile AYNI olmalı: btoa(url).slice(0,16). btoa Latin-1 üzerinden
// çalışır; URL'ler ASCII olduğundan Buffer('latin1') birebir aynı sonucu verir.
const hlsId = (url: string): string => Buffer.from(url, 'latin1').toString('base64').slice(0, 16);

const YT_RE = /(UC[\w-]{22})/;
// watch?v=, /live/<id>, /embed/<id>, /shorts/<id>, youtu.be/<id> → 11 karakter video id
const VIDEO_ID_RE = /(?:[?&]v=|\/live\/|\/embed\/|\/shorts\/|youtu\.be\/)([\w-]{11})/;
const API_KEY = process.env.YOUTUBE_API_KEY;

const slugify = (name: string): string =>
    name.toLowerCase().trim()
        .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i')
        .replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'kanal';

// btoa() Latin-1 üzerinden çalışır ve >0xFF kod noktasında hata atar; frontend ile
// parite için HLS linkleri ASCII olmalı (aksi halde tarayıcı btoa'sı çöker, backend
// latin1 farklı id üretir). Gerçek m3u8 URL'leri zaten ASCII'dir.
const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);

// --- Video → sahip kanal (UC...) çözümü ---
// Panel kanal-id tabanlı olduğundan (canlı video id'si rotasyonundan etkilenmesin),
// yapıştırılan bir video/canlı linkini sahibi kanala çeviririz. Üç yedekli:
// (1) InnerTube next — quota-free, consent-free, browse ile aynı çalışan JSON API,
// (2) Data API videos — YOUTUBE_API_KEY varsa (1 quota; ekleme anı, nadir),
// (3) oEmbed — keysiz; author_url'de UC geçerse.
async function channelIdViaInnertube(videoId: string): Promise<string | null> {
    try {
        const r = await fetch('https://www.youtube.com/youtubei/v1/next?prettyPrint=false', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20240101.00.00' } }, videoId }),
            signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) return null;
        const text = await r.text();
        // Yanıtta önce birincil video sahibi gelir; ilk UC eşleşmesi kanal sahibidir.
        const m = text.match(/"(?:channelId|browseId)":"(UC[\w-]{22})"/);
        return m ? m[1] : null;
    } catch { return null; }
}

async function channelIdViaApi(videoId: string): Promise<string | null> {
    if (!API_KEY) return null;
    try {
        const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${videoId}&key=${API_KEY}`);
        if (!r.ok) return null;
        const data: any = await r.json();
        const ch = data?.items?.[0]?.snippet?.channelId;
        return typeof ch === 'string' && /^UC[\w-]{22}$/.test(ch) ? ch : null;
    } catch { return null; }
}

async function channelIdViaOembed(videoId: string): Promise<string | null> {
    try {
        const r = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`, {
            signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) return null;
        const data: any = await r.json();
        const m = typeof data?.author_url === 'string' ? data.author_url.match(YT_RE) : null;
        return m ? m[1] : null;
    } catch { return null; }
}

// Yapıştırılan YouTube linkini kanal id'sine (UC...) çevir.
// Kanal linki / .../channel/UC.../live / ham UC id → doğrudan.
// video/watch/live/embed/shorts/youtu.be linki → sahibi kanala çözülür.
async function resolveYtChannelId(link: string): Promise<string | null> {
    const s = String(link).trim();
    const uc = s.match(YT_RE);
    if (uc) return uc[1];
    const vm = s.match(VIDEO_ID_RE);
    const videoId = vm ? vm[1] : (/^[\w-]{11}$/.test(s) ? s : null);
    if (!videoId) return null;
    // Data API kesin sahibi verir (varsa önce o); yoksa keysiz yedekler.
    return (await channelIdViaApi(videoId))
        || (await channelIdViaInnertube(videoId))
        || (await channelIdViaOembed(videoId));
}

// Bir preset'in linki/adı değişince, o preset'i ekli tüm kullanıcıların streams'inde
// eşleşen yayının url/id/(gerekiyorsa)ad'ını güncelle ve slug'ı damgala.
// conn: bir transaction bağlantısı — eşleşen satırlar FOR UPDATE ile kilitlenir, böylece
// kullanıcının kendi POST /streams'i ile araya girip torn-write/lost-update olmaz.
// Dönen: güncellenen kullanıcı sayısı.
async function propagate(
    conn: any,
    opts: {
        slug: string;
        type: 'youtube' | 'hls';
        oldChannelId?: string | null;
        newChannelId?: string | null;
        oldUrl?: string | null;
        newUrl?: string | null;
        oldName: string;
        newName: string;
    }
): Promise<number> {
    // Ön-filtre (TEXT kolonda JSON): eski değeri VEYA slug'ı içeren kullanıcılar.
    // LIKE fazla eşleştirebilir; asıl kontrol aşağıda JS'te yapılır (fazla eşleşme zararsız).
    const oldLike = opts.type === 'youtube' ? `%${opts.oldChannelId}%` : `%${opts.oldUrl}%`;
    const [users]: any = await conn.execute(
        'SELECT id, streams FROM users WHERE streams LIKE ? OR streams LIKE ? FOR UPDATE',
        [oldLike, `%"${opts.slug}"%`]
    );

    let updated = 0;
    for (const u of users) {
        let list: any[];
        try { list = JSON.parse(u.streams || '[]'); } catch { continue; }
        if (!Array.isArray(list) || list.length === 0) continue;

        let changed = false;
        const next = list.map((s: any) => {
            if (!s || typeof s !== 'object') return s;
            // TÜR KAPISI: yalnız aynı türdeki yayını yeniden yaz. Bir slug silinip aynı
            // adla farklı türde yeniden eklenirse, eski (yetim) kayıtları yanlış türe
            // (ör. youtube kaydı m3u8 url'ine) dönüştürmeyi önler.
            if (s.type !== opts.type) return s;
            const matches =
                s.slug === opts.slug ||
                (opts.type === 'youtube' && (
                    s.id === opts.oldChannelId ||
                    (typeof s.url === 'string' && !!opts.oldChannelId && s.url.includes(opts.oldChannelId))
                )) ||
                (opts.type === 'hls' && s.url === opts.oldUrl);
            if (!matches) return s;
            changed = true;
            // Ad: kullanıcı özelleştirmediyse (hâlâ eski preset adıysa) yeni ada güncelle;
            // özelleştirdiyse kullanıcının adını koru.
            const name = s.name === opts.oldName ? opts.newName : s.name;
            if (opts.type === 'youtube') {
                return { ...s, type: 'youtube', slug: opts.slug, name, id: opts.newChannelId, url: `https://www.youtube.com/channel/${opts.newChannelId}/live` };
            }
            // id = slug (benzersiz). btoa(url).slice(0,16) TRT kanallarında çakışıyor
            // (hepsi 'https://tv-t...' → aynı id); slug bunu önler. Frontend ile tutarlı.
            return { ...s, type: 'hls', slug: opts.slug, name, id: opts.slug, url: opts.newUrl };
        });

        if (changed) {
            await conn.execute('UPDATE users SET streams = ? WHERE id = ?', [JSON.stringify(next), u.id]);
            updated++;
        }
    }
    return updated;
}

// --- GET: tüm presetler (herhangi bir giriş yapmış kullanıcı) ---
router.get('/', authenticate, requirePcy, async (_req: AuthRequest, res: Response): Promise<void> => {
    try {
        const db = await getDb();
        const [rows]: any = await db.execute(
            'SELECT slug, name, type, url, channel_id FROM preset_channels ORDER BY sort_order ASC, name ASC'
        );
        const presets = rows.map((r: any) =>
            r.type === 'youtube'
                ? { slug: r.slug, name: r.name, type: 'youtube', channelId: r.channel_id }
                : { slug: r.slug, name: r.name, type: 'hls', url: r.url }
        );
        res.json({ presets });
    } catch (e) {
        console.error('preset-channels GET error:', e);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- POST: yeni preset (admin) ---
router.post('/', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { name, type, link } = req.body || {};
        if (!name || !link || (type !== 'youtube' && type !== 'hls')) {
            res.status(400).json({ error: 'Ad, tür (youtube/hls) ve link gerekli' });
            return;
        }
        let url: string | null = null;
        let channelId: string | null = null;
        if (type === 'youtube') {
            const ch = await resolveYtChannelId(link);
            if (!ch) { res.status(400).json({ error: 'YouTube linki çözümlenemedi. Kanal linki (.../channel/UC...), video veya canlı yayın linki yapıştırabilirsin.' }); return; }
            channelId = ch;
        } else {
            url = String(link).trim();
            if (!/^https?:\/\//i.test(url)) { res.status(400).json({ error: 'Geçerli bir HLS (.m3u8) linki gerekli' }); return; }
            if (!isAscii(url)) { res.status(400).json({ error: 'HLS linki yalnızca ASCII karakter içermeli' }); return; }
        }

        const db = await getDb();
        // Benzersiz slug üret.
        const base = slugify(name);
        let slug = base;
        let i = 2;
        // eslint-disable-next-line no-constant-condition
        while (true) {
            const [ex]: any = await db.execute('SELECT slug FROM preset_channels WHERE slug = ?', [slug]);
            if (ex.length === 0) break;
            slug = `${base}-${i++}`;
        }
        const [mx]: any = await db.execute('SELECT COALESCE(MAX(sort_order), -1) AS mx FROM preset_channels');
        const order = Number(mx[0].mx) + 1;
        await db.execute(
            'INSERT INTO preset_channels (slug, name, type, url, channel_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
            [slug, name, type, url, channelId, order]
        );
        res.status(201).json({ message: 'Hazır kanal eklendi', slug });
    } catch (e) {
        console.error('preset-channels POST error:', e);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- POST /reorder: sıralama (admin). /:slug'dan ÖNCE tanımlanmalı değil (farklı yol), ama netlik için burada. ---
router.post('/reorder', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { order } = req.body || {};
        if (!Array.isArray(order)) { res.status(400).json({ error: 'order (slug dizisi) gerekli' }); return; }
        const db = await getDb();
        for (let i = 0; i < order.length; i++) {
            await db.execute('UPDATE preset_channels SET sort_order = ? WHERE slug = ?', [i, order[i]]);
        }
        res.json({ message: 'Sıralama güncellendi' });
    } catch (e) {
        console.error('preset-channels reorder error:', e);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- PUT /:slug: düzenle + propagate (admin) ---
router.put('/:slug', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const slug = req.params.slug;
        const { name, link } = req.body || {};
        const db = await getDb();
        const [rows]: any = await db.execute(
            'SELECT slug, name, type, url, channel_id FROM preset_channels WHERE slug = ?',
            [slug]
        );
        if (rows.length === 0) { res.status(404).json({ error: 'Hazır kanal bulunamadı' }); return; }
        const cur = rows[0];
        const newName = (name && String(name).trim()) || cur.name;

        let newUrl: string | null = cur.url;
        let newChannelId: string | null = cur.channel_id;

        if (link) {
            if (cur.type === 'youtube') {
                const ch = await resolveYtChannelId(link);
                if (!ch) { res.status(400).json({ error: 'YouTube linki çözümlenemedi. Kanal linki (.../channel/UC...), video veya canlı yayın linki yapıştırabilirsin.' }); return; }
                newChannelId = ch;
            } else {
                newUrl = String(link).trim();
                if (!/^https?:\/\//i.test(newUrl)) { res.status(400).json({ error: 'Geçerli bir HLS (.m3u8) linki gerekli' }); return; }
                if (!isAscii(newUrl)) { res.status(400).json({ error: 'HLS linki yalnızca ASCII karakter içermeli' }); return; }
            }
        }

        const linkChanged = cur.type === 'youtube' ? newChannelId !== cur.channel_id : newUrl !== cur.url;
        const nameChanged = newName !== cur.name;
        let propagated = 0;

        // Değişiklik varsa: kullanıcı satırlarının güncellenmesi + preset satırı TEK
        // transaction'da (atomik) yapılır; ortada hata olursa hepsi geri alınır.
        if (linkChanged || nameChanged) {
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                propagated = await propagate(conn, {
                    slug,
                    type: cur.type,
                    oldChannelId: cur.channel_id,
                    newChannelId,
                    oldUrl: cur.url,
                    newUrl,
                    oldName: cur.name,
                    newName,
                });
                await conn.execute(
                    'UPDATE preset_channels SET name = ?, url = ?, channel_id = ? WHERE slug = ?',
                    [newName, newUrl, newChannelId, slug]
                );
                await conn.commit();
            } catch (e) {
                await conn.rollback();
                throw e;
            } finally {
                conn.release();
            }
        }

        res.json({
            message: !(linkChanged || nameChanged)
                ? 'Değişiklik algılanmadı — çözülen link/isim öncekiyle aynı (ör. kanalın kendi canlı videosunu yapıştırmak boş işlemdir)'
                : propagated > 0 ? `Güncellendi — ${propagated} kullanıcının listesi de yenilendi` : 'Güncellendi',
            propagated,
        });
    } catch (e) {
        console.error('preset-channels PUT error:', e);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- DELETE /:slug: preset'i kaldır (kullanıcıların ekli yayınlarına DOKUNMAZ) ---
router.delete('/:slug', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const db = await getDb();
        const [r]: any = await db.execute('DELETE FROM preset_channels WHERE slug = ?', [req.params.slug]);
        if (r.affectedRows === 0) { res.status(404).json({ error: 'Hazır kanal bulunamadı' }); return; }
        res.json({ message: 'Hazır kanal silindi (kullanıcıların ekli yayınları korundu)' });
    } catch (e) {
        console.error('preset-channels DELETE error:', e);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

export default router;
