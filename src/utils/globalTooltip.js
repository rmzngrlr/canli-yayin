// [TOOLTIP — TEK KAYNAK] Tema-uyumlu özel tooltip (native 'title' yerine body'ye yüzen balon). App kökünde
// bir kez mount edilir. GX #ed-tip + panel #px-tip ile AYNI davranış. CSS App.css'te (#cy-tip; CY token'larıyla
// -> :root[data-theme] ile otomatik açık/koyu). Dönüş: temizleyici fonksiyon (useEffect cleanup için).
export function kurGlobalTooltip() {
  if (typeof document === 'undefined') return function () {};
  try { if (window.matchMedia && window.matchMedia('(hover: none)').matches) return function () {}; } catch (e) {}  // [DOKUNMA] mobilde motor kurulmaz
  if (window.__cyTipKur) return function () {};
  window.__cyTipKur = true;

  var tipEl = null, tmr = null, cur = null;

  function hedef(t) { return (t && t.closest) ? t.closest('[title],[data-tip]') : null; }
  // [NATIVE-ÖNCELİK] native 'title' VARSA otoriter (data-tip'e taşı, title kaldır) -> dinamik güncellenen title
  // bayat data-tip / çift-tooltip yapmaz. [A11Y] aria yoksa yaz; engine-sahipli aria (el.__tipA) dinamikle tazelenir.
  function metin(el) {
    var nt = el.getAttribute('title');
    if (nt != null) {
      el.setAttribute('data-tip', nt);
      if (nt) { var a = el.getAttribute('aria-label'); if (!a || el.__tipA) { try { el.setAttribute('aria-label', nt); el.__tipA = true; } catch (e) {} } }
      el.removeAttribute('title');
      return nt;
    }
    return el.getAttribute('data-tip') || '';
  }
  function kur() {
    var d = document.createElement('div'); d.id = 'cy-tip'; d.style.display = 'none';
    (document.body || document.documentElement).appendChild(d); return d;
  }
  function gizle() { if (tipEl) tipEl.style.display = 'none'; }
  function goster(el, text) {
    if (!tipEl) tipEl = kur();
    tipEl.textContent = text; tipEl.style.display = 'block'; tipEl.style.visibility = 'hidden';
    tipEl.style.left = '0px'; tipEl.style.top = '0px'; tipEl.style.removeProperty('--ok');
    // [SAG BOSLUK] max-width'te icerik sarinca kutu max-width'te kalip sagda bosluk birakiyordu.
    // Icerigin gercek en-genis satirina gore kutuyu daralt (Range bbox); kisa/tek-satir tooltip degismez.
    tipEl.style.width = '';
    try {
      var _rg = document.createRange(); _rg.selectNodeContents(tipEl); var _lw = _rg.getBoundingClientRect().width;
      if (_lw > 0) {
        var _cs = getComputedStyle(tipEl);  // border-box ise icerik _lw kadar kalsin diye yatay padding+border ekle
        var _ex = (_cs.boxSizing === 'border-box') ? (parseFloat(_cs.paddingLeft) + parseFloat(_cs.paddingRight) + parseFloat(_cs.borderLeftWidth) + parseFloat(_cs.borderRightWidth)) : 0;
        tipEl.style.width = Math.ceil(_lw + _ex) + 'px';
      }
    } catch (e) {}
    var r = el.getBoundingClientRect(), tw = tipEl.offsetWidth, th = tipEl.offsetHeight, cx = r.left + r.width / 2;
    var left = cx - tw / 2; if (left < 6) left = 6; if (left + tw > window.innerWidth - 6) left = window.innerWidth - tw - 6;
    var top = r.bottom + 9, pos = 'alt';
    if (top + th > window.innerHeight - 6) { top = r.top - th - 9; pos = 'ust'; }  // yer yoksa üstüne
    var ok = cx - left; if (ok < 12) ok = 12; if (ok > tw - 12) ok = tw - 12;      // ok öğenin ortasına
    tipEl.style.left = Math.round(left) + 'px'; tipEl.style.top = Math.round(top) + 'px';
    tipEl.setAttribute('data-pos', pos); tipEl.style.setProperty('--ok', Math.round(ok) + 'px');
    tipEl.style.visibility = 'visible';
  }

  function onOver(e) {
    var el = hedef(e.target); if (!el) return;
    if (el === cur) return; cur = el;
    var t = metin(el); clearTimeout(tmr); gizle();
    if (!t) return;
    tmr = setTimeout(function () { if (cur === el) goster(el, t); }, 350);
  }
  function onOut(e) {
    var el = hedef(e.target); if (!el) return;
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;  // çocuğa geçiş -> gizleme
    if (el === cur) cur = null;
    clearTimeout(tmr); gizle();
  }
  function onDown() { clearTimeout(tmr); gizle(); cur = null; }
  function onScroll() { clearTimeout(tmr); gizle(); }

  tipEl = kur();
  document.addEventListener('mouseover', onOver);
  document.addEventListener('mouseout', onOut);
  document.addEventListener('mousedown', onDown, true);
  window.addEventListener('scroll', onScroll, true);

  return function cleanup() {
    try {
      document.removeEventListener('mouseover', onOver);
      document.removeEventListener('mouseout', onOut);
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl);
      clearTimeout(tmr);
      window.__cyTipKur = false;
    } catch (e) {}
  };
}
