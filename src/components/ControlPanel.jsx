import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, X, MonitorPlay, GripVertical, Edit2, Save, RotateCcw, Tv, Check, ChevronDown, Maximize, Minimize } from 'lucide-react';
import ProfilePill from './ProfilePill';
import { parseStreamUrl } from '../utils/stream';
import { useExtStatus } from '../utils/useExtPresent';
import { PRESET_CHANNELS, resolveChannel } from '../utils/channels';
import { useAuth } from '../context/AuthContext';
import { authHeader } from '../ssoConfig';

// [EKLENTİ MODALI] GX extModal ile AYNI hedefler: indirme GX sunucusu; kılavuz PANELDE (goruntux /ayarlar emekli → 302).
const GX_EKLENTI_INDIR = 'https://goruntux.rgmedya.tr/api/extension/download_zip';
const GX_KILAVUZ = 'https://panel.rgmedya.tr/ayarlar#kilavuz';
// [ERİŞİM TALEBİ] Eklenti izni admin tarafından kapalıyken "yöneticiden iste": panele ÇAPRAZ-ORIGIN POST
// (GX erisim-yok _talepEt deseniyle birebir: credentials:'include' → .rgmedya.tr sso_session çerezi gider).
const PANEL_TALEP = 'https://panel.rgmedya.tr/api/auth/talep';

