import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { JWT_SECRET, SSO_SECRET, SSO_COOKIE, SSO_KABUL, CY_IZIN_ZORUNLU } from '../config';
import { getDb } from '../db';

export interface AuthRequest extends Request {
    user?: { username: string; id: number };
}

// [SSO] Cookie başlığından tek bir çerez değerini okur (cookie-parser bağımlılığı eklemeden).
function _cerezOku(header: string | undefined, ad: string): string | null {
    if (!header) return null;
    for (const parca of header.split(';')) {
        const i = parca.indexOf('=');
        if (i < 0) continue;
        if (parca.slice(0, i).trim() === ad) {
            try { return decodeURIComponent(parca.slice(i + 1).trim()); }
            catch { return parca.slice(i + 1).trim(); }
        }
    }
    return null;
}

// [SSO] Panel'in sso_session JWT çerezini (paylaşılan SSO_SECRET imzası) doğrula -> 'sub' (kullanıcı adı) ->
// yerel Canlı Yayın kullanıcısını döndür; YOKSA otomatik oluştur (rgurler -> admin). Parola rastgele
// (SSO ile girildiği için yerel parola hiç kullanılmaz). Yalnız SSO_KABUL + secret varken çalışır.
async function _ssoKullanici(req: AuthRequest): Promise<{ username: string; id: number } | null> {
    if (!SSO_KABUL || !SSO_SECRET) return null;
    const raw = _cerezOku(req.headers.cookie, SSO_COOKIE);
    if (!raw) return null;
    let sub: string;
    try {
        const claims = jwt.verify(raw, SSO_SECRET, { algorithms: ['HS256'] }) as { sub?: string };
        if (!claims.sub) return null;
        sub = String(claims.sub);
    } catch {
        return null;   // imza/süre geçersiz -> kabul etme
    }
    const db = await getDb();
    const [rows]: any = await db.execute('SELECT id FROM users WHERE username = ?', [sub]);
    if (rows.length > 0) return { username: sub, id: rows[0].id };
    // Panel'de onaylanmış kullanıcı Canlı Yayın'a İLK geliş -> yerel profil otomatik oluştur.
    // Parola, giriş formunda ASLA kullanılmayan tek-kullanımlık rastgele bir değerin bcrypt hash'i
    // (kullanıcı yalnız SSO çerezi ile girer). Yüksek entropi -> parola formundan girilemez.
    const randomSecret = 'sso!' + Date.now() + ':' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    const randomHash = await bcrypt.hash(randomSecret, 10);
    const isAdmin = sub === 'rgurler' ? 1 : 0;
    try {
        await db.execute(
            "INSERT INTO users (username, password_hash, security_question, security_answer_hash, streams, is_admin) VALUES (?, ?, '', '', '[]', ?)",
            [sub, randomHash, isAdmin]
        );
    } catch { /* yarış: başka istek oluşturduysa yut, aşağıda tekrar oku */ }
    const [again]: any = await db.execute('SELECT id FROM users WHERE username = ?', [sub]);
    if (again.length > 0) return { username: sub, id: again[0].id };
    return null;
}

export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (authHeader) {
        // Mevcut Bearer yolu — BİREBİR korunur.
        const token = authHeader.split(' ')[1];
        if (!token) {
            res.status(401).json({ error: 'Token eksik' });
            return;
        }
        try {
            const decoded = jwt.verify(token, JWT_SECRET) as { username: string; id: number };
            req.user = decoded;
            next();
        } catch (error) {
            res.status(403).json({ error: 'Geçersiz veya süresi dolmuş token' });
        }
        return;
    }

    // [SSO] Authorization header YOKSA panel'in sso_session çerezini DENE (yalnız SSO_KABUL=1; varsayılan KAPALI).
    try {
        const ssoUser = await _ssoKullanici(req);
        if (ssoUser) {
            req.user = ssoUser;
            next();
            return;
        }
    } catch (e) {
        console.error('SSO auth error:', e);
    }
    res.status(401).json({ error: 'Authorization header eksik' });
};

// authenticate'ten SONRA çalışır. Rolü JWT'ye gömmek yerine her istekte DB'den
// okur — 30 günlük token'da yetki değişimi anında etkili olur.
export const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const username = req.user?.username;
    if (!username) {
        res.status(401).json({ error: 'Kimlik doğrulaması gerekli' });
        return;
    }
    try {
        const db = await getDb();
        const [rows]: any = await db.execute('SELECT is_admin FROM users WHERE username = ?', [username]);
        if (rows.length === 0 || !rows[0].is_admin) {
            res.status(403).json({ error: 'Bu işlem için yönetici yetkisi gerekli' });
            return;
        }
        next();
    } catch (error) {
        console.error('requireAdmin error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
};

// [FAZ 5d] Canlı Yayın erişim kapısı: merkezi p_cy iznini (panel admin toggle'ı) CANLI okur
// (requireAdmin deseni — 30 günlük token'da izin değişimi anında etkili). authenticate'ten SONRA
// çalışır. BAYRAK KAPALIYKEN no-op -> BİREBİR mevcut davranış (sıfır regresyon). Açıkken: admin ->
// geç; kilitli -> 403 locked; onaysız -> 403 pending; p_cy=0 -> 403 pcy. Frontend bu bayrakları
// "erişim yok" ekranıyla karşılar (401 DEĞİL -> login döngüsü olmaz).
export const requirePcy = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!CY_IZIN_ZORUNLU) { next(); return; }
    const username = req.user?.username;
    if (!username) {
        res.status(401).json({ error: 'Kimlik doğrulaması gerekli' });
        return;
    }
    try {
        const db = await getDb();
        const [rows]: any = await db.execute(
            'SELECT is_admin, p_cy, approved, locked FROM users WHERE username = ?', [username]);
        if (rows.length === 0) {
            res.status(403).json({ error: 'Kullanıcı bulunamadı', pcy: false, loggedIn: true });
            return;
        }
        const u = rows[0];
        if (u.is_admin) { next(); return; }                               // admin daima erişir
        if (u.locked) {
            res.status(403).json({ error: 'Hesabınız kilitli.', locked: true, loggedIn: true });
            return;
        }
        if (!(u.approved === null || u.approved)) {
            res.status(403).json({ error: 'Hesabınız onay bekliyor.', pending: true, loggedIn: true });
            return;
        }
        if (!u.p_cy) {
            res.status(403).json({ error: 'Canlı Yayın erişiminiz yok.', pcy: false, loggedIn: true });
            return;
        }
        next();
    } catch (error) {
        console.error('requirePcy error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
};
