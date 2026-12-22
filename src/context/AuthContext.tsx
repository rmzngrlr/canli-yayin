import React, { createContext, useState, useEffect, useContext } from 'react';

interface AuthContextType {
  token: string | null;
  username: string | null;
  isAdmin: boolean;
  canliErisim: boolean;      // [FAZ 5d] merkezi p_cy izni (bayrak kapaliyken daima true)
  canliKayit: boolean;       // [CY KAYIT] p_cy_rec kayit izni (izlemeden BAGIMSIZ; admin daima true; fail-closed default false)
  kayitTalep: boolean;       // [KAYIT TALEBI] req_cy_rec bekliyor mu -> kayit modali "iletildi" durumu (admin izin/iptal edince poll ile aninda doner)
  eklentiIzin: boolean;      // [EKLENTI IZNI] p_ext — admin eklenti iznini kapatinca gosterge GX gibi "izin yok" (default true: yanlis-alarm flash yok)
  erisimRed: string | null;  // [FAZ 5d] erisim yoksa sebep: 'pcy' | 'locked' | 'pending' | 'kvkk'
  cokProgram: boolean;       // [PANEL BUTONU] kullanicinin >=2 programi var mi -> pill'de panel kisayolu
  needsSetup: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  logout: () => void;
  markSetupComplete: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [canliErisim, setCanliErisim] = useState<boolean>(true);
  const [canliKayit, setCanliKayit] = useState<boolean>(false);   // [CY KAYIT] fail-closed: /me onaylayana dek kayit dugmesi gizli
  const [kayitTalep, setKayitTalep] = useState<boolean>(false);   // [KAYIT TALEBI] bekleyen kayit izni talebi (req_cy_rec); poll ile tazelenir
  const [eklentiIzin, setEklentiIzin] = useState<boolean>(true);   // [EKLENTI IZNI] gosterge dot'u icin (gate degil); default TRUE -> ilk yuklemede yanlis "izin yok" flash'i olmasin
  const [erisimRed, setErisimRed] = useState<string | null>(null);
  const [cokProgram, setCokProgram] = useState<boolean>(false);
  const [izinZorunlu, setIzinZorunlu] = useState<boolean>(false);  // [FAZ 5d] CY_IZIN_ZORUNLU açık mı (canlı yoklama için)
  const [needsSetup, setNeedsSetup] = useState<boolean>(false);
  const [authed, setAuthed] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState(true);

  // [SSO / TEK GIRIS] Açılış kimlik çözümü = YALNIZ panel'in httponly sso_session çerezi.
  // Aynı-köken /api/auth/me çağrısı çerezi otomatik taşır; başarılıysa SSO modundayız (Bearer YOK).
  // Yerel login emekli edildiği için localStorage Bearer YEDEĞİ KALDIRILDI (bayat token kimlik VEREMEZ).
  // Çerez yok/geçersizse kimliksiz → ProtectedRoute panel.rgmedya.tr/login'e yönlendirir.
  useEffect(() => {
    let iptal = false;

    const bootstrap = async () => {
      try {
        const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
        if (r.ok) {
          const d = await r.json();
          if (!iptal && d && d.username) {
            setToken(null);          // SSO modunda Bearer yok (çağrılar çerezle)
            setUsername(d.username);
            setIsAdmin(!!d.isAdmin);
            setCanliErisim(d.canliErisim !== false);
            setCanliKayit(d.canliKayit === true);   // [CY KAYIT] yalniz TRUE ise kayit dugmesi gorunur (admin daima true)
            setKayitTalep(d.kayitTalep === true);    // [KAYIT TALEBI] bekleyen talep -> modal "iletildi"
            setEklentiIzin(d.eklentiIzin !== false); // [EKLENTI IZNI] FALSE ise gosterge "izin yok" (GX gibi)
            setErisimRed(d.erisimRed || null);
            setCokProgram(!!d.cokProgram);
            setIzinZorunlu(!!d.izinZorunlu);
            setNeedsSetup(false);    // yerel şifre/güvenlik kurulumu SSO'da anlamsız
            setAuthed(true);
            setIsLoading(false);
            return;
          }
        }
      } catch {
        /* ağ/backend hatası → kimliksiz; ProtectedRoute panele yönlendirir */
      }
      // Kimlik yok (çerez geçersiz/yok) → ProtectedRoute panel login'e atar.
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
        setCanliKayit(d.canliKayit === true);   // [CY KAYIT] admin kayit iznini degistirirse canli yansisin (izinZorunlu açıkken; kapalıyken sonraki açılışta)
        setKayitTalep(d.kayitTalep === true);    // [KAYIT TALEBI] admin izin verince/iptal edince modal butonu ~aninda yansisin
        setEklentiIzin(d.eklentiIzin !== false); // [EKLENTI IZNI] admin eklenti iznini kapatinca gosterge canli "izin yok"a gecsin
        setErisimRed(d.erisimRed || null);
        setIsAdmin(!!d.isAdmin);
        setCokProgram(!!d.cokProgram);   // [PANEL BUTONU] admin program atar/kaldirirsa canli yansisin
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

  // [VARLIK NABZI] CY açıkken periyodik hafif ping → merkezî last_seen tazele (admin "Son görülme" CY'yi de
  // yansıtsın; CY eskiden last_seen'e dokunmuyordu). İzin yoklamasından (yukarıdaki) AYRI + CY_IZIN_ZORUNLU'den
  // BAĞIMSIZ; backend'de yalnız last_seen UPDATE (hafif). Admin yeşil-nokta eşiği 120sn → 45sn bir kayıp beat'e dayanıklı.
  useEffect(() => {
    if (!authed) return;
    let durdu = false;
    const PING_MS = 45000;
    const pingle = () => {
      try {
        const headers: Record<string, string> = {};
        if (token) headers['Authorization'] = `Bearer ${token}`;
        fetch('/api/auth/ping', { method: 'POST', credentials: 'same-origin', headers }).catch(() => { /* yoksay */ });
      } catch { /* yoksay */ }
    };
    pingle();                        // mount'ta HEMEN (açılış anında görünür ol)
    const id = setInterval(pingle, PING_MS);
    // Sekme tekrar görünür/odaklı olunca ANINDA tazele (arka plandan dönüşte gecikme olmasın).
    const gorunur = () => { if (!durdu && document.visibilityState === 'visible') pingle(); };
    document.addEventListener('visibilitychange', gorunur);
    window.addEventListener('focus', gorunur);
    return () => {
      durdu = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', gorunur);
      window.removeEventListener('focus', gorunur);
    };
  }, [authed, token]);

  const logout = () => {
    setToken(null);
    setUsername(null);
    setIsAdmin(false);
    setCanliErisim(true);
    setCanliKayit(false);
    setErisimRed(null);
    setCokProgram(false);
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
    <AuthContext.Provider value={{ token, username, isAdmin, canliErisim, canliKayit, kayitTalep, eklentiIzin, erisimRed, cokProgram, needsSetup, isAuthenticated: authed, isLoading, logout, markSetupComplete }}>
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
