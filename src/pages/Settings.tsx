import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Settings as SettingsIcon, LogOut, ArrowLeft, Lock, Save, AlertCircle, CheckCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const API_URL = '/api';

const Settings: React.FC = () => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const { token, username, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Şifre değiştirilemedi');
      }

      setSuccess('Şifreniz başarıyla değiştirildi.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="settings-container">
      <div className="settings-header">
        <Link to="/" className="back-link">
          <ArrowLeft size={20} /> Panele Dön
        </Link>
        <div className="user-info">
          <span>Merhaba, <strong>{username}</strong></span>
          <button onClick={handleLogout} className="logout-btn">
            <LogOut size={16} /> Çıkış Yap
          </button>
        </div>
      </div>

      <div className="settings-card">
        <div className="card-header">
          <SettingsIcon size={24} />
          <h2>Hesap Ayarları</h2>
        </div>

        {error && (
          <div className="auth-alert error">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="auth-alert success">
            <CheckCircle size={18} />
            <span>{success}</span>
          </div>
        )}

        <div className="settings-section">
          <h3>Şifre Değiştir</h3>
          <form onSubmit={handleChangePassword} className="settings-form">
            <div className="form-group">
              <label>Mevcut Şifre</label>
              <div className="input-with-icon">
                <Lock size={18} />
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  placeholder="Şu anki şifrenizi girin"
                />
              </div>
            </div>

            <div className="form-group">
              <label>Yeni Şifre</label>
              <div className="input-with-icon">
                <Lock size={18} />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  placeholder="Yeni şifrenizi belirleyin"
                />
              </div>
            </div>

            <button type="submit" disabled={loading} className="save-btn">
              <Save size={18} /> {loading ? 'Kaydediliyor...' : 'Şifreyi Güncelle'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default Settings;
