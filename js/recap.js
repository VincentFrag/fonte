// Récap d'une séance en image (PNG), à enregistrer ou à partager, par exemple pour l'ajouter à la main sur Strava.
import * as store from './store.js';
import * as calc from './calc.js';
import { t, tp, dn } from './i18n.js';

const W = 1080;
const PAD = 72;

// Résumé d'un exercice sur une ligne : [nom, détail]
function lines(w) {
  const day = calc.localDay(w.started_at);
  return (w.items || []).map((item) => {
    const ex = store.getAny('exercises', item.exercise_id);
    const name = dn(ex?.name || item.name) || t('Exercice supprimé');
    const mode = calc.itemMode(item, ex);
    const work = (item.sets || []).filter((s) => s.done && !s.warmup);
    if (!work.length) return null;
    if (mode === 'duree') {
      const best = Math.max(...work.map((s) => s.t || 0));
      return [name, `${work.length} × ${calc.fmtSec(best)}`];
    }
    if (mode === 'cardio') {
      const d = work.reduce((n, s) => n + (s.d || 0), 0);
      const tt = work.reduce((n, s) => n + (s.t || 0), 0);
      return [name, [d ? `${calc.fmt1(d)} km` : '', tt ? calc.fmtSec(tt) : ''].filter(Boolean).join(' · ')];
    }
    let top = work[0];
    for (const s of work) if ((calc.effectiveLoad(ex, s.w, day, item.base) || 0) > (calc.effectiveLoad(ex, top.w, day, item.base) || 0)) top = s;
    const load = top.w ? `${calc.fmt(top.w)} kg` : t('PDC');
    return [name, `${work.length} × ${top.r ?? '–'} · ${load}`];
  }).filter(Boolean);
}

