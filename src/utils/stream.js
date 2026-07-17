


export const parseStreamUrl = async (url) => {
  if (!url) return null;

  // HLS (.m3u8) Kontrolü
  if (url.toLowerCase().endsWith('.m3u8') || url.includes('.m3u8?')) {
    return {
      type: 'hls',
      url: url,
      id: btoa(url).slice(0, 16) // URL'den benzersiz ve kısa bir ID üret
    };
  }

  // YouTube Kontrolü (Eski regex algoritması)
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);

  if (match && match[2].length === 11) {
    return { type: 'youtube', id: match[2], url: url };
  }

  // YouTube Canlı Yayın URL'leri
  if (url.includes('/live/')) {
    const parts = url.split('/live/');
    if (parts.length > 1) {
      const potentialId = parts[1].split(/[?&]/)[0];
      if (potentialId.length === 11) {
        return { type: 'youtube', id: potentialId, url: url };
      }
    }
  }

  // Sadece ID girilmişse
  if (url.length === 11 && /^[a-zA-Z0-9_-]{11}$/.test(url)) {
    return { type: 'youtube', id: url, url: `https://www.youtube.com/watch?v=${url}` };
  }

  // Hızlı Erişim (Fast Path) - YouTube tabanlı kanalların web siteleri.
  // NOT: YouTube canlı yayın video ID'leri, kanal yeni bir yayın başlattığında
  // değişebilir. Bozulursa ID'leri güncelleyin veya doğrudan YouTube linkini yapıştırın.
  const youtubeFastPath = {
    'tv100.com/canli': '4WSvLRk83-c',
    '24tv.com.tr': '6B-nPOdP720',
    'szctv.com.tr': 'ztmY_cCtUl0',
    'sozcu.com.tr/sozcu-televizyonu': 'ztmY_cCtUl0',
    'haberglobal.com.tr/canli': 'EqoCJ8BPxtE'
  };

  for (const [key, videoId] of Object.entries(youtubeFastPath)) {
    if (url.includes(key)) {
      return { type: 'youtube', id: videoId, url: `https://www.youtube.com/watch?v=${videoId}` };
    }
  }

  // Hızlı Erişim (Fast Path) - HLS (.m3u8) yayınlı kanalların web siteleri.
  const fastPathTokens = {
    'trthaber.com/canli-yayin-izle.html': 'https://tv-trthaber.medya.trt.com.tr/master.m3u8',
    'trt1.com.tr/canli-izle': 'https://tv-trt1.medya.trt.com.tr/master.m3u8',
    // A Haber (Turkuvaz) - CORS uyumlu, doğrudan oynatılır.
    'ahaber.com.tr/webtv/canli-yayin': 'https://trv.live.turkuvazteknoloji.com/ahaber/ahaber.smil/playlist.m3u8',
    'ahaber.com.tr/video/canli-yayin': 'https://trv.live.turkuvazteknoloji.com/ahaber/ahaber.smil/playlist.m3u8',
    // TGRT Haber - CORS uyumlu, doğrudan oynatılır.
    'tgrthaber.com/canli-yayin': 'https://canli.tgrthaber.com/tgrt.m3u8',
    // NTV: daioncdn sends CORS headers, so it also plays directly.
    'ntv.com.tr/canli-yayin': 'https://dogus.daioncdn.net/ntv/ntv.m3u8?ce=3',
    // Haberturk: needs the app id param, and its playlists lack CORS
    // (routed through /api/stream-proxy by StreamPlayer).
    'haberturk.com/canliyayin': 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b',
    'haberturk.com/canli-yayin': 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b',
    // Halk TV: daioncdn, app id param + proxy gerekir.
    'halktv.com.tr/canli-yayin': 'https://halktv.daioncdn.net/halktv/halktv.m3u8?app=c86957d3-74a7-44da-9ad2-dc358c769609',
    // CNN Türk: duhnet CDN, CORS göndermez -> /api/stream-proxy üzerinden gider.
    'cnnturk.com/canli-yayin': 'https://live.duhnet.tv/S2/HLS_LIVE/cnnturknp/playlist.m3u8'
  };

  for (const [key, streamLink] of Object.entries(fastPathTokens)) {
    if (url.includes(key)) {
      return {
        type: 'hls',
        url: streamLink,
        id: btoa(streamLink).slice(0, 16)
      };
    }
  }

  // Eğer yukarıdakilerin hiçbiri değilse, web sitesini taramayı dene (Scraping)
  try {
    // 5 Saniyelik Zaman Aşımı Koruması (Sonsuz dönmeyi engeller)
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);

    const proxyUrl = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`;
    const response = await fetch(proxyUrl, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!response.ok) return null;

    const html = await response.text();
    if (!html) return null;

    // HTML içerisindeki m3u8 linklerini bulmaya çalış
    const m3u8Regex = /(https?:\/\/[^\s"'<]+?\.m3u8[^\s"'<]*)/gi;
    const matches = html.match(m3u8Regex);

    if (matches && matches.length > 0) {
      // İlk eşleşeni al
      const extractedUrl = matches[0].replace(/\\/g, '');
      return {
        type: 'hls',
        url: extractedUrl,
        id: btoa(extractedUrl).slice(0, 16)
      };
    }
  } catch (error) {
    console.warn("Yayın linki aranırken zaman aşımı veya hata oluştu:", error);
  }

  return null;
};

export const getEmbedUrl = (videoId) => {
  return `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&controls=1`;
};
