import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Menu, X, ChevronsRight } from 'lucide-react';
import StreamPlayer from '../components/StreamPlayer';
import ControlPanel from '../components/ControlPanel';
import { useAuth } from '../context/AuthContext';
import { authHeader } from '../ssoConfig';
import '../App.css';

const API_URL = '/api';

function Dashboard() {
  const [streams, setStreams] = useState([]);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [focusedStreamId, setFocusedStreamId] = useState(null);
  // [KAYIT KİLİDİ] O an ekran kaydı alınan yayın (StreamPlayer recState'i bildirir).
  // ⚠TEK KAYIT: aynı anda yalnız BİR kayıt olur (kayitBaslatabilirMi kapısı ikinciyi engeller → set en
  // çok 1 eleman tutar). recordingIdsRef: aktif kayıt id'leri (Set; tek-kayıt kuralıyla ≤1). recordingStreamIdRef:
  // kayıt alınan yayın = odak hedefi. Set boş olana kadar kilit açık kalır. Kilit açıkken: kayıt yayını odağa
  // kilitli (sol-üst tek büyük), menü açılamaz, başka yayın odağa alınamaz; engellenen her eylemde toast uyarısı.
  // Senkron okuma için REF (click anında taze). Kayıt KULLANICI durdurana dek asla durmaz (ikinci kayıt başlatılamaz).
  const recordingIdsRef = useRef(new Set());
  const recordingStreamIdRef = useRef(null);
  const [saveError, setSaveError] = useState('');
  const [setupDismissed, setSetupDismissed] = useState(false);
  const { token, needsSetup, isAuthenticated, canliKayit, kayitTalep } = useAuth();
  const navigate = useNavigate();

  // streams'in her zaman güncel değerini tutan ref. Ekleme/çıkarma işlemleri,
  // mount'taki GET henüz dönmeden yapılsa bile, eski/boş closure yerine bunu okur
  // (yarış durumunda mevcut yayınların kaybolmasını önler).
  const streamsRef = useRef(streams);
  useEffect(() => { streamsRef.current = streams; }, [streams]);

  // Hangi hücre şu an gerçekten yayında? StreamPlayer bildirir (ör. Anadolu Ajansı
  // yayında değilken false). Ref'te tutulur → bildirim re-render tetiklemez.
  // Amaç: yayında olmayan bir hücreye odaklanınca sesin oraya atanıp (tek-ses
  // modeli) tüm duvarın sessize düşmesini engellemek.
  const liveStateRef = useRef({});           // id → 'resolving'|'live'|'offline'|'error' (senkron okumalar)
  const addedRef = useRef(new Set());        // kullanıcının BU oturumda eklediği id'ler (ekleme toast'ı için)
  const [liveStatuses, setLiveStatuses] = useState({}); // aynı bilgi, render için (reaktif)
  const [toasts, setToasts] = useState([]);  // sağ-alt bildirim baloncukları

  // Yayın listesini optimistic olarak UI'ya yazar + DB'ye kalıcılaştırır.
  const saveStreamsToDB = async (newStreams) => {
    setStreams(newStreams);
    if (!isAuthenticated) return;

    try {
      const res = await fetch(`${API_URL}/auth/streams`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeader(token)
        },
        body: JSON.stringify({ streams: newStreams }),
        keepalive: true // sayfa yenilenirken/gezinirken bile POST tamamlanır (mobil kayıp fix'i)
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Kaydedilemedi (HTTP ${res.status})`);
      }
      setSaveError('');
    } catch (error) {
      console.error('Yayınlar sunucuya kaydedilemedi:', error);
      setSaveError('Yayınlar kaydedilemedi — bağlantını kontrol edip tekrar dene.');
    }
  };

  // Component Mount - Veriyi DB'den (Server) Çek
  useEffect(() => {
    const controller = new AbortController();
    const fetchStreamsFromDB = async () => {
      if (!isAuthenticated) return;

      try {
        const response = await fetch(`${API_URL}/auth/streams`, {
          headers: {
            ...authHeader(token)
          },
          signal: controller.signal
        });

        if (response.ok) {
          const data = await response.json();
          const serverStreams = data.streams || [];

          // Geriye dönük uyumluluk dönüşümü
          const formattedStreams = serverStreams.map(item => {
            if (typeof item === 'string') return { id: item, name: item, type: 'youtube', url: `https://www.youtube.com/watch?v=${item}` };
            const { isPinned, ...rest } = item;
            if (!rest.type) {
              rest.type = 'youtube';
              rest.url = `https://www.youtube.com/watch?v=${rest.id}`;
            }
            return rest;
          });

          // Sunucudan gelen veriyi direk ekrana yaz (Source of Truth sunucu)
          setStreams(formattedStreams);
        }
      } catch (error) {
        if (error.name !== 'AbortError') console.error('Yayınlar sunucudan çekilemedi:', error);
      }
    };

    fetchStreamsFromDB();
    return () => controller.abort();
  }, [isAuthenticated]);

  // Admin bir HAZIR KANALIN kaynağını (YouTube kanal id'si / HLS m3u8) değiştirirse,
  // panel AÇIKKEN —kullanıcı sayfayı yenilemeden— ekli yayının kaynağı güncellensin.
  // 15 dk'da bir hazır kanalları yoklar; slug eşleşen yayının YALNIZ kaynağını yerinde
  // değiştirir (sıra/isim/diğer hücreler korunur → zero-remount: yalnız kaynağı gerçekten
  // değişen tek hücre yeniden yüklenir). Not: canlı-id tazelemesi ayrı iştir; onu her
  // StreamPlayer kendi periyodik yoklamasıyla (force'lu) yapar.
  useEffect(() => {
    if (!isAuthenticated) return;
    const POLL_MS = 15 * 60 * 1000;

    const applyPresets = (presets) => {
      if (!Array.isArray(presets) || presets.length === 0) return;
      const bySlug = new Map(presets.map((p) => [p.slug, p]));
      setStreams((prev) => {
        let changed = false;
        const next = prev.map((s) => {
          if (!s || !s.slug) return s;                 // slug'ı olmayan eski kayıt → dokunma
          const p = bySlug.get(s.slug);
          if (!p || p.type !== s.type) return s;        // tür kapısı (yanlış türe çevirme)
          if (p.type === 'youtube' && p.channelId && s.id !== p.channelId) {
            changed = true;
            return { ...s, id: p.channelId, url: `https://www.youtube.com/channel/${p.channelId}/live` };
          }
          if (p.type === 'hls' && p.url && s.url !== p.url) {
            changed = true;
            return { ...s, url: p.url };
          }
          return s;
        });
        return changed ? next : prev;                   // değişiklik yoksa aynı referans → render yok
      });
    };

    const run = () => {
      if (typeof document !== 'undefined' && document.hidden) return; // arkaplanda boşa çekme
      fetch('/api/preset-channels', { headers: { ...authHeader(token) } })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (d && Array.isArray(d.presets)) applyPresets(d.presets); })
        .catch(() => { /* geçici hata: sonraki turda tekrar denenir */ });
    };

    const timer = setInterval(run, POLL_MS);
    const onWake = () => { if (!document.hidden) run(); };   // sekme öne gelince hemen bak
    document.addEventListener('visibilitychange', onWake);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onWake); };
  }, [isAuthenticated]);

  // Ekleme (güncel listeyi streamsRef'ten okur — stale closure/boş liste yarışını önler)
  // slug (varsa) hazır kanaldan gelir → admin linki değiştirince kayıt bulunur.
  const addStream = (id, name, url, type = 'youtube', slug) => {
    const current = streamsRef.current;
    if (!current.find(s => s.id === id)) {
      addedRef.current.add(id); // sadece-canlıyken kanal kapalıysa "şu an yayında değil" toast'ı için
      const newStreams = [...current, {
        id,
        name: name || `Kanal ${current.length + 1}`,
        type,
        url: url || `https://www.youtube.com/watch?v=${id}`,
        ...(slug ? { slug } : {})
      }];
      saveStreamsToDB(newStreams);
    }
  };

  // Silme
  const removeStream = (id) => {
    const newStreams = streamsRef.current.filter(s => s.id !== id);
    if (focusedStreamId === id) setFocusedStreamId(null);
    if (audioStreamId === id) setAudioStreamId(null); // sesli yayın silinirse ses hayalet id'de takılmasın
    saveStreamsToDB(newStreams);
  };

  // Düzenleme
  const updateStream = (oldId, newName, newId, newUrl, newType) => {
    const newStreams = streamsRef.current.map(s => {
      if (s.id === oldId) {
        return {
          ...s,
          id: newId || s.id,
          name: newName || s.name,
          url: newUrl || s.url,
          type: newType || s.type
        };
      }
      return s;
    });

    if (focusedStreamId === oldId && newId && newId !== oldId) {
      setFocusedStreamId(newId);
    }
    if (audioStreamId === oldId && newId && newId !== oldId) {
      setAudioStreamId(newId); // ses odak yayınıysa, id değişince sesi de yeni id'ye taşı
    }
    saveStreamsToDB(newStreams);
  };

  // Sıralama (Sürükle bırak)
  const reorderStreams = (newOrder) => {
    saveStreamsToDB(newOrder);
  };

  // Ses: aynı anda tek yayında ses. Yeni id'yi seçmek eskisini otomatik susturur
  // (her StreamPlayer isAudioOn'ı bu id ile karşılaştırır). null = hepsi sessiz.
  const [audioStreamId, setAudioStreamId] = useState(null);
  const toggleAudio = (id) => {
    setAudioStreamId(prev => prev === id ? null : id);
  };

  // Global ses şiddeti (0-100). Tek-ses modelinde o an sesli olan yayına uygulanır.
  // localStorage'da kalıcı. Sesli hücrenin overlay'indeki kaydırıcıdan ayarlanır.
  const [volume, setVolume] = useState(() => {
    const v = parseInt((typeof localStorage !== 'undefined' && localStorage.getItem('wall_volume')) || '100', 10);
    return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100;
  });
  const changeVolume = (v) => {
    const nv = Math.min(100, Math.max(0, Math.round(v)));
    setVolume(nv);
    try { localStorage.setItem('wall_volume', String(nv)); } catch (_e) { /* özel pencere vb. */ }
  };

  // Bir yayını büyütünce (odak) ses de ona gitsin. Küçültünce ses o (artık küçük)
  // hücrede KALIR — audioStreamId'ye dokunmayız; sadece küçültmek tüm duvarı
  // susturmaz. Kullanıcı hoparlör butonuyla sesi bağımsız değiştirebilir.
  const toggleFocus = (id) => {
    // [KAYIT KİLİDİ] Kayıt sürerken odak = kayıt alınan yayında KİLİTLİ: başka yayın odağa
    // alınamaz, kayıt yayınının odağı da kapatılamaz (layout değişimi StreamPlayer'ı remount
    // edip kaydı koparabilir). Engellenen eylemde uyar; her hâlükârda odağı kayıt yayınında tut.
    const recId = recordingStreamIdRef.current;
    if (recId) {
      if (id !== recId) pushToast(`🔴 ${recLabel()} kaydı sürüyor — kayıt sürerken başka yayın odağa alınamaz.`, 'uyari');
      else if (focusedStreamId === id) pushToast(`🔴 ${recLabel()} kaydı sürüyor — odak kapatılamaz (kayıt yayını büyük kalır).`, 'uyari');
      setFocusedStreamId(recId);
      if (liveStateRef.current[recId] !== 'offline') setAudioStreamId(recId);
      return;
    }
    const willFocus = focusedStreamId !== id;
    setFocusedStreamId(willFocus ? id : null);
    // Yayında olmayan hücreye ses atama (yoksa tüm duvar susar, sebebi de belli
    // olmaz). Bilinmiyorsa (undefined) atarız — HLS/normal hücreler bildirmez.
    if (willFocus && liveStateRef.current[id] !== 'offline') setAudioStreamId(id);
  };

  // --- TAM EKRAN: TEK-HOST modeli ---
  // ESKİ HATA: her geçişte hedef hücreye requestFullscreen çağrılıyordu; tarayıcı
  // tam ekranı DEĞİŞTİRMEZ, YIĞAR (stack) → üst üste tam ekranlar birikiyordu ve
  // Esc'le tek tek kapanıyordu. DOĞRUSU: <main> (tüm hücrelerin sabit atası) BİR
  // KEZ tam ekran yapılır; hangi yayının kaplayacağı fsSoloId ile CSS'te (.fs-solo)
  // belirlenir. Geçiş = yalnız fsSoloId'yi değiştirmek → requestFullscreen tekrar
  // YOK, yığın YOK, titreme YOK; hedef hücre zaten mount+oynuyor → kesintisiz,
  // zero-remount korunur. Ses (yayındaysa) solo yayına gider.
  const mainRef = useRef(null);
  const [fsSoloId, setFsSoloId] = useState(null);
  const fsSoloRef = useRef(null);
  const setSolo = (v) => { fsSoloRef.current = v; setFsSoloId(v); };

  // Tam ekran düğmesi: değilse gir (host'u tam ekran yap + bu yayını solo yap),
  // tam ekrandaysa çık (fsSoloId, fullscreenchange ile temizlenir).
  const toggleFullscreen = (id) => {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) Promise.resolve(exit.call(document)).catch(() => {});
      return;   // tam ekrandan ÇIKIŞ her zaman serbest (kayıtta bile)
    }
    // [KAYIT KİLİDİ] Kayıt sürerken yalnız KAYIT yayını tam ekran yapılabilir; başka yayın engellenir
    // (odak kayıt yayınında kalsın). Çıkış yukarıda zaten serbest.
    const recId = recordingStreamIdRef.current;
    if (recId && id !== recId) {
      pushToast(`🔴 ${recLabel()} kaydı sürüyor — kayıt sürerken başka yayın tam ekran yapılamaz.`, 'uyari');
      return;
    }
    const host = mainRef.current;
    if (!host) return;
    setSolo(id);
    // Tam ekranda ses solo yayını izler: yayındaysa ona ver, KAPALIYSA sustur
    // (null). Izgaradaki toggleFocus'tan farklı — orada duvarı susturmamak için
    // kapalıya dokunulmaz; burada ise yalnız solo görünür, önceki ses sızmamalı.
    setAudioStreamId(liveStateRef.current[id] === 'offline' ? null : id);
    const req = host.requestFullscreen || host.webkitRequestFullscreen;
    if (req) Promise.resolve(req.call(host)).catch(() => setSolo(null));
  };

  // Önceki/sonraki solo yayına geç (ok / swipe / klavye). SADECE fsSoloId değişir →
  // requestFullscreen çağrılmaz (yığın olmaz). Döngüsel: son↔ilk sarar.
  const fullscreenNav = (dir) => {
    const curId = fsSoloRef.current;
    if (curId == null) return;
    // [KAYIT KİLİDİ] Kayıt sürerken tam ekranda başka yayına geçiş engellenir (kayıt yayını kalır).
    if (recordingStreamIdRef.current) {
      pushToast(`🔴 ${recLabel()} kaydı sürüyor — kayıt sürerken yayın değiştirilemez.`, 'uyari');
      return;
    }
    const list = streamsRef.current || [];
    if (list.length < 2) return;
    const idx = list.findIndex((s) => s.id === curId);
    if (idx < 0) return;
    const target = list[(idx + (dir === 'next' ? 1 : -1) + list.length) % list.length];
    setSolo(target.id);
    // Tam ekranda ses solo yayını izler: kapalı yayına gelince SUSTUR (null) →
    // önceki yayının sesi devam etmesin. (Izgara odağı eski davranışını korur.)
    setAudioStreamId(liveStateRef.current[target.id] === 'offline' ? null : target.id);
  };

  // Klavye okları + tam ekran çıkışında solo temizliği. Tek sefer bağlanır; güncel
  // nav fonksiyonunu ref'ten okur (stale closure yok).
  const navRef = useRef(fullscreenNav);
  navRef.current = fullscreenNav;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (fsSoloRef.current == null) return;
      e.preventDefault();
      navRef.current(e.key === 'ArrowRight' ? 'next' : 'prev');
    };
    const onFsChange = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (!fsEl) setSolo(null); // Esc/F11 ile çıkınca solo biter
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  // Sağ-alt toast: birkaç saniye görünür, otomatik kapanır.
  const pushToast = (text, kind) => {
    const tid = Date.now() + Math.random();
    setToasts((list) => [...list, { id: tid, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== tid)), 4200);
  };

  // [KAYIT TALEBİ] Kayıt izni YOKken (eklenti var) SİLİK kayıt düğmesine basınca GX eklentisindeki gibi bir
  // izin modalı açılır ("Kayıt izniniz yok" + "Yöneticiden iste"). "Yöneticiden iste" → panele çaprazorigin
  // POST (SSO cookie .rgmedya.tr'de paylaşımlı). Buton durumu SUNUCU otoritesi (`kayitTalep` = req_cy_rec):
  // admin İZİN VERİNCE (canliKayit→true, silik düğme gerçek düğmeye döner) VEYA İPTAL edince (kayitTalep→false,
  // buton tekrar "Yöneticiden iste") AuthContext poll'ü (~3sn) ile ANINDA yansır. `justSent` = POST sonrası
  // optimistik (poll onaylayana dek); `kayitTalep` değişince sıfırlanır (sunucu otorite).
  const [kayitModalAcik, setKayitModalAcik] = useState(false);
  const [kayitGonderiliyor, setKayitGonderiliyor] = useState(false);
  const [kayitJustSent, setKayitJustSent] = useState(false);
  const [kayitBasari, setKayitBasari] = useState(false);        // admin izin verince: yeşil "İzin verildi ✓" + oto-kapanış
  useEffect(() => { setKayitJustSent(false); }, [kayitTalep]);   // sunucu durumu degisti -> optimistik bayragi birak
  const kayitIletildi = kayitTalep || kayitJustSent;
  const acKayitModal = () => setKayitModalAcik(true);
  const kayitTalepGonder = () => {
    if (kayitIletildi || kayitGonderiliyor) return;
    setKayitGonderiliyor(true);
    fetch('https://panel.rgmedya.tr/api/auth/talep', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: 'cy_rec' }),
    })
      .then((r) => r.json().catch(() => ({})))
      .then((j) => { if (j && j.ok) setKayitJustSent(true); })   // sunucu req_cy_rec yazdi; poll ~3sn'de kayitTalep=true yapar
      .catch(() => {})
      .finally(() => setKayitGonderiliyor(false));
  };
  // [OTO-KAPAT] Modal AÇIKKEN admin kayıt iznini verirse (canliKayit -> true; AuthContext poll ~3sn): yeşil
  // "İzin verildi ✓" göster + ~1.5sn sonra modalı OTOMATİK kapat. Kayıt düğmesi zaten etkinleşir (silik düğme
  // yerine gerçek kayıt). GX izin modalı + CY eklenti modalı deseniyle aynı.
  useEffect(() => {
    if (kayitModalAcik && canliKayit) {
      setKayitBasari(true);
      const t = setTimeout(() => setKayitModalAcik(false), 1500);
      return () => clearTimeout(t);
    }
  }, [kayitModalAcik, canliKayit]);
  // Modal kapanınca başarı durumunu sıfırla (sonraki açılış temiz).
  useEffect(() => { if (!kayitModalAcik) setKayitBasari(false); }, [kayitModalAcik]);

  // [KAYIT KİLİDİ] O an kayıt alınan yayının adı (uyarı metinlerinde: "A Haber kaydı sürüyor…").
  const recLabel = () => {
    const id = recordingStreamIdRef.current;
    const s = (streamsRef.current || []).find((x) => x.id === id);
    return (s && s.name) || 'Yayın';
  };

  // [TEK KAYIT] Aynı anda YALNIZ BİR kayıt. Bir yayın kaydedilirken BAŞKA yayının kaydına basılırsa:
  // yeni kayıt BAŞLAMAZ, süren kayıt KESİLMEZ (kullanıcı durdurana dek) — yalnız uyarı toast'ı gösterilir.
  // StreamPlayer.recBaslat en başta bunu çağırır; false dönerse başlatmaz. Senkron REF (tık anında taze).
  const kayitBaslatabilirMi = (id) => {
    const aktif = recordingStreamIdRef.current;
    if (aktif && aktif !== id) {
      pushToast(`🔴 ${recLabel()} kaydı sürüyor — aynı anda tek kayıt alınır. Yeni kayıt için önce onu durdurun.`, 'uyari');
      return false;
    }
    return true;
  };

  // [KAYIT KİLİDİ] StreamPlayer kayıt durumunu bildirir (idle|starting|recording|stopping).
  //  - active (idle değil): o yayını kayıt yayını olarak işaretle + odağa kilitle (sol-üst tek
  //    büyük). Kayıt BAŞLARKEN ayrıca menüyü kapat (temiz "tek büyük" durum).
  //  - idle/bitiş: kilidi kaldır (yalnız o yayınsa).
  const handleRecState = (id, state) => {
    const set = recordingIdsRef.current;
    if (state && state !== 'idle') {
      set.add(id);
      recordingStreamIdRef.current = id;                        // odak hedefi = en son başlayan kayıt
      if (state === 'starting' || state === 'recording') {
        setFocusedStreamId((cur) => (cur === id ? cur : id));   // kayıt yayını DAİMA odak
        if (state === 'starting') setIsPanelOpen(false);        // kayıt başlarken menüyü kapat
      }
    } else {
      set.delete(id);                                           // bu yayının kaydı bitti
      if (recordingStreamIdRef.current === id) {
        // Odak hedefi hâlâ kayıtta olan başka yayına kaysın; hiç kalmadıysa kilit kalkar.
        recordingStreamIdRef.current = set.size ? Array.from(set)[set.size - 1] : null;
      }
    }
  };

  // [KAYIT KİLİDİ] Menüyü açma kapısı: kayıt sürerken açılmaz (uyar). Diğer tüm "menüyü aç"
  // yolları bu fonksiyondan geçmeli.
  const openPanel = () => {
    if (recordingStreamIdRef.current) { pushToast(`🔴 ${recLabel()} kaydı sürüyor — kayıt sürerken menü açılamaz.`, 'uyari'); return; }
    setIsPanelOpen(true);
  };

  // Bir yayının canlılık durumu değişince (StreamPlayer bildirir):
  // - durum haritasını güncelle (ref = senkron, state = render),
  // - GEÇİŞLERDE toast: offline→live "yayın başladı", live→offline "yayın sona erdi",
  //   yeni eklenen bir kanal offline'a düşünce "şu an yayında değil",
  // - gizlenen (offline) kanal odaklı/sesli/tam-ekran-solo ise onu bırak.
  // Not: 'offline' durumu YALNIZ sadece-canlıyken (live_only) kanallarda oluşur;
  // 7/24 kanallar hiç offline olmaz → bu mantık doğal olarak yalnız AA/ANKA'ya işler.
  const handleLiveStatus = (id, status) => {
    const prev = liveStateRef.current[id];
    liveStateRef.current[id] = status;
    setLiveStatuses((m) => (m[id] === status ? m : { ...m, [id]: status }));
    if (prev === status) return;
    const name = (streamsRef.current.find((s) => s.id === id) || {}).name || 'Yayın';
    if (status === 'live') {
      if (prev === 'offline') pushToast(`🔴 ${name} — yayın başladı`, 'live');
      addedRef.current.delete(id);
    } else if (status === 'offline') {
      if (prev === 'live') pushToast(`${name} — yayın sona erdi`, 'ended');
      else if (addedRef.current.has(id)) pushToast(`${name} — şu an yayında değil`, 'offline');
      addedRef.current.delete(id);
      // Gizlenen kanal odaklı/sesli/solo ise bırak: boş büyük ekran / kör ses / boş
      // tam ekran olmasın.
      if (focusedStreamId === id) setFocusedStreamId(null);
      setAudioStreamId((a) => (a === id ? null : a));
      if (fsSoloRef.current === id) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) Promise.resolve(exit.call(document)).catch(() => {});
      }
    }
  };

  // Görünür = offline OLMAYAN yayınlar. Düzen (ızgara boyutu, odak, focus2row) BUNA
  // göre hesaplanır. Offline yayınlar YİNE render edilir ama .cell-hidden (display:none)
  // ile gizlenir → bileşen ayakta kalır, arka planda yoklamaya devam eder; yayına girince
  // kendiliğinden belirir (remount YOK → salınım/yeniden-yükleme yok). isHidden ile işaret.
  const visibleStreams = streams.filter((s) => liveStatuses[s.id] !== 'offline');
  const isHidden = (id) => liveStatuses[id] === 'offline';

  // Responsive Layout Logic
  const [containerSize, setContainerSize] = useState({ width: window.innerWidth, height: window.innerHeight });

  useEffect(() => {
    const handleResize = () => {
      // We need the size of the available video area.
      // It depends on panel state.
      // Simplest is to check window size and subtract panel if open.
      // Or we can rely on window resize and let the render logic handle the math.
      setContainerSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Calculate available space
  const panelWidth = 360; // CSS --panel-width ile aynı olmalı
  const availableWidth = isPanelOpen ? containerSize.width - panelWidth : containerSize.width;
  const availableHeight = containerSize.height;

  const isMobilePortrait = availableWidth < 600 && availableHeight > availableWidth;
  // Use aspect ratio check (1.2) to detect desktop half-screens without capturing mobile landscape
  const isPortrait = availableWidth < availableHeight || (availableWidth / availableHeight < 1.2);

  // Disable normal focus mode when on mobile portrait, it's handled separately
  const isPortraitFocusMode = !isMobilePortrait && isPortrait && !!focusedStreamId;
  const isDesktopPortraitUnfocused = !isMobilePortrait && isPortrait && !focusedStreamId;

  // Geniş ekran + odak + çok yayın: standart ızgara 4 sütunu aşınca (>=14 yayın)
  // büyütülen kutu 2x2 sol üstte + sağında 2x2 dört küçük SABİT kalır; kalanlar
  // altta 2 satırlık yatay-kaydırmalı şeride akar (fazlalıklar sağa taşıp kaydırılır).
  // <=13 yayında mevcut auto-grid zaten istenen görünümü (4 sütun) veriyor.
  const isFocus2Row = !isMobilePortrait && !isPortrait && !!focusedStreamId && visibleStreams.length >= 14;

  // Grid Calculation
  const calculateGridDims = (count, hasFocus) => {
    if (count === 0) return { cols: 1, rows: 1 };

    let effectiveCount = count;

    // If a stream is focused, it takes up 2x2 (4 slots).
    // The original stream count included the focused item (1 slot).
    // So we need to add 3 extra virtual slots to accommodate the expansion.
    if (hasFocus) {
      effectiveCount = count + 3;
    }

    let cols = 1;
    let rows = 1;

    if (!hasFocus) {
      if (!isMobilePortrait && isPortrait) {
        // Unfocused Desktop Portrait (Half Screen)
        // Force 2 columns max so videos aren't too tiny
        cols = count === 1 ? 1 : 2;
        rows = Math.ceil(count / cols);
      } else {
        // Standard Balanced Grid Logic (Full Screen Desktop or Mobile Landscape)
        if (count === 1) { cols = 1; rows = 1; }
        else if (count === 2) { cols = 2; rows = 1; }
        else if (count <= 4) { cols = 2; rows = 2; }
        else if (count <= 6) { cols = 3; rows = 2; }
        else if (count <= 8) { cols = 4; rows = 2; }
        else if (count <= 9) { cols = 3; rows = 3; }
        else if (count <= 12) { cols = 4; rows = 3; }
        else if (count <= 16) { cols = 4; rows = 4; }
        else {
          cols = Math.ceil(Math.sqrt(count));
          rows = Math.ceil(count / cols);
        }
      }
    } else {
      // Focus Mode Grid Logic
      // We use the effectiveCount to determine the grid size
      // ensuring we have enough space for the 2x2 hero + other items.
      cols = Math.ceil(Math.sqrt(effectiveCount));
      rows = Math.ceil(effectiveCount / cols);
    }

    return { cols, rows };
  };

  const { cols, rows } = calculateGridDims(visibleStreams.length, !!focusedStreamId);

  const screenRatio = availableWidth / availableHeight;
  const gridRatio = (cols * 16) / (rows * 9);

  let gridStyle = {};

  if (isMobilePortrait || isPortraitFocusMode || isDesktopPortraitUnfocused || isFocus2Row) {
    // In these modes, we override standard grid styles.
    // The main container will handle this through specific CSS classes.
    // We just need to make sure we don't apply the inline styles that would break it.
    gridStyle = {};
  } else {
    gridStyle = {
      gridTemplateColumns: `repeat(${cols}, 1fr)`,
      gridTemplateRows: `repeat(${rows}, 1fr)`,
      gridAutoFlow: !!focusedStreamId ? 'dense' : 'row',
      aspectRatio: `${cols * 16} / ${rows * 9}`,
      // If grid is wider than screen, constrain by width.
      // Else (grid is taller), constrain by height.
      width: gridRatio > screenRatio ? '100%' : 'auto',
      height: gridRatio > screenRatio ? 'auto' : '100%',
    };
  }

  // İki-satır odak modu için kutu: 4 sütun x 4 satır eşdeğeri (16:9) — auto-grid
  // ile birebir aynı çerçeve, ekrana sığar (letterbox). Kutular içeride 16:9 kalır.
  const focus2Style = {
    aspectRatio: '16 / 9',
    width: (16 / 9) > screenRatio ? '100%' : 'auto',
    height: (16 / 9) > screenRatio ? 'auto' : '100%',
  };
  const unfocusedStreams = visibleStreams.filter((s) => s.id !== focusedStreamId);
  const focus2BottomStreams = unfocusedStreams.slice(4);   // alt şerit (kaydırmalı)
  // Odak modu (focus2row) hücre yerleşimi için her odaksız yayının liste-sırası
  // (rütbe 0..). Rütbe 0-3 → sağ 2x2 (sabit); 4+ → alt yatay şerit. Bu rütbeyle
  // her hücre grid'e CSS ile yerleştirilir → DOM sırası hep sabit kalır (büyütünce
  // hücreler yerinden oynamaz, dolayısıyla hiçbir yayın yeniden yüklenmez).
  const unfocusedIndex = new Map();
  unfocusedStreams.forEach((s, i) => unfocusedIndex.set(s.id, i));

  return (
    <div className="app-container">
      {needsSetup && !setupDismissed && (
        <div className="setup-banner">
          <span>Hesabını güvene al — güvenlik sorunu ve şifreni belirle.</span>
          <div className="setup-banner-actions">
            <button className="setup-banner-btn" onClick={() => navigate('/settings')}>Belirle</button>
            <button className="setup-banner-close" onClick={() => setSetupDismissed(true)} aria-label="Kapat">
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {saveError && (
        <div className="save-error-banner" onClick={() => setSaveError('')} title="Kapatmak için tıkla">
          {saveError}
        </div>
      )}

      {!isPanelOpen && (
        <button
          className="panel-toggle-btn"
          onClick={openPanel}
          title="Menüyü Aç"
        >
          <Menu size={24} />
        </button>
      )}

      <ControlPanel
        streams={streams}
        onAdd={addStream}
        onRemove={removeStream}
        onUpdate={updateStream}
        onReorder={reorderStreams}
        isOpen={isPanelOpen}
        onClose={() => setIsPanelOpen(false)}
      />

      <main
        ref={mainRef}
        className={`video-layout-container ${isPanelOpen ? 'panel-open' : ''} ${isPortraitFocusMode ? 'portrait-focus-mode-parent' : ''} ${isMobilePortrait ? 'mobile-portrait-parent' : ''} ${isDesktopPortraitUnfocused ? 'desktop-portrait-unfocused-parent' : ''}`}
      >
        {visibleStreams.length === 0 && (
          <div className="empty-state">
            <h2>Sinyal Yok</h2>
            <p>Lütfen menüden yeni bir yayın ekleyin.</p>
          </div>
        )}

        {visibleStreams.length > 0 && isPortraitFocusMode ? (
          // In Portrait Focus Mode, split the focused video and the rest
          <>
            {/* Top Fixed Video */}
            {visibleStreams.filter(s => s.id === focusedStreamId).map((stream) => (
              <div key={stream.id} className="video-cell focused-top">
                <div className="video-content">
                  <StreamPlayer
                    streamKey={stream.id}
                    streamType={stream.type}
                    streamUrl={stream.url}
                    label={stream.name}
                    isFocused={true}
                    kayitIzin={canliKayit}
                    onKayitTalep={acKayitModal}
                    onToggleFocus={() => toggleFocus(stream.id)}
                    isAudioOn={audioStreamId === stream.id}
                    onToggleAudio={() => toggleAudio(stream.id)}
                    onRequestAudio={() => setAudioStreamId(stream.id)}
                    onLiveStateChange={(status) => handleLiveStatus(stream.id, status)}
                    onRecStateChange={(st) => handleRecState(stream.id, st)}
                    kayitBaslatabilirMi={kayitBaslatabilirMi}
                    volume={volume}
                    onVolumeChange={changeVolume}
                    onFullscreenNav={fullscreenNav}
                    isSolo={fsSoloId === stream.id}
                    onToggleFullscreen={() => toggleFullscreen(stream.id)}
                  />
                </div>
              </div>
            ))}

            {/* Bottom Scrollable Area for smaller videos. Offline kanallar burada da
                render edilir (yoklama sürsün) ama .cell-hidden ile gizlenir. */}
            <div className="scrollable-grid-container">
              {streams.filter(s => s.id !== focusedStreamId).map((stream) => (
                <div key={stream.id} className={`video-cell ${isHidden(stream.id) ? 'cell-hidden' : ''}`}>
                  <div className="video-content">
                    <StreamPlayer
                      streamKey={stream.id}
                      streamType={stream.type}
                      streamUrl={stream.url}
                      label={stream.name}
                      isFocused={false}
                      kayitIzin={canliKayit}
                      onKayitTalep={acKayitModal}
                      onToggleFocus={() => toggleFocus(stream.id)}
                    isAudioOn={audioStreamId === stream.id}
                    onToggleAudio={() => toggleAudio(stream.id)}
                    onRequestAudio={() => setAudioStreamId(stream.id)}
                    onLiveStateChange={(status) => handleLiveStatus(stream.id, status)}
                    onRecStateChange={(st) => handleRecState(stream.id, st)}
                    kayitBaslatabilirMi={kayitBaslatabilirMi}
                    volume={volume}
                    onVolumeChange={changeVolume}
                    onFullscreenNav={fullscreenNav}
                    isSolo={fsSoloId === stream.id}
                    onToggleFullscreen={() => toggleFullscreen(stream.id)}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : visibleStreams.length > 0 && (
          <div
            className={`auto-grid-container ${isFocus2Row ? 'focus2row-mode' : ''} ${isMobilePortrait ? 'mobile-portrait-mode' : ''} ${isDesktopPortraitUnfocused ? 'desktop-portrait-unfocused-mode' : ''}`}
            style={isFocus2Row ? focus2Style : gridStyle}
          >
            {streams.map((stream) => {
              // Offline (sadece-canlıyken) kanal: YİNE render edilir ama .cell-hidden
              // ile gizlenir (display:none) → bileşen ayakta kalır, arka planda yoklar
              // ve yayına girince kendiliğinden belirir. Düzen görünür yayınlara göre
              // hesaplandığından gizli hücre ızgarada yer kaplamaz.
              const cellHidden = isHidden(stream.id);
              // Mobil dikeyde kullanıcı odağı yok sayılır; gizli hücre de odaklı sayılmaz.
              const isFocused = !isMobilePortrait && !cellHidden && stream.id === focusedStreamId;

              let cellClass = '';
              let cellStyle = {};

              if (cellHidden) {
                cellClass = 'cell-hidden';
              } else if (isFocus2Row) {
                // Odak modu (>=14 yayın): TEK kapsayıcı. Büyük 2x2 + sağ 2x2 üst
                // yarıda SABİT (position:sticky); kalanlar alt yarıda yatay-
                // kaydırmalı. Yerleşim yalnız grid/CSS ile → hücreler DOM'da
                // yerinden oynamaz, dolayısıyla büyütünce hiçbir yayın yeniden
                // yüklenmez (auto-grid'in <14'te yaptığının aynısı, o düzene özel).
                if (isFocused) {
                  cellClass = 'f2-big';
                  cellStyle = {}; // yerleşim .f2-big kuralında
                } else {
                  const r = unfocusedIndex.get(stream.id);
                  if (r < 4) {
                    // Sağ 2x2, sütun-öncelikli çiftler: r0,r1 → sütun 3 ; r2,r3 → sütun 4
                    const col = r < 2 ? 3 : 4;
                    cellClass = 'f2-fixed';
                    cellStyle = { gridColumn: col, gridRow: (r % 2) + 1, left: col === 3 ? '50%' : '75%' };
                  } else {
                    // Alt şerit, sütun-öncelikli: her sütun ardışık bir çift; 4 sütunu aşan sağa kaydırılır
                    const k = r - 4;
                    cellClass = 'f2-scroll';
                    cellStyle = { gridColumn: Math.floor(k / 2) + 1, gridRow: 3 + (k % 2) };
                  }
                }
              } else {
                // Standart auto-grid: odaklı kutu 2x2 span + order (DOM yeri sabit).
                cellClass = isFocused ? 'focused' : '';
                cellStyle = isMobilePortrait
                  ? { order: 0 } // mobil dikeyde doğal sıra
                  : {
                      gridColumn: isFocused ? 'span 2' : 'auto',
                      gridRow: isFocused ? 'span 2' : 'auto',
                      order: isFocused ? -1 : 0,
                    };
              }

              return (
                <div key={stream.id} className={`video-cell ${cellClass}`} style={cellStyle}>
                  <div className="video-content">
                    <StreamPlayer
                      streamKey={stream.id}
                      streamType={stream.type}
                      streamUrl={stream.url}
                      label={stream.name}
                      isFocused={isFocused}
                      kayitIzin={canliKayit}
                      onKayitTalep={acKayitModal}
                      onToggleFocus={() => toggleFocus(stream.id)}
                      isAudioOn={audioStreamId === stream.id}
                      onToggleAudio={() => toggleAudio(stream.id)}
                      onRequestAudio={() => setAudioStreamId(stream.id)}
                      onLiveStateChange={(status) => handleLiveStatus(stream.id, status)}
                      onRecStateChange={(st) => handleRecState(stream.id, st)}
                    kayitBaslatabilirMi={kayitBaslatabilirMi}
                      volume={volume}
                      onVolumeChange={changeVolume}
                      onFullscreenNav={fullscreenNav}
                      isSolo={fsSoloId === stream.id}
                      onToggleFullscreen={() => toggleFullscreen(stream.id)}
                    />
                  </div>
                </div>
              );
            })}
            {isFocus2Row && focus2BottomStreams.length > 8 && (
              <div className="focus2row-scroll-hint" aria-hidden="true">
                <ChevronsRight size={26} />
              </div>
            )}
          </div>
        )}

        {/* Sağ-alt toast bildirimleri. <main> içinde → tam ekranda da (top-layer) görünür. */}
        {toasts.length > 0 && (
          <div className="toast-stack" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast toast--${t.kind}`}>{t.text}</div>
            ))}
          </div>
        )}
      </main>

      {/* [KAYIT İZİN MODALI] Silik kayıt düğmesine basınca (GX eklentisindeki izin modalının eşi). Portal ile
          body'ye — tam ekran/transform fixed konumu bozmasın. "Yöneticiden iste" → çaprazorigin talep. */}
      {kayitModalAcik && createPortal(
        <div className="cy-extmodal-ov" onClick={() => setKayitModalAcik(false)}>
          <div className="cy-extmodal" onClick={(e) => e.stopPropagation()}>
            <div className="cy-extmodal-head">
              <h3>Canlı Yayın Kaydı</h3>
              <button type="button" className="cy-extmodal-x" onClick={() => setKayitModalAcik(false)} aria-label="Kapat">
                <X size={20} />
              </button>
            </div>
            <div className="cy-extmodal-body">
              {kayitBasari ? (
                /* [OTO-KAPAT] Admin izni verdi -> yeşil "İzin verildi ✓" + ~1.5sn sonra kapanır. */
                <p className="cy-extmodal-not cy-extmodal-basari">
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7.5" /><path d="M6.6 10.2l2.2 2.2 4.6-4.8" /></svg>
                  Kayıt izni verildi ✓ — kayıt düğmesi etkin.
                </p>
              ) : (
                <>
                  <p className="cy-extmodal-not">
                    Kayıt izniniz yok. Yayınları kaydedebilmek için yöneticinizden Canlı Yayın kayıt iznini açmasını isteyin. İzin verilince kayıt düğmesi etkinleşir.
                  </p>
                  <button
                    type="button"
                    className={`cy-extmodal-btn primary${kayitIletildi ? ' iletildi' : ''}`}
                    onClick={kayitTalepGonder}
                    disabled={kayitIletildi || kayitGonderiliyor}
                  >
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M15 7a5 5 0 0 0-10 0c0 5.8-2.5 7.5-2.5 7.5h15S15 12.8 15 7z" /><path d="M11.4 17.5a1.7 1.7 0 0 1-2.8 0" /></svg>
                    {kayitIletildi ? 'Talebiniz iletildi ✓' : (kayitGonderiliyor ? 'Gönderiliyor…' : 'Yöneticiden kayıt izni iste')}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

export default Dashboard;
