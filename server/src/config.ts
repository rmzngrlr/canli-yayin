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
export const SSO_KABUL: boolean = process.env.SSO_KABUL === '1';
