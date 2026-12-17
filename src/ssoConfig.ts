// [SSO] Panel (kimlik otoritesi) adresleri + auth başlığı yardımcısı.
//
// Canlı Yayın artık birincil olarak panel'in httponly `sso_session` çerezine güvenir:
// API çağrıları aynı-köken olduğu için çerez tarayıcı tarafından otomatik gönderilir,
// bu yüzden normalde Authorization başlığına GEREK YOKTUR. Yalnız gizli /login (Bearer)
// yedeği kullanıldığında bir token oluşur; o durumda başlık eklenir.
//
// VITE_PANEL_URL ile derleme-zamanı override edilebilir; varsayılan üretim panelidir.
export const PANEL_URL: string =
  ((import.meta as any).env && (import.meta as any).env.VITE_PANEL_URL) ||
  'https://panel.rgmedya.tr';

export const PANEL_LOGIN: string = PANEL_URL.replace(/\/+$/, '') + '/login';

// [AYARLAR MERKEZI] Güvenlik/hesap ayarları artık yalnız panelde (GörüntüX + Canlı Yayın ortak).
// CY'nin kendi ayarlar sayfası kaldırıldı; ayar dişlisi buraya yönlenir (GX /ayarlar ile paralel).
export const PANEL_AYARLAR: string = PANEL_URL.replace(/\/+$/, '') + '/ayarlar';

// [YÖNETIM] Admin kullanıcılar için panel yönetim sayfası (profil hapındaki "Yönetim" kısayolu).
export const PANEL_ADMIN: string = PANEL_URL.replace(/\/+$/, '') + '/admin';

// [HUB] Pildeki "Panel" butonu -> portal (?hub=1: tek-uygulamalı kullanıcıda oto-yönlendirmeyi atlar,
// atanmamış uygulamaları silik kart olarak gösterir).
export const PANEL_HUB: string = PANEL_URL.replace(/\/+$/, '') + '/?hub=1';

// [ERİŞİM TALEBİ] "Erişim yok" ekranından yöneticiye açma talebi (çapraz-origin POST; SSO çerezi .rgmedya.tr'de ortak).
export const PANEL_TALEP: string = PANEL_URL.replace(/\/+$/, '') + '/api/auth/talep';

// Token varsa Bearer başlığı; yoksa boş nesne (SSO çerezi otomatik gider).
// `...authHeader(token)` ile mevcut başlıkların içine yayılır.
export const authHeader = (token: string | null | undefined): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : {};
