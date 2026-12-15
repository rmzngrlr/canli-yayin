import React, { createContext, useState, useEffect, useContext } from 'react';

interface AuthContextType {
  token: string | null;
  username: string | null;
  isAdmin: boolean;
  canliErisim: boolean;      // [FAZ 5d] merkezi p_cy izni (bayrak kapaliyken daima true)
  erisimRed: string | null;  // [FAZ 5d] erisim yoksa sebep: 'pcy' | 'locked' | 'pending'
  needsSetup: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (token: string, username: string, isAdmin?: boolean, needsSetup?: boolean) => void;
  logout: () => void;
  markSetupComplete: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const getAuthToken = () => {
  return localStorage.getItem('auth_token');
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [canliErisim, setCanliErisim] = useState<boolean>(true);
  const [erisimRed, setErisimRed] = useState<string | null>(null);
  const [izinZorunlu, setIzinZorunlu] = useState<boolean>(false);  // [FAZ 5d] CY_IZIN_ZORUNLU açık mı (canlı yoklama için)
  const [needsSetup, setNeedsSetup] = useState<boolean>(false);
  const [authed, setAuthed] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState(true);

  // [SSO] Açılış kimlik çözümü:
  //  1) BİRİNCİL — panel'in httponly sso_session çerezi: aynı-köken /api/auth/me çağrısı
  //     çerezi otomatik taşır. Başarılıysa SSO modundayız (token YOK, çağrılar çerezle).
  //  2) YEDEK — gizli /login ile alınmış localStorage Bearer token'ı (SSO bozulursa).
  //  3) İkisi de yoksa kimliksiz → ProtectedRoute panel login'e yönlendirir.
  useEffect(() => {
    let iptal = false;

    const bootstrap = async () => {
      // 1) SSO çerezi (BİRİNCİL) — Authorization YOK, sadece çerez. (Bayat Bearer token SSO'yu
      //    gölgelemesin diye önce saf çerez denenir.) [FAZ 5d] canliErisim/erisimRed okunur.
      try {
        const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
        if (r.ok) {
          const d = await r.json();
          if (!iptal && d && d.username) {
            setToken(null);          // SSO modunda Bearer yok
            setUsername(d.username);
            setIsAdmin(!!d.isAdmin);
            setCanliErisim(d.canliErisim !== false);
            setErisimRed(d.erisimRed || null);
            setIzinZorunlu(!!d.izinZorunlu);
            setNeedsSetup(false);    // yerel şifre/güvenlik kurulumu SSO'da anlamsız
            setAuthed(true);
            setIsLoading(false);
            return;
          }
        }
      } catch {
        /* ağ/backend hatası → Bearer yedeğine düş */
      }

      // 2) Bearer yedeği (localStorage) — /me'yi token ile dene (canlı isAdmin + [FAZ 5d] canliErisim).
      const storedToken = localStorage.getItem('auth_token');
      const storedUsername = localStorage.getItem('auth_username');
      if (!iptal && storedToken && storedUsername) {
        try {
          const r2 = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${storedToken}` } });
          if (r2.ok) {
            const d2 = await r2.json();
            if (!iptal && d2 && d2.username) {
              setToken(storedToken);
              setUsername(d2.username);
              setIsAdmin(!!d2.isAdmin);
              setCanliErisim(d2.canliErisim !== false);
              setErisimRed(d2.erisimRed || null);
              setIzinZorunlu(!!d2.izinZorunlu);
              setNeedsSetup(localStorage.getItem('auth_needs_setup') === '1');
              setAuthed(true);
              setIsLoading(false);
              return;
            }
          }
        } catch {
          /* ağ hatası → aşağıda localStorage ile yine de gir */
        }
        // /me başarısız (ağ) → localStorage ile gir (gerçek kapı sunucuda requirePcy ile korunur).
        if (!iptal) {
          setToken(storedToken);
          setUsername(storedUsername);
          setIsAdmin(localStorage.getItem('auth_is_admin') === '1');
          setNeedsSetup(localStorage.getItem('auth_needs_setup') === '1');
          setAuthed(true);
          setIsLoading(false);
          return;
        }
      }

      // 3) Kimlik yok
      if (!iptal) setIsLoading(false);
    };

    bootstrap();
    return () => { iptal = true; };
  }, []);

  // [FAZ 5d] CANLI izin yoklaması: kullanıcı CY'deyken admin Canlı Yayın toggle'ını (p_cy) kapatırsa
  // — veya hesap kilit/onay durumu değişirse — POLL_MS'de bir /me tekrar sorulur. canliErisim=false
  // olunca ProtectedRoute kilit ekranına geçer; admin tekrar açarsa erişim KENDİLİĞİNDEN döner.
  // YALNIZ izinZorunlu (CY_IZIN_ZORUNLU) açıkken çalışır → bayrak kapalıyken yeni ağ trafiği YOK.
  useEffect(() => {
    if (!authed || !izinZorunlu) return;
    let durdu = false;
    const POLL_MS = 3000;   // hizli yoklama = toggle degisimi refresh'siz ~aninda yansisin
    const yokla = async () => {
      try {
        const headers: Record<string, string> = {};
        if (token) headers['Authorization'] = `Bearer ${token}`;
        const r = await fetch('/api/auth/me', { credentials: 'same-origin', headers });
        if (durdu || !r.ok) return;   // ağ/oturum hatası → mevcut durumu koru (yanlış kilit yok)
        const d = await r.json();
        if (durdu || !d) return;
        setCanliErisim(d.canliErisim !== false);
        setErisimRed(d.erisimRed || null);
        setIsAdmin(!!d.isAdmin);
      } catch {
        /* ağ hatası → yok say, bir sonraki yoklama düzeltir */
      }
    };
    yokla();                         // mount'ta HEMEN bir kez (interval'i bekleme)
    const id = setInterval(yokla, POLL_MS);
    // Sekme tekrar görünür/odaklı olunca ANINDA kontrol (arka plandayken kaçan değişimi yakalar).
    const gorunurluk = () => { if (document.visibilityState === 'visible') yokla(); };
    document.addEventListener('visibilitychange', gorunurluk);
    window.addEventListener('focus', gorunurluk);
    return () => {
      durdu = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', gorunurluk);
      window.removeEventListener('focus', gorunurluk);
    };
  }, [authed, izinZorunlu, token]);

  const login = (newToken: string, newUsername: string, admin = false, setup = false) => {
    setToken(newToken);
    setUsername(newUsername);
    setIsAdmin(admin);
    setCanliErisim(true);   // [FAZ 5d] iyimser; bir sonraki /me gerçek p_cy durumunu getirir
    setErisimRed(null);
    setNeedsSetup(setup);
    setAuthed(true);
    localStorage.setItem('auth_token', newToken);
    localStorage.setItem('auth_username', newUsername);
    localStorage.setItem('auth_is_admin', admin ? '1' : '0');
    localStorage.setItem('auth_needs_setup', setup ? '1' : '0');
  };

  const logout = () => {
    setToken(null);
    setUsername(null);
    setIsAdmin(false);
    setCanliErisim(true);
    setErisimRed(null);
    setNeedsSetup(false);
    setAuthed(false);
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_username');
    localStorage.removeItem('auth_is_admin');
    localStorage.removeItem('auth_needs_setup');
  };

  // Kullanıcı ilk kurulumu (güvenlik sorusu/şifre) tamamlayınca banner'ı kaldırmak için.
  const markSetupComplete = () => {
    setNeedsSetup(false);
    localStorage.setItem('auth_needs_setup', '0');
  };

  return (
    <AuthContext.Provider value={{ token, username, isAdmin, canliErisim, erisimRed, needsSetup, isAuthenticated: authed, isLoading, login, logout, markSetupComplete }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
