import React, { useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { PANEL_LOGIN, PANEL_URL } from '../ssoConfig';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

// [DURUM] Canlı Yayın logosu (monitor + play) — panelde göründüğü SVG'nin aynısı: mavi dolgu YOK,
// çizgi amblem. Renk currentColor -> var(--text-primary) ile temaya uyar (koyuda beyaz, açıkta koyu).
const CY_LOGO = (
  <svg className="cy-durum-logo" viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <path d="M12 17v4" />
    <path d="M8 21h8" />
    <path d="M10 7l5 3-5 3z" />
  </svg>
);

// [ERİŞİM YOK] Yalnız UYGULAMA-izni (p_cy) durumu CY'de gösterilir — CY logolu ince-kart.
// Hesap seviyesi durumlar (kilit/onay) burada DEĞİL: tek ekran panelde (aşağıda panele redirect).
const ErisimYok: React.FC = () => (
  <div className="cy-durum">
    <div className="cy-durum-kart">
      {CY_LOGO}
      <div className="cy-durum-rozet">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><line x1="5.6" y1="5.6" x2="18.4" y2="18.4" /></svg>
        <span>Erişim izni yok</span>
      </div>
      <p className="cy-durum-baslik">Canlı Yayın erişiminiz yok</p>
      <p className="cy-durum-aciklama">Bu hesabın Canlı Yayın kullanma izni şu an kapalı.<br />Erişim için yöneticinize başvurun.</p>
      <a className="cy-durum-btn" href={PANEL_URL}>
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 5 5 12 12 19" /></svg>
        Panele dön
      </a>
    </div>
  </div>
);

// Kısa geçiş mesajı (yükleniyor / panele yönlendiriliyor) — token-stilli ortalı ekran.
const CyMesaj: React.FC<{ metin: string }> = ({ metin }) => (
  <div className="cy-durum"><p className="cy-durum-aciklama">{metin}</p></div>
);

// [TEK GIRIS] CY'nin kendi /login + /forgot-password sayfaları EMEKLI. Kimlik yoksa doğrudan
// panel.rgmedya.tr/login'e yönlenir (panel = tek kimlik otoritesi; yerel yedek yok).
const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { isAuthenticated, isLoading, canliErisim, erisimRed } = useAuth();

  // [DURUM] Hesap seviyesi durumlar TEK ekranda ve PANELDE: kimlik yok -> panel login;
  // kilit/onay -> panel kökü. Uygulama-izni (pcy) ise CY içinde erişim-yok kalır.
  // [KVKK] Gizlilik onayı yoksa da panel köküne (orada onay modalı çıkar) — locked/onay ile aynı hesap-seviyesi.
  const hesapDurumuPanele = !canliErisim && (erisimRed === 'locked' || erisimRed === 'pending' || erisimRed === 'kvkk');
  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      window.location.href = PANEL_LOGIN;
    } else if (hesapDurumuPanele) {
      window.location.href = PANEL_URL;
    }
  }, [isLoading, isAuthenticated, hesapDurumuPanele]);

  if (isLoading) {
    return <CyMesaj metin="Yükleniyor…" />;
  }

  if (!isAuthenticated) {
    return <CyMesaj metin="Panele yönlendiriliyorsunuz…" />;
  }

  // [DURUM] Kimlik var ama merkezi Canlı Yayın erişimi yok. Kilit/onay -> panele (yukarıdaki effect);
  // uygulama-izni (p_cy=0) -> CY logolu erişim-yok ekranı. Bayrak kapalıyken canliErisim daima true.
  if (!canliErisim) {
    if (hesapDurumuPanele) {
      return <CyMesaj metin="Panele yönlendiriliyorsunuz…" />;
    }
    return <ErisimYok />;
  }

  return <>{children}</>;
};

export default ProtectedRoute;
