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
              // Sadece haberturk veya sorunlu yayınlarda proxy devreye girsin.
              if (context.url && context.url.includes('haberturktv.m3u8')) {
                context.url = `https://api.allorigins.win/raw?url=${encodeURIComponent(context.url)}`;
              }
              loader.load(context, config, callbacks);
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
