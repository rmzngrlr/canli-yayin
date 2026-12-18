// [TEMİZ KAYIT] Sunucu-taraflı canlı yayın klibi: başlat/durdur modeli, 2 saat güvenlik tavanı.
// HLS  -> ffmpeg -c copy (remux, CPU hafif). YouTube -> yt-dlp ile canlı akış URL'si çözülüp aynı ffmpeg.
// Overlay yok -> "temiz" .mp4. İş kaydı in-memory (jobs); eşzamanlılık limiti + TTL temizliği ile disk
// korunur. Kimlik: authenticate (Bearer/SSO) + requirePcy (CY erişim kapısı) — admin daima geçer.
import { Router, Response } from 'express';
import { spawn, ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { authenticate, requirePcy, AuthRequest } from '../middleware/authMiddleware';

const router = Router();

// --- Ayarlar (env ile override edilebilir) ---
const MAX_SECONDS = Math.max(10, parseInt(process.env.REC_MAX_SECONDS || '7200', 10) || 7200);   // güvenlik tavanı (varsayılan 2 saat; kaçak kaydı önler)
const MAX_CONCURRENT = Math.max(1, parseInt(process.env.REC_MAX_CONCURRENT || '2', 10) || 2);   // aynı anda en çok kayıt
const TTL_MS = Math.max(60000, parseInt(process.env.REC_TTL_MS || '600000', 10) || 600000);     // bitmiş klip bu süre sonra silinir (varsayılan 10 dk)
const RESOLVE_TIMEOUT_MS = 20000;                                                               // yt-dlp çözümleme tavanı
// [YOUTUBE COOKIE] Sunucu IP'sinden YouTube anonim client'ları "bot" kapısına takılıyor (LOGIN_REQUIRED).
// Tek güvenilir çözüm: giriş yapılmış bir hesabın cookies.txt'i -> yt-dlp --cookies. Dosya YOKSA no-op
// (eski davranış). ⚠Gizli: asla commit'lenmez; tercihen tek-kullanımlık (throwaway) Google hesabı.
const YT_COOKIES = process.env.YT_COOKIES || '';
const REC_DIR = process.env.REC_DIR || path.join(os.tmpdir(), 'cy-rec');
try { fs.mkdirSync(REC_DIR, { recursive: true }); } catch { /* yoksay */ }

type Durum = 'recording' | 'finalizing' | 'done' | 'error' | 'aborted';
interface Job {
  id: string;
  user: string;
  file: string;
  ad: string;                        // indirme dosya adı
  proc: ChildProcess | null;         // aktif ffmpeg (YouTube'da yt-dlp çözülene kadar null)
  status: Durum;
  error?: string;
  iptal?: boolean;                   // proc başlamadan durdurulduysa (YouTube çözümleme sırasında)
  startedAt: number;
  capTimer?: NodeJS.Timeout;
  killTimer?: NodeJS.Timeout;
  cleanupTimer?: NodeJS.Timeout;
}

const jobs = new Map<string, Job>();

function aktifSayisi(): number {
  let n = 0;
  for (const j of jobs.values()) if (j.status === 'recording' || j.status === 'finalizing') n++;
  return n;
}

// Bitmiş/başarısız işi TTL sonra sil (dosya + kayıt). Tekrar çağrılırsa süreyi yeniler.
function temizlemeyiPlanla(job: Job, ms: number = TTL_MS) {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => {
    try { if (fs.existsSync(job.file)) fs.unlinkSync(job.file); } catch { /* yoksay */ }
    jobs.delete(job.id);
  }, ms);
}

function refererOrigin(u: string): string | null {
  try { const x = new URL(u); return x.origin + '/'; } catch { return null; }
}

function dosyaAdi(label: string | undefined): string {
  const temiz = (label || 'kayit')
    .toLowerCase()
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i')
    .replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'kayit';
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `${temiz}-${ts}.mp4`;
}

