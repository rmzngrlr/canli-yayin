import React, { useState, useEffect, useRef } from 'react';
import { Maximize2, Minimize2, Volume2, VolumeX, Expand, Shrink, ChevronLeft, ChevronRight, Circle, Square } from 'lucide-react';
import { getEmbedUrl } from '../utils/stream';
import { useExtPresent } from '../utils/useExtPresent';
import Hls from 'hls.js';

// [TEMİZ KAYIT] mm:ss biçimi (süre göstergesi).
const recMMSS = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

// Reliable same-origin proxy for stream PLAYLISTS whose CDN does not send CORS
// headers for arbitrary origins (see server/src/routes/proxy.ts). Segments load
// directly (their hosts are CORS-friendly); proxying segments too was found to
// break otherwise-working channels, so only playlists are routed here.
const STREAM_PROXY = '/api/stream-proxy?url=';
const PROXIED_HOSTS = ['daioncdn.net', 'duhnet.tv'];
const needsProxy = (u) => !!u && PROXIED_HOSTS.some((host) => u.includes(host));

// NTV-ONLY: its segment host (dogus-live.daioncdn.net) lacks CORS, so NTV's
// segments are routed through a DEDICATED endpoint. This is scoped strictly to
// NTV — no other channel gets a custom segment loader, so nothing else changes.
const SEGMENT_PROXY = '/api/segment-proxy?url=';
const isNtvStream = (url) => !!url && url.includes('dogus.daioncdn.net');

// A youtube stream stored as a channel (.../channel/UC.../live) resolves its
// current live video id at runtime, so a rotated id never breaks the panel.
const getYoutubeChannelId = (url) => {
  const m = url && url.match(/\/channel\/(UC[\w-]{22})/);
  return m ? m[1] : null;
};