const ControlPanel = ({ streams, onAdd, onRemove, onUpdate, onReorder, isOpen, onClose }) => {
  const { token, isAuthenticated, eklentiIzin } = useAuth();
  const ext = useExtStatus();        // GörüntüX eklentisi 3-durum: ok(yeşil)/stale(sarı,eski)/absent(kırmızı) — GX pill eşi
  const [extModalOpen, setExtModalOpen] = useState(false);
  const [talepDurum, setTalepDurum] = useState('');   // '' | 'gonderiliyor' | 'iletildi' — eklenti izni talebi
  const [extBasari, setExtBasari] = useState('');      // '' | 'kuruldu' | 'guncellendi' | 'izin' — modal açıkken düzelince başarı flaşı (oto-kapanış)
  const extKapatTimerRef = useRef(null);               // başarı -> ~1.5sn sonra modalı kapatan timer
  const oncekiEffStateRef = useRef(null);              // effState geçişini (absent/stale/izinyok -> ok) yakalamak için
  const [inputUrl, setInputUrl] = useState('');
  const [inputName, setInputName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isPresetsOpen, setIsPresetsOpen] = useState(false);
  // Hazır kanallar asıl kaynağı backend (admin yönetir); erişilemezse yerel yedek.
  const [presets, setPresets] = useState(PRESET_CHANNELS);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    fetch('/api/preset-channels', { headers: { ...authHeader(token) } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        // Sunucu kaynağı asıldır: başarılı yanıtta (boş dizi dahil) onu kullan.
        // Yalnız fetch hatası/erişilemezlik durumunda yerel PRESET_CHANNELS yedeği kalır.
        if (!cancelled && d && Array.isArray(d.presets)) setPresets(d.presets);
      })
      .catch(() => { /* yerel PRESET_CHANNELS yedeğinde kal */ });
    return () => { cancelled = true; };
  }, [isAuthenticated]);

  // Uygulama (tüm sayfa) tam ekranı. Durumu OLAYA bağlı tut: Esc/F11 ile çıkınca
  // ya da bir yayın kendi tam ekranını devralınca ikon senkronsuz kalmasın
  // (eskiden state yalnız tıklama handler'ında güncelleniyordu → Esc'te bozuluyordu).
  const getFsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  useEffect(() => {
    const sync = () => setIsFullscreen(getFsElement() === document.documentElement);
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    sync();
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  const toggleFullscreen = () => {
    const el = document.documentElement;
    if (getFsElement() === el) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) Promise.resolve(exit.call(document)).catch(() => {});
    } else {
      // Bir yayın tam ekrandaysa bile buraya girer → uygulama tam ekranına geçer (swap).
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) Promise.resolve(req.call(el)).catch((err) => console.error(`Tam ekran hatası: ${err?.message}`));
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
  // Eşleşme: kalıcı slug → çözülen id → (YouTube) url içindeki kanal id'si.
  // (İsim eşleşmesi KULLANILMAZ: isim serbest metin olduğundan, kullanıcının
  // aynı adı verdiği alakasız bir yayın chip'i yanlışlıkla "ekli" gösterirdi.)
  const isPresetAdded = (ch) => {
    const resolved = resolveChannel(ch);
    return streams.some((s) =>
      (ch.slug && s.slug === ch.slug) ||
      // HLS'te tam URL ile karşılaştır — id (btoa ilk 12 bayt) TRT kanallarında
      // çakışıyor. YouTube'da id (kanal id) benzersiz, url'de de channelId geçer.
      (resolved.type === 'hls'
        ? (s.type === 'hls' && s.url === resolved.url)
        : (s.id === resolved.id ||
           (ch.channelId && typeof s.url === 'string' && s.url.includes(ch.channelId))))
    );
  };

  const addPreset = (ch) => {
    if (isPresetAdded(ch)) return;
    const s = resolveChannel(ch);
    onAdd(s.id, s.name, s.url, s.type, s.slug);
  };

  // Tümünü ekle: state güncellemeleri toplu olduğu için tek tek onAdd çağırmak
  // (her biri aynı eski listeyi baz alır) yalnızca sonuncuyu eklerdi. Bunun
  // yerine tüm eksik kanalları tek listede birleştirip bir kerede kaydediyoruz.
  const addAllPresets = () => {
    const existingIds = new Set(streams.map((s) => s.id));
    const newOnes = [];
    for (const ch of presets) {
      if (isPresetAdded(ch)) continue;
      const s = resolveChannel(ch);
      if (existingIds.has(s.id)) continue;
      existingIds.add(s.id);
      newOnes.push(s);
    }
    if (newOnes.length) onReorder([...streams, ...newOnes]);
  };

  const remainingPresetCount = presets.filter((ch) => !isPresetAdded(ch)).length;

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

  // [EKLENTİ GÖSTERGESİ] GX pill eşi. Admin eklenti İZNİNİ kapatınca (eklentiIzin===false) GX gibi "izin yok"
  // durumu — varlık/sürümden ÖNCE gelir (eklenti yüklü olsa bile). Durumlar: ok(yeşil,tıklanmaz) /
  // izinyok+stale(sarı,tıkla→modal) / absent(kırmızı,tıkla→modal).
  const effState = eklentiIzin === false ? 'izinyok' : ext.state;
  const extOk = effState === 'ok';
  const extDotCls = extOk ? 'on' : (effState === 'absent' ? 'off' : 'warn');
  const extDotTitle = effState === 'ok'
    ? 'GörüntüX eklentisi bağlı — kayıt hazır'
    : effState === 'izinyok'
      ? 'Eklenti izni yok — yöneticiden izin isteyin (tıkla)'
      : effState === 'stale'
        ? 'GörüntüX eklentisi eski — güncelleyin (tıkla)'
        : 'GörüntüX eklentisi yok — kayıt için gerekli (tıkla)';

  // [ERİŞİM TALEBİ] Eklenti izni admin tarafından kapalıyken (effState==='izinyok') yöneticiden iste.
  // GX erisim-yok _talepEt deseniyle birebir: panele çapraz-origin POST, credentials:'include'.
  const eklentiTalepEt = () => {
    if (talepDurum) return;   // gönderiliyor/iletildi → tekrar gönderme
    setTalepDurum('gonderiliyor');
    fetch(PANEL_TALEP, { method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'ext' }) })
      .then((r) => r.json())
      .then((j) => { setTalepDurum(j && j.ok ? 'iletildi' : ''); })
      .catch(() => { setTalepDurum(''); });
  };

  // [OTO-KAPAT] GX izin modalı gibi: modal AÇIKKEN eklenti kurulur/güncellenir (effState -> 'ok') ya da yönetici
  // eklenti izni verirse (izinyok -> ok), kısa "hazır ✓" flaşı göster + ~1.5sn sonra modalı OTOMATİK kapat. Kayıt
  // zaten etkinleşir (effState 'ok' -> gösterge yeşil, StreamPlayer kayıt-kapısı açık). useExtStatus MutationObserver
  // ile kurulum/güncellemeyi anında yakalar (data-x-rapor-version), eklenti izni AuthContext poll'ü ile ~anında.
  useEffect(() => {
    const onceki = oncekiEffStateRef.current;
    oncekiEffStateRef.current = effState;
    if (!extModalOpen) return;
    if (effState === 'ok' && onceki && onceki !== 'ok') {
      setExtBasari(onceki === 'absent' ? 'kuruldu' : onceki === 'stale' ? 'guncellendi' : 'izin');
      clearTimeout(extKapatTimerRef.current);
      extKapatTimerRef.current = setTimeout(() => setExtModalOpen(false), 1500);
    }
  }, [effState, extModalOpen]);
  // Modal kapanınca başarı flaşını + timer'ı sıfırla (sonraki açılış temiz başlasın).
  useEffect(() => {
    if (!extModalOpen) { setExtBasari(''); clearTimeout(extKapatTimerRef.current); }
  }, [extModalOpen]);

  return (
    <div className={`control-panel ${isOpen ? 'open' : ''}`}>
      <div className="panel-header">
        <h2><MonitorPlay size={24} /> Yayın Yönetimi</h2>
        <div className="header-actions" style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
          {/* [EKLENTİ GÖSTERGESİ] Tek yeşil/kırmızı nokta (her videoda DEĞİL): kayıt GörüntüX eklentisiyle yapılır.
              Yeşil=bağlı, kırmızı=yok. Tam-ekran + Kapat'ın SOLUNDA (header-actions'ın ilk çocuğu). */}
          <button
            type="button"
            className={`icon-btn cy-ext-dot ${extDotCls}`}
            title={extDotTitle}
            aria-label={extDotTitle}
            onClick={extOk ? undefined : () => setExtModalOpen(true)}
          >
            <span className="cy-ext-dotmark" />
          </button>
          {/* [TAM EKRAN] Paneli (tüm sayfayı) tam ekran yap/çık — Kapat'ın HEMEN SOLUNDA.
              Durum + toggle bu bileşende (isFullscreen/toggleFullscreen); profil hapından buraya taşındı. */}
          <button
            className="icon-btn"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Tam Ekrandan Çık' : 'Paneli Tam Ekran Yap'}
            aria-label="Tam ekran"
          >
            {isFullscreen ? <Minimize size={24} /> : <Maximize size={24} />}
          </button>
          <button className="close-btn" onClick={onClose} title="Paneli Kapat">
            <X size={24} />
          </button>
        </div>
      </div>

      {/* Panelin kaydırılabilir gövdesi: başlık ve alt bilgi sabit kalır, aradaki
          her şey (form + Hazır Kanallar + Ekli Yayınlar) TEK alanda kayar.
          Eskiden yalnız .stream-list kayıyordu; küçük ekranda (14" dizüstü) Hazır
          Kanallar açıkken o liste 0'a çöküyor, kalan içerik panelin altına taşıyor
          ve kaydırılacak alan kalmadığı için fare tekerleği hiçbir yerde çalışmıyordu. */}
      <div className="panel-scroll">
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
              {presets.map((ch) => {
                const added = isPresetAdded(ch);
                return (
                  <button
                    key={ch.slug || ch.name}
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
      </div>{/* /panel-scroll */}

      <div className="panel-footer">
        {/* [PROFIL PILL] Solda, sağa doğru açılır (GörüntüX hapı; dişli→alt-menü: ayarlar+tema).
            Tam ekran buraya DEĞİL, panel başlığına (Kapat'ın soluna) taşındı. */}
        <ProfilePill />
        <p className="pf-kredi">MŞ'nin Tensipleriyle...</p>
      </div>

      {/* [EKLENTİ MODALI] GX extModal eşi: gösterge sarı(eski)/kırmızı(yok) iken tıklayınca açılır.
          Portal ile body'ye — .control-panel transform'u fixed konumu bozmasın. */}
      {extModalOpen && createPortal(
        <div className="cy-extmodal-ov" onClick={() => setExtModalOpen(false)}>
          <div className="cy-extmodal" onClick={(e) => e.stopPropagation()}>
            <div className="cy-extmodal-head">
              <h3>GörüntüX Eklentisi</h3>
              <button type="button" className="cy-extmodal-x" onClick={() => setExtModalOpen(false)} aria-label="Kapat">
                <X size={20} />
              </button>
            </div>
            <div className="cy-extmodal-body">
              {extBasari ? (
                /* [OTO-KAPAT] Modal açıkken eklenti kuruldu/güncellendi/izin verildi -> yeşil "hazır ✓" + ~1.5sn sonra kapanır. */
                <p className="cy-extmodal-not cy-extmodal-basari">
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7.5" /><path d="M6.6 10.2l2.2 2.2 4.6-4.8" /></svg>
                  {extBasari === 'kuruldu'
                    ? 'Eklenti kuruldu ✓ — ekran kaydı hazır.'
                    : extBasari === 'guncellendi'
                      ? 'Eklenti güncellendi ✓ — ekran kaydı hazır.'
                      : 'Eklenti izni verildi ✓ — ekran kaydı hazır.'}
                </p>
              ) : (
                <>
                  {effState === 'izinyok' ? (
                    <p className="cy-extmodal-not">
                      Yöneticiniz GörüntüX eklenti iznini kapatmış. Ekran kaydı için yöneticinizden eklenti izni isteyin.
                    </p>
                  ) : effState === 'stale' ? (
                    <div className="cy-extmodal-warn">
                      Eklentiniz güncel değil. Yeni sürümü indirip aynı klasöre açın, sonra Chrome'da eklentiyi yenileyin.
                    </div>
                  ) : (
                    <p className="cy-extmodal-not">
                      Ekran kaydı GörüntüX eklentisiyle alınır (Chrome masaüstü). Eklentiyi kurup bu sayfayı yenileyin.
                    </p>
                  )}
                  {effState === 'izinyok' && (
                    <button
                      type="button"
                      className={`cy-extmodal-btn primary${talepDurum === 'iletildi' ? ' iletildi' : ''}`}
                      onClick={eklentiTalepEt}
                      disabled={talepDurum !== ''}
                    >
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M15 7a5 5 0 0 0-10 0c0 5.8-2.5 7.5-2.5 7.5h15S15 12.8 15 7z" /><path d="M11.4 17.5a1.7 1.7 0 0 1-2.8 0" /></svg>
                      {talepDurum === 'iletildi' ? 'Talebiniz iletildi ✓' : 'Yöneticiden eklenti izni iste'}
                    </button>
                  )}
                  {effState !== 'izinyok' && (
                    <a className="cy-extmodal-btn primary" href={GX_EKLENTI_INDIR} target="_blank" rel="noopener noreferrer">
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3v10" /><path d="M6 9.5l4 3.5 4-3.5" /><path d="M4.5 16.5h11" /></svg>
                      Eklentiyi İndir (.zip)
                    </a>
                  )}
                  <a className="cy-extmodal-btn" href={GX_KILAVUZ} target="_blank" rel="noopener noreferrer">
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10 5.5S8.5 4 4 4v11c4.5 0 6 1.5 6 1.5S11.5 15 16 15V4c-4.5 0-6 1.5-6 1.5z" /><path d="M10 5.5v11" /></svg>
                    Kurulum ve Kullanım Kılavuzu
                  </a>
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default ControlPanel;
