import React, { useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { PANEL_LOGIN } from '../ssoConfig';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

// [SSO] Kimlik yoksa artık yerel /login'e DEĞİL, panel'in giriş sayfasına yönlendirir
// (panel = kimlik otoritesi). Gizli yedek /login rotası hâlâ elle açılabilir (App.jsx),
// ama korumalı sayfalara erişim panel girişinden geçer.
const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { isAuthenticated, isLoading } = useAuth();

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

  return <>{children}</>;
};

export default ProtectedRoute;
