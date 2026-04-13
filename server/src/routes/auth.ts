import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getDb } from '../db';
import { authenticate, AuthRequest } from '../middleware/authMiddleware';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_key_cctv_123';

router.post('/register', async (req: Request, res: Response): Promise<void> => {
    try {
        const { username, password, securityQuestion, securityAnswer } = req.body;

        if (!username || !password || !securityQuestion || !securityAnswer) {
            res.status(400).json({ error: 'Tüm alanları doldurunuz' });
            return;
        }

        const db = await getDb();
        const [rows]: any = await db.execute('SELECT * FROM users WHERE username = ?', [username]);

        if (rows.length > 0) {
            res.status(400).json({ error: 'Bu kullanıcı adı zaten alınmış' });
            return;
        }

        const password_hash = await bcrypt.hash(password, 10);
        const security_answer_hash = await bcrypt.hash(securityAnswer.toLowerCase().trim(), 10);

        await db.execute(
            'INSERT INTO users (username, password_hash, security_question, security_answer_hash, streams) VALUES (?, ?, ?, ?, ?)',
            [username, password_hash, securityQuestion, security_answer_hash, '[]']
        );

        res.status(201).json({ message: 'Kullanıcı başarıyla oluşturuldu' });
    } catch (error) {
        console.error('Register error:', error);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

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

        res.json({ token, username: user.username });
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

router.get('/me', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        res.json({ username: req.user?.username });
    } catch (error) {
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

router.get('/streams', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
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

router.post('/streams', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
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

export default router;
