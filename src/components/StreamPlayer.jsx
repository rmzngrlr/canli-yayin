import React, { useState, useEffect, useRef } from 'react';
import { Maximize2, Minimize2, Volume2, VolumeX, Expand, Shrink, ChevronLeft, ChevronRight } from 'lucide-react';
import { getEmbedUrl } from '../utils/stream';
import Hls from 'hls.js';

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

const StreamPlayer = ({ streamKey, streamType, streamUrl, label, isFocused, onToggleFocus, isAudioOn, onToggleAudio, onRequestAudio, onLiveStateChange, onFullscreenNav }) => {
  const [isHovered, setIsHovered] = useState(false);
  const [liveVideoId, setLiveVideoId] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Kanal bazlı YouTube yayınının durumu: 'resolving' | 'live' | 'offline' | 'error'.
  // 'offline' = kanal şu an gerçekten yayında değil (backend live:false dedi).
  const [liveStatus, setLiveStatus] = useState('resolving');
  const [lastCheckAt, setLastCheckAt] = useState(null);
  const videoRef = useRef(null);
  const iframeRef = useRef(null);
  const containerRef = useRef(null);
  const pollRef = useRef(null);
  const liveCbRef = useRef(null);
  const touchRef = useRef(null);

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
    if (liveCbRef.current) liveCbRef.current(isLiveNow);
  }, [isLiveNow]);

  useEffect(() => {
    let hls;
    let destroyed = false;

    if (streamType === 'hls' && videoRef.current) {
      const video = videoRef.current;

      if (Hls.isSupported()) {
        const hlsConfig = {
          autoStartLoad: true,
          liveSyncDurationCount: 2,
          liveMaxLatencyDurationCount: 5,
          maxLiveSyncPlaybackRate: 1.5,
          lowLatencyMode: true,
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
    };
  }, [streamUrl, streamType]);

  // Ses: aynı anda tek yayın sesli (Dashboard'daki audioStreamId ile). Bu hücre
  // "sesli seçili" (isAudioOn) ise aç, değilse sustur. muted attr'ı ilk otomatik
  // oynatma için kalır; sonrasını ref/postMessage üzerinden kontrol ederiz.
  useEffect(() => {
    if (streamType === 'hls' && videoRef.current) {
      // Tıklama bir kullanıcı hareketi olduğundan tarayıcı sesi açmaya izin verir.
      videoRef.current.muted = !isAudioOn;
    }
  }, [isAudioOn, streamType, youtubeVideoId]);

  // YouTube sesi: enablejsapi'li iframe'e postMessage ile mute/unMute. iframe
  // henüz hazır değilse komut yok sayılır → kısa gecikmeyle bir kez daha dener.
  useEffect(() => {
    if (streamType !== 'youtube' || !youtubeVideoId) return;
    const cmd = (func, args = []) => {
      const w = iframeRef.current && iframeRef.current.contentWindow;
      if (w) w.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    };
    const apply = () => {
      if (isAudioOn) { cmd('unMute'); cmd('setVolume', [100]); }
      else { cmd('mute'); }
    };
    apply();
    const t = setTimeout(apply, 600);
    return () => clearTimeout(t);
  }, [isAudioOn, youtubeVideoId, streamType]);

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

  // Tam ekran durumunu olaya bağlı tut: Esc / F11 / başka hücre ya da uygulama
  // tam ekranı devralınca ikon geri döner (tıklamaya değil, gerçek duruma bakar).
  useEffect(() => {
    const sync = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      setIsFullscreen(fsEl === containerRef.current);
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    sync();
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  // Bu yayını tarayıcı tam ekranı yap / çık. Kapsayıcıyı (overlay + tıklama
  // kalkanı dahil) tam ekran yaparız; ham iframe/video değil — böylece tam
  // ekranda çıkış/ses/odak butonları erişilebilir kalır.
  const toggleBrowserFs = (e) => {
    e.stopPropagation(); // odak/tıklama-kalkanına gitmesin
    const el = containerRef.current;
    if (!el) return;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl === el) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) Promise.resolve(exit.call(document)).catch(() => {});
    } else {
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) {
        Promise.resolve(req.call(el)).catch(() => {});
        // Tam ekran → ses de bu yayına gitsin. Ama yayın kapalıysa ATAMA: sesi
        // ölü bir hücreye vermek tüm duvarı sessize alırdı (tek-ses modeli).
        if (isLiveNow && onRequestAudio) onRequestAudio();
      }
    }
  };

  // Tam ekranda dokunmatik gezinme: kapsayıcı üzerinde belirgin YATAY kaydırma
  // (ekran genişliğinin ~%40'ı, dikeyden baskın) → önceki/sonraki yayına geç.
  // Sola kaydır (parmak sağ→sol) = sonraki; sağa kaydır = önceki (karusel gibi).
  const onTouchStart = (e) => {
    if (!isFullscreen) return;
    const t = e.touches && e.touches[0];
    touchRef.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e) => {
    const start = touchRef.current;
    touchRef.current = null;
    if (!start || !isFullscreen || !onFullscreenNav) return;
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
      className="stream-player-container"
      ref={containerRef}
      data-fs-id={streamKey}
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
              src={getEmbedUrl(youtubeVideoId)}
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

      {/* Tam ekran gezinme okları: yalnız TAM EKRANDA ve fare-destekli cihazda
          (CSS @media hover). Normalde gizli; kenara fare gelince belirir. Tıklama
          → önceki/sonraki yayına TAM EKRAN geçilir (Dashboard.onFullscreenNav). */}
      {isFullscreen && onFullscreenNav && (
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
        className={`player-overlay ${isHovered || isFullscreen ? 'visible' : ''}`}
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
          opacity: isHovered || isFullscreen ? 1 : 0,
          transition: 'opacity 0.2s',
          pointerEvents: 'none',
          zIndex: 3,
        }}
      >
        <div style={{ color: '#fff', fontSize: '0.9rem', fontWeight: '500', textShadow: '0 1px 2px #000' }}>
          {label || streamKey}
        </div>

        <div style={{ display: 'flex', gap: '6px' }}>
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

          {canFullscreen && (
            <button
              onClick={toggleBrowserFs}
              className={`player-icon-btn ${isFullscreen ? 'active' : ''}`}
              title={isFullscreen ? 'Tam ekrandan çık' : 'Tam ekran'}
            >
              {isFullscreen ? <Shrink size={18} /> : <Expand size={18} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default StreamPlayer;
