import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config';
import { getDb } from '../db';

export interface AuthRequest extends Request {
    user?: { username: string; id: number };
}

export const authenticate = (req: AuthRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
        res.status(401).json({ error: 'Authorization header eksik' });
        return;
    }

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
