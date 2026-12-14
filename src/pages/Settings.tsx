import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Settings as SettingsIcon, LogOut, ArrowLeft, Lock, Save, AlertCircle, CheckCircle, Sun, Moon, ShieldQuestion, Users, Tv } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { authHeader, PANEL_URL } from '../ssoConfig';
import UserManagement from '../components/UserManagement';
import PresetChannels from '../components/PresetChannels';

const API_URL = '/api';

type TabKey = 'account' | 'users' | 'presets';

const SECURITY_QUESTIONS = [
  'Annenizin kızlık soyadı nedir?',
  'İlk evcil hayvanınızın adı nedir?',
  'İlkokul öğretmeninizin adı nedir?',
  'En sevdiğiniz yemek nedir?',
];

const Settings: React.FC = () => {
  const { token, username, isAdmin, needsSetup, logout, markSetupComplete } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<TabKey>('account');

  // Tema (kaynak: document.documentElement.dataset.theme + localStorage 'theme')
  const [theme, setTheme] = useState(() =>
    (typeof document !== 'undefined' && document.documentElement.dataset.theme) || 'dark'
  );
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
  };

  const handleLogout = () => {
    logout();
    // [SSO] Gerçek çıkış panel'de olur (sso_session çerezi panel'in; httponly → JS silemez).
    // Yerel Bearer yedeği temizlendi; kullanıcı panel portalına yönlendirilir.
    window.location.href = PANEL_URL;
  };

  // --- Şifre değiştir ---
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwSuccess, setPwSuccess] = useState('');
  const [pwLoading, setPwLoading] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(''); setPwSuccess(''); setPwLoading(true);
    try {
      const res = await fetch(`${API_URL}/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(token) },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Şifre değiştirilemedi');
      setPwSuccess('Şifreniz başarıyla değiştirildi.');
      setCurrentPassword(''); setNewPassword('');
    } catch (err: any) {
      setPwError(err.message);
    } finally {
      setPwLoading(false);
    }
  };

  // --- Güvenlik sorusu / ilk kurulum ---
  const [secQuestion, setSecQuestion] = useState(SECURITY_QUESTIONS[0]);
  const [secAnswer, setSecAnswer] = useState('');
  const [setupPassword, setSetupPassword] = useState(''); // ilk kurulumda opsiyonel yeni şifre
  const [secError, setSecError] = useState('');
  const [secSuccess, setSecSuccess] = useState('');
  const [secLoading, setSecLoading] = useState(false);

  const handleSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecError(''); setSecSuccess(''); setSecLoading(true);
    try {
      const endpoint = needsSetup ? 'complete-setup' : 'set-security-question';
      const body: any = { securityQuestion: secQuestion, securityAnswer: secAnswer };
      if (needsSetup && setupPassword) body.newPassword = setupPassword;
      const res = await fetch(`${API_URL}/auth/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(token) },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Kaydedilemedi');
      setSecSuccess(needsSetup ? 'Hesap kurulumu tamamlandı.' : 'Güvenlik sorusu güncellendi.');
      setSecAnswer(''); setSetupPassword('');
      if (needsSetup) markSetupComplete();
    } catch (err: any) {
      setSecError(err.message);
    } finally {
      setSecLoading(false);
    }
  };

  const TABS: Array<{ key: TabKey; label: string; icon: React.ElementType }> = [
    { key: 'account', label: 'Güvenlik', icon: Lock },
    ...(isAdmin
      ? [
          { key: 'users' as TabKey, label: 'Kullanıcılar', icon: Users },
          { key: 'presets' as TabKey, label: 'Hazır Kanallar', icon: Tv },
        ]
      : []),
  ];

  return (
    <div className="settings-container">
      <div className="settings-header">
        <Link to="/" className="back-link">
          <ArrowLeft size={16} /> Panele Dön
        </Link>
        <div className="user-info">
          <span>Merhaba, <strong>{username}</strong></span>
          <button
            onClick={toggleTheme}
            className="icon-btn"
            title={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
          >
            {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
          </button>
          <button onClick={handleLogout} className="logout-btn">
            <LogOut size={16} /> Çıkış Yap
          </button>
        </div>
      </div>

      <header className="settings-pagehead">
        <span className="settings-pagehead-icon">
          <SettingsIcon size={24} />
        </span>
        <div>
          <h1>Hesap Ayarları</h1>
          <p>
            {isAdmin
              ? 'Güvenlik, kullanıcılar ve hazır kanallar.'
              : 'Güvenlik ve hesap ayarların.'}
          </p>
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-tabs">
            {TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.key}
                  type="button"
                  className={`settings-tab ${activeTab === t.key ? 'active' : ''}`}
                  onClick={() => setActiveTab(t.key)}
                >
                  <Icon size={17} />
                  <span>{t.label}</span>
                </button>
              );
            })}
        </nav>

        <div className="settings-card">
          {needsSetup && (
            <div className="auth-alert error">
              <AlertCircle size={18} />
              <span>Hesabını güvene al: <strong>Güvenlik Sorusu</strong> sekmesinden güvenlik sorunu (ve istersen yeni şifreni) belirle.</span>
            </div>
          )}

          <div className="settings-tab-content">
            {/* Şifre Değiştir */}
            {activeTab === 'account' && (
              <div className="settings-section">
                <h3>Şifre Değiştir</h3>
                {pwError && <div className="auth-alert error"><AlertCircle size={18} /><span>{pwError}</span></div>}
                {pwSuccess && <div className="auth-alert success"><CheckCircle size={18} /><span>{pwSuccess}</span></div>}
                <form onSubmit={handleChangePassword} className="settings-form">
                  <div className="form-group">
                    <label>Mevcut Şifre</label>
                    <div className="input-with-icon">
                      <Lock size={18} />
                      <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required placeholder="Şu anki şifreniz" />
                    </div>
                  </div>
                  <div className="form-group">
                    <label>Yeni Şifre</label>
                    <div className="input-with-icon">
                      <Lock size={18} />
                      <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required placeholder="Yeni şifreniz" />
                    </div>
                  </div>
                  <button type="submit" disabled={pwLoading} className="save-btn">
                    <Save size={18} /> {pwLoading ? 'Kaydediliyor...' : 'Şifreyi Güncelle'}
                  </button>
                </form>
              </div>
            )}

            {/* Güvenlik Sorusu / İlk Kurulum */}
            {activeTab === 'account' && (
              <div className="settings-section">
                <h3>{needsSetup ? 'Hesap Kurulumu' : 'Güvenlik Sorusu'}</h3>
                {secError && <div className="auth-alert error"><AlertCircle size={18} /><span>{secError}</span></div>}
                {secSuccess && <div className="auth-alert success"><CheckCircle size={18} /><span>{secSuccess}</span></div>}
                <form onSubmit={handleSecurity} className="settings-form">
                  {needsSetup && (
                    <div className="form-group">
                      <label>Yeni Şifre (opsiyonel)</label>
                      <div className="input-with-icon">
                        <Lock size={18} />
                        <input type="password" value={setupPassword} onChange={(e) => setSetupPassword(e.target.value)} placeholder="Kendi şifreni belirle (boş bırakabilirsin)" />
                      </div>
                    </div>
                  )}
                  <div className="form-group">
                    <label>Güvenlik Sorusu</label>
                    <select className="select-input" value={secQuestion} onChange={(e) => setSecQuestion(e.target.value)}>
                      {SECURITY_QUESTIONS.map((q) => <option key={q} value={q}>{q}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Cevap</label>
                    <div className="input-with-icon">
                      <ShieldQuestion size={18} />
                      <input type="text" value={secAnswer} onChange={(e) => setSecAnswer(e.target.value)} required placeholder="Cevabınız" />
                    </div>
                  </div>
                  <button type="submit" disabled={secLoading} className="save-btn">
                    <Save size={18} /> {secLoading ? 'Kaydediliyor...' : (needsSetup ? 'Kurulumu Tamamla' : 'Güvenlik Sorusunu Kaydet')}
                  </button>
                </form>
              </div>
            )}

            {/* Admin: Kullanıcı Yönetimi */}
            {activeTab === 'users' && isAdmin && <UserManagement token={token} currentUsername={username} />}

            {/* Admin: Hazır Kanallar */}
            {activeTab === 'presets' && isAdmin && <PresetChannels token={token} />}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Settings;
