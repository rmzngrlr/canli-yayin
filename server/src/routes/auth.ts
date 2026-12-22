import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { getDb } from '../db';
import { authenticate, requireAdmin, requirePcy, AuthRequest } from '../middleware/authMiddleware';
import { CY_IZIN_ZORUNLU, SSO_COOKIE, SSO_DOMAIN } from '../config';

const router = Router();

// Herkese açık kayıt kaldırıldı — yeni kullanıcılar yalnızca admin tarafından
// eklenir (aşağıdaki admin-only POST /users).

// [TEK GIRIS] Yerel giris + sifre kurtarma EMEKLI: tek kimlik = panel.rgmedya.tr (SSO sso_session cerezi).
// Yedek birakilmadi (kullanici karari). Hepsi 410 Gone dondurur. (/me + /streams + hesap uclari KALIR.)
const PANEL_GIRIS = 'https://panel.rgmedya.tr/login';

router.post('/login', (_req: Request, res: Response): void => {
    res.status(410).json({ error: 'Giriş artık panel.rgmedya.tr üzerinden.', panel: PANEL_GIRIS });
});

router.get('/security-question/:username', (_req: Request, res: Response): void => {
    res.status(410).json({ error: 'Şifre kurtarma panel.rgmedya.tr adresine taşındı.', panel: PANEL_GIRIS });
});

router.post('/reset-password', (_req: Request, res: Response): void => {
    res.status(410).json({ error: 'Şifre kurtarma panel.rgmedya.tr adresine taşındı.', panel: PANEL_GIRIS });
});

// [SSO ÇIKIŞ] Profil hapındaki Çıkış: paylaşılan sso_session çerezini .rgmedya.tr genelinde temizler
// (panel/GX/CY ortak kimlik → tek çıkış). Çerez gidince tarayıcı artık kimliksiz; istemci panele yönlenir.
router.post('/logout', (_req: Request, res: Response): void => {
    res.clearCookie(SSO_COOKIE, { domain: SSO_DOMAIN, path: '/' });
    res.status(200).json({ ok: true });
});

