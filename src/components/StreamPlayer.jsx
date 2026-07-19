import React, { useState, useEffect, useRef } from 'react';
import { Maximize2, Minimize2, Volume2, VolumeX, Expand, Shrink } from 'lucide-react';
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

const StreamPlayer = ({ streamKey, streamType, streamUrl, label, isFocused, onToggleFocus, isAudioOn, onToggleAudio, onRequestAudio }) => {
  const [isHovered, setIsHovered] = useState(false);
  const [liveVideoId, setLiveVideoId] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const videoRef = useRef(null);
  const iframeRef = useRef(null);
  const containerRef = useRef(null);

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
  useEffect(() => {
    if (!ytChannelId) return;
    let cancelled = false;
    let timer;
    setLiveVideoId(null);

    const attempt = (triesLeft) => {
      fetch(`/api/youtube-live?channel=${encodeURIComponent(ytChannelId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (cancelled) return;
          if (d && d.videoId) {
            setLiveVideoId(d.videoId);
          } else if (triesLeft > 0) {
            timer = setTimeout(() => attempt(triesLeft - 1), 5000);
          }
        })
        .catch(() => {
          if (!cancelled && triesLeft > 0) timer = setTimeout(() => attempt(triesLeft - 1), 5000);
        });
    };

    attempt(12); // ~1 dk boyunca 5 sn aralıkla dene

    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [ytChannelId]);

  useEffect(() => {
    let hls;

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

      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        // Safari gibi yerel HLS desteği olan tarayıcılar için
        video.src = streamUrl;
        video.addEventListener('loadedmetadata', function () {
          video.play().catch(e => console.log("Otomatik oynatma engellendi:", e));
        });
      }
    }

    return () => {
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
        if (onRequestAudio) onRequestAudio(); // tam ekran → ses de bu yayına gitsin
      }
    }
  };

  if (!streamKey) return null;

  return (
    <div
      className="stream-player-container"
      ref={containerRef}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {streamType === 'youtube' ? (
        youtubeVideoId ? (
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
        ) : (
          <div className="stream-loading">Canlı yayın yükleniyor…</div>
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

      {/* Sesi açık hücrede her zaman görünen küçük gösterge */}
      {isAudioOn && (
        <div className="audio-on-indicator" title="Sesi açık">
          <Volume2 size={13} />
        </div>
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
              onClick={(e) => { e.stopPropagation(); onToggleAudio(); }}
              className={`player-icon-btn ${isAudioOn ? 'active' : ''}`}
              title={isAudioOn ? 'Sesi kapat' : 'Sesi aç'}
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
