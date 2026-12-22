import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

let dbInstance: mysql.Pool | null = null;
// [COLD-START] Kurulum in-flight promise'i: eşzamanlı ilk getDb() çağrılarını TEKİLLEŞTİRİR
// (ayrıca dbInstance YALNIZ kurulum tam bitince atanır → "yarım şema" yarışı olmaz).
let dbHazirlik: Promise<mysql.Pool> | null = null;

// Havuzu kur + tüm idempotent migration'ları/presetleri çalıştır, bitince havuzu döndür.
// dbInstance'ı BURADA ATAMAZ — getDb() başarıdan sonra atar (kısmi şemayı asla yayınlamayız).
const _havuzKur = async (): Promise<mysql.Pool> => {
    if (!process.env.DB_PASSWORD) {
        throw new Error(
            'DB_PASSWORD is not set. Refusing to start with an insecure default. ' +
            'Set the database password in the environment (see .env.example).'
        );
    }

    const pool = mysql.createPool({
        host: process.env.DB_HOST || 'xserver',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME || 'cctv_db',
        // [COLD-START] Bağlantı kurma süresi SINIRLI olsun (merkezi MySQL bir an erişilemezse
        // istek sonsuza dek asılmasın — rebuild sonrası "Yükleniyor..." takılmasının kökü buydu).
        connectTimeout: 10000,
        // Boştaki bağlantı kopup her ilk istekte yeniden el sıkışılmasın diye keep-alive.
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
    });

    await pool.execute(`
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
        await pool.execute('ALTER TABLE users ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0');
    } catch (e: any) {
        if (e?.code !== 'ER_DUP_FIELDNAME') throw e;
    }

    // [FAZ 5d] Merkezi izin/durum kolonları (panel/GX ile paylaşılan cctv_db.users). 5a migrasyonu
    // eklemiş olsa da CY kendi başına garanti etsin (idempotent; ER_DUP_FIELDNAME yutulur). p_cy =
    // Canlı Yayın erişim izni (panel admin toggle'ı); approved/locked merkezi hesap durumu.
    for (const kol of [
        'p_cy TINYINT(1) NOT NULL DEFAULT 0',
        'p_cy_rec TINYINT(1) NOT NULL DEFAULT 0',   // [CY KAYIT] kayıt izni (izlemeden bağımsız; default kapalı, admin muaf). Panel admin toggle'ı.
        'req_cy_rec BIGINT NOT NULL DEFAULT 0',      // [ERİŞİM TALEBİ] Kayıt izni talebi (epoch; 0=yok). Panel yazar, CY OKUR -> /me kayitTalep. Admin iptal/izin -> sıfırlar.
        'p_ext TINYINT(1) NOT NULL DEFAULT 0',       // [EKLENTİ İZNİ] GX eklenti kullanım izni; kayıt eklentiyle alınır -> /me canliKayit = p_cy_rec && p_ext (admin muaf). Panel yazar, CY OKUR.
        'approved TINYINT(1) NOT NULL DEFAULT 1',
        'locked TINYINT(1) NOT NULL DEFAULT 0',
        'kvkk_onay BIGINT NOT NULL DEFAULT 0',   // [KVKK] panel ile paylaşılan onay kolonu (CY yalnız OKUR)
        'kvkk_kapsam TEXT NULL',                 // [KVKK] onay kapsamı "<sürüm>|<apps>"; CY "cy" üyeliğini OKUR
    ]) {
        try {
            await pool.execute('ALTER TABLE users ADD COLUMN ' + kol);
        } catch (e: any) {
            if (e?.code !== 'ER_DUP_FIELDNAME') throw e;
        }
    }

    // rgurler kalıcı admin (idempotent — her açılışta güvenceye alır).
    await pool.execute("UPDATE users SET is_admin = 1 WHERE username = 'rgurler'");

    // YouTube canlı-id kalıcı cache: backend restart'ında çözülen id'ler kaybolmasın
    // (aksi halde her restart tüm kanalları yeniden çözer → gereksiz API yükü/429).
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS youtube_cache (
            channel VARCHAR(32) PRIMARY KEY,
            video_id VARCHAR(16) NOT NULL,
            updated_at BIGINT NOT NULL
        )
    `);

    // Hazır (preset) kanallar: admin Ayarlar'dan yönetir. ControlPanel'deki "Hazır
    // Kanallar" butonları ve link değişikliğini kullanıcı kayıtlarına yayma
    // (propagation) bu tablodan beslenir. slug = URL/isimden bağımsız kalıcı anahtar.
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS preset_channels (
            slug VARCHAR(64) PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            type VARCHAR(16) NOT NULL,
            url TEXT,
            channel_id VARCHAR(64),
            sort_order INT NOT NULL DEFAULT 0
        )
    `);

    // live_only: kanal 7/24 yayında DEĞİL, sadece ara sıra canlıya giriyor (ör.
    // Anadolu Ajansı). Bu kanallarda çözümleyici "canlı yoksa en yeni videoya düş"
    // yedeğini ATLAR ve açıkça "kapalı" döner — yoksa eski bir kayıt canlıymış gibi
    // oynardı. Mevcut tüm kanallar 7/24 olduğu için DEFAULT 0 doğru.
    try {
        await pool.execute('ALTER TABLE preset_channels ADD COLUMN live_only TINYINT(1) NOT NULL DEFAULT 0');
    } catch (e: any) {
        if (e?.code !== 'ER_DUP_FIELDNAME') throw e;
    }

    // Varsayılan hazır kanallar. INSERT IGNORE: eksik olanları ekler, mevcut olanlara
    // (admin düzenlemiş/sıralamış olabilir) DOKUNMAZ. Böylece koda yeni kanal ekleyip
    // backend'i restart etmek yeterli (SQL gerekmez). Bir varsayılanı kalıcı kaldırmak
    // için bu listeden de çıkar; yoksa restart'ta INSERT IGNORE ile geri gelir.
    // 6. alan = live_only (1 = sadece canlıyken göster).
    const presetDefaults: Array<[string, string, string, string | null, string | null, number]> = [
        ['a-haber',      'A Haber',      'youtube', null, 'UCKQhfw-lzz0uKnE1fY1PsAA', 0],
        ['trt-haber',    'TRT Haber',    'hls',     'https://tv-trthaber.medya.trt.com.tr/master.m3u8', null, 0],
        ['cnn-turk',     'CNN TÜRK',     'youtube', null, 'UCV6zcRug6Hqp1UX_FdyUeBg', 0],
        ['haberturk',    'Habertürk',    'hls',     'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b', null, 0],
        ['ntv',          'NTV',          'hls',     'https://dogus.daioncdn.net/ntv/ntv.m3u8?ce=3', null, 0],
        ['tv100',        'tv100',        'youtube', null, 'UCndsdUW_oPLqpQJY9J8oIRg', 0],
        ['24-tv',        '24 TV',        'youtube', null, 'UCN7VYCsI4Lx1-J4_BtjoWUA', 0],
        ['halk-tv',      'Halk TV',      'hls',     'https://halktv.daioncdn.net/halktv/halktv.m3u8?app=c86957d3-74a7-44da-9ad2-dc358c769609', null, 0],
        ['sozcu-tv',     'Sözcü TV',     'youtube', null, 'UCOulx_rep5O4i9y6AyDqVvw', 0],
        ['tgrt-haber',   'TGRT Haber',   'hls',     'https://canli.tgrthaber.com/tgrt.m3u8', null, 0],
        ['haber-global', 'Haber Global', 'youtube', null, 'UCtc-a9ZUIg0_5HpsPxEO7Qg', 0],
        ['bengu-turk',   'Bengü Türk',   'youtube', null, 'UChNgvcVZ_ggDdZ0zCcuuzFw', 0],
        ['tvnet',        'tvnet',        'youtube', null, 'UC8rh34IlJTN0lDZlTwzWzjg', 0],
        // 2026-07-19 eklendi (kaynaklar doğrulandı):
        ['trt-1',        'TRT 1',        'hls',     'https://tv-trt1.medya.trt.com.tr/master.m3u8', null, 0],
        ['trt-spor',     'TRT Spor',     'hls',     'https://tv-trtspor1.medya.trt.com.tr/master.m3u8', null, 0],
        ['a-spor',       'A Spor',       'youtube', null, 'UCJElRTCNEmLemgirqvsW63Q', 0],
        ['a-para',       'A Para',       'youtube', null, 'UCzrGg6iyRDuUSnO0cQ5oLcA', 0],
        // Anadolu Ajansı: 7/24 DEĞİL — sadece ara sıra canlıya girer (basın toplantısı,
        // zirve, kabine sonrası). live_only=1 → yayında değilken "kapalı" gösterilir,
        // eski bir video canlıymış gibi oynatılmaz. Kanal id'si aa.com.tr'nin kendi
        // YouTube bağlantısından çapraz doğrulandı.
        ['anadolu-ajansi', 'Anadolu Ajansı', 'youtube', null, 'UCVbZYhcirOke2vipxs4lT2w', 1],
        // ANKA Haber Ajansı: AA gibi 7/24 DEĞİL — etkinlik bazlı canlıya girer. live_only=1.
        // Kanal id'si Wikidata (P2397) + resmî X hesabı (@ankahaberajans) ile doğrulandı.
        ['anka-haber-ajansi', 'ANKA Haber Ajansı', 'youtube', null, 'UCO9AQtN33IP53uiImJ_59OQ', 1],
        // Erkek Adam TV = Kurtlar Vadisi Pusu (@KurtlarVadisi) 7/24 kesintisiz canlı
        // (bölüm tekrarı akışı) → normal kanal, live_only=0. Kanal id'sinden çözülür.
        ['erkek-adam-tv', 'Erkek Adam TV', 'youtube', null, 'UCz1UfNp9VFp9R1HEFn5PY5A', 0],
    ];
    for (let i = 0; i < presetDefaults.length; i++) {
        const [slug, name, type, url, channelId, liveOnly] = presetDefaults[i];
        await pool.execute(
            'INSERT IGNORE INTO preset_channels (slug, name, type, url, channel_id, sort_order, live_only) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [slug, name, type, url, channelId, i, liveOnly]
        );
    }

    // live_only, mevcut satırlarda INSERT IGNORE ile güncellenmez (satır zaten var).
    // Varsayılan olarak live_only isteyen kanalları idempotent şekilde güvenceye al —
    // aksi halde AA daha önce eklenmişse bayrağı 0 kalır ve eski video oynardı.
    for (const [slug, , , , , liveOnly] of presetDefaults) {
        if (liveOnly === 1) {
            await pool.execute('UPDATE preset_channels SET live_only = 1 WHERE slug = ? AND live_only = 0', [slug]);
        }
    }

    return pool;
};

export const getDb = async (): Promise<mysql.Pool> => {
    if (dbInstance) return dbInstance;
    // In-flight tekilleştirme: ilk çağrı kurulumu başlatır, eşzamanlı diğerleri aynı promise'i bekler.
    if (!dbHazirlik) {
        dbHazirlik = _havuzKur().then(
            (pool) => { dbInstance = pool; return pool; },   // YALNIZ başarıdan sonra yayınla
            (err) => { dbHazirlik = null; throw err; },       // başarısız → sonraki çağrı yeniden dener
        );
    }
    return dbHazirlik;
};

// [COLD-START] Açılışta çağır: havuz + migration + presetler BOOT'ta ısınsın, ilk kullanıcı
// isteğinde değil. Hata olsa da sunucu AYAKTA kalır — getDb() sonraki istekte yeniden dener.
export const warmDb = async (): Promise<void> => {
    try {
        await getDb();
        console.log('[db] merkezi havuz hazır (warm).');
    } catch (e) {
        console.error('[db] cold-start ön-ısıtma hatası (ilk istekte yeniden denenecek):', e);
    }
};
