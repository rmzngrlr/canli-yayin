import React, { useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { PANEL_LOGIN, PANEL_URL } from '../ssoConfig';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

// [FAZ 5d] Merkezi p_cy izni yoksa (veya kilit/onay) uygulama yerine erişim-yok ekranı.
const ERISIM_METIN: Record<string, { baslik: string; aciklama: string }> = {
  pcy: { baslik: 'Canlı Yayın erişiminiz yok', aciklama: 'Bu uygulamayı kullanma yetkiniz bulunmuyor. Erişim için yöneticinize başvurun.' },
  locked: { baslik: 'Hesabınız kilitli', aciklama: 'Hesabınız geçici olarak kilitlenmiş. Yöneticinizle iletişime geçin.' },
  pending: { baslik: 'Hesabınız onay bekliyor', aciklama: 'Hesabınız henüz onaylanmadı. Onaylandığında erişebilirsiniz.' },
};

const ErisimYok: React.FC<{ sebep: string | null }> = ({ sebep }) => {
  const m = ERISIM_METIN[sebep || 'pcy'] || ERISIM_METIN.pcy;
  return (
    <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#0b0f14', color: '#e6edf3', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      <div style={{ maxWidth: 420, width: '100%', textAlign: 'center', background: '#121821', border: '1px solid #233041', borderRadius: 16, padding: '36px 28px' }}>
        <div style={{ width: 54, height: 54, margin: '0 auto 18px', borderRadius: '50%', background: '#1b2430', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#f0b24a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
        </div>
        <h1 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 10px' }}>{m.baslik}</h1>
        <p style={{ fontSize: 14, lineHeight: 1.6, color: '#9fb0c3', margin: '0 0 24px' }}>{m.aciklama}</p>
        <a href={PANEL_URL} style={{ display: 'inline-block', padding: '11px 22px', borderRadius: 10, background: '#2563eb', color: '#fff', textDecoration: 'none', fontSize: 14, fontWeight: 600 }}>Panele dön</a>
      </div>
    </div>
  );
};

// [SSO] Kimlik yoksa artık yerel /login'e DEĞİL, panel'in giriş sayfasına yönlendirir
// (panel = kimlik otoritesi). Gizli yedek /login rotası hâlâ elle açılabilir (App.jsx),
// ama korumalı sayfalara erişim panel girişinden geçer.
const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { isAuthenticated, isLoading, canliErisim, erisimRed } = useAuth();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      window.location.href = PANEL_LOGIN;
    }
  }, [isLoading, isAuthenticated]);

  if (isLoading) {
    return <div>Yükleniyor...</div>;
  }

  if (!isAuthenticated) {
    return <div>Panele yönlendiriliyorsunuz…</div>;
  }

  // [FAZ 5d] Kimlik var ama merkezi Canlı Yayın erişimi yok (p_cy=0 / kilitli / onaysız) ->
  // uygulama yerine erişim-yok ekranı. Bayrak (CY_IZIN_ZORUNLU) kapalıyken canliErisim daima
  // true gelir -> bu dal hiç çalışmaz (BİREBİR eski davranış).
  if (!canliErisim) {
    return <ErisimYok sebep={erisimRed} />;
  }

  return <>{children}</>;
};

export default ProtectedRoute;