router.post('/change-password', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { currentPassword, newPassword } = req.body;
        const username = req.user?.username;

        if (!currentPassword || !newPassword || !username) {
            res.status(400).json({ error: 'Eksik bilgi' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT * FROM users WHERE username = ?', [username]);

        if (rows.length === 0) {
            res.status(400).json({ error: 'Kullanıcı bulunamadı' });
            return;
        }

        const user = rows[0];
        const isMatch = await bcrypt.compare(currentPassword, user.password_hash);
        if (!isMatch) {
            res.status(400).json({ error: 'Mevcut şifreniz yanlış' });
            return;
        }

        const password_hash = await bcrypt.hash(newPassword, 10);
        await db.execute('UPDATE users SET password_hash = ? WHERE username = ?', [password_hash, username]);

        res.json({ message: 'Şifreniz başarıyla değiştirildi' });
    } catch (error) {
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.post('/set-security-question', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { securityQuestion, securityAnswer } = req.body;
        const username = req.user?.username;

        if (!securityQuestion || !securityAnswer || !username) {
            res.status(400).json({ error: 'Eksik bilgi' });
            return;
        }

        const security_answer_hash = await bcrypt.hash(securityAnswer.toLowerCase().trim(), 10);

        const db = await getDb();
        await db.execute(
            'UPDATE users SET security_question = ?, security_answer_hash = ? WHERE username = ?',
            [securityQuestion, security_answer_hash, username]
        );

        res.json({ message: 'Güvenlik sorusu başarıyla güncellendi' });
    } catch (error) {
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// [SSO] Frontend açılışta kimliği buradan çözer (Bearer YOKsa sso_session çereziyle).
// isAdmin DB'den CANLI okunur → panel/yetki değişimi anında yansır. Admin sekmelerinin
// görünürlüğü bu alana bağlıdır.
router.get('/me', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const username = req.user?.username;
        if (!username) {
            res.status(401).json({ error: 'Kimlik yok' });
            return;
        }
        const db = await getDb();
        const [rows]: any = await db.execute(
            'SELECT is_admin, p_cy, p_cy_rec, p_ext, p_gx, approved, locked, kvkk_onay, kvkk_kapsam, req_cy_rec FROM users WHERE username = ?', [username]);
        const r0 = rows.length > 0 ? rows[0] : null;
        const isAdmin = r0 ? !!r0.is_admin : false;
        // [PANEL BUTONU] Kullanıcının portalda >=2 programı var mı (Canlı Yayın p_cy + GörüntüX p_gx +
        // admin->Hesabını Bil). Profil pill'deki "Panel" kısayolu YALNIZ bu true iken gösterilir.
        let _np = 0;
        if (isAdmin || (r0 && r0.p_cy)) _np++;
        if (isAdmin || (r0 && r0.p_gx)) _np++;
        if (isAdmin) _np++;
        const cokProgram = _np >= 2;
        // [KVKK] Onay VERİLMİŞ mi (kvkk_onay>0) yeter; atanmış uygulama kümesine BAKILMAZ (yeni uygulama
        // atanması re-onay tetiklemez). Metin sürümünü PANEL zorlar. kvkk_onay=0 -> panele (onay modalı).
        const kvkkOk: boolean = !!(r0 && r0.kvkk_onay);
        // [FAZ 5d] Efektif Canlı Yayın erişimi. Bayrak KAPALIYKEN daima true (BİREBİR eski davranış);
        // açıkken: admin -> true; kilitli/onaysız/p_cy=0 -> false + sebep. Frontend buna göre
        // "erişim yok" ekranı gösterir (401/login döngüsü yok).
        let canliErisim = true;
        let erisimRed: string | null = null;
        if (CY_IZIN_ZORUNLU && !isAdmin) {
            if (r0 && r0.locked) { canliErisim = false; erisimRed = 'locked'; }
            else if (r0 && !(r0.approved === null || r0.approved)) { canliErisim = false; erisimRed = 'pending'; }
            // CY izni YOKSA -> in-app "erişim yok" (pcy). KVKK kapsamından ÖNCE: CY'si olmayana CY onayı sordurmayız.
            else if (!r0 || !r0.p_cy) { canliErisim = false; erisimRed = 'pcy'; }
            // [KVKK] Buraya ulaşan kullanıcının p_cy'si VAR. Hiç onaylamadıysa (kvkk_onay=0) -> panele (onay modalı).
            // Yeni uygulama ataması re-onay TETİKLEMEZ (uygulama kümesine bakılmaz); metin sürümünü PANEL zorlar.
            else if (!kvkkOk) { canliErisim = false; erisimRed = 'kvkk'; }
        }
        // [CY KAYIT] Kayıt izni (p_cy_rec) — İZLEMEDEN BAĞIMSIZ (CY_IZIN_ZORUNLU'den de bağımsız). Admin daima
        // kaydedebilir. Frontend bu false ise kayıt düğmesini HİÇ göstermez. Kayıt serverless (eklenti) olduğu
        // için enforcement istemci tarafında; /me otoritesi + poll ile admin değişikliği anında yansır.
        // ⚠EKLENTİ İZNİ (p_ext): kayıt GX eklentisiyle alınır -> admin "Eklenti"yi kapatınca (p_ext=0) kayıt da
        // DURMALI (panel admin "Kayıt" sütunu da o an "—" olur). p_cy_rec DEĞERİ KORUNUR; p_ext geri açılınca kayıt döner.
        const canliKayit: boolean = isAdmin || !!(r0 && r0.p_cy_rec && r0.p_ext);
        // [EKLENTİ İZNİ] Frontend göstergesi (dot) GX pill'i gibi davransın: admin eklenti iznini (p_ext)
        // kapatınca "Eklenti izni yok" durumu (varlık/sürümden ÖNCE). admin daima izinli.
        const eklentiIzin: boolean = isAdmin || !!(r0 && r0.p_ext);
        // [KAYIT TALEBİ] Bekleyen kayıt izni talebi (req_cy_rec epoch>0). Panel admin IZIN VERİNCE veya İPTAL
        // edince sıfırlar -> CY poll'ü ile kayıt modalı anında güncellenir (buton "iletildi" <-> "Yöneticiden iste").
        const kayitTalep: boolean = !isAdmin && !!(r0 && r0.req_cy_rec);
        res.json({ username, isAdmin, canliErisim, erisimRed, cokProgram, canliKayit, eklentiIzin, kayitTalep, izinZorunlu: CY_IZIN_ZORUNLU });
    } catch (error) {
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// [VARLIK NABZI] CY açıkken frontend periyodik hafif ping atar → merkezî last_seen tazelenir, böylece admin
// "Son görülme" CY kullanımını da yansıtır (CY eskiden last_seen'e hiç dokunmuyordu). CY_IZIN_ZORUNLU'den
// BAĞIMSIZ; tek UPDATE. Panel/GX `time.time()` (epoch SANİYE) yazıyor → Date.now()/1000 ile aynı birim.
router.post('/ping', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const username = req.user?.username;
        if (!username) { res.status(401).json({ ok: false }); return; }
        const db = await getDb();
        await db.execute('UPDATE users SET last_seen = ? WHERE username = ?', [Date.now() / 1000, username]);
        res.json({ ok: true });
    } catch {
        res.status(500).json({ ok: false });
    }
});

router.get('/streams', authenticate, requirePcy, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const username = req.user?.username;
        if (!username) {
            res.status(400).json({ error: 'Eksik bilgi' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT streams FROM users WHERE username = ?', [username]);

        if (rows.length === 0) {
            res.status(404).json({ error: 'Kullanıcı bulunamadı' });
            return;
        }

        const streams = JSON.parse(rows[0].streams || '[]');
        res.json({ streams });
    } catch (error) {
        console.error('Get streams error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.post('/streams', authenticate, requirePcy, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const username = req.user?.username;
        const { streams } = req.body;

        if (!Array.isArray(streams) || !username) {
            res.status(400).json({ error: 'Geçersiz veri formatı' });
            return;
        }

        const db = await getDb();
        await db.execute('UPDATE users SET streams = ? WHERE username = ?', [JSON.stringify(streams), username]);

        res.json({ message: 'Yayınlar başarıyla kaydedildi' });
    } catch (error) {
        console.error('Save streams error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// İlk giriş kurulumu: kullanıcı kendi şifresini (opsiyonel) ve güvenlik sorusunu belirler.
// currentPassword istemez (zaten authenticate); admin'in verdiği geçici şifreyle giren
// kullanıcı için akıcı bir tek-adım kurulum sağlar.
router.post('/complete-setup', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { newPassword, securityQuestion, securityAnswer } = req.body;
        const username = req.user?.username;

        if (!username || !securityQuestion || !securityAnswer) {
            res.status(400).json({ error: 'Güvenlik sorusu ve cevabı gerekli' });
            return;
        }

        const db = await getDb();
        const security_answer_hash = await bcrypt.hash(securityAnswer.toLowerCase().trim(), 10);

        if (newPassword) {
            const password_hash = await bcrypt.hash(newPassword, 10);
            await db.execute(
                'UPDATE users SET password_hash = ?, security_question = ?, security_answer_hash = ? WHERE username = ?',
                [password_hash, securityQuestion, security_answer_hash, username]
            );
        } else {
            await db.execute(
                'UPDATE users SET security_question = ?, security_answer_hash = ? WHERE username = ?',
                [securityQuestion, security_answer_hash, username]
            );
        }

        res.json({ message: 'Kurulum tamamlandı' });
    } catch (error) {
        console.error('Complete setup error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- Admin: kullanıcı yönetimi (hepsi authenticate + requireAdmin) ---

router.get('/users', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const db = await getDb();
        const [rows]: any = await db.execute(
            'SELECT id, username, is_admin, security_question FROM users ORDER BY id ASC'
        );
        const users = rows.map((u: any) => ({
            id: u.id,
            username: u.username,
            isAdmin: !!u.is_admin,
            hasSetup: !!u.security_question
        }));
        res.json({ users });
    } catch (error) {
        console.error('List users error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.post('/users', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            res.status(400).json({ error: 'Kullanıcı adı ve şifre gerekli' });
            return;
        }

        const db = await getDb();
        const [existing]: any = await db.execute('SELECT id FROM users WHERE username = ?', [username]);
        if (existing.length > 0) {
            res.status(400).json({ error: 'Bu kullanıcı adı zaten alınmış' });
            return;
        }

        const password_hash = await bcrypt.hash(password, 10);
        // Güvenlik sorusu boş → kullanıcı ilk girişte kendi belirler (needsSetup).
        await db.execute(
            "INSERT INTO users (username, password_hash, security_question, security_answer_hash, streams, is_admin) VALUES (?, ?, '', '', '[]', 0)",
            [username, password_hash]
        );

        res.status(201).json({ message: 'Kullanıcı oluşturuldu' });
    } catch (error) {
        console.error('Create user error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.delete('/users/:id', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const id = Number(req.params.id);
        if (!id) {
            res.status(400).json({ error: 'Geçersiz kullanıcı' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT username, is_admin FROM users WHERE id = ?', [id]);
        if (rows.length === 0) {
            res.status(404).json({ error: 'Kullanıcı bulunamadı' });
            return;
        }
        if (rows[0].is_admin) {
            res.status(400).json({ error: 'Yönetici hesabı silinemez' });
            return;
        }
        if (rows[0].username === req.user?.username) {
            res.status(400).json({ error: 'Kendinizi silemezsiniz' });
            return;
        }

        await db.execute('DELETE FROM users WHERE id = ?', [id]);
        res.json({ message: 'Kullanıcı silindi' });
    } catch (error) {
        console.error('Delete user error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.post('/users/:id/reset-password', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const id = Number(req.params.id);
        const { newPassword } = req.body;
        if (!id || !newPassword) {
            res.status(400).json({ error: 'Kullanıcı ve yeni şifre gerekli' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT id FROM users WHERE id = ?', [id]);
        if (rows.length === 0) {
            res.status(404).json({ error: 'Kullanıcı bulunamadı' });
            return;
        }

        const password_hash = await bcrypt.hash(newPassword, 10);
        // Şifre sıfırla + güvenlik sorusunu temizle → kullanıcı tekrar ilk-kurulum akışına düşer.
        await db.execute(
            "UPDATE users SET password_hash = ?, security_question = '', security_answer_hash = '' WHERE id = ?",
            [password_hash, id]
        );

        res.json({ message: 'Şifre sıfırlandı' });
    } catch (error) {
        console.error('Admin reset password error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

export default router;
