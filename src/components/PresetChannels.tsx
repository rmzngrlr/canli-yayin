import React, { useState, useEffect, useCallback } from 'react';
import { Tv, Trash2, Save, Plus, Edit2, X, ArrowUp, ArrowDown, AlertCircle, CheckCircle } from 'lucide-react';
import { authHeader } from '../ssoConfig';

const API_URL = '/api';

interface Preset {
  slug: string;
  name: string;
  type: 'youtube' | 'hls';
  url?: string;
  channelId?: string;
}

interface Props {
  token: string | null;
}

// Düzenleme kutusunda gösterilecek "link": YouTube'da kanal ID, HLS'te m3u8 url.
const linkOf = (p: Preset) => (p.type === 'youtube' ? (p.channelId || '') : (p.url || ''));

const PresetChannels: React.FC<Props> = ({ token }) => {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLink, setEditLink] = useState('');

  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<'youtube' | 'hls'>('youtube');
  const [newLink, setNewLink] = useState('');

  const headers = () => ({
    'Content-Type': 'application/json',
    ...authHeader(token),
  });

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/preset-channels`, {
        headers: authHeader(token),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Hazır kanallar yüklenemedi');
      setPresets(data.presets);
    } catch (err: any) {
      setError(err.message);
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  const startEdit = (p: Preset) => {
    setEditingSlug(p.slug); setEditName(p.name); setEditLink(linkOf(p));
    setError(''); setSuccess('');
  };
  const cancelEdit = () => { setEditingSlug(null); setEditName(''); setEditLink(''); };

  const saveEdit = async (p: Preset) => {
    setError(''); setSuccess('');
    try {
      const res = await fetch(`${API_URL}/preset-channels/${p.slug}`, {
        method: 'PUT',
        headers: headers(),
        body: JSON.stringify({ name: editName.trim(), link: editLink.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Güncellenemedi');
      setSuccess(data.message || 'Güncellendi.');
      cancelEdit();
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const del = async (p: Preset) => {
    if (!window.confirm(`"${p.name}" hazır kanalını listeden kaldır? (Bu kanalı zaten eklemiş kullanıcıların yayınları silinmez.)`)) return;
    setError(''); setSuccess('');
    try {
      const res = await fetch(`${API_URL}/preset-channels/${p.slug}`, {
        method: 'DELETE',
        headers: headers(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Silinemedi');
      setSuccess(data.message || 'Silindi.');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const move = async (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= presets.length) return;
    const next = [...presets];
    [next[idx], next[j]] = [next[j], next[idx]];
    setPresets(next); // iyimser
    setError(''); setSuccess('');
    try {
      const res = await fetch(`${API_URL}/preset-channels/reorder`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ order: next.map((p) => p.slug) }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Sıralanamadı'); }
    } catch (err: any) {
      setError(err.message);
      load(); // geri al
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      const res = await fetch(`${API_URL}/preset-channels`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ name: newName.trim(), type: newType, link: newLink.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Eklenemedi');
      setSuccess(`"${newName.trim()}" eklendi.`);
      setNewName(''); setNewLink('');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="settings-section preset-mgmt">
      <h3><Tv size={18} /> Hazır Kanallar</h3>
      {error && <div className="auth-alert error"><AlertCircle size={18} /><span>{error}</span></div>}
      {success && <div className="auth-alert success"><CheckCircle size={18} /><span>{success}</span></div>}

      <ul className="user-list">
        {presets.map((p, idx) => (
          <li key={p.slug} className="user-row">
            <div className="user-row-main">
              <span className="user-row-name">
                {p.name}
                <span className={`user-badge ${p.type === 'youtube' ? 'admin' : 'pending'}`}>{p.type}</span>
              </span>
              <div className="user-row-actions">
                <button className="action-btn" title="Yukarı taşı" onClick={() => move(idx, -1)} disabled={idx === 0}>
                  <ArrowUp size={16} />
                </button>
                <button className="action-btn" title="Aşağı taşı" onClick={() => move(idx, 1)} disabled={idx === presets.length - 1}>
                  <ArrowDown size={16} />
                </button>
                <button className="action-btn" title="Düzenle" onClick={() => (editingSlug === p.slug ? cancelEdit() : startEdit(p))}>
                  {editingSlug === p.slug ? <X size={16} /> : <Edit2 size={16} />}
                </button>
                <button className="action-btn remove-btn" title="Sil" onClick={() => del(p)}>
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
            {editingSlug === p.slug && (
              <div className="preset-edit-row">
                <input
                  className="text-input"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Kanal adı"
                />
                <input
                  className="text-input"
                  value={editLink}
                  onChange={(e) => setEditLink(e.target.value)}
                  placeholder={p.type === 'youtube' ? 'Kanal linki, video/canlı linki veya UC... ID' : 'HLS .m3u8 linki'}
                />
                <button className="save-btn compact" onClick={() => saveEdit(p)}>
                  <Save size={15} /> Kaydet
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <form onSubmit={add} className="settings-form new-user-form">
        <h4><Plus size={15} /> Yeni Hazır Kanal</h4>
        <div className="form-group">
          <label>Kanal Adı</label>
          <input className="text-input" value={newName} onChange={(e) => setNewName(e.target.value)} required placeholder="Örn. Show TV" />
        </div>
        <div className="form-group">
          <label>Tür</label>
          <select className="select-input" value={newType} onChange={(e) => setNewType(e.target.value as 'youtube' | 'hls')}>
            <option value="youtube">YouTube (kanal)</option>
            <option value="hls">HLS (.m3u8)</option>
          </select>
        </div>
        <div className="form-group">
          <label>{newType === 'youtube' ? 'YouTube Linki' : 'HLS .m3u8 Linki'}</label>
          <input
            className="text-input"
            value={newLink}
            onChange={(e) => setNewLink(e.target.value)}
            required
            placeholder={newType === 'youtube' ? 'Kanal, video veya canlı yayın linki (ya da UC... ID)' : 'https://.../stream.m3u8'}
          />
        </div>
        {newType === 'hls' && (
          <p className="preset-hint">
            Not: Yeni bir HLS kaynağı farklı bir CDN'deyse ve tarayıcıya CORS izni vermiyorsa,
            oynatma için sunucu proxy allowlist'ine host eklenmesi gerekebilir.
          </p>
        )}
        <button type="submit" className="save-btn"><Plus size={16} /> Kanal Ekle</button>
      </form>
    </div>
  );
};

export default PresetChannels;
