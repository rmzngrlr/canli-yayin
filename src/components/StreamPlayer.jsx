import React, { useState, useEffect, useRef } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { getEmbedUrl } from '../utils/stream';
import Hls from 'hls.js';

const StreamPlayer = ({ streamKey, streamType, streamUrl, label, isFocused, onToggleFocus }) => {
  const [isHovered, setIsHovered] = useState(false);
  const videoRef = useRef(null);

  useEffect(() => {
    let hls;

    if (streamType === 'hls' && videoRef.current) {
      const video = videoRef.current;

      if (Hls.isSupported()) {
        hls = new Hls({
          autoStartLoad: true,
          startPosition: -1,
          pLoader: function (config) {
            let loader = new Hls.DefaultConfig.loader(config);
            this.abort = () => loader.abort();
            this.destroy = () => loader.destroy();
            this.load = (context, config, callbacks) => {
              // Proxy requests for Haberturk/daioncdn
              let originalUrl = context.url;
              if (originalUrl && originalUrl.includes('daioncdn.net')) {
                // If it's a relative path from a proxied m3u8, it might lack daioncdn.net
                // But Hls.js usually resolves relative URLs against the base URL.
                // However, the base URL here is the proxy URL (api.codetabs.com).
                // So context.url might actually be like "https://api.codetabs.com/v1/proxy?quest=.../haberturktv_1080p.m3u8..."

                // We'll just proxy the final resolved URL.
                // If it's not already proxied, we proxy it.
                if (!originalUrl.startsWith('https://api.codetabs.com/v1/proxy?quest=')) {
                  context.url = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(originalUrl)}`;
                }
              }

              // Custom success callback to rewrite relative URLs in the m3u8 playlist itself
              // so that Hls.js resolves them against the original daioncdn URL, not the proxy URL.
              const customCallbacks = { ...callbacks };
              const originalOnSuccess = callbacks.onSuccess;

              customCallbacks.onSuccess = function (response, stats, context, networkDetails) {
                if (response.data && typeof response.data === 'string' && originalUrl.includes('daioncdn.net')) {
                  // Get the base URL of the original url (before proxying)
                  let baseUrl = originalUrl.startsWith('https://api.codetabs.com/v1/proxy?quest=')
                    ? decodeURIComponent(originalUrl.split('quest=')[1])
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
        });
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

  if (!streamKey) return null;

  return (
    <div
      className="stream-player-container"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {streamType === 'youtube' ? (
        <iframe
          src={getEmbedUrl(streamKey)}
          title={`YouTube Stream ${streamKey}`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
        ></iframe>
      ) : (
        <video
          ref={videoRef}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          autoPlay
          muted
          controls={false}
        />
      )}

      {/* Overlay Label (Visible on Hover) */}
      <div
        className={`player-overlay ${isHovered ? 'visible' : ''}`}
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
          opacity: isHovered ? 1 : 0,
          transition: 'opacity 0.2s',
          pointerEvents: 'none',
        }}
      >
        <div style={{ color: '#fff', fontSize: '0.9rem', fontWeight: '500', textShadow: '0 1px 2px #000' }}>
          {label || streamKey}
        </div>

        {onToggleFocus && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggleFocus();
            }}
            className="focus-toggle-btn"
            style={{
              background: 'rgba(255, 255, 255, 0.2)',
              border: 'none',
              borderRadius: '4px',
              color: 'white',
              padding: '6px',
              cursor: 'pointer',
              pointerEvents: 'auto',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backdropFilter: 'blur(2px)',
              transition: 'background 0.2s'
            }}
            title={isFocused ? "Küçült" : "Odakla"}
            onMouseOver={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.4)'}
            onMouseOut={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.2)'}
          >
            {isFocused ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        )}
      </div>
    </div>
  );
};

export default StreamPlayer;
