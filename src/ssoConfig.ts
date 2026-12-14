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

// Token varsa Bearer başlığı; yoksa boş nesne (SSO çerezi otomatik gider).
// `...authHeader(token)` ile mevcut başlıkların içine yayılır.
export const authHeader = (token: string | null | undefined): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : {};
