// Hazır (preset) kanallar - "Yayın Ekle" panelinde tek tıkla eklemek için.
//
// YouTube kanalları KANAL ID'si ile saklanır (video id ile değil): oynatıcı,
// kanalın o anki canlı video id'sini /api/youtube-live üzerinden otomatik çözer,
// böylece yayın yenilenip video id değişse bile kanal bozulmaz.
//
// HLS kanalları:
//  - TRT Haber / TGRT: CDN CORS gönderir, doğrudan oynatılır.
//  - NTV / Habertürk: daioncdn, YouTube gömme (embed) KAPALI olduğu için HLS'te
//    kalır; playlist + segmentleri /api/stream-proxy üzerinden gider.
export const PRESET_CHANNELS = [
  { name: 'A Haber',      type: 'youtube', channelId: 'UCKQhfw-lzz0uKnE1fY1PsAA' },
  { name: 'TRT Haber',    type: 'hls',     url: 'https://tv-trthaber.medya.trt.com.tr/master.m3u8' },
  { name: 'CNN TÜRK',     type: 'youtube', channelId: 'UCV6zcRug6Hqp1UX_FdyUeBg' },
  { name: 'Habertürk',    type: 'hls',     url: 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b' },
  { name: 'NTV',          type: 'hls',     url: 'https://dogus.daioncdn.net/ntv/ntv.m3u8?ce=3' },
  { name: 'tv100',        type: 'youtube', channelId: 'UCndsdUW_oPLqpQJY9J8oIRg' },
  { name: '24 TV',        type: 'youtube', channelId: 'UCN7VYCsI4Lx1-J4_BtjoWUA' },
  { name: 'Halk TV',      type: 'hls',     url: 'https://halktv.daioncdn.net/halktv/halktv.m3u8?app=c86957d3-74a7-44da-9ad2-dc358c769609' },
  { name: 'Sözcü TV',     type: 'youtube', channelId: 'UCOulx_rep5O4i9y6AyDqVvw' },
  { name: 'TGRT Haber',   type: 'hls',     url: 'https://canli.tgrthaber.com/tgrt.m3u8' },
  { name: 'Haber Global', type: 'youtube', channelId: 'UCtc-a9ZUIg0_5HpsPxEO7Qg' },
  { name: 'Bengü Türk',   type: 'youtube', channelId: 'UChNgvcVZ_ggDdZ0zCcuuzFw' },
  { name: 'tvnet',        type: 'youtube', channelId: 'UC8rh34IlJTN0lDZlTwzWzjg' },
];

// Preset'i uygulamanın sakladığı yayın nesnesine dönüştürür ({id, name, type, url}).
// YouTube kanalları için url = .../channel/<id>/live (oynatıcı bunu çözer).
// HLS için id, parseStreamUrl ile aynı üretilir: btoa(url).slice(0, 16).
export const resolveChannel = (ch) => {
  if (ch.type === 'youtube') {
    return {
      id: ch.channelId,
      name: ch.name,
      type: 'youtube',
      url: `https://www.youtube.com/channel/${ch.channelId}/live`,
    };
  }
  return {
    id: btoa(ch.url).slice(0, 16),
    name: ch.name,
    type: 'hls',
    url: ch.url,
  };
};
