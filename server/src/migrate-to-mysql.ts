import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import mysql from 'mysql2/promise';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const migrate = async () => {
    console.log('Veri taşıma işlemi (Migration) başlatılıyor...');

    // 1. SQLite'a Bağlan
    console.log('Mevcut SQLite veritabanına (database.sqlite) bağlanılıyor...');
    const sqliteDb = await open({
        filename: path.join(__dirname, '..', '..', 'server', 'database.sqlite'),
        driver: sqlite3.Database
    });

    try {
        // SQLite'daki verileri al
        const users = await sqliteDb.all('SELECT * FROM users');
        console.log(`SQLite'tan ${users.length} adet kullanıcı bulundu.`);

        if (users.length === 0) {
            console.log('Taşınacak kullanıcı yok. İşlem tamamlandı.');
            return;
        }

        // 2. MySQL'e Bağlan
        console.log('Yeni MySQL veritabanına bağlanılıyor...');
        const mysqlDb = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || 'cctv_db'
        });

        // MySQL'de Users tablosunu oluştur
        console.log('MySQL veritabanında "users" tablosu kontrol ediliyor...');
        await mysqlDb.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) UNIQUE NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                security_question VARCHAR(255) NOT NULL,
                security_answer_hash VARCHAR(255) NOT NULL,
                streams TEXT DEFAULT '[]'
            )
        `);

        // 3. Verileri Aktar
        console.log('Kullanıcılar MySQL veritabanına aktarılıyor...');
        let successCount = 0;

        for (const user of users) {
            try {
                await mysqlDb.execute(
                    `INSERT INTO users (username, password_hash, security_question, security_answer_hash, streams)
                     VALUES (?, ?, ?, ?, ?)`,
                    [
                        user.username,
                        user.password_hash,
                        user.security_question,
                        user.security_answer_hash,
                        user.streams || '[]'
                    ]
                );
                successCount++;
                console.log(`- ${user.username} kullanıcısı taşındı.`);
            } catch (err: any) {
                if (err.code === 'ER_DUP_ENTRY') {
                    console.log(`- ${user.username} kullanıcısı MySQL'de zaten var, atlanıyor.`);
                } else {
                    console.error(`- ${user.username} aktarılırken hata:`, err.message);
                }
            }
        }

        console.log(`\nMigration tamamlandı! ${successCount} adet kullanıcı başarıyla taşındı.`);
        await mysqlDb.end();

    } catch (err) {
        console.error('Migration sırasında ölümcül bir hata oluştu:', err);
    } finally {
        await sqliteDb.close();
        process.exit(0);
    }
};

migrate();
