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

export async function buildRecap(w) {
  try { await document.fonts.load('800 40px Archivo'); await document.fonts.load('500 30px Archivo'); } catch { /* police système */ }
  const st = calc.workoutStats(w);
  const records = calc.recordsIn(w);
  const rows = lines(w);
  const MAXR = 9;
  const shown = rows.slice(0, MAXR);
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--acc-d').trim() || '#6A9DEA';
  const ROW = 78;
  const H = 520 + 70 + shown.length * ROW + (rows.length > MAXR ? 60 : 0) + 130;

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const font = (wt, px) => `${wt} ${px}px Archivo, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;

  g.fillStyle = '#15181C';
  g.fillRect(0, 0, W, H);
  g.fillStyle = accent;
  g.fillRect(0, 0, W, 14);

  // En-tête
  g.textBaseline = 'alphabetic';
  g.fillStyle = accent;
  g.font = font(800, 40);
  g.fillText('FONTE', PAD, 128);
  g.fillStyle = '#AEB6BE';
  g.font = font(500, 34);
  g.textAlign = 'right';
  g.fillText(`${calc.fmtDate(w.started_at)}, ${calc.fmtTime(w.started_at)}`, W - PAD, 128);
  g.textAlign = 'left';
  g.fillStyle = '#E8EBED';
  g.font = font(800, 92);
  g.fillText(fit(g, dn(w.name) || t('Séance'), W - 2 * PAD), PAD, 262);

  // Chiffres clés
  const figs = [[calc.fmtDuration(st.duration), t('durée')], [String(st.sets), tp(st.sets, 'série', 'séries')]];
  if (st.tonnage) figs.push([calc.fmtTonnage(st.tonnage), t('soulevés')]);
  else if (st.time) figs.push([calc.fmtSec(st.time), t('d’effort')]);
  if (st.dist) figs.push([`${calc.fmt1(st.dist)} km`, t('parcourus')]);
  if (records.size) figs.push([String(records.size), tp(records.size, 'record', 'records')]);
  const fs = figs.slice(0, 4);
  const cw = (W - 2 * PAD) / fs.length;
  fs.forEach(([v, label], i) => {
    const x = PAD + i * cw;
    g.fillStyle = '#E8EBED';
    g.font = font(800, 60);
    g.fillText(fit(g, v, cw - 16), x, 420);
    g.fillStyle = '#8A949E';
    g.font = font(500, 30);
    g.fillText(label, x, 466);
  });

  // Séparateur
  g.fillStyle = '#2A3037';
  g.fillRect(PAD, 520, W - 2 * PAD, 3);

  // Exercices
  let y = 520 + 90;
  for (const [name, detail] of shown) {
    g.fillStyle = '#E8EBED';
    g.font = font(700, 38);
    const dw = (() => { g.font = font(500, 36); return g.measureText(detail).width; })();
    g.font = font(700, 38);
    g.fillText(fit(g, name, W - 2 * PAD - dw - 30), PAD, y);
    g.fillStyle = '#AEB6BE';
    g.font = font(500, 36);
    g.textAlign = 'right';
    g.fillText(detail, W - PAD, y);
    g.textAlign = 'left';
    y += ROW;
  }
  if (rows.length > MAXR) {
    g.fillStyle = '#8A949E';
    g.font = font(500, 32);
    g.fillText(tp(rows.length - MAXR, '+ {n} autre exercice', '+ {n} autres exercices'), PAD, y - 12);
  }

  // Pied
  g.fillStyle = '#5F6870';
  g.font = font(500, 28);
  g.fillText('Fonte', PAD, H - 56);

  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  return { blob, name: `fonte-${calc.localDay(w.started_at)}.png` };
}
