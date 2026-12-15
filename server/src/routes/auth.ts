import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getDb } from '../db';
import { authenticate, requireAdmin, requirePcy, AuthRequest } from '../middleware/authMiddleware';
import { JWT_SECRET, CY_IZIN_ZORUNLU } from '../config';

const router = Router();

// Herkese açık kayıt kaldırıldı — yeni kullanıcılar yalnızca admin tarafından
// eklenir (aşağıdaki admin-only POST /users).

router.post('/login', async (req: Request, res: Response): Promise<void> => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            res.status(400).json({ error: 'Kullanıcı adı ve şifre gereklidir' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT * FROM users WHERE username = ?', [username]);

        if (rows.length === 0) {
            res.status(401).json({ error: 'Geçersiz kullanıcı adı veya şifre' });
            return;
        }

        const user = rows[0];

        const isMatch = await bcrypt.compare(password, user.password_hash);
        if (!isMatch) {
            res.status(401).json({ error: 'Geçersiz kullanıcı adı veya şifre' });
            return;
        }

        const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });

        // needsSetup: güvenlik sorusu boşsa kullanıcı henüz ilk kurulumu yapmamış.
        res.json({
            token,
            username: user.username,
            isAdmin: !!user.is_admin,
            needsSetup: !user.security_question
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.get('/security-question/:username', async (req: Request, res: Response): Promise<void> => {
    try {
        const { username } = req.params;
        if (!username) {
            res.status(400).json({ error: 'Kullanıcı adı gerekli' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT security_question FROM users WHERE username = ?', [username]);

        if (rows.length === 0) {
            res.status(404).json({ error: 'Kullanıcı bulunamadı' });
            return;
        }

        res.json({ securityQuestion: rows[0].security_question });
    } catch (error) {
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.post('/reset-password', async (req: Request, res: Response): Promise<void> => {
    try {
        const { username, securityAnswer, newPassword } = req.body;

        if (!username || !securityAnswer || !newPassword) {
            res.status(400).json({ error: 'Tüm alanları doldurunuz' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT * FROM users WHERE username = ?', [username]);

        if (rows.length === 0) {
            res.status(404).json({ error: 'Kullanıcı bulunamadı' });
            return;
        }

        const user = rows[0];

        const isAnswerMatch = await bcrypt.compare(securityAnswer.toLowerCase().trim(), user.security_answer_hash);
        if (!isAnswerMatch) {
            res.status(400).json({ error: 'Güvenlik cevabı yanlış' });
            return;
        }

        const password_hash = await bcrypt.hash(newPassword, 10);
        await db.execute('UPDATE users SET password_hash = ? WHERE username = ?', [password_hash, username]);

        res.json({ message: 'Şifre başarıyla güncellendi' });
    } catch (error) {
        res.status(500).json({ error: 'Sunucu hatası' });
    }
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
            'SELECT is_admin, p_cy, approved, locked FROM users WHERE username = ?', [username]);
        const r0 = rows.length > 0 ? rows[0] : null;
        const isAdmin = r0 ? !!r0.is_admin : false;
        // [FAZ 5d] Efektif Canlı Yayın erişimi. Bayrak KAPALIYKEN daima true (BİREBİR eski davranış);
        // açıkken: admin -> true; kilitli/onaysız/p_cy=0 -> false + sebep. Frontend buna göre
        // "erişim yok" ekranı gösterir (401/login döngüsü yok).
        let canliErisim = true;
        let erisimRed: string | null = null;
        if (CY_IZIN_ZORUNLU && !isAdmin) {
            if (r0 && r0.locked) { canliErisim = false; erisimRed = 'locked'; }
            else if (r0 && !(r0.approved === null || r0.approved)) { canliErisim = false; erisimRed = 'pending'; }
            else if (!r0 || !r0.p_cy) { canliErisim = false; erisimRed = 'pcy'; }
        }
        res.json({ username, isAdmin, canliErisim, erisimRed, izinZorunlu: CY_IZIN_ZORUNLU });
    } catch (error) {
        res.status(500).json({ error: 'Sunucu hatası' });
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
