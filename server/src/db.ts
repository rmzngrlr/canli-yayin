import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

let dbInstance: mysql.Pool | null = null;

export const getDb = async () => {
    if (dbInstance) return dbInstance;

    if (!process.env.DB_PASSWORD) {
        throw new Error(
            'DB_PASSWORD is not set. Refusing to start with an insecure default. ' +
            'Set the database password in the environment (see .env.example).'
        );
    }

    dbInstance = mysql.createPool({
        host: process.env.DB_HOST || 'xserver',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME || 'cctv_db'
    });

    await dbInstance.execute(`
        CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(255) UNIQUE NOT NULL,
            password_hash VARCHAR(255) NOT NULL,
            security_question VARCHAR(255) NOT NULL,
            security_answer_hash VARCHAR(255) NOT NULL,
            streams TEXT,
            is_admin TINYINT(1) NOT NULL DEFAULT 0
        )
    `);

    // Mevcut (eski) tablolar için otomatik migration: is_admin kolonu yoksa ekle.
    // MySQL "ADD COLUMN IF NOT EXISTS" desteklemez; kolon zaten varsa ER_DUP_FIELDNAME atar → yutulur.
    try {
        await dbInstance.execute('ALTER TABLE users ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0');
    } catch (e: any) {
        if (e?.code !== 'ER_DUP_FIELDNAME') throw e;
    }

    // rgurler kalıcı admin (idempotent — her açılışta güvenceye alır).
    await dbInstance.execute("UPDATE users SET is_admin = 1 WHERE username = 'rgurler'");

    // YouTube canlı-id kalıcı cache: backend restart'ında çözülen id'ler kaybolmasın
    // (aksi halde her restart tüm kanalları yeniden çözer → gereksiz API yükü/429).
    await dbInstance.execute(`
        CREATE TABLE IF NOT EXISTS youtube_cache (
            channel VARCHAR(32) PRIMARY KEY,
            video_id VARCHAR(16) NOT NULL,
            updated_at BIGINT NOT NULL
        )
    `);

    return dbInstance;
};
