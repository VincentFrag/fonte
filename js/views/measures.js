// Mensurations : tour de taille, bras, cuisse… avec courbe et historique par zone.
import * as store from '../store.js';
import * as calc from '../calc.js';
import * as sync from '../sync.js';
import { esc, icon, toast, openSheet, formData } from '../ui.js';
import { lineChart } from '../charts.js';
import { progressTabs } from './common.js';
import { t, numInput } from '../i18n.js';

// Zones suivies (clés stables enregistrées sur le serveur) et leur libellé
export const SITES = [
  ['waist', 'Tour de taille'], ['chest', 'Poitrine'], ['shoulders', 'Épaules'], ['arm', 'Bras'],
  ['thigh', 'Cuisse'], ['hips', 'Hanches'], ['calf', 'Mollet'], ['neck', 'Cou'],
];
const label = (k) => t(SITES.find((s) => s[0] === k)?.[1] || k);

const forSite = (site) => store.all('measurements')
  .filter((m) => m.site === site)
  .sort((a, b) => a.day.localeCompare(b.day));

export function renderMeasures(view, ctx) {
  let current = null; // zone ouverte, ou null pour la liste

  const unsyncedNote = () => (sync.isSignedIn() && store.unavailable.has('measurements')
    ? `<p class="fine">${t('Tes mensurations restent sur cet appareil : le script supabase/migration-1.8.sql n’a pas encore été lancé dans Supabase.')}</p>` : '');

  const drawList = () => {
    view.innerHTML = `
      ${ctx.pageHead(t('Progrès'))}
      ${progressTabs('mesures')}
      <p class="block-sub">${t('Mesure-toi au mètre ruban, détendu, toujours au même endroit. Le poids bouge peu quand on prend du muscle : les centimètres le montrent.')}</p>
      <button class="btn primary block" data-new>${icon('add')}<span>${t('Nouvelle mesure')}</span></button>
      <div class="list meas-list">${SITES.map(([k]) => {
        const rows = forSite(k);
        const last = rows[rows.length - 1];
        const prev = rows[rows.length - 2];
        const diff = last && prev ? last.value - prev.value : null;
        return `<button class="list-row" data-site="${k}">
          <span class="list-main">${esc(label(k))}<small>${last ? esc(calc.fmtDate(calc.dayToDate(last.day))) : t('Pas encore mesuré')}</small></span>
          <span class="list-value">${last ? `${esc(calc.fmt1(last.value))}<small>cm${diff ? ` (${esc(calc.fmtSigned(diff))})` : ''}</small>` : '–'}</span>
          ${icon('chevron', 'row-chevron')}</button>`;
      }).join('')}</div>
      ${unsyncedNote()}`;
  };

  const drawSite = () => {
    const rows = forSite(current);
    const list = [...rows].reverse();
    view.innerHTML = `
      ${ctx.pageHead(label(current), { back: { attr: 'data-back' } })}
      <section class="block">
        <h2 class="block-title">${t('Évolution (cm)')}</h2>
        <div class="chart-box" data-chart></div>
      </section>
      <section class="block">
        <h2 class="block-title">${t('Mesures')}</h2>
        ${list.length ? `<div class="list">${list.map((m) => `
          <div class="list-row static"><span class="list-main">${esc(calc.fmtDay(calc.dayToDate(m.day)))}</span>
            <span class="list-value">${esc(calc.fmt1(m.value))} cm</span>
            <button class="icon-btn" data-del="${esc(m.id)}" aria-label="${esc(t('Supprimer la mesure'))}">${icon('trash')}</button></div>`).join('')}</div>`
          : `<p class="empty">${t('Pas encore de mesure pour cette zone.')}</p>`}
      </section>`;
    lineChart(view.querySelector('[data-chart]'), {
      series: [{ name: label(current), style: 'line+dots', cls: 's1', points: rows.map((m) => ({ t: calc.dayToDate(m.day).getTime(), y: m.value })) }],
      yFormat: (v) => calc.fmt1(v),
      empty: t('Ajoute une première mesure pour voir la courbe.'),
    });
  };

  const draw = () => (current ? drawSite() : drawList());

  async function newSheet(site = null) {
    const today = calc.localDay();
    const fields = (site ? SITES.filter((s) => s[0] === site) : SITES).map(([k]) => {
      const rows = forSite(k);
      const last = rows[rows.length - 1];
      return `<label class="field"><span>${esc(label(k))}${last ? ` <small>(${esc(t('dernière : {v} cm', { v: calc.fmt1(last.value) }))})</small>` : ''}</span>
        <input name="${k}" inputmode="decimal" autocomplete="off" placeholder="cm"></label>`;
    }).join('');
    const res = await openSheet({
      title: t('Nouvelle mesure'),
      tall: true,
      body: `<form class="form" data-form><label class="field"><span>${t('Date')}</span><input type="date" name="day" value="${today}" max="${today}"></label>
        <p class="block-sub">${t('Remplis seulement ce que tu as mesuré.')}</p>${fields}</form>`,
      actions: [
        { label: t('Annuler'), value: null },
        { label: t('Enregistrer'), kind: 'primary', handler: (el) => formData(el.querySelector('[data-form]')) },
      ],
    });
    if (!res) return;
    const day = res.day || today;
    let n = 0;
    for (const [k] of SITES) {
      const v = calc.parseNum(res[k]);
      if (v == null) continue;
      if (v < 5 || v > 300) {
        toast(t('Une mesure doit être comprise entre 5 et 300 cm.'), { kind: 'error' });
        continue;
      }
      store.save('measurements', { id: `${k}-${day}`, day, site: k, value: Math.round(v * 10) / 10 }, { silent: true });
      n++;
    }
    if (n) toast(t('Mesures enregistrées.'));
    draw();
  }

  view.addEventListener('click', async (e) => {
    if (e.target.closest('[data-new]')) return newSheet();
    const s = e.target.closest('[data-site]');
    if (s) {
      current = s.dataset.site;
      draw();
      window.scrollTo(0, 0);
      return;
    }
    if (e.target.closest('[data-back]')) {
      current = null;
      draw();
      return;
    }
    const d = e.target.closest('[data-del]');
    if (d) {
      const id = d.dataset.del;
      store.remove('measurements', id);
      toast(t('Mesure supprimée.'), { action: t('Annuler'), duration: 7000, onAction: () => { store.restore('measurements', id); draw(); } });
      draw();
    }
  });

  draw();
}
