// Hazır (preset) kanallar - "Yayın Ekle" panelinde tek tıkla eklemek için.
// Kaynak adresleri kanalların resmi web sitelerinden yakalanmıştır.
// NOT: YouTube video ID'leri yayın yenilenince, daioncdn `app=` GUID'leri ve
// bazı CDN adresleri zamanla değişebilir; bozulursa buradan güncelleyin.
export const PRESET_CHANNELS = [
  // A Haber / CNN Türk: HLS kaynakları imzalı token / bozuk adres sorunları
  // verdiğinden resmi YouTube canlı yayınları kullanılıyor.
  { name: 'A Haber',      type: 'youtube', id: 'L7j6ZtkW8gg' },
  { name: 'TRT Haber',    type: 'hls',     url: 'https://tv-trthaber.medya.trt.com.tr/master.m3u8' },
  { name: 'CNN TÜRK',     type: 'youtube', id: '1UwxQ5y_wOU' },
  { name: 'Habertürk',    type: 'hls',     url: 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b' },
  // NTV'nin YouTube canlı yayını gömmeye kapalı; HLS (proxy) kullanılıyor.
  { name: 'NTV',          type: 'hls',     url: 'https://dogus.daioncdn.net/ntv/ntv.m3u8?ce=3' },
  { name: 'tv100',        type: 'youtube', id: '4WSvLRk83-c' },
  { name: '24 TV',        type: 'youtube', id: '6B-nPOdP720' },
  { name: 'Halk TV',      type: 'hls',     url: 'https://halktv.daioncdn.net/halktv/halktv.m3u8?app=c86957d3-74a7-44da-9ad2-dc358c769609' },
  { name: 'Sözcü TV',     type: 'youtube', id: 'ztmY_cCtUl0' },
  { name: 'TGRT Haber',   type: 'hls',     url: 'https://canli.tgrthaber.com/tgrt.m3u8' },
  { name: 'Haber Global', type: 'youtube', id: 'EqoCJ8BPxtE' },
];

// Preset'i uygulamanın sakladığı yayın nesnesine dönüştürür ({id, name, type, url}).
// HLS id'si parseStreamUrl ile aynı üretilir: btoa(url).slice(0, 16).
export const resolveChannel = (ch) => {
  if (ch.type === 'youtube') {
    return {
      id: ch.id,
      name: ch.name,
      type: 'youtube',
      url: ch.url || `https://www.youtube.com/watch?v=${ch.id}`,
    };
  }
  return {
    id: btoa(ch.url).slice(0, 16),
    name: ch.name,
    type: 'hls',
    url: ch.url,
  };
};
