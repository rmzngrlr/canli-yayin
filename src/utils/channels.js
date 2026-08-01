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
// Not: Bu liste artık yalnızca YEDEK (fallback). Asıl kaynak backend'deki
// preset_channels tablosu (GET /api/preset-channels) — admin oradan yönetir.
// ControlPanel önce backend'den çeker; erişilemezse bu listeye düşer.
// slug = URL/isimden bağımsız kalıcı anahtar (kullanıcı kaydını preset'e bağlar).
export const PRESET_CHANNELS = [
  { slug: 'a-haber',      name: 'A Haber',      type: 'youtube', channelId: 'UCKQhfw-lzz0uKnE1fY1PsAA' },
  { slug: 'trt-haber',    name: 'TRT Haber',    type: 'hls',     url: 'https://tv-trthaber.medya.trt.com.tr/master.m3u8' },
  { slug: 'cnn-turk',     name: 'CNN TÜRK',     type: 'youtube', channelId: 'UCV6zcRug6Hqp1UX_FdyUeBg' },
  { slug: 'haberturk',    name: 'Habertürk',    type: 'hls',     url: 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b' },
  { slug: 'ntv',          name: 'NTV',          type: 'hls',     url: 'https://dogus.daioncdn.net/ntv/ntv.m3u8?ce=3' },
  { slug: 'tv100',        name: 'tv100',        type: 'youtube', channelId: 'UCndsdUW_oPLqpQJY9J8oIRg' },
  { slug: '24-tv',        name: '24 TV',        type: 'youtube', channelId: 'UCN7VYCsI4Lx1-J4_BtjoWUA' },
  { slug: 'halk-tv',      name: 'Halk TV',      type: 'hls',     url: 'https://halktv.daioncdn.net/halktv/halktv.m3u8?app=c86957d3-74a7-44da-9ad2-dc358c769609' },
  { slug: 'sozcu-tv',     name: 'Sözcü TV',     type: 'youtube', channelId: 'UCOulx_rep5O4i9y6AyDqVvw' },
  { slug: 'tgrt-haber',   name: 'TGRT Haber',   type: 'hls',     url: 'https://canli.tgrthaber.com/tgrt.m3u8' },
  { slug: 'haber-global', name: 'Haber Global', type: 'youtube', channelId: 'UCtc-a9ZUIg0_5HpsPxEO7Qg' },
  { slug: 'bengu-turk',   name: 'Bengü Türk',   type: 'youtube', channelId: 'UChNgvcVZ_ggDdZ0zCcuuzFw' },
  { slug: 'tvnet',        name: 'tvnet',        type: 'youtube', channelId: 'UC8rh34IlJTN0lDZlTwzWzjg' },
  { slug: 'trt-1',        name: 'TRT 1',        type: 'hls',     url: 'https://tv-trt1.medya.trt.com.tr/master.m3u8' },
  { slug: 'trt-spor',     name: 'TRT Spor',     type: 'hls',     url: 'https://tv-trtspor1.medya.trt.com.tr/master.m3u8' },
  { slug: 'a-spor',       name: 'A Spor',       type: 'youtube', channelId: 'UCJElRTCNEmLemgirqvsW63Q' },
  { slug: 'a-para',       name: 'A Para',       type: 'youtube', channelId: 'UCzrGg6iyRDuUSnO0cQ5oLcA' },
  // 7/24 DEĞİL: sadece ara sıra canlıya girer. "Sadece canlıyken göster" bayrağı
  // sunucuda (preset_channels.live_only) tutulur; yayında değilken hücre "kapalı" gösterir.
  { slug: 'anadolu-ajansi', name: 'Anadolu Ajansı', type: 'youtube', channelId: 'UCVbZYhcirOke2vipxs4lT2w' },
  { slug: 'anka-haber-ajansi', name: 'ANKA Haber Ajansı', type: 'youtube', channelId: 'UCO9AQtN33IP53uiImJ_59OQ' },
  { slug: 'erkek-adam-tv', name: 'Erkek Adam TV', type: 'youtube', channelId: 'UCz1UfNp9VFp9R1HEFn5PY5A' },
];

// Preset'i uygulamanın sakladığı yayın nesnesine dönüştürür ({id, name, type, url, slug}).
// YouTube kanalları için url = .../channel/<id>/live (oynatıcı bunu çözer).
// HLS için id, parseStreamUrl ile aynı üretilir: btoa(url).slice(0, 16).
// slug varsa kayda yazılır → admin linki değiştirince kullanıcı kaydı güvenle bulunur.
export const resolveChannel = (ch) => {
  if (ch.type === 'youtube') {
    return {
      id: ch.channelId,
      name: ch.name,
      type: 'youtube',
      url: `https://www.youtube.com/channel/${ch.channelId}/live`,
      ...(ch.slug ? { slug: ch.slug } : {}),
    };
  }
  return {
    // Preset HLS'te id = slug (benzersiz). btoa(url).slice(0,16) yalnız URL'nin ilk
    // 12 baytını kodlar → 'https://tv-t...' ile başlayan TRT kanalları AYNI id'yi
    // üretir (çakışma). slug bu çakışmayı bitirir. slug yoksa (elle yapıştırma) eski
    // formüle düşer.
    id: ch.slug || btoa(ch.url).slice(0, 16),
    name: ch.name,
    type: 'hls',
    url: ch.url,
    ...(ch.slug ? { slug: ch.slug } : {}),
  };
};