function fit(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s}…`;
}

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// Taille de police la plus grande (≤ max) qui tient dans la largeur donnée
function fitPx(g, text, weight, max, width, family) {
  let px = max;
  while (px > 24) {
    g.font = `${weight} ${px}px ${family}`;
    if (g.measureText(text).width <= width) break;
    px -= 2;
  }
  return px;
}

export async function buildRecap(w) {
  try { await document.fonts.load('800 40px Archivo'); await document.fonts.load('500 30px Archivo'); } catch { /* police système */ }
  const st = calc.workoutStats(w);
  const records = calc.recordsIn(w);
  const rows = lines(w);
  const MAXR = 9;
  const shown = rows.slice(0, MAXR);
  const root = getComputedStyle(document.documentElement);
  const accent = root.getPropertyValue('--acc-d').trim() || '#6A9DEA';
  const FAM = "Archivo, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const font = (wt, px) => `${wt} ${px}px ${FAM}`;

  const figs = [[calc.fmtDuration(st.duration), t('durée')], [String(st.sets), tp(st.sets, 'série', 'séries')]];
  if (st.tonnage) figs.push([calc.fmtTonnage(st.tonnage), t('soulevés')]);
  else if (st.time) figs.push([calc.fmtSec(st.time), t('d’effort')]);
  if (st.dist) figs.push([`${calc.fmt1(st.dist)} km`, t('parcourus')]);
  if (records.size) figs.push([String(records.size), tp(records.size, 'record', 'records'), true]);
  const tiles = figs.slice(0, 4);

  const GAP = 24;
  const TW = (W - 2 * PAD - GAP) / 2;
  const TH = 190;
  const tileRows = Math.ceil(tiles.length / 2);
  const tilesTop = 380;
  const tilesEnd = tilesTop + tileRows * TH + (tileRows - 1) * GAP;
  const ROW = 92;
  const listTop = tilesEnd + 120;
  const H = listTop + shown.length * ROW + (rows.length > MAXR ? 70 : 0) + 150;

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.textBaseline = 'alphabetic';

  // Fond : dégradé sombre et halo de la couleur d'accent
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#1B2026');
  bg.addColorStop(1, '#101317');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W, 0, 0, W, 0, 760);
  glow.addColorStop(0, accent);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalAlpha = 0.28;
  g.fillStyle = glow;
  g.fillRect(0, 0, W, 760);
  g.globalAlpha = 1;

  // Logo : pastille d'accent avec une barre d'haltères
  rr(g, PAD, 76, 64, 64, 18);
  g.fillStyle = accent;
  g.fill();
  g.strokeStyle = '#15181C';
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(PAD + 17, 96); g.lineTo(PAD + 17, 120);
  g.moveTo(PAD + 47, 96); g.lineTo(PAD + 47, 120);
  g.moveTo(PAD + 17, 108); g.lineTo(PAD + 47, 108);
  g.stroke();
  g.fillStyle = '#E8EBED';
  g.font = font(800, 40);
  g.fillText('Fonte', PAD + 84, 124);
  g.fillStyle = '#AEB6BE';
  g.font = font(500, 32);
  g.textAlign = 'right';
  g.fillText(`${calc.fmtDate(w.started_at)} · ${calc.fmtTime(w.started_at)}`, W - PAD, 122);
  g.textAlign = 'left';

  // Titre
  const title = dn(w.name) || t('Séance');
  g.fillStyle = '#FFFFFF';
  g.font = font(800, fitPx(g, title, 800, 120, W - 2 * PAD, FAM));
  g.fillText(title, PAD, 276);
  g.fillStyle = accent;
  rr(g, PAD, 310, 96, 8, 4);
  g.fill();

  // Tuiles de chiffres
  tiles.forEach(([v, label, gold], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const alone = i === tiles.length - 1 && tiles.length % 2 === 1; // dernière tuile seule : pleine largeur
    const tw = alone ? W - 2 * PAD : TW;
    const x = PAD + col * (TW + GAP);
    const y = tilesTop + row * (TH + GAP);
    rr(g, x, y, tw, TH, 32);
    g.fillStyle = gold ? 'rgba(237,183,0,0.14)' : 'rgba(255,255,255,0.06)';
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = gold ? 'rgba(237,183,0,0.45)' : 'rgba(255,255,255,0.09)';
    g.stroke();
    g.fillStyle = gold ? '#F5C518' : '#FFFFFF';
    g.font = font(800, fitPx(g, v, 800, 84, tw - 64, FAM));
    g.fillText(v, x + 32, y + 100);
    g.fillStyle = gold ? '#E2B93B' : '#9AA4AE';
    g.font = font(600, 32);
    g.fillText(label, x + 32, y + 150);
  });

  // Liste des exercices
  g.fillStyle = '#8A949E';
  g.font = font(700, 28);
  g.fillText(t('EXERCICES'), PAD, listTop - 40);
  shown.forEach(([name, detail], i) => {
    const yc = listTop + i * ROW + ROW / 2;
    if (i) {
      g.fillStyle = 'rgba(255,255,255,0.07)';
      g.fillRect(PAD, listTop + i * ROW - 1, W - 2 * PAD, 2);
    }
    // numéro dans une pastille
    g.beginPath();
    g.arc(PAD + 28, yc, 28, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fill();
    g.fillStyle = accent;
    g.font = font(800, 28);
    g.textAlign = 'center';
    g.fillText(String(i + 1), PAD + 28, yc + 10);
    g.textAlign = 'left';
    // détail à droite, puis nom dans la place restante
    g.font = font(700, 36);
    const dw = g.measureText(detail).width;
    g.fillStyle = '#E8EBED';
    g.font = font(700, 38);
    g.fillText(fit(g, name, W - 2 * PAD - 84 - dw - 28), PAD + 84, yc + 13);
    g.fillStyle = accent;
    g.font = font(700, 36);
    g.textAlign = 'right';
    g.fillText(detail, W - PAD, yc + 13);
    g.textAlign = 'left';
  });
  if (rows.length > MAXR) {
    g.fillStyle = '#8A949E';
    g.font = font(600, 32);
    g.fillText(tp(rows.length - MAXR, '+ {n} autre exercice', '+ {n} autres exercices'), PAD, listTop + shown.length * ROW + 50);
  }

  // Adresse de l'app, en petit
  g.fillStyle = '#6B747D';
  g.font = font(600, 28);
  g.textAlign = 'center';
  g.fillText('vincentfrag.github.io/fonte', W / 2, H - 56);
  g.textAlign = 'left';

  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  return { blob, name: `fonte-${calc.localDay(w.started_at)}.png` };
}
