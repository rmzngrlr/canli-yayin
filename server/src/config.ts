import dotenv from 'dotenv';

dotenv.config();

const secret = process.env.JWT_SECRET;

if (!secret) {
    throw new Error(
        'JWT_SECRET is not set. Refusing to start with an insecure default. ' +
        'Set a strong, random JWT_SECRET in the environment (see .env.example).'
    );
}

export const JWT_SECRET: string = secret;

// [SSO] Panel (panel.rgmedya.tr) ortak oturumu: sso_session JWT cerezi, paylasilan SSO_SECRET ile dogrulanir.
// BAYRAK SSO_KABUL=1 OLMADIKCA TAMAMEN DEVRE DISI -> mevcut Bearer davranisi BIREBIR korunur (sifir risk).
// Acik iken: Authorization header YOKSA sso_session cerezi denenir; gecerliyse kullanici cozulur (yoksa otomatik olusur).
export const SSO_SECRET: string = process.env.SSO_SECRET || '';
export const SSO_COOKIE: string = process.env.SSO_COOKIE || 'sso_session';
// Paylaşılan SSO çerezinin alanı (panel .rgmedya.tr genelinde yazar). Çıkışta aynı alanla temizlenir.
export const SSO_DOMAIN: string = process.env.SSO_DOMAIN || '.rgmedya.tr';
export const SSO_KABUL: boolean = process.env.SSO_KABUL === '1';

// [FAZ 5d] Merkezi p_cy izni zorlaması (gerçek Canlı Yayın kapısı). KAPALI (varsayılan) -> mevcut
// davranış BİREBİR (her kimliği doğrulanan kullanıcı erişir). Açık -> p_cy=1 (veya admin) olmayan
// kullanıcı CY verisine (streams/preset) erişemez; doğrudan URL/API de bloklanır. İzin paneldeki
// Canlı Yayın toggle'ından (cctv_db.users.p_cy) CANLI okunur.
export const CY_IZIN_ZORUNLU: boolean = process.env.CY_IZIN_ZORUNLU === '1';
