import { useState, useEffect } from 'react';

// GörüntüX eklentisi kurulu mu? bridge.js <html data-x-rapor-version="..."> yazar (CY dâhil her sayfada).
// Attribute async yazıldığı için ilk ~2.5 sn (12×220ms) yoklanır + MutationObserver ile izlenir.
// GLOBAL sinyal -> ControlPanel göstergesi + StreamPlayer kayıt-kapısı AYNI tek kaynaktan okur.
export function useExtPresent() {
  const [extVar, setExtVar] = useState(false);
  useEffect(() => {
    const oku = () => !!document.documentElement.getAttribute('data-x-rapor-version');
    if (oku()) setExtVar(true);
    let n = 0;
    const iv = setInterval(() => { n++; if (oku()) setExtVar(true); if (oku() || n >= 12) clearInterval(iv); }, 220);
    let mo = null;
    try {
      mo = new MutationObserver(() => setExtVar(oku()));
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-x-rapor-version'] });
    } catch { /* yoksay */ }
    return () => { clearInterval(iv); if (mo) { try { mo.disconnect(); } catch { /* yoksay */ } } };
  }, []);
  return extVar;
}

// [3-DURUM] GX pill'inin AYNISI: kurulu sürüm (<html data-x-rapor-version>) ile GX'in bildirdiği EN SON
// sürümü kıyaslar -> yok=absent(kırmızı) · kurulu!==son=stale(sarı/eski) · eşit=ok(yeşil). En son sürüm GX'in
// public+CORS ucundan (çapraz-origin) çekilir; çekilemezse (ağ/CORS) latest boş kalır -> stale GÖSTERİLMEZ
// (yanlış-alarm yok, güvenli varsayılan=yeşil). useExtPresent ile aynı attribute'u okur; ayrı hook → StreamPlayer bozulmaz.
const GX_LATEST_URL = 'https://goruntux.rgmedya.tr/api/extension/latest_version';

export function useExtStatus() {
  const [version, setVersion] = useState('');   // kurulu eklenti sürümü ('' = yok)
  const [latest, setLatest] = useState('');      // GX'in bildirdiği en son sürüm
  useEffect(() => {
    const oku = () => document.documentElement.getAttribute('data-x-rapor-version') || '';
    setVersion(oku());
    let n = 0;
    const iv = setInterval(() => { n++; const v = oku(); setVersion(v); if (v || n >= 12) clearInterval(iv); }, 220);
    let mo = null;
    try {
      mo = new MutationObserver(() => setVersion(oku()));
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-x-rapor-version'] });
    } catch { /* yoksay */ }
    let iptal = false;
    fetch(GX_LATEST_URL, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!iptal && j && j.ext_latest_version) setLatest(String(j.ext_latest_version)); })
      .catch(() => { /* çekilemezse stale gösterme */ });
    return () => { iptal = true; clearInterval(iv); if (mo) { try { mo.disconnect(); } catch { /* yoksay */ } } };
  }, []);
  const present = !!version;
  const stale = !!(present && latest && version !== latest);
  const state = !present ? 'absent' : (stale ? 'stale' : 'ok');
  return { present, version, latest, stale, state };
}
