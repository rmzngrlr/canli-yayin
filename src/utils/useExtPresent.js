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