const StreamPlayer = ({ streamKey, streamType, streamUrl, label, isFocused, onToggleFocus, isAudioOn, onToggleAudio, onLiveStateChange, onFullscreenNav, isSolo, onToggleFullscreen, volume = 100, onVolumeChange, onRecStateChange, kayitIzin = false, onKayitTalep, kayitBaslatabilirMi }) => {
  const [isHovered, setIsHovered] = useState(false);
  const [liveVideoId, setLiveVideoId] = useState(null);
  // Kanal bazlı YouTube yayınının durumu: 'resolving' | 'live' | 'offline' | 'error'.
  // 'offline' = kanal şu an gerçekten yayında değil (backend live:false dedi).
  const [liveStatus, setLiveStatus] = useState('resolving');
  const [lastCheckAt, setLastCheckAt] = useState(null);
  const videoRef = useRef(null);
  const iframeRef = useRef(null);
  const pollRef = useRef(null);
  const liveCbRef = useRef(null);
  const touchRef = useRef(null);
  const hlsInstRef = useRef(null);   // [KAYIT HD] aktif hls.js örneği (kayıtta seviye kilidi için)
  // [A/V SENKRON FIX] YT embed SESSİZ oynarken video drift eder; sesi açınca kayma kalıcı olur.
  // Sesi açtığımız an iframe'i TAZE yükle (ytAudioReload artınca getEmbedUrl nonce'u → src değişir
  // → embed yeniden yüklenir) + hemen unmute → senkron korunur. ytSesPrevRef: false→true geçişini
  // yakalamak için (yalnız sesi AÇINCA reload; kapatınca değil).
  const [ytAudioReload, setYtAudioReload] = useState(0);
  const ytSesPrevRef = useRef(isAudioOn);

  // [TEMİZ KAYIT] SERVERLESS klip: GörüntüX eklentisi videoyu captureStream+MediaRecorder ile kaydeder,
  // chrome.downloads ile indirir (İndirilenler/"Canlı Yayın Kayıtları"). HLS=CY üst-frame videosu; YouTube=embed iframe
  // videosu (eklenti iframe İÇİNDE çalıştığından same-origin -> temiz, YouTube bot-gate YOK). Sayfa yalnız
  // window.postMessage ile tetikler; durum CY_REC_STATUS ile geri gelir. recState: idle|starting|recording|stopping.
  const [recState, setRecState] = useState('idle');
  const [recSec, setRecSec] = useState(0);
  const [recErr, setRecErr] = useState('');
  const [kesitBilgi, setKesitBilgi] = useState('');       // [KESİT] "Klip N kaydedildi" kısa bilgi (kayıt sürerken)
  const extVar = useExtPresent();                         // GörüntüX eklentisi kurulu mu — kayıt kapısı (gösterge artık ControlPanel'de, tek buton)
  const recRef = useRef({ recId: null, tick: null, baslaTimer: null, kesit: 0 });
  const recStateRef = useRef(recState); recStateRef.current = recState;

  // [KAYIT KİLİDİ] recState değişince üst bileşene (Dashboard) bildir → kayıt alınan yayın
  // DAİMA odak kalır + kayıt sürerken menü açılması/başka yayının odağa alınması engellenir.
  // liveCbRef deseni: ref ile sarıldı → onRecStateChange kimliği her render değişse de effect
  // yalnız recState GERÇEKTEN değişince çalışır (gereksiz tetik/döngü yok).
  const recCbRef = useRef(onRecStateChange); recCbRef.current = onRecStateChange;
  useEffect(() => { try { if (recCbRef.current) recCbRef.current(recState); } catch { /* yoksay */ } }, [recState]);

  const recTemizle = () => {
    const r = recRef.current;
    if (r.tick) { clearInterval(r.tick); r.tick = null; }
    if (r.baslaTimer) { clearTimeout(r.baslaTimer); r.baslaTimer = null; }
    try { if (videoRef.current) videoRef.current.removeAttribute('data-cy-rec'); } catch { /* yoksay */ }
  };
  // [KAYIT HD] Kayıt sırasında kaynağı EN YÜKSEK çözünürlüğe KİLİTLE → küçük hücrede bile HD kaydedilir
  // (eskiden "HD için odak/solo'da kaydet" gerekiyordu; ABR küçük hücrede düşük seviye seçip bulanık
  // kaydediyordu). HLS: hls.js currentLevel = en yüksek seviye (ABR kapanır); kapanınca -1 → ABR geri.
  // YouTube: iframe'e setPlaybackQuality (EN İYİ ÇABA — YouTube çoğu zaman yok sayar; ama kayıtta odak
  // büyük olduğundan YT ABR zaten HD'ye çıkar). Çıktı eklentide zaten 1920x1080 letterbox'a sabit.
  const recHdZorla = (on) => {
    try {
      const h = hlsInstRef.current;
      if (h && h.levels && h.levels.length) {
        if (on) {
          let bestIdx = 0, bestH = -1;
          h.levels.forEach((lv, i) => { const ht = (lv && lv.height) || 0; if (ht > bestH) { bestH = ht; bestIdx = i; } });
          h.currentLevel = bestIdx; h.loadLevel = bestIdx;   // ABR kapalı, en yüksek seviyeye sabit
        } else {
          h.currentLevel = -1; h.loadLevel = -1;             // ABR geri (otomatik)
        }
      }
      if (on && streamType === 'youtube') {
        const w = iframeRef.current && iframeRef.current.contentWindow;
        if (w) w.postMessage(JSON.stringify({ event: 'command', func: 'setPlaybackQuality', args: ['hd1080'] }), '*');
      }
    } catch { /* yoksay */ }
  };
  const recSifirla = () => { recHdZorla(false); recTemizle(); recRef.current.recId = null; setRecState('idle'); setRecSec(0); };

  const recBaslat = () => {
    if (recState !== 'idle') return;
    // [TEK KAYIT] Başka bir yayın kaydediliyorsa: başlatma (Dashboard uyarı toast'ı gösterir). Süren kayıt KESİLMEZ.
    if (kayitBaslatabilirMi && !kayitBaslatabilirMi(streamKey)) return;
    if (!kayitIzin) { setRecErr('Kayıt izniniz yok — yöneticiden Canlı Yayın kayıt izni isteyin.'); return; }   // [CY KAYIT] p_cy_rec kapısı (buton zaten gizli; defense-in-depth)
    if (!extVar) { setRecErr('Kayıt için GörüntüX eklentisi gerekli (Chrome masaüstü).'); return; }
    setRecErr(''); setRecState('starting');
    const recId = `cy_${streamKey}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    recRef.current.recId = recId;
    recRef.current.kesit = 0;   // [KESİT] yeni oturum → klip sayacı sıfırla
    const mode = streamType === 'youtube' ? 'youtube' : 'hls';
    // HLS: eklentinin ÜST-frame'de DOĞRU videoyu bulması için işaretle (duvarda çok hücre olabilir).
    if (mode === 'hls') { try { if (videoRef.current) videoRef.current.setAttribute('data-cy-rec', recId); } catch { /* yoksay */ } }
    recHdZorla(true);   // [KAYIT HD] kayıt boyunca kaynağı en yüksek çözünürlüğe kilitle (küçük hücrede bile HD)
    try {
      window.postMessage({ type: 'CY_REC_START', recId, mode, videoId: youtubeVideoId || '', url: streamUrl || '', ad: label || streamKey || 'kayit' }, '*');
    } catch { setRecErr('Eklenti tetiklenemedi.'); recSifirla(); return; }
    // 'started' gelmezse (video oynatılmıyor / hedef bulunamadı) kullanıcıyı 'starting'de bırakma.
    recRef.current.baslaTimer = setTimeout(() => {
      if (recRef.current.recId === recId && recStateRef.current !== 'recording') {
        setRecErr('Eklenti yanıt vermedi — yayın oynatılıyor mu? (YouTube için akışı başlatıp tekrar dene)');
        recSifirla();
      }
    }, 8000);
  };

  const recDurdur = () => {
    const r = recRef.current;
    if (recState !== 'recording' || !r.recId) return;
    setRecState('stopping');
    try { window.postMessage({ type: 'CY_REC_STOP', recId: r.recId }, '*'); } catch { /* yoksay; done/err durumu yine gelir */ }
  };

  const recTikla = (e) => {
    e.stopPropagation();
    if (recState === 'recording') recDurdur();
    else if (recState === 'idle') recBaslat();
  };

  // [KESİT] Kayıt sürerken ara-klip: o ana kadarki parçayı indir + aynı akışta KESİNTİSİZ devam et.
  // Kesme noktası bir sonraki klibin başlangıcı olur; arkada ayrı bir kayıt YOK (tek akış, sıralı klipler).
  const recKesit = (e) => {
    if (e) e.stopPropagation();
    const r = recRef.current;
    if (recState !== 'recording' || !r.recId) return;
    try { window.postMessage({ type: 'CY_CLIP_CUT', recId: r.recId }, '*'); } catch { /* yoksay */ }
    setRecSec(0);   // mevcut klip indi → sayaç sıradaki klip için sıfırdan
  };

  // Eklentiden kayıt durumu (bridge -> window.postMessage CY_REC_STATUS: started|done|error).
  useEffect(() => {
    const onMsg = (ev) => {
      if (ev.source !== window) return;
      const d = ev.data;
      if (!d || d.type !== 'CY_REC_STATUS' || !recRef.current.recId || d.recId !== recRef.current.recId) return;
      if (d.durum === 'started') {
        if (recRef.current.baslaTimer) { clearTimeout(recRef.current.baslaTimer); recRef.current.baslaTimer = null; }
        setRecSec(0); setRecState('recording');
        if (recRef.current.tick) clearInterval(recRef.current.tick);
        recRef.current.tick = setInterval(() => setRecSec((s) => s + 1), 1000);
      } else if (d.durum === 'done') {
        recSifirla();   // dosya eklenti tarafından indirildi (İndirilenler/"Canlı Yayın Kayıtları")
      } else if (d.durum === 'kesit') {
        // [KESİT] ara-klip indi; kayıt SÜRÜYOR → recState'e DOKUNMA (reset YOK). Kısa bilgi göster.
        recRef.current.kesit = (recRef.current.kesit || 0) + 1;
        setKesitBilgi(`Klip ${recRef.current.kesit} kaydedildi`);
      } else if (d.durum === 'kesit-hata') {
        setRecErr(d.mesaj || 'Klip kaydedilemedi (kayıt sürüyor).');   // kayıt sürüyor → RESET YOK
      } else if (d.durum === 'error') {
        setRecErr(d.mesaj || 'Kayıt alınamadı.'); recSifirla();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // Hata mesajını bir süre tut (tanı mesajı uzun olabilir; okunacak kadar).
  useEffect(() => { if (!recErr) return; const t = setTimeout(() => setRecErr(''), 12000); return () => clearTimeout(t); }, [recErr]);
  // [KESİT] "Klip N kaydedildi" bilgisini kısa süre göster.
  useEffect(() => { if (!kesitBilgi) return; const t = setTimeout(() => setKesitBilgi(''), 2600); return () => clearTimeout(t); }, [kesitBilgi]);

  // Bileşen sökülürse (düzen değişimi) süren kaydı durdur (orphan olmasın).
  useEffect(() => {
    return () => {
      const r = recRef.current;
      if (r.recId && (recStateRef.current === 'recording' || recStateRef.current === 'starting')) {
        try { window.postMessage({ type: 'CY_REC_STOP', recId: r.recId }, '*'); } catch { /* yoksay */ }
      }
      recTemizle();
    };
  }, []);

  // Tam ekran bu tarayıcıda destekleniyor mu (iPhone'da <div> tam ekranı yok →
  // buton gizlenir, ölü buton olmasın).
  const canFullscreen = typeof document !== 'undefined' &&
    (document.fullscreenEnabled || document.webkitFullscreenEnabled);

  const ytChannelId = streamType === 'youtube' ? getYoutubeChannelId(streamUrl) : null;
  // For channel-based youtube: use the resolved live id. Otherwise the stored id.
  const youtubeVideoId = ytChannelId ? liveVideoId : streamKey;

  // Resolve the channel's current live video id from the backend.
  // Retry until it resolves: on a cold backend (empty resolver cache after a
  // restart) many channels resolve at once and some requests are slow/dropped;
  // a single attempt would leave the cell stuck on "yükleniyor" forever. Retrying
  // every few seconds lets it recover on its own once the backend cache warms up.
  // Backend "sadece canlıyken göster" (live_only) kanallarda — ör. Anadolu Ajansı,
  // 7/24 yayında değil — 200 + {live:false} ile KESİN "şu an kapalı" der. 7/24
  // kanallarda bu cevap hiç gelmez, davranışları değişmez.
  //
  // ZERO-REMOUNT KURALI: yayın bir kez bulunduktan sonra liveVideoId ASLA
  // sıfırlanmaz. iframe'i sökmek, yayın geri geldiğinde hücreyi baştan yükletirdi.
  // "Kapalı" bilgisi iframe'in ÜZERİNE overlay olarak çizilir (render'a bak).
  //
  // Dep dizisi kasten sadece [ytChannelId]: zamanlayıcı/deneme sayacı gibi
  // değişkenler ref'te tutulur; deps'e eklenseler effect yeniden çalışır ve her
  // yoklamada iframe sökülürdü.
  useEffect(() => {
    if (!ytChannelId) return;

    const OFFLINE_MS = 90000;      // kapalıyken: yayına girişi ~90 sn içinde yakala
    const LIVE_MS = 5 * 60000;     // canlıyken: seyrek kontrol (id değişimi / bitiş)
    // Hücreler aynı anda sunucuya yüklenmesin diye hücre başına sabit dağıtım payı.
    const jitter = Math.floor(Math.random() * 30000);

    const st = { cancelled: false, timer: null, tries: 0, backoff: 5000, lastRunAt: 0 };
    pollRef.current = st;
    setLiveVideoId(null);
    setLiveStatus('resolving');

    const schedule = (ms) => {
      if (st.cancelled) return;
      clearTimeout(st.timer);
      // Periyodik/zamanlı çalıştırmalar önbelleği AŞAR (force=1) → canlı-id değişimi
      // 6 saat beklemeden yakalanır. Yalnız ilk (mount) çağrı önbelleği kullanır (hızlı açılış).
      st.timer = setTimeout(() => run({ bypass: true }), ms);
    };

    const run = (opts = {}) => {
      const { wake = false, bypass = false } = opts;
      if (st.cancelled) return;
      // Sekme arkaplandayken boşa yoklama yapma (gece açık kalan duvar için).
      if (!wake && typeof document !== 'undefined' && document.hidden) {
        schedule(30000);
        return;
      }
      st.lastRunAt = Date.now();
      fetch(`/api/youtube-live?channel=${encodeURIComponent(ytChannelId)}${bypass ? '&force=1' : ''}`)
        .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
        .then(({ ok, data }) => {
          if (st.cancelled) return;
          setLastCheckAt(Date.now());
          if (data && data.videoId) {
            st.tries = 0; st.backoff = 5000;
            setLiveVideoId(data.videoId); // aynı id ise React no-op → iframe'e dokunulmaz
            setLiveStatus('live');
            schedule(LIVE_MS + jitter);
          } else if (ok && data && data.live === false) {
            // KESİN kapalı. liveVideoId'ye DOKUNMA: varsa iframe yerinde kalsın.
            st.tries = 0; st.backoff = 5000;
            setLiveStatus('offline');
            schedule(OFFLINE_MS + jitter);
          } else if (st.tries < 2) {
            st.tries += 1;      // soğuk backend / geçici hata: kısa süre ısrar et
            schedule(5000);
          } else {
            setLiveStatus((s) => (s === 'live' ? 'live' : 'error'));
            st.backoff = Math.min(st.backoff * 2, OFFLINE_MS);
            schedule(st.backoff);
          }
        })
        .catch(() => {
          if (st.cancelled) return;
          setLastCheckAt(Date.now());
          setLiveStatus((s) => (s === 'live' ? 'live' : 'error'));
          st.backoff = Math.min(st.backoff * 2, OFFLINE_MS);
          schedule(st.backoff);
        });
    };

    st.force = () => run({ wake: true, bypass: true });   // "Şimdi dene" düğmesi (önbelleği aşar)
    run();   // ilk çözüm: önbellekli → hızlı açılış

    // Sekme öne gelince / internet dönünce hemen bak (çok sık tetiklenmesin).
    const onWake = () => {
      if (document.hidden) return;
      if (Date.now() - st.lastRunAt > 20000) run({ wake: true, bypass: true });
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);

    return () => {
      st.cancelled = true;
      clearTimeout(st.timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [ytChannelId]);

  // Kanal çözümü olmayan hücreler (HLS, doğrudan video id'li YouTube) her zaman
  // "canlı" sayılır — onlarda çözümleyici hiç çalışmaz.
  const effectiveStatus = ytChannelId ? liveStatus : 'live';
  const isLiveNow = effectiveStatus === 'live';

  // Dashboard'a canlılık bildir: ölü hücreye odak/ses atanıp tüm duvarın
  // susmasını engeller. Ref üzerinden → prop kimliği değişse de effect çalkalanmaz.
  liveCbRef.current = onLiveStateChange;
  useEffect(() => {
    if (liveCbRef.current) liveCbRef.current(effectiveStatus);
  }, [effectiveStatus]);

  useEffect(() => {
    let hls;
    let destroyed = false;

    if (streamType === 'hls' && videoRef.current) {
      const video = videoRef.current;

      if (Hls.isSupported()) {
        const hlsConfig = {
          autoStartLoad: true,
          // [A/V SENKRON FIX — 24 Ara 2026] Agresif düşük-gecikme KAPALI. İzleme duvarı için canlıya
          //   2 segment yakın durmak (küçük tampon) + maxLiveSyncPlaybackRate 1.5 (geri kalınca 1.5×
          //   HIZLANARAK yetişme) + lowLatencyMode, hls.js canlı-sync kontrolörünü sürekli mikro-atlama
          //   / hız değişimi yapmaya zorluyordu → SES-GÖRÜNTÜ ADIM KAÇIRMASI (lip-sync bozulması), tek
          //   yayın tam ekranda bile. Duvar için GECİKME kritik değil, KARARLILIK/SENKRON önemli →
          //   standart kararlı canlı tamponlamaya geç. (Değişen: 4 ayar; pLoader + hata-kurtarma AYNEN.)
          lowLatencyMode: false,             // LL modu kapalı → kararlı standart canlı tamponlama
          liveSyncDurationCount: 3,          // kenara 3 segment (daha büyük tampon; eski: 2)
          liveMaxLatencyDurationCount: 10,   // yetişme eşiği uzak → kontrolör sürekli müdahale etmez (eski: 5)
          // maxLiveSyncPlaybackRate KALDIRILDI → oynatıcı ASLA hızlanmaz (varsayılan 1.0); eski: 1.5
          pLoader: function (config) {
            let loader = new Hls.DefaultConfig.loader(config);
            this.abort = () => loader.abort();
            this.destroy = () => loader.destroy();
            this.load = (context, config, callbacks) => {
              // Proxy playlist requests for CDNs that lack CORS (daioncdn, duhnet)
              let originalUrl = context.url;
              if (needsProxy(originalUrl)) {
                // NTV (dogus) uses the retry-enabled isolated endpoint since its
                // CDN drops concurrent requests; every other channel keeps
                // /api/stream-proxy exactly as before.
                const proxyBase = isNtvStream(originalUrl) ? SEGMENT_PROXY : STREAM_PROXY;

                // Cache-bust ONLY for non-NTV daioncdn. NTV (dogus) copies the
                // nocache param into the variant URLs it returns, so adding it a
                // second time makes a duplicate param and dogus then returns
                // HTTP 500. NTV therefore uses its original URL unchanged.
                let bypassCacheUrl = originalUrl;
                if (proxyBase === STREAM_PROXY && originalUrl.includes('.m3u8')) {
                  const cacheBuster = `nocache=${Date.now()}`;
                  bypassCacheUrl = originalUrl + (originalUrl.includes('?') ? '&' : '?') + cacheBuster;
                }

                if (!originalUrl.startsWith(proxyBase)) {
                  context.url = `${proxyBase}${encodeURIComponent(bypassCacheUrl)}`;
                }
              }

              // Custom success callback to rewrite relative URLs in the m3u8 playlist itself
              // so that Hls.js resolves them against the original daioncdn URL, not the proxy URL.
              const customCallbacks = { ...callbacks };
              const originalOnSuccess = callbacks.onSuccess;

              customCallbacks.onSuccess = function (response, stats, context, networkDetails) {
                if (response.data && typeof response.data === 'string' && needsProxy(originalUrl)) {
                  // Get the base URL of the original url (before proxying)
                  let baseUrl = originalUrl.startsWith(STREAM_PROXY)
                    ? decodeURIComponent(originalUrl.split('url=')[1])
                    : originalUrl;

                  // Remove the filename from the base URL
                  const lastSlashIndex = baseUrl.lastIndexOf('/');
                  if (lastSlashIndex !== -1 && !baseUrl.includes('?')) {
                    baseUrl = baseUrl.substring(0, lastSlashIndex + 1);
                  } else if (baseUrl.includes('?')) {
                    const pathOnly = baseUrl.split('?')[0];
                    baseUrl = pathOnly.substring(0, pathOnly.lastIndexOf('/') + 1);
                  }

                  // Replace relative paths in the M3U8 file with absolute paths
                  response.data = response.data.replace(/^(?!https?:\/\/)([^#\s].+)$/gm, baseUrl + '$1');
                }
                if (originalOnSuccess) {
                  originalOnSuccess(response, stats, context, networkDetails);
                }
              };

              loader.load(context, config, customCallbacks);
            };
          }
        };

        // NTV-ONLY: proxy its CORS-less segments via the dedicated endpoint.
        // EXTEND hls.js's default loader (don't wrap it): the ABR controller
        // reads frag.loader.stats.loading, and a plain wrapper hides .stats,
        // which crashed _abandonRulesCheck and stalled NTV to a black screen.
        // Every other channel keeps hls.js's default segment loader untouched.
        if (isNtvStream(streamUrl)) {
          class NtvFragmentLoader extends Hls.DefaultConfig.loader {
            load(context, cfg, callbacks) {
              if (context.url && context.url.includes('daioncdn.net') && !context.url.startsWith(SEGMENT_PROXY)) {
                context.url = `${SEGMENT_PROXY}${encodeURIComponent(context.url)}`;
              }
              super.load(context, cfg, callbacks);
            }
          }
          hlsConfig.fLoader = NtvFragmentLoader;
        }

        hls = new Hls(hlsConfig);
        hlsInstRef.current = hls;   // [KAYIT HD] kayıt sırasında seviye kilidi için erişilebilir yap
        hls.loadSource(streamUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, function () {
          video.play().catch(e => console.log("Otomatik oynatma engellendi:", e));
        });

        // HATA-KURTARMA: CANLI yayınlarda ölümcül hata olabilir (segment boşluğu,
        // anlık kesinti, encoder yeniden başlaması). Kurtarma olmadan hücre siyahta
        // kalıp bir daha AÇILMIYORDU (sayfa yenilenene dek) — TRT Haber gibi. Ağ
        // hatası → yüklemeyi yeniden başlat; medya/buffer hatası → dekoderi toparla.
        // FRAG_BUFFERED'de sayaçlar sıfırlanır → uzun oturumda çok sayıda ayrı
        // aksaklıktan sağ çıkar; sınır art arda kurtulamayınca sonsuz döngüyü keser.
        let netTries = 0, mediaTries = 0;
        hls.on(Hls.Events.FRAG_BUFFERED, () => { netTries = 0; mediaTries = 0; });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data || !data.fatal || destroyed) return; // ölümcül olmayanı hls.js kendi halleder
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (netTries++ < 8) {
              const wait = Math.min(1000 * netTries, 5000); // nazik backoff
              setTimeout(() => { if (!destroyed) { try { hls.startLoad(); } catch (_e) {} } }, wait);
            }
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            if (mediaTries++ < 4) { try { hls.recoverMediaError(); } catch (_e) {} }
          }
          // Diğer ölümcül türler toparlanamaz; döngüye sokmadan bırak.
        });

      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        // Safari gibi yerel HLS desteği olan tarayıcılar için
        video.src = streamUrl;
        video.addEventListener('loadedmetadata', function () {
          video.play().catch(e => console.log("Otomatik oynatma engellendi:", e));
        });
      }
    }

    return () => {
      destroyed = true;
      if (hls) {
        hls.destroy();
      }
      hlsInstRef.current = null;   // [KAYIT HD] örnek yok edildi
    };
  }, [streamUrl, streamType]);

  // Ses: aynı anda tek yayın sesli (Dashboard'daki audioStreamId ile). Bu hücre
  // "sesli seçili" (isAudioOn) ise aç, değilse sustur. muted attr'ı ilk otomatik
  // oynatma için kalır; sonrasını ref/postMessage üzerinden kontrol ederiz.
  useEffect(() => {
    if (streamType === 'hls' && videoRef.current) {
      // Tıklama bir kullanıcı hareketi olduğundan tarayıcı sesi açmaya izin verir.
      videoRef.current.muted = !isAudioOn;
      videoRef.current.volume = Math.min(1, Math.max(0, (volume ?? 100) / 100)); // ses şiddeti (0-1)
    }
  }, [isAudioOn, streamType, youtubeVideoId, volume]);

  // [A/V SENKRON FIX] Sesi YENİ açtığımız (false→true) YT hücresinde iframe'i TAZE yükle:
  // ytAudioReload++ → getEmbedUrl nonce'u değişir → embed yeniden yüklenir; aşağıdaki efekt
  // fresh player'ı hemen unmute eder → "sessiz oynarken biriken A/V kayması" temizlenir (test:
  // V6 20sn-sessiz=kayık, V7 hızlı-unmute=senkron). Sesi KAPATINCA reload YOK. Kayıt sürerken
  // reload YOK (capture'ı koparmasın) → sesi kayıttan ÖNCE açmak gerekir.
  useEffect(() => {
    if (streamType !== 'youtube') return;
    const yeniAcildi = !ytSesPrevRef.current && isAudioOn;
    ytSesPrevRef.current = isAudioOn;
    if (yeniAcildi && recStateRef.current === 'idle') setYtAudioReload((n) => n + 1);
  }, [isAudioOn, streamType]);

  // YouTube sesi: enablejsapi'li iframe'e postMessage ile mute/unMute. Sesi açıkken iframe TAZE
  // yüklenmiş olur (yukarıdaki reload) → fresh player API'si hazır olana dek birkaç denemede
  // playVideo+unMute (sessiz-kayma ~0). Kapalıyken sustur.
  useEffect(() => {
    if (streamType !== 'youtube' || !youtubeVideoId) return;
    const cmd = (func, args = []) => {
      const w = iframeRef.current && iframeRef.current.contentWindow;
      if (w) w.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    };
    if (isAudioOn) {
      const apply = () => { cmd('playVideo'); cmd('unMute'); };
      const timers = [0, 300, 800, 1500, 2500].map((ms) => setTimeout(apply, ms));
      return () => timers.forEach(clearTimeout);
    }
    cmd('mute');
    const t = setTimeout(() => cmd('mute'), 400);
    return () => clearTimeout(t);
  }, [isAudioOn, youtubeVideoId, streamType, ytAudioReload]);

  // YouTube ses şiddeti: audio açıkken (ve reload sonrası fresh player hazır olunca) setVolume.
  useEffect(() => {
    if (streamType !== 'youtube' || !youtubeVideoId || !isAudioOn) return;
    const vol = Math.min(100, Math.max(0, volume ?? 100));
    const send = () => {
      const w = iframeRef.current && iframeRef.current.contentWindow;
      if (w) w.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [vol] }), '*');
    };
    const timers = [0, 1200].map((ms) => setTimeout(send, ms));
    return () => timers.forEach(clearTimeout);
  }, [volume, isAudioOn, youtubeVideoId, streamType, ytAudioReload]);

  // Bazı YouTube canlıları (özellikle çok sayıda iframe varken) autoplay param'ına
  // rağmen "oynat" düğmesinde kalıyor. Oynatıcı hazır olur olmaz playVideo komutuyla
  // zorla başlat (muted olduğundan tarayıcı otomatik oynatmaya izin verir). Birkaç
  // artan gecikmeyle dener çünkü iframe/oynatıcının hazır olması zaman alabiliyor.
  useEffect(() => {
    if (streamType !== 'youtube' || !youtubeVideoId) return;
    const play = () => {
      const w = iframeRef.current && iframeRef.current.contentWindow;
      if (w) w.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
    };
    const timers = [700, 1800, 3500, 6000].map((ms) => setTimeout(play, ms));
    return () => timers.forEach(clearTimeout);
  }, [youtubeVideoId, streamType]);

  // TAM EKRAN artık TEK-HOST modeli: Dashboard <main>'i bir kez tam ekran yapar,
  // hangi yayının ekranı kaplayacağını CSS ile (isSolo → .fs-solo) belirler.
  // Böylece geçişte requestFullscreen TEKRAR çağrılmaz → tam ekran YIĞINI oluşmaz
  // (eski hata: her geçişte üst üste tam ekran açılıyordu). Bu bileşen sadece
  // "solo muyum" (isSolo) bilgisini alır ve düğme/ok/swipe'ı ona göre gösterir.

  // Tam ekranda dokunmatik gezinme: kapsayıcı üzerinde belirgin YATAY kaydırma
  // (ekran genişliğinin ~%40'ı, dikeyden baskın) → önceki/sonraki yayına geç.
  // Sola kaydır (parmak sağ→sol) = sonraki; sağa kaydır = önceki (karusel gibi).
  const onTouchStart = (e) => {
    if (!isSolo) return;
    const t = e.touches && e.touches[0];
    touchRef.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e) => {
    const start = touchRef.current;
    touchRef.current = null;
    if (!start || !isSolo || !onFullscreenNav) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const w = (typeof window !== 'undefined' && window.innerWidth) || 1;
    if (Math.abs(dx) > 0.4 * w && Math.abs(dx) > Math.abs(dy) * 1.5) {
      onFullscreenNav(dx < 0 ? 'next' : 'prev');
    }
  };

  if (!streamKey) return null;

  return (
    <div
      className={`stream-player-container ${isSolo ? 'fs-solo' : ''}`}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {streamType === 'youtube' ? (
        youtubeVideoId && (
          <>
            <iframe
              ref={iframeRef}
              src={getEmbedUrl(youtubeVideoId, ytAudioReload)}
              title={`YouTube Stream ${youtubeVideoId}`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
            ></iframe>
            {/* Tıklama kalkanı: YouTube oynatıcı arayüzü tıklamayla açılmasın /
                duraklamasın (website yayınları gibi pasif). Güvenlik ağı: tıklama
                playVideo'yu tetikler → otomatik başlamayan hücre tek tıkla oynar. */}
            <div
              className="yt-click-guard"
              onClick={() => {
                const w = iframeRef.current && iframeRef.current.contentWindow;
                if (w) w.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
              }}
            />
          </>
        )
      ) : (
        <video
          ref={videoRef}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          autoPlay
          muted
          controls={false}
        />
      )}

      {/* Durum katmanı — iframe'in ÜZERİNE çizilir, YERİNE değil. Böylece yayın
          bittiğinde/geri geldiğinde hücre sökülüp yeniden yüklenmez. */}
      {!isLiveNow && (
        <div className={`stream-state stream-state--${effectiveStatus}`}>
          {label && <div className="stream-state-label">{label}</div>}
          <div className="stream-state-title">
            {effectiveStatus === 'resolving' && 'Canlı yayın yükleniyor…'}
            {effectiveStatus === 'offline' && 'Şu an canlı yayın yok'}
            {effectiveStatus === 'error' && 'Sunucuya ulaşılamıyor'}
          </div>
          {effectiveStatus !== 'resolving' && (
            <>
              <div className="stream-state-sub">
                {effectiveStatus === 'offline'
                  ? 'Yayın başlayınca otomatik açılacak'
                  : 'Otomatik olarak tekrar denenecek'}
              </div>
              <div className="stream-state-actions">
                {lastCheckAt && (
                  <span className="stream-state-time">
                    Son kontrol {new Date(lastCheckAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
                <button
                  type="button"
                  className="stream-state-btn"
                  onClick={(e) => { e.stopPropagation(); if (pollRef.current && pollRef.current.force) pollRef.current.force(); }}
                >
                  Şimdi dene
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Sesi açık hücrede her zaman görünen küçük gösterge */}
      {isAudioOn && (
        <div className="audio-on-indicator" title="Sesi açık">
          <Volume2 size={13} />
        </div>
      )}

      {/* [KAYIT GÖSTERGESİ] Kayıt sürerken HER ZAMAN görünür kırmızı rozet + sayaç (hover'dan
          BAĞIMSIZ) → kullanıcı kaydın sürdüğünü ve süresini net görür. ⚠ÖNEMLİ: bu bir DOM
          overlay'idir; kayıt HLS'te <video>.captureStream(), YouTube'da iframe-İÇİ alınır →
          bu rozet KAYDA/KLİBE GİRMEZ (yayında/çıktıda görünmez). */}
      {(recState === 'recording' || recState === 'starting' || recState === 'stopping') && (
        <div className="rec-indicator" title="Kayıt alınıyor — bu gösterge kayda girmez">
          <span className="rec-indicator-dot" />
          <span>
            {recState === 'recording' ? `Kayıt ${recMMSS(recSec)}`
              : recState === 'starting' ? 'Başlatılıyor…'
                : 'Kaydediliyor…'}
          </span>
        </div>
      )}

      {/* [KESİT] "Klip N kaydedildi" kısa yeşil rozet — kayıt göstergesinin (sağ-alt kırmızı) hemen
          üstünde. DOM overlay → kayda/klibe GİRMEZ. */}
      {kesitBilgi && (
        <div
          title="Ara-klip indirildi — kayıt sürüyor"
          style={{
            position: 'absolute', right: '8px', bottom: '40px', zIndex: 4,
            padding: '4px 9px', borderRadius: '999px', background: 'rgba(0, 186, 124, 0.95)',
            color: '#fff', fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.3px',
            textShadow: '0 1px 2px rgba(0,0,0,0.6)', boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
            pointerEvents: 'none', whiteSpace: 'nowrap',
          }}
        >
          ✓ {kesitBilgi}
        </div>
      )}

      {/* Tam ekran gezinme okları: yalnız TAM EKRANDA ve fare-destekli cihazda
          (CSS @media hover). Normalde gizli; kenara fare gelince belirir. Tıklama
          → önceki/sonraki yayına TAM EKRAN geçilir (Dashboard.onFullscreenNav). */}
      {isSolo && onFullscreenNav && (
        <>
          <button
            type="button"
            className="fs-nav-arrow fs-nav-left"
            aria-label="Önceki yayın"
            onClick={(e) => { e.stopPropagation(); onFullscreenNav('prev'); }}
          >
            <ChevronLeft size={44} />
          </button>
          <button
            type="button"
            className="fs-nav-arrow fs-nav-right"
            aria-label="Sonraki yayın"
            onClick={(e) => { e.stopPropagation(); onFullscreenNav('next'); }}
          >
            <ChevronRight size={44} />
          </button>
        </>
      )}

      {/* Overlay Label + kontroller (hover'da görünür; tam ekranda hep görünür ki
          çıkış/ses/odak butonlarına erişilebilsin — tam ekranda hover güvenilmez). */}
      <div
        className={`player-overlay ${isHovered || isSolo ? 'visible' : ''}`}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          padding: '10px',
          background: 'linear-gradient(to bottom, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0) 100%)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          opacity: isHovered || isSolo ? 1 : 0,
          transition: 'opacity 0.2s',
          pointerEvents: 'none',
          zIndex: 3,
        }}
      >
        <div style={{ color: '#fff', fontSize: '0.9rem', fontWeight: '500', textShadow: '0 1px 2px #000' }}>
          {label || streamKey}
        </div>

        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          {/* [TEMİZ KAYIT] Kayıt düğmesi: yalnız yayındaki hücrede + eklenti varken. Bas → başlat, tekrar bas →
              durdur (eklenti temiz .webm verir; kayıt boyunca kaynak otomatik EN YÜKSEK çözünürlüğe
              kilitlenir → recHdZorla, küçük hücrede bile HD). Kayıtta kırmızı kare.
              SAYAÇ: kalıcı .rec-indicator rozetinde (hover'dan bağımsız) — burada AYRI sayaç GÖSTERME
              ki hover'da çift sayaç çıkmasın. */}
          {isLiveNow && extVar && (kayitIzin || recState !== 'idle') && (
            <>
              {/* [KESİT] Yalnız kayıt sürerken: o ana kadarki klibi indir + kesintisiz devam et.
                  Inline SVG makas (yeni lucide import'u yok → bağımlılık riski sıfır). */}
              {recState === 'recording' && (
                <button
                  onClick={recKesit}
                  className="player-icon-btn"
                  title="Kesit al — bu ana kadarki klibi indir, kayda kesintisiz devam et"
                  aria-label="Kesit al"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="6" cy="6" r="3" />
                    <path d="M8.12 8.12 12 12" />
                    <path d="M20 4 8.12 15.88" />
                    <circle cx="6" cy="18" r="3" />
                    <path d="M14.8 14.8 20 20" />
                  </svg>
                </button>
              )}
              <button
                onClick={recTikla}
                className={`player-icon-btn rec-btn ${recState === 'recording' ? 'recording' : ''}`}
                disabled={recState === 'starting' || recState === 'stopping'}
                title={
                  recState === 'recording' ? `Kaydı durdur (${recMMSS(recSec)})`
                    : recState === 'starting' ? 'Başlatılıyor…'
                      : recState === 'stopping' ? 'Kaydediliyor…'
                        : recErr ? recErr
                          : 'Kayıt al'
                }
                aria-label="Kayıt al"
              >
                {recState === 'recording'
                  ? <Square size={15} fill="currentColor" />
                  : <Circle size={16} fill={recState === 'idle' ? 'currentColor' : 'none'} />}
              </button>
            </>
          )}
          {/* [KAYIT SİLİK] Kayıt izni YOK (eklenti var + yayında): GX eklentisindeki gibi normal kayıt
              düğmesi ama SİLİK. Bas → izin modalı (onKayitTalep → Dashboard: "Yöneticiden iste"). */}
          {isLiveNow && extVar && !kayitIzin && recState === 'idle' && (
            <button
              onClick={(e) => { e.stopPropagation(); if (onKayitTalep) onKayitTalep(); }}
              onMouseDown={(e) => e.stopPropagation()}
              className="player-icon-btn rec-btn rec-silik"
              title="Kayıt izniniz yok — tıkla: yöneticiden Canlı Yayın kayıt izni iste"
              aria-label="Kayıt izni iste"
            >
              <Circle size={16} fill="currentColor" />
            </button>
          )}
          {/* Ses şiddeti kaydırıcısı: yalnız SESLİ hücrede görünür (global ses,
              o an sesli olan yayına uygulanır). Sürüklerken odak/tam ekrana gitmesin. */}
          {isAudioOn && onVolumeChange && (
            <input
              type="range"
              min="0"
              max="100"
              value={volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              className="player-volume"
              title="Ses şiddeti"
              aria-label="Ses şiddeti"
            />
          )}
          {onToggleAudio && (
            <button
              onClick={(e) => { e.stopPropagation(); if (isLiveNow) onToggleAudio(); }}
              className={`player-icon-btn ${isAudioOn ? 'active' : ''} ${isLiveNow ? '' : 'disabled'}`}
              disabled={!isLiveNow}
              /* Yayında olmayan hücrede sesi seçmek, tek-ses modelinde tüm duvarı
                 sessize alır ve sebebi görünmez → burada pasif. */
              title={isLiveNow ? (isAudioOn ? 'Sesi kapat' : 'Sesi aç') : 'Bu kanal şu an yayında değil'}
            >
              {isAudioOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>
          )}

          {onToggleFocus && (
            <button
              onClick={(e) => { e.stopPropagation(); onToggleFocus(); }}
              className="player-icon-btn"
              title={isFocused ? 'Küçült' : 'Odakla'}
            >
              {isFocused ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          )}

          {/* [EKLENTİ GÖSTERGESİ] Yeşil/kırmızı eklenti noktası artık her videoda DEĞİL — tek buton olarak
              ControlPanel başlığında (tam-ekran + Kapat'ın solunda). Kayıt kapısı için extVar burada kalır. */}
          {canFullscreen && onToggleFullscreen && (
            <button
              onClick={(e) => { e.stopPropagation(); onToggleFullscreen(); }}
              className={`player-icon-btn ${isSolo ? 'active' : ''}`}
              title={isSolo ? 'Tam ekrandan çık' : 'Tam ekran'}
            >
              {isSolo ? <Shrink size={18} /> : <Expand size={18} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default StreamPlayer;
