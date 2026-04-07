import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { KeyRound, User, Lock, CheckCircle, AlertCircle, ArrowRight } from 'lucide-react';

const API_URL = '/api';

const ForgotPassword: React.FC = () => {
  const [step, setStep] = useState(1);
  const [username, setUsername] = useState('');
  const [securityQuestion, setSecurityQuestion] = useState('');
  const [securityAnswer, setSecurityAnswer] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleFetchQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/auth/security-question/${username}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Kullanıcı bulunamadı');
      }

      setSecurityQuestion(data.securityQuestion);
      setStep(2);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/auth/reset-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username, securityAnswer, newPassword }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Şifre sıfırlanamadı');
      }

      setSuccess('Şifreniz başarıyla güncellendi. Giriş sayfasına yönlendiriliyorsunuz...');
      setTimeout(() => navigate('/login'), 3000);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-header">
          <KeyRound size={32} className="auth-icon" />
          <h2>Şifremi Unuttum</h2>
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

        {step === 1 ? (
          <form onSubmit={handleFetchQuestion} className="auth-form">
            <p className="auth-instruction">Lütfen şifresini sıfırlamak istediğiniz hesabın kullanıcı adını girin.</p>

            <div className="form-group">
              <label>Kullanıcı Adı</label>
              <div className="input-with-icon">
                <User size={18} />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  placeholder="Kullanıcı adınızı girin"
                  disabled={loading}
                />
              </div>
            </div>

            <button type="submit" disabled={loading} className="auth-btn">
              {loading ? 'Sorgulanıyor...' : 'Devam Et'} <ArrowRight size={18} style={{marginLeft: '8px'}}/>
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetPassword} className="auth-form">
            <div className="form-group">
              <label>Güvenlik Sorusu</label>
              <div className="question-box">{securityQuestion}</div>
            </div>

            <div className="form-group">
              <label>Cevabınız</label>
              <input
                type="text"
                value={securityAnswer}
                onChange={(e) => setSecurityAnswer(e.target.value)}
                required
                placeholder="Güvenlik sorusunun cevabı"
              />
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
                  placeholder="Yeni şifrenizi girin"
                />
              </div>
            </div>

            <button type="submit" disabled={loading || !!success} className="auth-btn">
              {loading ? 'Şifre Sıfırlanıyor...' : 'Şifreyi Sıfırla'}
            </button>

            <button type="button" onClick={() => setStep(1)} className="auth-btn-secondary" disabled={!!success}>
              Geri Dön
            </button>
          </form>
        )}

        <div className="auth-footer">
          <Link to="/login" className="text-link">Giriş Sayfasına Dön</Link>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
