import React, { useState, useEffect, useRef } from 'react';
import { Shield, Settings, Maximize, Minimize, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PANEL_ADMIN, PANEL_AYARLAR, PANEL_LOGIN } from '../ssoConfig';

/*
 * [PROFIL PILL] Panel/portal profil hapının CY karşılığı. Kontrol paneli header'ında, eski
 * Ayarlar + Tam ekran butonlarının yerine gelir. Menü: (admin) Yönetim + Ayarlar + Tam ekran + Çıkış.
 * Kimlik useAuth()'tan (SSO sso_session çerezi). Tam ekran ControlPanel'den prop ile sürülür.
 */
export default function ProfilePill({ isFullscreen, onToggleFullscreen }) {
  const { username, isAdmin, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  // Dış tıklama menüyü kapatır.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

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
    <div className={`profile-pill ${open ? 'open' : ''}`} ref={ref}>
      <div className="pp-menu">
        {isAdmin && (
          <>
            <a className="pp-item" href={PANEL_ADMIN} title="Yönetim" aria-label="Yönetim"><Shield size={17} /></a>
            <span className="pp-sep" />
          </>
        )}
        <a className="pp-item" href={PANEL_AYARLAR} title="Ayarlar" aria-label="Ayarlar"><Settings size={17} /></a>
        <span className="pp-sep" />
        <button
          type="button"
          className="pp-item"
          title={isFullscreen ? 'Tam Ekrandan Çık' : 'Tam Ekran'}
          aria-label="Tam ekran"
          onClick={() => { if (onToggleFullscreen) onToggleFullscreen(); setOpen(false); }}
        >
          {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
        </button>
        <span className="pp-sep" />
        <button type="button" className="pp-item pp-cikis" title="Çıkış yap" aria-label="Çıkış" onClick={cikis}>
          <LogOut size={17} />
        </button>
      </div>
      <button
        type="button"
        className="pp-btn"
        aria-label="Profil menüsü"
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
      >
        <span className="pp-ad">{ad || '—'}</span>
        <span className="pp-av">{bas}</span>
      </button>
    </div>
  );
}
