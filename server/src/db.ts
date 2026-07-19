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

    // Hazır (preset) kanallar: admin Ayarlar'dan yönetir. ControlPanel'deki "Hazır
    // Kanallar" butonları ve link değişikliğini kullanıcı kayıtlarına yayma
    // (propagation) bu tablodan beslenir. slug = URL/isimden bağımsız kalıcı anahtar.
    await dbInstance.execute(`
        CREATE TABLE IF NOT EXISTS preset_channels (
            slug VARCHAR(64) PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            type VARCHAR(16) NOT NULL,
            url TEXT,
            channel_id VARCHAR(64),
            sort_order INT NOT NULL DEFAULT 0
        )
    `);

    // Varsayılan hazır kanallar. INSERT IGNORE: eksik olanları ekler, mevcut olanlara
    // (admin düzenlemiş/sıralamış olabilir) DOKUNMAZ. Böylece koda yeni kanal ekleyip
    // backend'i restart etmek yeterli (SQL gerekmez). Bir varsayılanı kalıcı kaldırmak
    // için bu listeden de çıkar; yoksa restart'ta INSERT IGNORE ile geri gelir.
    const presetDefaults: Array<[string, string, string, string | null, string | null]> = [
        ['a-haber',      'A Haber',      'youtube', null, 'UCKQhfw-lzz0uKnE1fY1PsAA'],
        ['trt-haber',    'TRT Haber',    'hls',     'https://tv-trthaber.medya.trt.com.tr/master.m3u8', null],
        ['cnn-turk',     'CNN TÜRK',     'youtube', null, 'UCV6zcRug6Hqp1UX_FdyUeBg'],
        ['haberturk',    'Habertürk',    'hls',     'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b', null],
        ['ntv',          'NTV',          'hls',     'https://dogus.daioncdn.net/ntv/ntv.m3u8?ce=3', null],
        ['tv100',        'tv100',        'youtube', null, 'UCndsdUW_oPLqpQJY9J8oIRg'],
        ['24-tv',        '24 TV',        'youtube', null, 'UCN7VYCsI4Lx1-J4_BtjoWUA'],
        ['halk-tv',      'Halk TV',      'hls',     'https://halktv.daioncdn.net/halktv/halktv.m3u8?app=c86957d3-74a7-44da-9ad2-dc358c769609', null],
        ['sozcu-tv',     'Sözcü TV',     'youtube', null, 'UCOulx_rep5O4i9y6AyDqVvw'],
        ['tgrt-haber',   'TGRT Haber',   'hls',     'https://canli.tgrthaber.com/tgrt.m3u8', null],
        ['haber-global', 'Haber Global', 'youtube', null, 'UCtc-a9ZUIg0_5HpsPxEO7Qg'],
        ['bengu-turk',   'Bengü Türk',   'youtube', null, 'UChNgvcVZ_ggDdZ0zCcuuzFw'],
        ['tvnet',        'tvnet',        'youtube', null, 'UC8rh34IlJTN0lDZlTwzWzjg'],
        // 2026-07-19 eklendi (kaynaklar doğrulandı):
        ['trt-1',        'TRT 1',        'hls',     'https://tv-trt1.medya.trt.com.tr/master.m3u8', null],
        ['trt-spor',     'TRT Spor',     'hls',     'https://tv-trtspor1.medya.trt.com.tr/master.m3u8', null],
        ['a-spor',       'A Spor',       'youtube', null, 'UCJElRTCNEmLemgirqvsW63Q'],
        ['a-para',       'A Para',       'youtube', null, 'UCzrGg6iyRDuUSnO0cQ5oLcA'],
    ];
    for (let i = 0; i < presetDefaults.length; i++) {
        const [slug, name, type, url, channelId] = presetDefaults[i];
        await dbInstance.execute(
            'INSERT IGNORE INTO preset_channels (slug, name, type, url, channel_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
            [slug, name, type, url, channelId, i]
        );
    }

    return dbInstance;
};
