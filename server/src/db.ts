import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import path from 'path';

let dbInstance: Database | null = null;

export const getDb = async () => {
    if (dbInstance) return dbInstance;

    dbInstance = await open({
        filename: path.join(__dirname, '..', 'database.sqlite'),
        driver: sqlite3.Database
    });

    await dbInstance.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            security_question TEXT NOT NULL,
            security_answer_hash TEXT NOT NULL
        )
    `);

    // Add streams column if it doesn't exist (for existing databases)
    try {
        await dbInstance.exec(`ALTER TABLE users ADD COLUMN streams TEXT DEFAULT '[]'`);
    } catch (err: any) {
        // Ignore error if column already exists
        if (!err.message.includes('duplicate column name')) {
            console.error('Error adding streams column:', err);
        }
    }

    return dbInstance;
};
