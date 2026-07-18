import React, { useState, useRef } from 'react';
import { Plus, Trash2, X, LayoutGrid, GripVertical, Edit2, Save, RotateCcw, Maximize, Minimize, Settings, Tv, Check, ChevronDown, Sun, Moon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { parseStreamUrl } from '../utils/stream';
import { PRESET_CHANNELS, resolveChannel } from '../utils/channels';

const ControlPanel = ({ streams, onAdd, onRemove, onUpdate, onReorder, isOpen, onClose }) => {
  const [inputUrl, setInputUrl] = useState('');
  const [inputName, setInputName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isPresetsOpen, setIsPresetsOpen] = useState(false);
  const [theme, setTheme] = useState(() =>
    (typeof document !== 'undefined' && document.documentElement.dataset.theme) || 'dark'
  );

  // Açık/koyu tema geçişi (kök öğeye data-theme yaz + localStorage'a kaydet)
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
  };

  // Toggle Fullscreen
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => {
        setIsFullscreen(true);
      }).catch(err => {
        console.error(`Error attempting to enable full-screen mode: ${err.message} (${err.name})`);
      });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().then(() => {
          setIsFullscreen(false);
        });
      }
    }
  };

  // Drag and Drop State
  const dragItem = useRef(null);
  const dragOverItem = useRef(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!inputUrl) return;

    setError('');
    setIsLoading(true);

    try {
      const streamData = await parseStreamUrl(inputUrl);

      if (!streamData) {
        setError('Geçersiz yayın linki veya URL çözümlenemedi. (YouTube veya doğrudan .m3u8 linkleri)');
        setIsLoading(false);
        return;
      }

      if (editingId) {
        // Update Mode
        if (streams.find(s => s.id === streamData.id && s.id !== editingId)) {
          setError('Bu yayın (farklı bir isimle) zaten listede ekli.');
          setIsLoading(false);
          return;
        }
        onUpdate(editingId, inputName.trim() || null, streamData.id, streamData.url, streamData.type);
        setEditingId(null);
      } else {
        // Add Mode
        if (streams.find(s => s.id === streamData.id)) {
          setError('Bu yayın zaten listede ekli.');
          setIsLoading(false);
          return;
        }
        onAdd(streamData.id, inputName.trim() || null, streamData.url, streamData.type);
      }

      setInputUrl('');
      setInputName('');
    } catch (err) {
      setError('Bağlantı kontrol edilirken bir hata oluştu.');
    } finally {
      setIsLoading(false);
    }
  };

  const startEditing = (stream) => {
    setEditingId(stream.id);
    setInputName(stream.name);
    // Use the actual url if available (m3u8 or youtube standard), fallback to youtube reconstruct.
    setInputUrl(stream.url || `https://www.youtube.com/watch?v=${stream.id}`);
    setError('');
  };

  const cancelEditing = () => {
    setEditingId(null);
    setInputName('');
    setInputUrl('');
    setError('');
  };

  // Hazır kanalları tek tıkla ekleme.
  // Eşleşmeyi id'ye ek olarak isim ve (YouTube için) kanal id'siyle de yaparız;
  // böylece kanal eski bir seed'den ya da farklı bir id ile eklenmiş olsa bile
  // chip doğru şekilde "ekli" (yeşil) görünür.
  const isPresetAdded = (ch) => {
    const resolved = resolveChannel(ch);
    return streams.some((s) =>
      s.id === resolved.id ||
      s.name === ch.name ||
      (ch.channelId && typeof s.url === 'string' && s.url.includes(ch.channelId))
    );
  };

  const addPreset = (ch) => {
    if (isPresetAdded(ch)) return;
    const s = resolveChannel(ch);
    onAdd(s.id, s.name, s.url, s.type);
  };

  // Tümünü ekle: state güncellemeleri toplu olduğu için tek tek onAdd çağırmak
  // (her biri aynı eski listeyi baz alır) yalnızca sonuncuyu eklerdi. Bunun
  // yerine tüm eksik kanalları tek listede birleştirip bir kerede kaydediyoruz.
  const addAllPresets = () => {
    const existingIds = new Set(streams.map((s) => s.id));
    const newOnes = [];
    for (const ch of PRESET_CHANNELS) {
      if (isPresetAdded(ch)) continue;
      const s = resolveChannel(ch);
      if (existingIds.has(s.id)) continue;
      existingIds.add(s.id);
      newOnes.push(s);
    }
    if (newOnes.length) onReorder([...streams, ...newOnes]);
  };

  const remainingPresetCount = PRESET_CHANNELS.filter((ch) => !isPresetAdded(ch)).length;

  // DnD Handlers
  const handleSort = () => {
    // Duplicate items
    let _streams = [...streams];

    // Remove and save the dragged item content
    const draggedItemContent = _streams.splice(dragItem.current, 1)[0];

    // Switch the position
    _streams.splice(dragOverItem.current, 0, draggedItemContent);

    // Reset position refs
    dragItem.current = null;
    dragOverItem.current = null;

    // Update parent state
    onReorder(_streams);
  };

  return (
    <div className={`control-panel ${isOpen ? 'open' : ''}`}>
      <div className="panel-header">
        <h2><LayoutGrid size={22} style={{ color: 'var(--accent-color)' }} /> Yayın Yönetimi</h2>
        <div className="header-actions" style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
          <button className="icon-btn" onClick={toggleTheme} title={theme === 'dark' ? "Açık temaya geç" : "Koyu temaya geç"}>
            {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
          </button>
          <Link to="/settings" className="icon-btn" title="Ayarlar" style={{color: 'var(--text-secondary)'}}>
            <Settings size={20} />
          </Link>
          <button className="icon-btn" onClick={toggleFullscreen} title={isFullscreen ? "Tam Ekrandan Çık" : "Tam Ekran Yap"}>
            {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
          </button>
          <button className="close-btn" onClick={onClose} title="Paneli Kapat">
            <X size={24} />
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className={`add-form ${editingId ? 'editing-mode' : ''}`}>
        <div className="input-group-col">
          {editingId && <div className="editing-label">Düzenleniyor: {streams.find(s => s.id === editingId)?.name}</div>}
          <input
            type="text"
            placeholder="Yayın İsmi (İsteğe bağlı)"
            value={inputName}
            onChange={(e) => setInputName(e.target.value)}
            className="text-input"
          />
          <div className="url-row">
            <input
              type="text"
              placeholder="YouTube veya .m3u8 Yayın Linki"
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              disabled={isLoading}
              className="text-input"
            />
            <button type="submit" disabled={isLoading} title={editingId ? "Güncelle" : "Ekle"} className={`add-btn ${editingId ? 'update-btn' : ''}`}>
              {isLoading ? <span className="spinner">⌛</span> : (editingId ? <Save size={20} /> : <Plus size={20} />)}
            </button>
            {editingId && (
              <button type="button" onClick={cancelEditing} className="cancel-btn" title="İptal">
                <RotateCcw size={20} />
              </button>
            )}
          </div>
        </div>
        {error && <div className="error-msg">{error}</div>}
      </form>

      <div className={`preset-section ${isPresetsOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="preset-toggle"
          onClick={() => setIsPresetsOpen((o) => !o)}
          aria-expanded={isPresetsOpen}
        >
          <span className="preset-toggle-label">
            <Tv size={15} /> Hazır Kanallar
          </span>
          <span className="preset-toggle-right">
            {remainingPresetCount > 0 && (
              <span className="preset-badge">{remainingPresetCount}</span>
            )}
            <ChevronDown size={16} className="preset-chevron" />
          </span>
        </button>

        {isPresetsOpen && (
          <div className="preset-body">
            <div className="preset-grid">
              {PRESET_CHANNELS.map((ch) => {
                const added = isPresetAdded(ch);
                return (
                  <button
                    key={ch.name}
                    type="button"
                    className={`preset-chip ${added ? 'added' : ''}`}
                    onClick={() => addPreset(ch)}
                    disabled={added}
                    title={added ? `${ch.name} zaten ekli` : `${ch.name} ekle`}
                  >
                    <span className="preset-chip-icon">
                      {added ? <Check size={13} /> : <Plus size={13} />}
                    </span>
                    <span>{ch.name}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="preset-add-all"
              onClick={addAllPresets}
              disabled={remainingPresetCount === 0}
            >
              {remainingPresetCount === 0 ? 'Tüm kanallar ekli' : `Tümünü Ekle (${remainingPresetCount})`}
            </button>
          </div>
        )}
      </div>

      <div className="stream-list">
        <h3>Ekli Yayınlar ({streams.length})</h3>
        {streams.length === 0 && (
          <p className="empty-msg">Henüz yayın eklenmedi.</p>
        )}
        <ul className="sortable-list">
          {streams.map((stream, index) => (
            <li
              key={stream.id}
              className="stream-item"
              draggable
              onDragStart={(e) => (dragItem.current = index)}
              onDragEnter={(e) => (dragOverItem.current = index)}
              onDragEnd={handleSort}
              onDragOver={(e) => e.preventDefault()}
            >
              <div className="drag-handle-icon">
                <GripVertical size={16} />
              </div>
              <div className="stream-info">
                <span className="stream-name">{stream.name}</span>
                <span className="stream-id">{stream.id}</span>
              </div>
              <div className="action-buttons">
                <button
                  onClick={() => startEditing(stream)}
                  className="action-btn edit-btn"
                  title="Düzenle"
                >
                  <Edit2 size={16} />
                </button>
                <button
                  onClick={() => onRemove(stream.id)}
                  className="action-btn remove-btn"
                  title="Yayını Kaldır"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="panel-footer">
        <p>MŞ'nin Tensipleriyle...</p>
      </div>
    </div>
  );
};

export default ControlPanel;
