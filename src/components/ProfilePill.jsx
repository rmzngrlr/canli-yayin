import React, { useState, useEffect, useRef } from 'react';
import { Maximize, Minimize, LogOut, Sun, Moon, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PANEL_URL, PANEL_AYARLAR, PANEL_LOGIN } from '../ssoConfig';

/*
 * [PROFIL PILL] Panel/GörüntüX profil hapının CY karşılığı — footer'da ("MŞ'nin Tensipleriyle..." satırı),
 * SOLDA ama SAĞA doğru açılır (buton solda, menü sağına genişler). Yapı GörüntüX ile aynı:
 *   [ad+avatar] → [Panel (>=2 program)] · [dişli → alt-menü: Hesap ayarları + Tema + Tam ekran] · [Çıkış]
 * Admin/Yönetim butonu KALDIRILDI (panel.rgmedya.tr'de admin zaten var). Tema = data-theme + localStorage 'theme'
 * (index.html ile aynı anahtar). Tam ekran ControlPanel'den prop ile sürülür. Kimlik useAuth() (SSO çerezi).
 */
export default function ProfilePill({ isFullscreen, onToggleFullscreen }) {
  const { username, cokProgram, logout } = useAuth();
  const [open, setOpen] = useState(false);   // pill akordiyonu açık mı
  const [gear, setGear] = useState(false);   // dişli alt-menüsü açık mı
  const [dark, setDark] = useState(() => {
    try { return (document.documentElement.dataset.theme || 'dark') !== 'light'; } catch (e) { return true; }
  });
  const ref = useRef(null);

  // Dış tıklama pill'i (ve alt-menüyü) kapatır.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (ref.current && !ref.current.contains(e.target)) { setOpen(false); setGear(false); }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // [TEMA] data-theme="light"/"dark" + localStorage 'theme' (index.html ön-yükleme anahtarıyla aynı).
  const temaDegis = () => {
    let cur = 'dark';
    try { cur = document.documentElement.dataset.theme || 'dark'; } catch (e) { /* yut */ }
    const next = cur === 'light' ? 'dark' : 'light';
    try { document.documentElement.dataset.theme = next; localStorage.setItem('theme', next); } catch (e) { /* yut */ }
    setDark(next !== 'light');
  };

  // [SSO ÇIKIŞ] Yerel durumu temizle + backend sso_session çerezini sil → panel girişine dön.
  const cikis = () => {
    try { logout(); } catch (e) { /* yut */ }
    fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
      .then(() => { window.location.href = PANEL_LOGIN; })
      .catch(() => { window.location.href = PANEL_LOGIN; });
  };

  const ad = username || '';
  const bas = ad ? ad.charAt(0).toUpperCase() : '?';

  return (
    <div className={`profile-pill pp-right ${open ? 'open' : ''}`} ref={ref}>
      {/* Tetikleyici SOLDA — menü sağına açılır. */}
      <button
        type="button"
        className="pp-btn"
        aria-label="Profil menüsü"
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); if (open) setGear(false); }}
      >
        <span className="pp-av">{bas}</span>
        <span className="pp-ad">{ad || '—'}</span>
      </button>

      <div className="pp-menu">
        {/* [KANONİK SIRA] her projede aynı: [dişli → (Tema, Tam ekran, Hesap ayarları)] · [Panel] · [Çıkış]. */}
        {/* [DİŞLİ → ALT-MENÜ] GörüntüX gibi: tıklayınca Tema + Tam ekran + Hesap ayarları yukarı açılır. */}
        <div className="pp-ayar-wrap">
          <button
            type="button"
            className={`pp-item pp-gear ${gear ? 'acik' : ''}`}
            title="Ayarlar"
            aria-label="Ayarlar"
            onClick={(e) => { e.stopPropagation(); setGear((g) => !g); }}
          >
            {/* [CHEVRON] GörüntüX'teki ok-ucu (dişli değil); .acik iken 180° döner. */}
            <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5.5 8l4.5 4.5 4.5-4.5" /></svg>
          </button>
          <div className={`pp-ayar-menu ${gear ? 'open' : ''}`}>
            {/* [CY SIRA] footer'da YUKARI açılır -> Hesap ayarları ÜSTTE, Tema EN ALTTA (dişliye en yakın);
                böylece dişliden-dışa sıra (Tema, Tam ekran, Ayarlar) panel'lerle tutarlı kalır. */}
            <a className="pp-item" href={PANEL_AYARLAR} title="Hesap ayarları" aria-label="Hesap ayarları"><SlidersHorizontal size={17} /></a>
            <button
              type="button"
              className="pp-item"
              title={isFullscreen ? 'Tam Ekrandan Çık' : 'Tam Ekran'}
              aria-label="Tam ekran"
              onClick={() => { if (onToggleFullscreen) onToggleFullscreen(); setGear(false); }}
            >
              {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
            </button>
            <button type="button" className="pp-item" title="Temayı değiştir" aria-label="Tema" onClick={temaDegis}>
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </div>

        {cokProgram && (
          <>
            <span className="pp-sep" />
            {/* [PANEL LOGOSU] panel.rgmedya.tr'nin mavi 4-kare logosu (assets/logos/panel.svg birebir). */}
            <a className="pp-item pp-panel" href={PANEL_URL} title="Panel" aria-label="Panel">
              <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><rect x="4" y="4" width="18" height="18" rx="5" fill="#1d9bf0" /><rect x="26" y="4" width="18" height="18" rx="5" fill="#1d9bf0" opacity="0.5" /><rect x="4" y="26" width="18" height="18" rx="5" fill="#1d9bf0" opacity="0.5" /><rect x="26" y="26" width="18" height="18" rx="5" fill="#1d9bf0" /></svg>
            </a>
          </>
        )}

        <span className="pp-sep" />
        <button type="button" className="pp-item pp-cikis" title="Çıkış yap" aria-label="Çıkış" onClick={cikis}>
          <LogOut size={17} />
        </button>
      </div>
    </div>
  );
}
