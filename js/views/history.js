// Écran « Historique » : liste des séances et détail.
import * as store from '../store.js';
import * as calc from '../calc.js';
import { esc, icon, menuSheet, confirmSheet, toast, openSheet } from '../ui.js';
import { workoutRowHtml, setText } from './common.js';
import { textSheet, requestStart } from './workout.js';
import { t, tp, dn } from '../i18n.js';
import { stretchBlockHtml, openStretches, routineFor } from '../stretch.js';

const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function renderHistory(view, ctx) {
  const all = [...calc.finishedWorkouts()].reverse();
  const templates = store.all('templates').sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const trained = new Map();
  for (const w of all) {
    const k = calc.localDay(w.started_at);
    trained.set(k, (trained.get(k) || 0) + 1);
  }
  let month = new Date();
  month = new Date(month.getFullYear(), month.getMonth(), 1);
  let selDay = null;
  let tplFilter = 'all';
  let q = '';

  view.innerHTML = `
    ${ctx.pageHead(t('Historique'), { sub: all.length ? tp(all.length, '{n} séance enregistrée', '{n} séances enregistrées') : '' })}
    ${all.length ? `<section class="block cal-block" data-cal></section>
      <div class="hist-filters">
        <label class="field"><span class="sr-only">${t('Programme')}</span><select data-tpl>
          <option value="all">${t('Tous les programmes')}</option>
          ${templates.map((x) => `<option value="${x.id}">${esc(dn(x.name))}</option>`).join('')}
          <option value="_free">${t('Séances libres')}</option>
        </select></label>
        <label class="field search-field"><span class="sr-only">${t('Exercice')}</span>
          <input type="search" data-q placeholder="${esc(t('Filtrer par exercice'))}" autocomplete="off" enterkeyhint="search"></label>
      </div>
      <div data-list></div>` : `<p class="empty">${t('Tes séances terminées apparaîtront ici.')} <a href="#/seance">${t('Démarrer une séance')}</a></p>`}`;
  if (!all.length) return;

  const matches = (w) => {
    if (selDay && calc.localDay(w.started_at) !== selDay) return false;
    if (tplFilter === '_free' && w.template_id && store.get('templates', w.template_id)) return false;
    if (tplFilter !== 'all' && tplFilter !== '_free' && w.template_id !== tplFilter) return false;
    if (q) {
      const term = norm(q);
      const names = (w.items || []).map((it) => norm(dn(store.getAny('exercises', it.exercise_id)?.name || it.name)));
      if (!names.some((n) => n.includes(term))) return false;
    }
    return true;
  };

  const drawCal = () => {
    const y = month.getFullYear();
    const m = month.getMonth();
    const first = (new Date(y, m, 1).getDay() + 6) % 7; // lundi = 0
    const n = new Date(y, m + 1, 0).getDate();
    const today = calc.localDay();
    const cells = [];
    for (let i = 0; i < first; i++) cells.push('<span class="cal-cell empty"></span>');
    for (let d = 1; d <= n; d++) {
      const k = dayKey(y, m, d);
      const c = trained.get(k) || 0;
      cells.push(c
        ? `<button class="cal-cell has ${k === selDay ? 'sel' : ''} ${k === today ? 'today' : ''}" data-day="${k}" aria-pressed="${k === selDay}" aria-label="${esc(tp(c, '{d} : {n} séance', '{d} : {n} séances', { d: calc.fmtShort(new Date(y, m, d)) }))}">${d}</button>`
        : `<span class="cal-cell ${k === today ? 'today' : ''}">${d}</span>`);
    }
    const inMonth = [...trained.keys()].filter((k) => k.startsWith(`${y}-${pad(m + 1)}`)).length;
    view.querySelector('[data-cal]').innerHTML = `
      <div class="cal-head">
        <button class="icon-btn" data-month="-1" aria-label="${esc(t('Mois précédent'))}">${icon('back')}</button>
        <h2 class="block-title">${esc(calc.fmtMonth(month))}</h2>
        <button class="icon-btn" data-month="1" aria-label="${esc(t('Mois suivant'))}">${icon('chevron')}</button>
      </div>
      <div class="cal-grid" role="group" aria-label="${esc(calc.fmtMonth(month))}">
        ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<span class="cal-wd">${esc(calc.fmtWeekday(new Date(2024, 0, 1 + i)).replace('.', '').slice(0, 3))}</span>`).join('')}
        ${cells.join('')}
      </div>
      <p class="cal-sum">${esc(tp(inMonth, '{n} jour d’entraînement ce mois-ci', '{n} jours d’entraînement ce mois-ci'))}${selDay ? ` <button class="link-btn" data-clear-day>${t('Voir tous les jours')}</button>` : ''}</p>`;
  };

  const drawList = () => {
    const list = all.filter(matches);
    const groups = new Map();
    for (const w of list) {
      const d = new Date(w.started_at);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      if (!groups.has(key)) groups.set(key, { label: calc.fmtMonth(d), items: [] });
      groups.get(key).items.push(w);
    }
    view.querySelector('[data-list]').innerHTML = list.length
      ? [...groups.values()].map((g) => `<section class="block">
          <h2 class="block-title month">${esc(g.label)}</h2>
          <div class="hist-list">${g.items.map(workoutRowHtml).join('')}</div>
        </section>`).join('')
      : `<p class="empty">${t('Aucune séance ne correspond à ces filtres.')}</p>`;
  };

  view.addEventListener('click', (e) => {
    const mo = e.target.closest('[data-month]');
    if (mo) {
      month = new Date(month.getFullYear(), month.getMonth() + Number(mo.dataset.month), 1);
      drawCal();
      return;
    }
    const dy = e.target.closest('[data-day]');
    if (dy) {
      selDay = selDay === dy.dataset.day ? null : dy.dataset.day;
      drawCal();
      drawList();
      return;
    }
    if (e.target.closest('[data-clear-day]')) {
      selDay = null;
      drawCal();
      drawList();
    }
  });
  view.addEventListener('change', (e) => {
    if (!e.target.matches('[data-tpl]')) return;
    tplFilter = e.target.value;
    drawList();
  });
  view.addEventListener('input', (e) => {
    if (!e.target.matches('[data-q]')) return;
    q = e.target.value.trim();
    drawList();
  });
  drawCal();
  drawList();
}

// Aperçu du récap, puis partage (feuille de partage du téléphone, par ex. vers Strava) ou enregistrement
async function recapSheet(w) {
  const { buildRecap } = await import('../recap.js');
  const { blob, name } = await buildRecap(w);
  const url = URL.createObjectURL(blob);
  const file = new File([blob], name, { type: 'image/png' });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  const save = () => {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  await openSheet({
    title: t('Récap en image'),
    wide: true,
    body: `<img class="recap-img" src="${url}" alt="${esc(t('Récap de la séance'))}">
      <p class="fine">${canShare ? t('Partage l’image vers Strava, ou enregistre-la pour l’ajouter à ton activité.') : t('Enregistre l’image, puis ajoute-la à ton activité Strava.')}</p>`,
    actions: [
      { label: t('Fermer'), value: false },
      { label: t('Enregistrer'), handler: () => { save(); return false; } },
      ...(canShare ? [{
        label: t('Partager'),
        kind: 'primary',
        handler: async () => {
          try { await navigator.share({ files: [file], title: dn(w.name) || t('Séance') }); } catch { /* annulé */ }
          return false;
        },
      }] : []),
    ],
  });
  URL.revokeObjectURL(url);
}

export function renderHistoryDetail(view, ctx, id) {
  const w = store.get('workouts', id);
  if (!w) {
    view.innerHTML = `${ctx.pageHead(t('Séance'), { back: '/historique' })}<p class="empty">${t('Cette séance a été supprimée.')}</p>`;
    return;
  }
  if (!w.ended_at) {
    ctx.go('/seance');
    return;
  }
  const st = calc.workoutStats(w);
  const records = calc.recordsIn(w);
  const day = calc.localDay(w.started_at);
  const warmLetter = t('É');

  const items = (w.items || []).map((item) => {
    const ex = store.getAny('exercises', item.exercise_id);
    const name = dn(ex?.name || item.name) || t('Exercice supprimé');
    const mode = calc.itemMode(item, ex);
    let best = null;
    let k = 0;
    let tTot = 0;
    let dTot = 0;
    const rows = item.sets.map((s) => {
      let txt;
      if (mode === 'duree') {
        txt = calc.fmtSec(s.t);
        if (s.done && !s.warmup && s.t > (best || 0)) best = s.t;
      } else if (mode === 'cardio') {
        txt = [s.d ? `${calc.fmt(s.d)} km` : '', s.t ? calc.fmtSec(s.t) : ''].filter(Boolean).join(t(' en '));
        tTot += s.t || 0;
        dTot += s.d || 0;
      } else {
        const load = calc.effectiveLoad(ex, s.w, day, item.base);
        const e = !s.warmup && s.done ? calc.e1rm(load, s.r) : null;
        if (e && (!best || e > best)) best = e;
        txt = setText(ex, s.w, s.r, item.base);
      }
      const num = s.warmup ? warmLetter : String(++k);
      const rec = records.has(`${item.uid}:${s.uid}`);
      return `<li class="${s.warmup ? 'is-warmup' : ''}"><span class="d-num">${num}</span>
        <span class="d-set">${esc(txt)}${s.rir != null && mode === 'reps' ? `<small>${t('RIR')} ${esc(s.rir)}</small>` : ''}</span>
        ${rec ? `<span class="tag record">${t('Record')}</span>` : ''}</li>`;
    }).join('');
    let summary = '';
    if (mode === 'reps' && best) summary = t('1RM estimé {v} kg', { v: calc.fmt1(best) });
    if (mode === 'duree' && best) summary = t('Durée max {v}', { v: calc.fmtSec(best) });
    if (mode === 'cardio' && tTot && dTot) summary = t('Allure {v}', { v: calc.fmtPace(tTot / dTot) });
    return `<section class="d-ex">
      <header class="d-ex-head"><h2><a href="#/progres/${item.exercise_id}">${esc(name)}</a></h2>
        ${summary ? `<span class="d-e1rm">${esc(summary)}</span>` : ''}</header>
      <ol class="d-sets">${rows}</ol>
    </section>`;
  }).join('');

  const fig = (value, label, cls = '') => `<div class="figure ${cls}"><span class="fig-value">${value}</span><span class="fig-label">${label}</span></div>`;
  // Séance tout juste terminée : les étirements sont proposés en haut
  const fresh = Date.now() - Date.parse(w.ended_at) < 3 * 3600000;
  view.innerHTML = `
    ${ctx.pageHead(dn(w.name) || t('Séance'), {
      back: '/historique',
      sub: `${esc(calc.fmtDate(w.started_at))}, ${esc(calc.fmtTime(w.started_at))}`,
      actions: `<button class="icon-btn" data-menu aria-label="${esc(t('Options de la séance'))}">${icon('more')}</button>
        <a class="btn small" href="#/historique/${w.id}/modifier">${t('Modifier')}</a>`,
    })}
    <div class="figures">
      ${fig(esc(calc.fmtDuration(st.duration)), t('durée'))}
      ${fig(st.sets, tp(st.sets, 'série', 'séries'))}
      ${st.tonnage || !st.time ? fig(esc(calc.fmtTonnage(st.tonnage)), t('soulevés')) : ''}
      ${st.time ? fig(esc(calc.fmtSec(st.time)), t('d’effort')) : ''}
      ${st.dist ? fig(`${esc(calc.fmt1(st.dist))}<small>km</small>`, t('parcourus')) : ''}
      ${records.size ? fig(records.size, tp(records.size, 'record', 'records'), 'is-record') : ''}
    </div>
    ${w.notes ? `<p class="w-notes">${esc(w.notes)}</p>` : ''}
    <button class="btn block redo-btn" data-redo>${icon('play')}<span>${t('Refaire cette séance')}</span></button>
    <button class="btn ghost block recap-btn" data-recap>${icon('share')}<span>${t('Récap en image')}</span></button>
    ${fresh ? stretchBlockHtml(w) : ''}
    <div class="d-grid">${items || `<p class="empty">${t('Aucune série enregistrée.')}</p>`}</div>
    ${fresh ? '' : stretchBlockHtml(w)}`;

  view.addEventListener('click', async (e) => {
    if (e.target.closest('[data-redo]')) {
      requestStart(ctx, { fromWorkout: w });
      return;
    }
    if (e.target.closest('[data-recap]')) {
      recapSheet(w);
      return;
    }
    if (e.target.closest('[data-stretch]')) {
      openStretches(ctx, routineFor(w), { workoutId: w.id, onEnd: () => ctx.render() });
      return;
    }
    if (!e.target.closest('[data-menu]')) return;
    const c = await menuSheet(dn(w.name) || t('Séance'), [
      { label: t('Refaire cette séance'), value: 'redo', icon: 'play' },
      { label: t('Récap en image'), value: 'recap' },
      { label: t('Créer un programme à partir de cette séance'), value: 'tpl' },
      { label: t('Supprimer la séance'), value: 'del', danger: true, icon: 'trash' },
    ]);
    if (c === 'redo') requestStart(ctx, { fromWorkout: w });
    else if (c === 'recap') recapSheet(w);
    else if (c === 'del') {
      store.remove('workouts', w.id);
      toast(t('Séance supprimée.'), {
        action: t('Annuler'),
        duration: 7000,
        onAction: () => { store.restore('workouts', w.id); ctx.render(); },
      });
      ctx.go('/historique');
    } else if (c === 'tpl') {
      const free = ['Séance libre', 'Free workout'];
      const name = await textSheet(t('Nom du programme'), w.name && !free.includes(w.name) ? dn(w.name) : '');
      if (!name || !name.trim()) return;
      const tpl = store.save('templates', {
        id: store.uuid(),
        name: name.trim(),
        position: store.all('templates').length,
        notes: '',
        items: (w.items || []).map((it) => {
          const work = it.sets.filter((s) => !s.warmup);
          const mode = calc.itemMode(it, store.getAny('exercises', it.exercise_id));
          if (mode === 'duree') {
            return { exercise_id: it.exercise_id, sets: work.length || 3, target_t: work[0]?.t ?? 30, int_rest: it.int_rest ?? null, circuit: !!it.circuit, rest_sec: it.rest_sec || calc.settings().rest };
          }
          if (mode === 'cardio') return { exercise_id: it.exercise_id, sets: work.length || 1, rest_sec: it.rest_sec || calc.settings().rest };
          const reps = work.map((s) => s.r).filter(Boolean);
          return {
            exercise_id: it.exercise_id,
            sets: work.length || it.sets.length,
            rep_min: it.rep_min ?? (reps.length ? Math.min(...reps) : 8),
            rep_max: it.rep_max ?? (reps.length ? Math.max(...reps) : 12),
            rest_sec: it.rest_sec || calc.settings().rest,
          };
        }),
      });
      toast(t('Programme créé.'));
      ctx.go(`/programmes/${tpl.id}`);
    }
  });
}
