import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_key_cctv_123';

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
