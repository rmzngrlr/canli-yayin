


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

  // Hızlı Erişim (Fast Path) - YouTube canlı yayınlı kanalların web siteleri.
  // Kanal ID'si döndürülür; oynatıcı güncel canlı video id'sini /api/youtube-live
  // ile çözer, böylece video id değişse bile bozulmaz.
  const youtubeFastPath = {
    'tv100.com/canli': 'UCndsdUW_oPLqpQJY9J8oIRg',
    '24tv.com.tr': 'UCN7VYCsI4Lx1-J4_BtjoWUA',
    'szctv.com.tr': 'UCOulx_rep5O4i9y6AyDqVvw',
    'sozcu.com.tr/sozcu-televizyonu': 'UCOulx_rep5O4i9y6AyDqVvw',
    'haberglobal.com.tr/canli': 'UCtc-a9ZUIg0_5HpsPxEO7Qg',
    'cnnturk.com/canli-yayin': 'UCV6zcRug6Hqp1UX_FdyUeBg',
    'ahaber.com.tr': 'UCKQhfw-lzz0uKnE1fY1PsAA',
    'benguturk.com': 'UChNgvcVZ_ggDdZ0zCcuuzFw',
    'tvnet.com.tr': 'UC8rh34IlJTN0lDZlTwzWzjg'
  };

  for (const [key, channelId] of Object.entries(youtubeFastPath)) {
    if (url.includes(key)) {
      return { type: 'youtube', id: channelId, url: `https://www.youtube.com/channel/${channelId}/live` };
    }
  }

  // Hızlı Erişim (Fast Path) - HLS (.m3u8) yayınlı kanalların web siteleri.
  const fastPathTokens = {
    'trthaber.com/canli-yayin-izle.html': 'https://tv-trthaber.medya.trt.com.tr/master.m3u8',
    'trt1.com.tr/canli-izle': 'https://tv-trt1.medya.trt.com.tr/master.m3u8',
    // TGRT Haber - CORS uyumlu, doğrudan oynatılır.
    'tgrthaber.com/canli-yayin': 'https://canli.tgrthaber.com/tgrt.m3u8',
    // NTV / Habertürk: daioncdn, YouTube gömme kapalı; playlist + segment
    // /api/stream-proxy üzerinden gider (CDN CORS vermiyor).
    'ntv.com.tr/canli-yayin': 'https://dogus.daioncdn.net/ntv/ntv.m3u8?ce=3',
    'haberturk.com/canliyayin': 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b',
    'haberturk.com/canli-yayin': 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b',
    // Halk TV - daioncdn, playlist proxy (segmentleri ercdn'de CORS'lu, doğrudan).
    'halktv.com.tr/canli-yayin': 'https://halktv.daioncdn.net/halktv/halktv.m3u8?app=c86957d3-74a7-44da-9ad2-dc358c769609'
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

export const getEmbedUrl = (videoId, reloadNonce) => {
  // Website (HLS) yayınları gibi çıplak görünsün diye YouTube süsleri kapatıldı
  // (controls=0, modestbranding, rel=0, iv_load_policy=3, fs=0, disablekb=1).
  // enablejsapi=1: sesi uygulamadan postMessage ile açıp kapatabilmek için.
  // autoplay+mute: tarayıcı otomatik oynatma politikası (sessiz başlar).
  // [A/V SENKRON FIX] reloadNonce değişince src değişir → embed YENİDEN yüklenir. YT embed
  //   SESSİZ oynarken video gerçek-zamanın gerisine düşüp (ses referansı yok → oynatıcı A/V
  //   kilidini gevşetiyor) sonradan ses açılınca kayma KALICI oluyordu. Çözüm: sesi açtığımız
  //   an iframe'i taze yükle + hemen unmute → sessiz-kayma ~0, youtube.com gibi senkron.
  const base = `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&controls=0&modestbranding=1&rel=0&iv_load_policy=3&playsinline=1&fs=0&disablekb=1&enablejsapi=1`;
  return reloadNonce ? `${base}&_cyr=${reloadNonce}` : base;
};
