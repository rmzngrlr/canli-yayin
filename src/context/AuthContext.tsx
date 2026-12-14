import React, { createContext, useState, useEffect, useContext } from 'react';

interface AuthContextType {
  token: string | null;
  username: string | null;
  isAdmin: boolean;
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
      // 1) SSO çerezi (birincil)
      try {
        const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
        if (r.ok) {
          const d = await r.json();
          if (!iptal && d && d.username) {
            setToken(null);          // SSO modunda Bearer yok
            setUsername(d.username);
            setIsAdmin(!!d.isAdmin);
            setNeedsSetup(false);    // yerel şifre/güvenlik kurulumu SSO'da anlamsız
            setAuthed(true);
            setIsLoading(false);
            return;
          }
        }
      } catch {
        /* ağ/backend hatası → Bearer yedeğine düş */
      }

      // 2) Bearer yedeği (localStorage)
      const storedToken = localStorage.getItem('auth_token');
      const storedUsername = localStorage.getItem('auth_username');
      if (!iptal && storedToken && storedUsername) {
        setToken(storedToken);
        setUsername(storedUsername);
        setIsAdmin(localStorage.getItem('auth_is_admin') === '1');
        setNeedsSetup(localStorage.getItem('auth_needs_setup') === '1');
        setAuthed(true);
        setIsLoading(false);
        return;
      }

      // 3) Kimlik yok
      if (!iptal) setIsLoading(false);
    };

    bootstrap();
    return () => { iptal = true; };
  }, []);

  const login = (newToken: string, newUsername: string, admin = false, setup = false) => {
    setToken(newToken);
    setUsername(newUsername);
    setIsAdmin(admin);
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
    <AuthContext.Provider value={{ token, username, isAdmin, needsSetup, isAuthenticated: authed, isLoading, login, logout, markSetupComplete }}>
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