// [YOUTUBE HLS] Canlı yayının HLS manifest URL'sini çöz. BİRİNCİL: InnerTube player ucu (youtube.ts'in
// browse/next için kullandığı AYNI quota-free, consent-free, bot-algılanmayan JSON API; curl/yt-dlp bu
// VPS'te "bot" yiyor). Birden çok client dener (WEB login-gate yerse TVHTML5 gömülü oynatıcı çoğu zaman
// hlsManifestUrl döndürür). Dönen URL muxed master.m3u8 -> ffmpeg -c copy ile doğrudan kaydedilir.
// [TANI] url: bulunan HLS manifest (yoksa null). tani: her client ne döndürdü — hatayı SEBEBİYLE
// göstermek için (ör. "WEB:LOGIN_REQUIRED(Sign in to confirm…) | TVHTML5:OK ama hlsManifestUrl yok").
async function ytHlsManifest(videoId: string): Promise<{ url: string | null; tani: string }> {
  const clients = [
    { clientName: 'WEB', clientVersion: '2.20240101.00.00' },
    { clientName: 'MWEB', clientVersion: '2.20240101.00.00' },
    { clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', clientVersion: '2.0' },
  ];
  const notlar: string[] = [];
  const coz = (s: string) => { try { return JSON.parse('"' + s + '"'); } catch { return s.replace(/\\u0026/g, '&').replace(/\\\//g, '/'); } };
  for (const c of clients) {
    try {
      const r = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context: { client: { ...c, hl: 'en', gl: 'US' } }, videoId }),
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) { notlar.push(`${c.clientName}:HTTP${r.status}`); continue; }
      const text = await r.text();
      const m = text.match(/"hlsManifestUrl":"([^"]+?\.m3u8[^"]*)"/);
      if (m) return { url: coz(m[1]), tani: `${c.clientName}:OK` };
      // Manifest yok → playabilityStatus ve canlılık ipuçlarını topla.
      const st = text.match(/"playabilityStatus":\s*\{\s*"status":"([^"]+)"(?:,"reason":"([^"]+)")?/);
      const status = st ? st[1] : 'bilinmiyor';
      const reason = st && st[2] ? ` (${coz(st[2])})` : '';
      const canli = /"isLiveContent":true/.test(text) || /"isLive":true/.test(text);
      notlar.push(`${c.clientName}:${status}${reason}${canli ? '' : ' [canlı-değil?]'}`);
    } catch (e) { notlar.push(`${c.clientName}:${(e as Error).name || 'hata'}`); }
  }
  return { url: null, tani: notlar.join(' | ') || 'yanıt yok' };
}

// [YOUTUBE HLS - YEDEK] yt-dlp ile çöz. Bu VPS'te bot-gate'e takılabilir (web_safari/mweb/tv client'ları
// bazen aşar). Yalnız InnerTube başarısız olursa denenir.
function ytDlpHls(videoId: string): Promise<{ url: string | null; tani: string }> {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    const fin = (url: string | null, tani: string) => { if (!done) { done = true; resolve({ url, tani }); } };
    const cookieli = !!(YT_COOKIES && fs.existsSync(YT_COOKIES));
    const args = ['-g', '--no-warnings', '--no-playlist'];
    if (cookieli) args.push('--cookies', YT_COOKIES);                                              // cookie varsa bot-gate aşılır
    else args.push('--extractor-args', 'youtube:player_client=web_safari,mweb,tv');                // yoksa client numaralarını dene
    args.push('-f', 'best', `https://www.youtube.com/watch?v=${videoId}`);
    let yt: ChildProcess;
    try {
      yt = spawn('yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { fin(null, 'yok(' + (e as Error).message + ')'); return; }
    const to = setTimeout(() => { try { yt.kill('SIGKILL'); } catch { /* yoksay */ } fin(null, 'zaman-aşımı'); }, RESOLVE_TIMEOUT_MS);
    if (yt.stdout) yt.stdout.on('data', (d) => { out += String(d); });
    if (yt.stderr) yt.stderr.on('data', (d) => { err = (err + String(d)).slice(-600); });
    yt.on('error', (e) => { clearTimeout(to); fin(null, (e as Error).message); });
    yt.on('close', (code) => {
      clearTimeout(to);
      const u = out.split('\n').map((s) => s.trim()).filter(Boolean);
      if (code === 0 && u.length > 0) fin(u[0], cookieli ? 'OK(cookie)' : 'OK');
      else fin(null, (cookieli ? 'cookie-modu: ' : 'cookie-YOK: ') + (err.trim() || `çıkış ${code}`).replace(/\s+/g, ' ').slice(-240));
    });
  });
}

// ffmpeg'i başlat. stdin ile 'q' gönderip DÜZGÜN kapatabilmek için -nostdin YOK (moov atom yazılır).
function ffmpegBaslat(job: Job, inputArgs: string[], mapArgs: string[] = []) {
  if (job.iptal) { job.status = 'aborted'; temizlemeyiPlanla(job, 5000); return; }   // çözülürken iptal edildiyse hiç başlatma
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-user_agent', 'Mozilla/5.0',
    ...inputArgs,
    ...mapArgs,
    '-t', String(MAX_SECONDS),
    '-c', 'copy',
    '-movflags', '+faststart',
    '-f', 'mp4',
    '-y', job.file,
  ];
  let proc: ChildProcess;
  try {
    proc = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  } catch (e) {
    job.status = 'error'; job.error = 'ffmpeg başlatılamadı: ' + (e as Error).message; temizlemeyiPlanla(job); return;
  }
  job.proc = proc;
  let sonHata = '';
  if (proc.stderr) proc.stderr.on('data', (d) => { sonHata = String(d).slice(-500); });
  proc.on('error', (e) => {
    if (job.status === 'done') return;
    job.status = 'error'; job.error = 'ffmpeg hatası: ' + (e as Error).message; temizlemeyiPlanla(job);
  });
  proc.on('close', (code) => {
    if (job.capTimer) { clearTimeout(job.capTimer); job.capTimer = undefined; }
    if (job.killTimer) { clearTimeout(job.killTimer); job.killTimer = undefined; }
    // 0 = normal bitiş (-t doldu); 255 = 'q'/SIGINT ile düzgün durdurma. İkisi de başarı sayılır.
    const ok = code === 0 || code === 255;
    const varDosya = (() => { try { return fs.existsSync(job.file) && fs.statSync(job.file).size > 1024; } catch { return false; } })();
    if (ok && varDosya) {
      job.status = 'done';
    } else {
      job.status = 'error';
      job.error = job.error || (`Kayıt başarısız (ffmpeg ${code}). ${sonHata}`).trim();
    }
    temizlemeyiPlanla(job);
  });
  // Güvenlik tavanı YEDEĞİ: -t bir şekilde bitmezse (canlı akış akmaya devam eder) zorla durdur.
  job.capTimer = setTimeout(() => { durdur(job, true); }, (MAX_SECONDS + 10) * 1000);
}

