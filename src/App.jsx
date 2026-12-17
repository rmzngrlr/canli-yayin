import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Dashboard from './pages/Dashboard';
import { kurGlobalTooltip } from './utils/globalTooltip';

function App() {
  // [TOOLTIP] Tema-uyumlu özel tooltip motorunu bir kez kur (native 'title' yerine); panel/GX ile aynı davranış.
  useEffect(() => kurGlobalTooltip(), []);
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* [TEK GIRIS] CY kendi /login + /forgot-password sayfalari EMEKLI. Tek kimlik = panel.rgmedya.tr.
              Bilinmeyen tum yollar (eski /login, /forgot-password dahil) '*' ile '/'e dusurulur;
              ProtectedRoute kimliksizi panel.rgmedya.tr/login'e yonlendirir. */}
          <Route path="/" element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          } />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
