import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Dashboard from './pages/Dashboard';

function App() {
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
