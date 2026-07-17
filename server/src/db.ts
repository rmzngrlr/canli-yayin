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
            streams TEXT
        )
    `);

    return dbInstance;
};
