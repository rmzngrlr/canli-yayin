import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { UserPlus, User, Lock, HelpCircle, Key, AlertCircle } from 'lucide-react';

const API_URL = '/api';

const Register: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [securityQuestion, setSecurityQuestion] = useState('Annenizin kızlık soyadı nedir?');
  const [securityAnswer, setSecurityAnswer] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username, password, securityQuestion, securityAnswer }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Kayıt olunamadı');
      }

      navigate('/login');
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
          <UserPlus size={32} className="auth-icon" />
          <h2>Kayıt Ol</h2>
        </div>

        {error && (
          <div className="auth-alert error">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="form-group">
            <label>Kullanıcı Adı</label>
            <div className="input-with-icon">
              <User size={18} />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                placeholder="Kullanıcı adınızı belirleyin"
              />
            </div>
          </div>

          <div className="form-group">
            <label>Şifre</label>
            <div className="input-with-icon">
              <Lock size={18} />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="Güçlü bir şifre belirleyin"
              />
            </div>
          </div>

          <div className="form-group">
            <label>Güvenlik Sorusu</label>
            <div className="input-with-icon">
              <HelpCircle size={18} />
              <select
                value={securityQuestion}
                onChange={(e) => setSecurityQuestion(e.target.value)}
                className="select-input"
              >
                <option value="Annenizin kızlık soyadı nedir?">Annenizin kızlık soyadı nedir?</option>
                <option value="İlk evcil hayvanınızın adı nedir?">İlk evcil hayvanınızın adı nedir?</option>
                <option value="İlkokul öğretmeninizin adı nedir?">İlkokul öğretmeninizin adı nedir?</option>
                <option value="En sevdiğiniz yemek nedir?">En sevdiğiniz yemek nedir?</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label>Güvenlik Sorusu Cevabı</label>
            <div className="input-with-icon">
              <Key size={18} />
              <input
                type="text"
                value={securityAnswer}
                onChange={(e) => setSecurityAnswer(e.target.value)}
                required
                placeholder="Cevabınızı girin (Şifre sıfırlama için gerekli)"
              />
            </div>
          </div>

          <button type="submit" disabled={loading} className="auth-btn">
            {loading ? 'Kayıt Olunuyor...' : 'Kayıt Ol'}
          </button>
        </form>

        <div className="auth-footer">
          Zaten hesabınız var mı? <Link to="/login" className="text-link">Giriş Yap</Link>
        </div>
      </div>
    </div>
  );
};

export default Register;