// Kaydı durdur: ffmpeg'e 'q' yolla (düzgün finalize); yanıt vermezse kademeli SIGINT -> SIGKILL.
function durdur(job: Job, zorla = false) {
  if (job.status !== 'recording') return;   // zaten durduruluyor/bitmiş
  const proc = job.proc;
  if (!proc) {   // YouTube: yt-dlp hâlâ çözüyor -> iptal işaretle, çözüm bitince ffmpeg başlatılmaz
    job.iptal = true; job.status = 'aborted'; temizlemeyiPlanla(job, 5000); return;
  }
  job.status = 'finalizing';
  try { if (proc.stdin && proc.stdin.writable) proc.stdin.write('q'); } catch { /* yoksay */ }
  job.killTimer = setTimeout(() => {
    try { proc.kill('SIGINT'); } catch { /* yoksay */ }
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* yoksay */ } }, 5000);
  }, zorla ? 0 : 6000);
}

// --- POST /api/record/start  { type:'hls'|'youtube', url?, videoId?, label? } -> { jobId, maxSeconds }
router.post('/start', authenticate, requirePcy, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = req.user!.username;
  const { type, url, videoId, label } = (req.body || {}) as { type?: string; url?: string; videoId?: string; label?: string };

  if (aktifSayisi() >= MAX_CONCURRENT) {
    res.status(429).json({ error: `Aynı anda en fazla ${MAX_CONCURRENT} kayıt alınabilir. Biri bitince tekrar deneyin.` });
    return;
  }

  const id = randomUUID();
  const job: Job = { id, user, file: path.join(REC_DIR, id + '.mp4'), ad: dosyaAdi(label), proc: null, status: 'recording', startedAt: Date.now() };

  if (type === 'hls') {
    if (!url || !/^https?:\/\//i.test(url)) { res.status(400).json({ error: 'Geçersiz HLS adresi.' }); return; }
    jobs.set(id, job);
    const ref = refererOrigin(url);
    const inputArgs = [
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '2',
      ...(ref ? ['-headers', `Referer: ${ref}\r\n`] : []),
      '-i', url,
    ];
    ffmpegBaslat(job, inputArgs);
    res.json({ jobId: id, maxSeconds: MAX_SECONDS });
    return;
  }

  if (type === 'youtube') {
    if (!videoId || !/^[\w-]{11}$/.test(videoId)) { res.status(400).json({ error: 'Geçersiz YouTube video id.' }); return; }
    // Canlı HLS manifest'ini çöz. Cookie varsa InnerTube anonim denemesini ATLA (nasılsa LOGIN_REQUIRED)
    // ve doğrudan yt-dlp --cookies'e git. Cookie yoksa InnerTube (bot-algılanmaz) -> yt-dlp sırası.
    // İş kaydı ancak URL bulununca oluşturulur (iptal yarışı olmaz).
    const cookieVarMi = !!(YT_COOKIES && fs.existsSync(YT_COOKIES));
    let hls: string | null = null;
    let itTani = cookieVarMi ? 'atlandı(cookie modu)' : '';
    if (!cookieVarMi) { const it = await ytHlsManifest(videoId); hls = it.url; itTani = it.tani; }
    let ytdlpTani = 'denenmedi';
    if (!hls) { const yd = await ytDlpHls(videoId); hls = yd.url; ytdlpTani = yd.tani; }
    if (!hls) {
      const sebep = `InnerTube[${itTani}] · yt-dlp[${ytdlpTani}]`;
      console.warn(`[record] YouTube çözülemedi ${videoId}: ${sebep}`);
      res.status(502).json({ error: `YouTube canlı akışı çözülemedi. Sebep → ${sebep}` });
      return;
    }
    jobs.set(id, job);
    ffmpegBaslat(job, ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '2', '-i', hls]);
    res.json({ jobId: id, maxSeconds: MAX_SECONDS });
    return;
  }

  res.status(400).json({ error: 'Bilinmeyen yayın tipi.' });
});

