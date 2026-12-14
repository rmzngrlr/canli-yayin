import React, { useState, useEffect, useCallback } from 'react';
import { UserPlus, Trash2, KeyRound, ShieldCheck, AlertCircle, CheckCircle, Users } from 'lucide-react';
import { authHeader } from '../ssoConfig';

const API_URL = '/api';

interface UserRow {
  id: number;
  username: string;
  isAdmin: boolean;
  hasSetup: boolean;
}

interface Props {
  token: string | null;
  currentUsername: string | null;
}

const UserManagement: React.FC<Props> = ({ token, currentUsername }) => {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resettingId, setResettingId] = useState<number | null>(null);
  const [resetValue, setResetValue] = useState('');

  const headers = () => ({
    'Content-Type': 'application/json',
    ...authHeader(token),
  });

  const loadUsers = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/auth/users`, {
        headers: authHeader(token),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Kullanıcılar yüklenemedi');
      setUsers(data.users);
    } catch (err: any) {
      setError(err.message);
    }
  }, [token]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const addUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      const res = await fetch(`${API_URL}/auth/users`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ username: newUsername.trim(), password: newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Kullanıcı eklenemedi');
      setSuccess(`"${newUsername.trim()}" eklendi. İlk girişte güvenlik sorusunu ve şifresini kendisi belirleyecek.`);
      setNewUsername(''); setNewPassword('');
      loadUsers();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const deleteUser = async (u: UserRow) => {
    if (!window.confirm(`"${u.username}" kullanıcısını silmek istediğine emin misin? Bu işlem geri alınamaz.`)) return;
    setError(''); setSuccess('');
    try {
      const res = await fetch(`${API_URL}/auth/users/${u.id}`, {
        method: 'DELETE',
        headers: headers(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Silinemedi');
      setSuccess(`"${u.username}" silindi.`);
      loadUsers();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const submitReset = async (u: UserRow) => {
    if (!resetValue) return;
    setError(''); setSuccess('');
    try {
      const res = await fetch(`${API_URL}/auth/users/${u.id}/reset-password`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ newPassword: resetValue }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sıfırlanamadı');
      setSuccess(`"${u.username}" şifresi sıfırlandı. Kullanıcı yeni şifreyle girip kurulumu tekrar yapacak.`);
      setResettingId(null); setResetValue('');
      loadUsers();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="settings-section user-mgmt">
      <h3><Users size={18} /> Kullanıcı Yönetimi</h3>
      {error && <div className="auth-alert error"><AlertCircle size={18} /><span>{error}</span></div>}
      {success && <div className="auth-alert success"><CheckCircle size={18} /><span>{success}</span></div>}

      <ul className="user-list">
        {users.map((u) => (
          <li key={u.id} className="user-row">
            <div className="user-row-main">
              <span className="user-row-name">
                {u.username}
                {u.isAdmin && <span className="user-badge admin"><ShieldCheck size={12} /> admin</span>}
                {!u.isAdmin && !u.hasSetup && <span className="user-badge pending">kurulum bekliyor</span>}
              </span>
              {!u.isAdmin && u.username !== currentUsername && (
                <div className="user-row-actions">
                  <button
                    className="action-btn"
                    title="Şifre sıfırla"
                    onClick={() => { setResettingId(resettingId === u.id ? null : u.id); setResetValue(''); }}
                  >
                    <KeyRound size={16} />
                  </button>
                  <button className="action-btn remove-btn" title="Kullanıcıyı sil" onClick={() => deleteUser(u)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
            </div>
            {resettingId === u.id && (
              <div className="user-reset-row">
                <input
                  type="text"
                  value={resetValue}
                  onChange={(e) => setResetValue(e.target.value)}
                  placeholder="Yeni geçici şifre"
                  className="text-input"
                />
                <button className="save-btn compact" onClick={() => submitReset(u)}>Sıfırla</button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <form onSubmit={addUser} className="settings-form new-user-form">
        <h4><UserPlus size={15} /> Yeni Kullanıcı</h4>
        <div className="form-group">
          <label>Kullanıcı Adı</label>
          <input type="text" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} required placeholder="kullaniciadi" className="text-input" />
        </div>
        <div className="form-group">
          <label>Geçici Şifre</label>
          <input type="text" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required placeholder="geçici şifre (kullanıcıya ilet)" className="text-input" />
        </div>
        <button type="submit" className="save-btn"><UserPlus size={16} /> Kullanıcı Ekle</button>
      </form>
    </div>
  );
};

export default UserManagement;