// --- POST /api/record/stop  { jobId } -> { status }
router.post('/stop', authenticate, requirePcy, (req: AuthRequest, res: Response): void => {
  const { jobId } = (req.body || {}) as { jobId?: string };
  const job = jobId ? jobs.get(jobId) : undefined;
  if (!job) { res.status(404).json({ error: 'Kayıt bulunamadı (zaman aşımı olabilir).' }); return; }
  if (job.user !== req.user!.username) { res.status(403).json({ error: 'Bu kaydı durdurma yetkiniz yok.' }); return; }
  durdur(job);
  res.json({ status: job.status });
});

// --- GET /api/record/status/:id -> { status, error?, elapsed, maxSeconds }
router.get('/status/:id', authenticate, requirePcy, (req: AuthRequest, res: Response): void => {
  const job = jobs.get(req.params.id);
  if (!job) { res.status(404).json({ error: 'Kayıt bulunamadı veya süresi doldu.' }); return; }
  if (job.user !== req.user!.username) { res.status(403).json({ error: 'Yetki yok.' }); return; }
  res.json({ status: job.status, error: job.error, elapsed: Math.floor((Date.now() - job.startedAt) / 1000), maxSeconds: MAX_SECONDS });
});

// --- GET /api/record/file/:id -> .mp4 (indirilince kısa süre sonra silinir)
router.get('/file/:id', authenticate, requirePcy, (req: AuthRequest, res: Response): void => {
  const job = jobs.get(req.params.id);
  if (!job) { res.status(404).json({ error: 'Kayıt bulunamadı veya süresi doldu.' }); return; }
  if (job.user !== req.user!.username) { res.status(403).json({ error: 'Yetki yok.' }); return; }
  if (job.status === 'recording' || job.status === 'finalizing') { res.status(409).json({ error: 'Kayıt henüz tamamlanmadı.' }); return; }
  if (job.status !== 'done' || !fs.existsSync(job.file)) { res.status(410).json({ error: job.error || 'Kayıt dosyası yok.' }); return; }
  res.download(job.file, job.ad, (err) => {
    if (!err) temizlemeyiPlanla(job, 15000);   // indirme başarılı -> kısa süre sonra sil
  });
});

export default router;
