// Écran « Séance » : démarrer une séance, saisir les séries, minuteur, fin de séance.
import * as store from '../store.js';
import * as calc from '../calc.js';
import * as sync from '../sync.js';
import { esc, icon, openSheet, confirmSheet, menuSheet, toast, debounce, formData } from '../ui.js';
import { pickExercise, platesHtml, workoutRowHtml, videoSheet, mountPicker, resolvePick, setText } from './common.js';
import { runIntervals } from '../timer.js';
import * as presets from '../presets.js';
import { catalogSheet } from './more.js';
import { t, tp, lang, numInput, dn } from '../i18n.js';

export function activeWorkout() {
  return store.all('workouts')
    .filter((w) => !w.ended_at)
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0] || null;
}

// Séance mise de côté (bouton Retour) : on revient à l'accueil sans la perdre.
const PARK_KEY = 'fonte-parked';
function parkedId() {
  try { return localStorage.getItem(PARK_KEY); } catch { return null; }
}
function setParked(id) {
  try {
    if (id) localStorage.setItem(PARK_KEY, id);
    else localStorage.removeItem(PARK_KEY);
  } catch {}
}

export function renderSeance(view, ctx) {
  const w = activeWorkout();
  if (w && parkedId() !== w.id) {
    ctx.wake.enable();
    return editor(view, ctx, w, { live: true });
  }
  ctx.wake.disable();
  renderStart(view, ctx, w);
}

export function renderWorkoutEdit(view, ctx, id) {
  const w = store.get('workouts', id);
  if (!w) {
    view.innerHTML = `${ctx.pageHead(t('Séance'), { back: '/historique' })}<p class="empty">${t('Cette séance n’existe plus.')}</p>`;
    return;
  }
  editor(view, ctx, w, { live: !w.ended_at });
}

// Démarre une séance : à partir d'un programme, d'une liste d'exercices, ou vide.
// Reprend une séance passée : mêmes exercices, mêmes réglages, charges de la dernière fois.
function itemsFrom(src) {
  return (src.items || []).map((it) => {
    const ex = store.get('exercises', it.exercise_id);
    if (!ex) return null;
    const work = it.sets.filter((x) => !x.warmup);
    const item = calc.buildItem(ex, {
      sets: work.length || it.sets.length || null,
      rep_min: it.rep_min ?? null,
      rep_max: it.rep_max ?? null,
      rest_sec: it.rest_sec ?? null,
      target_t: it.target_t ?? null,
      int_rest: it.int_rest ?? null,
      circuit: !!it.circuit,
    }, store.uuid);
    if (it.superset) item.superset = true;
    return item;
  }).filter(Boolean);
}

export function startWorkout(ctx, templateId, exerciseIds = [], src = null, once = null) {
  const tpl = once || (templateId ? store.get('templates', templateId) : null);
  const items = src ? itemsFrom(src) : tpl
    ? (tpl.items || [])
      .map((ti) => {
        const ex = store.get('exercises', ti.exercise_id);
        return ex ? calc.buildItem(ex, ti, store.uuid) : null;
      })
      .filter(Boolean)
    : exerciseIds.map((id) => store.get('exercises', id)).filter(Boolean).map((ex) => calc.buildItem(ex, null, store.uuid));
  setParked(null);
  store.save('workouts', {
    id: store.uuid(),
    template_id: once ? null : tpl?.id || (src && store.get('templates', src.template_id) ? src.template_id : null),
    name: tpl ? tpl.name : src?.name || t('Séance libre'),
    started_at: new Date().toISOString(),
    ended_at: null,
    notes: '',
    items,
  });
  ctx.go('/seance');
}

// Démarrage demandé alors qu'une séance est peut-être déjà en cours.
export async function requestStart(ctx, { templateId = null, exerciseIds = [], fromWorkout = null, once = null } = {}) {
  const cur = activeWorkout();
  if (cur) {
    const done = cur.items.reduce((n, it) => n + it.sets.filter((x) => x.done).length, 0);
    const c = await openSheet({
      title: t('Une séance est en cours'),
      body: `<p class="sheet-text first">${esc(t('« {name} », commencée {when}.', { name: dn(cur.name) || t('Séance'), when: calc.relDays(cur.started_at) }))} ${esc(tp(done, '{n} série faite.', '{n} séries faites.'))}</p>
        <p class="sheet-text">${t('Tu peux la reprendre, ou l’annuler pour démarrer la nouvelle. Une séance annulée n’est pas enregistrée.')}</p>`,
      actions: [
        { label: t('L’annuler'), kind: 'danger', value: 'replace' },
        { label: t('La reprendre'), kind: 'primary', value: 'resume' },
      ],
    });
    if (c === 'resume') {
      setParked(null);
      ctx.go('/seance');
      return;
    }
    if (c !== 'replace') return;
    store.remove('workouts', cur.id);
    ctx.rest.stop();
    ctx.nextSet = null;
  }
  startWorkout(ctx, templateId, exerciseIds, fromWorkout, once);
}

// Détail d'une séance type avant de la démarrer
async function previewTemplate(tpl) {
  const line = (it) => {
    const name = esc(dn(store.getAny('exercises', it.exercise_id)?.name) || '?');
    if (it.target_t != null) return `${name} <span>${it.sets} × ${esc(calc.fmtSec(it.target_t))}</span>`;
    if (it.rep_min != null) return `${name} <span>${it.sets} × ${it.rep_min}${it.rep_max !== it.rep_min ? `–${it.rep_max}` : ''}</span>`;
    return name;
  };
  return openSheet({
    title: dn(tpl.name),
    wide: true,
    body: `<div class="catalog-tpl"><ul>${(tpl.items || []).map((it) => `<li>${line(it)}</li>`).join('') || `<li>${t('Aucun exercice')}</li>`}</ul></div>`,
    actions: [
      { label: t('Retour'), value: false },
      { label: t('Démarrer'), kind: 'primary', value: true },
    ],
  });
}

// ---------- Choix de la séance ----------
const TAB_KEY = 'fonte-start-tab';
const PLACE_KEY = 'fonte-place';
const GYM_EQUIP = ['barre', 'machine', 'poulie'];

function renderStart(view, ctx, paused) {
  const templates = store.all('templates')
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || dn(a.name).localeCompare(dn(b.name), lang()));
  const done = calc.finishedWorkouts();
  const week = calc.weekSummary();
  const last = done[done.length - 1];
  let tab = (() => {
    try { return sessionStorage.getItem(TAB_KEY); } catch { return null; }
  })() || (templates.length ? 'prog' : 'ex');
  let chosen = [];

  const goal = calc.settings().weekGoal;
  const lastFor = (tid) => {
    for (let i = done.length - 1; i >= 0; i--) if (done[i].template_id === tid) return done[i];
    return null;
  };

  const banner = sync.isConfigured() && !sync.isSignedIn()
    ? `<a class="banner" href="#/compte">${t('Connecte-toi pour synchroniser ton téléphone, ta tablette et ton ordinateur.')}</a>`
    : '';

  const resume = () => {
    if (!paused) return '';
    const n = paused.items.reduce((k, it) => k + it.sets.filter((x) => x.done).length, 0);
    return `<section class="resume-card">
      <div class="resume-text"><span class="resume-label">${t('Séance en cours')}</span>
        <span class="resume-name">${esc(dn(paused.name) || t('Séance'))}</span>
        <span class="resume-meta">${esc(t('Depuis {time}', { time: calc.fmtTime(paused.started_at) }))}, ${esc(tp(n, '{n} série faite', '{n} séries faites'))}</span></div>
      <button class="btn primary" data-resume>${t('Reprendre')}</button>
    </section>`;
  };

  // Une séance « salle » utilise une barre, une machine ou une poulie
  const isGym = (tpl) => (tpl.items || []).some((it) => GYM_EQUIP.includes(store.getAny('exercises', it.exercise_id)?.equipment));
  let place = (() => {
    try { return localStorage.getItem(PLACE_KEY); } catch { return null; }
  })();
  if (place !== 'salle' && place !== 'maison') place = templates.some(isGym) || !templates.length ? 'salle' : 'maison';
  // À la salle on peut tout faire ; à la maison, seulement les séances sans barre, machine ni poulie
  const shownList = () => templates.filter((x) => place === 'salle' || !isGym(x));
  let shown = shownList();

  // Prochaine séance : celle qui suit la dernière faite dans l'ordre des programmes du même lieu
  const computeNext = () => {
    if (!shown.length) return null;
    for (let i = done.length - 1; i >= 0; i--) {
      const k = shown.findIndex((x) => x.id === done[i].template_id);
      if (k >= 0) return shown[(k + 1) % shown.length];
    }
    return shown[0];
  };
  let nextTpl = computeNext();
  const exNames = (tpl) => (tpl.items || []).map((it) => dn(store.getAny('exercises', it.exercise_id)?.name)).filter(Boolean);

  const progTab = () => `
    ${templates.length ? `<div class="tabs place-tabs" role="tablist" aria-label="${esc(t('Où t’entraînes-tu ?'))}">
      <button role="tab" class="tab" data-place="salle" aria-selected="${place === 'salle'}">${t('À la salle')}</button>
      <button role="tab" class="tab" data-place="maison" aria-selected="${place === 'maison'}">${t('À la maison')}</button>
    </div>` : ''}
    ${templates.length && !shown.length ? `<p class="hint-text">${place === 'maison' ? t('Aucune séance à la maison pour l’instant.') : t('Aucune séance à la salle pour l’instant.')} <a href="#/programmes">${t('Ajouter un programme tout fait')}</a></p>` : ''}
    ${nextTpl ? `<section class="next-card">
      <span class="next-label">${t('Suggestion')}</span>
      <span class="next-name">${esc(dn(nextTpl.name))}</span>
      <span class="next-list">${esc(exNames(nextTpl).slice(0, 5).join(', '))}${exNames(nextTpl).length > 5 ? `, +${exNames(nextTpl).length - 5}` : ''}</span>
      <button class="btn" data-start="${nextTpl.id}">${icon('play')}<span>${t('Démarrer')}</span></button>
    </section>` : ''}
    ${shown.length ? `<h2 class="block-title">${t('Tous les programmes')}</h2><div class="tpl-grid">
      ${shown.map((tpl) => {
        const names = (tpl.items || []).map((it) => dn(store.getAny('exercises', it.exercise_id)?.name)).filter(Boolean);
        const lw = lastFor(tpl.id);
        return `<div class="tpl-card">
          <button class="tpl" data-start="${tpl.id}">
            <span class="tpl-name">${esc(dn(tpl.name))}</span>
            <span class="tpl-list">${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? `, +${names.length - 4}` : ''}</span>
            <span class="tpl-last">${lw ? esc(t('Dernière fois {when}', { when: calc.relDays(lw.started_at) })) : t('Jamais faite')}</span>
          </button>
          <button class="icon-btn tpl-more" data-tpl-menu="${tpl.id}" aria-label="${esc(t('Options de {name}', { name: dn(tpl.name) }))}">${icon('more')}</button>
        </div>`;
      }).join('')}
    </div>` : templates.length ? '' : `<p class="hint-text">${t('Un programme prépare tes séances : exercices, nombre de séries, fourchette de répétitions et repos.')} <button class="link-btn" data-add-prog>${t('Ajouter un programme tout fait')}</button> · <button class="link-btn" data-new-prog>${t('Créer le mien')}</button></p>`}
    ${templates.length ? `<button class="btn ghost block add-prog" data-add-menu>${icon('add')}<span>${t('Ajouter un programme')}</span></button>` : ''}
    <a class="week-line" href="#/progres">${goal
      ? t('Cette semaine : {n} sur {goal}', { n: week.count, goal })
      : tp(week.count, 'Cette semaine : {n} séance', 'Cette semaine : {n} séances')}<span class="week-more">${t('Voir les progrès')}</span></a>
    ${last ? `<section class="block"><h2 class="block-title">${t('Dernière séance')}</h2><div class="hist-list">${workoutRowHtml(last)}</div></section>` : ''}`;

  const exTab = () => `
    <p class="block-sub">${t('Touche un ou plusieurs exercices, puis démarre. Ils s’ajoutent dans l’ordre choisi.')}</p>
    <div data-picker></div>
    <button class="btn ghost block" data-start="free">${t('Démarrer une séance vide')}</button>
    <div class="pick-bar" data-pickbar hidden>
      <button class="btn" data-clear>${t('Effacer')}</button>
      <button class="btn primary" data-go></button>
    </div>`;

  const drawBar = () => {
    const bar = view.querySelector('[data-pickbar]');
    if (!bar) return;
    bar.hidden = !chosen.length;
    bar.querySelector('[data-go]').textContent = tp(chosen.length, 'Démarrer avec {n} exercice', 'Démarrer avec {n} exercices');
  };

  const draw = () => {
    view.innerHTML = `
      ${ctx.pageHead(t('Séance'))}
      ${banner}
      ${resume()}
      <section class="block start-block">
        <h2 class="block-title">${t('Démarrer une séance')}</h2>
        <div class="tabs" role="tablist" aria-label="${esc(t('Démarrer une séance'))}">
          <button role="tab" class="tab" data-tab="prog" aria-selected="${tab === 'prog'}">${t('Programmes')}</button>
          <button role="tab" class="tab" data-tab="ex" aria-selected="${tab === 'ex'}">${t('Exercices')}</button>
        </div>
        <div class="tab-panel" role="tabpanel">${tab === 'prog' ? progTab() : exTab()}</div>
      </section>`;
    if (tab === 'ex') {
      chosen = [];
      mountPicker(view.querySelector('[data-picker]'), {
        multi: true,
        onChange: (keys) => {
          chosen = keys;
          drawBar();
        },
      });
      drawBar();
    }
  };

  async function addCatalog() {
    const pick = await catalogSheet();
    if (!pick) return;
    const { p } = pick;
    if (pick.once != null) {
      requestStart(ctx, { once: presets.onceTemplate(p.templates[pick.once]) });
      return;
    }
    const created = presets.addProgram(p, pick.only);
    // À la maison, un programme de salle resterait caché : on bascule sur « salle »
    if (place === 'maison' && created.some(isGym)) {
      try { localStorage.setItem(PLACE_KEY, 'salle'); } catch {}
    }
    toast(tp(created.length, '« {name} » ajouté : {n} séance type.', '« {name} » ajouté : {n} séances types.', { name: t(p.name) }));
    ctx.render();
  }
  function newProgram() {
    const tpl = store.save('templates', { id: store.uuid(), name: t('Nouveau programme'), position: templates.length, items: [], notes: '' });
    ctx.go(`/programmes/${tpl.id}?new`);
  }

  view.addEventListener('click', async (e) => {
    const pb = e.target.closest('[data-place]');
    if (pb) {
      if (pb.dataset.place === place) return;
      place = pb.dataset.place;
      try { localStorage.setItem(PLACE_KEY, place); } catch {}
      shown = shownList();
      nextTpl = computeNext();
      draw();
      return;
    }
    const tb = e.target.closest('[data-tab]');
    if (tb) {
      if (tb.dataset.tab === tab) return;
      tab = tb.dataset.tab;
      try { sessionStorage.setItem(TAB_KEY, tab); } catch {}
      draw();
      return;
    }
    if (e.target.closest('[data-resume]')) {
      setParked(null);
      ctx.go('/seance');
      window.scrollTo(0, 0);
      return;
    }
    if (e.target.closest('[data-clear]')) {
      draw();
      return;
    }
    if (e.target.closest('[data-go]')) {
      const ids = chosen.map(resolvePick).filter(Boolean);
      if (ids.length) requestStart(ctx, { exerciseIds: ids });
      return;
    }
    const m = e.target.closest('[data-tpl-menu]');
    if (m) {
      const tpl = store.get('templates', m.dataset.tplMenu);
      if (!tpl) return;
      const c = await menuSheet(dn(tpl.name), [
        { label: t('Démarrer'), value: 'start', icon: 'play' },
        { label: t('Modifier'), value: 'edit', icon: 'edit' },
        { label: t('Retirer'), value: 'del', danger: true, icon: 'trash' },
      ]);
      if (c === 'start') requestStart(ctx, { templateId: tpl.id });
      else if (c === 'edit') ctx.go(`/programmes/${tpl.id}`);
      else if (c === 'del') {
        store.remove('templates', tpl.id);
        toast(t('« {name} » retiré.', { name: dn(tpl.name) }), {
          action: t('Annuler'),
          duration: 7000,
          onAction: () => { store.restore('templates', tpl.id); ctx.render(); },
        });
        ctx.render();
      }
      return;
    }
    if (e.target.closest('[data-add-prog]')) {
      addCatalog();
      return;
    }
    if (e.target.closest('[data-new-prog]')) {
      newProgram();
      return;
    }
    if (e.target.closest('[data-add-menu]')) {
      const c = await menuSheet(t('Ajouter un programme'), [
        { label: t('Un programme tout fait'), value: 'cat', icon: 'add' },
        { label: t('Créer le mien'), value: 'new', icon: 'edit' },
      ]);
      if (c === 'cat') addCatalog();
      else if (c === 'new') newProgram();
      return;
    }
    const b = e.target.closest('[data-start]');
    if (!b) return;
    const id = b.dataset.start === 'free' ? null : b.dataset.start;
    // Une carte de la liste montre d'abord le détail : on choisit ensuite de démarrer ou non
    if (id && b.matches('.tpl')) {
      const tpl = store.get('templates', id);
      if (tpl && !(await previewTemplate(tpl))) return;
    }
    requestStart(ctx, { templateId: id });
  });

  draw();
}

// ---------- Saisie de la séance ----------
const numStr = (n) => esc(numInput(n));

function editor(view, ctx, original, { live }) {
  let w = JSON.parse(JSON.stringify(original));
  const s = calc.settings();
  let pending = false;
  const save = () => {
    pending = false;
    w = store.save('workouts', w, { silent: true });
  };
  const saveSoon = debounce(() => pending && save(), 400);
  const expanded = new Set(); // exercices terminés que l'on a rouverts
  let nextInfo = null;

  // Prochaine série à faire. Deux exercices enchaînés (superset) s'alternent : on prend
  // celui qui a le moins de séries faites.
  function findNext() {
    let i = 0;
    while (i < w.items.length) {
      let j = i;
      while (w.items[j].superset && j + 1 < w.items.length) j++;
      const cand = w.items.slice(i, j + 1)
        .map((it) => ({ it, set: it.sets.find((x) => !x.done), done: it.sets.filter((x) => x.done).length }))
        .filter((c) => c.set);
      if (cand.length) {
        cand.sort((a, b) => a.done - b.done);
        return { item: cand[0].it, set: cand[0].set };
      }
      i = j + 1;
    }
    return null;
  }

  function nextText(n) {
    const ex = store.getAny('exercises', n.item.exercise_id);
    const name = dn(ex?.name || n.item.name);
    const mode = calc.itemMode(n.item, ex);
    const k = n.item.sets.filter((x) => !x.warmup).indexOf(n.set) + 1;
    const lead = n.set.warmup ? t('échauffement') : t('série {n}', { n: k });
    const load = mode === 'reps' && (n.set.w != null || n.set.r != null) ? `, ${setText(ex, n.set.w, n.set.r, n.item.base)}` : '';
    return `${name}, ${lead}${load}`;
  }
  if (live) {
    ctx.nextSet = () => {
      const n = findNext();
      return n ? { uid: n.set.uid, text: t('Ensuite : {what}', { what: nextText(n) }) } : null;
    };
  }

  const findItem = (el) => {
    const uid = el.closest('[data-item]')?.dataset.item;
    return w.items.find((it) => it.uid === uid);
  };
  const findSet = (el, item) => {
    const uid = el.closest('[data-set]')?.dataset.set;
    return item?.sets.find((x) => x.uid === uid);
  };

  const sub = () => live
    ? t('Depuis {time}, {elapsed}', { time: esc(calc.fmtTime(w.started_at)), elapsed: `<span data-elapsed>${esc(calc.fmtDuration(Date.now() - Date.parse(w.started_at)))}</span>` })
    : esc(calc.fmtFull(w.started_at));

  const nextWeight = (item) => {
    const n = item.sets.find((x) => !x.done && !x.warmup) || item.sets.find((x) => !x.warmup) || item.sets[item.sets.length - 1];
    return n?.w ?? null;
  };

  function targetText(item, mode) {
    const n = item.target_sets || item.sets.length;
    if (mode === 'duree') {
      const dur = calc.fmtSec(item.target_t || item.sets[0]?.t);
      if (item.int_rest != null) {
        const rec = calc.fmtSec(item.int_rest);
        return item.circuit
          ? tp(n, 'Circuit : {n} tour, {t} d’effort, {r} de récup', 'Circuit : {n} tours, {t} d’effort, {r} de récup', { t: dur, r: rec })
          : t('{n} × {t} d’effort, {r} de récup', { n, t: dur, r: rec });
      }
      return t('{n} × {t}, repos {rest}', { n, t: dur, rest: calc.fmtRest(item.rest_sec) });
    }
    if (mode === 'cardio') return t('Durée en minutes, distance en km');
    if (item.target_sets && (item.rep_min || item.rep_max)) {
      const lo = item.rep_min ?? item.rep_max;
      const hi = item.rep_max ?? item.rep_min;
      const reps = hi !== lo ? t('{lo} à {hi}', { lo, hi }) : String(lo);
      return t('Objectif {n} × {reps} reps, repos {rest}', { n: item.target_sets, reps, rest: calc.fmtRest(item.rest_sec) });
    }
    return t('Repos {rest}', { rest: calc.fmtRest(item.rest_sec) });
  }

  function stepperHtml(st, ex) {
    const inc = ex?.increment || calc.defaultIncrement(ex?.equipment);
    const n = (x) => esc(calc.fmt(x));
    return `<div class="stepper" data-for="${st.uid}">
      <button class="step-btn" data-step="w:${-inc}" aria-label="${esc(t('Retirer {n} kg', { n: calc.fmt(inc) }))}">−${n(inc)} kg</button>
      <button class="step-btn" data-step="w:${inc}" aria-label="${esc(t('Ajouter {n} kg', { n: calc.fmt(inc) }))}">+${n(inc)} kg</button>
      <button class="step-btn" data-step="r:-1" aria-label="${esc(t('Retirer une répétition'))}">−1 ${esc(t('rep'))}</button>
      <button class="step-btn" data-step="r:1" aria-label="${esc(t('Ajouter une répétition'))}">+1 ${esc(t('rep'))}</button>
    </div>`;
  }

  function itemHtml(item, idx) {
    const ex = store.getAny('exercises', item.exercise_id);
    const name = dn(ex?.name || item.name) || t('Exercice supprimé');
    const mode = calc.itemMode(item, ex);
    const base = item.base || calc.defaultBase(ex);
    const pdc = mode === 'reps' && base.kind === 'pdc';
    const barbell = mode === 'reps' && base.kind === 'bar';
    const last = calc.lastSession(item.exercise_id, { excludeWorkout: w.id, before: w.started_at });
    const lastSame = last && last.mode === mode ? last : null;
    const records = calc.recordsIn(w);
    const warmLetter = t('É');
    if (live && item.sets.length && item.sets.every((x) => x.done) && !expanded.has(item.uid)) {
      const nDone = item.sets.filter((x) => x.done && !x.warmup).length;
      return `<section class="ex is-collapsed" data-item="${item.uid}">
        <button class="ex-fold" data-unfold aria-label="${esc(t('Rouvrir {name}', { name }))}">${icon('check')}<span class="ex-fold-name">${esc(name)}</span>
          <span class="ex-fold-meta">${esc(tp(nDone, '{n} série faite', '{n} séries faites'))}</span>${icon('down')}</button>
      </section>`;
    }
    let k = 0;
    const rows = item.sets.map((st) => {
      const prev = !st.warmup && lastSame ? lastSame.sets[k] : null;
      const num = st.warmup ? warmLetter : String(++k);
      let prevTxt = '–';
      let fields = '';
      if (mode === 'duree') {
        if (prev) prevTxt = calc.fmtSec(prev.t);
        fields = `<input class="num" data-field="t" inputmode="numeric" autocomplete="off" enterkeyhint="done" value="${numStr(st.t)}" aria-label="${esc(t('Durée en secondes, série {n}', { n: num }))}">`;
      } else if (mode === 'cardio') {
        if (prev) prevTxt = [prev.d ? `${calc.fmt(prev.d)} km` : '', prev.t ? calc.fmtSec(prev.t) : ''].filter(Boolean).join(', ');
        fields = `<input class="num" data-field="tmin" inputmode="decimal" autocomplete="off" enterkeyhint="next" value="${st.t ? numStr(Math.round((st.t / 60) * 100) / 100) : ''}" aria-label="${esc(t('Durée en minutes, série {n}', { n: num }))}">
          <input class="num" data-field="d" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${numStr(st.d)}" aria-label="${esc(t('Distance en km, série {n}', { n: num }))}">`;
      } else {
        if (prev) prevTxt = `${prev.pdc ? (prev.w ? `+${calc.fmt(prev.w)}` : t('PDC')) : calc.fmt(prev.w)} × ${prev.r}`;
        fields = `<input class="num" data-field="w" inputmode="decimal" autocomplete="off" enterkeyhint="next" value="${numStr(st.w)}" placeholder="${pdc ? '0' : ''}" aria-label="${esc(pdc ? t('Lest en kg, série {n}', { n: num }) : t('Charge en kg, série {n}', { n: num }))}">
          <input class="num" data-field="r" inputmode="numeric" autocomplete="off" enterkeyhint="done" value="${numStr(st.r)}" aria-label="${esc(t('Répétitions, série {n}', { n: num }))}">
          ${s.showRir ? `<input class="num" data-field="rir" inputmode="numeric" autocomplete="off" value="${numStr(st.rir)}" aria-label="${esc(t('Répétitions en réserve, série {n}', { n: num }))}">` : ''}`;
      }
      const isRec = records.has(`${item.uid}:${st.uid}`);
      const isNext = nextInfo && nextInfo.set === st;
      const stepper = isNext && mode === 'reps' ? stepperHtml(st, ex) : '';
      return `${stepper ? '<div class="set-wrap">' : ''}<div class="set ${st.done ? 'is-done' : ''} ${st.warmup ? 'is-warmup' : ''} ${isRec ? 'is-record' : ''} ${isNext ? 'is-next' : ''}" data-set="${st.uid}">
        <button class="set-num" data-set-menu aria-label="${esc(t('Options de la série {n}', { n: num }))}">${num}</button>
        <span class="set-prev">${isRec ? `<span class="tag record">${t('Record')}</span>` : esc(prevTxt)}</span>
        ${fields}
        <button class="set-check" data-check aria-pressed="${st.done ? 'true' : 'false'}" aria-label="${esc(t('Série {n} faite', { n: num }))}">${icon('check')}</button>
      </div>${stepper ? `${stepper}</div>` : ''}`;
    }).join('');

    let head = '';
    let setsCls = '';
    const H = (x) => `<span>${x}</span>`;
    if (mode === 'duree') {
      head = H(t('Série')) + H(t('Précédent')) + H(t('Durée (s)')) + H('');
      setsCls = 'mode-duree';
    } else if (mode === 'cardio') {
      head = H(t('Série')) + H(t('Précédent')) + H('Min') + H('Km') + H('');
      setsCls = 'mode-cardio';
    } else {
      head = H(t('Série')) + H(t('Précédent')) + H(pdc ? t('Lest') : 'kg') + H(t('Reps')) + (s.showRir ? H(t('RIR')) : '') + H('');
      setsCls = s.showRir ? 'with-rir' : '';
    }

    let extra = '';
    if (mode === 'cardio') {
      const doneSets = item.sets.filter((x) => x.done);
      const time = doneSets.reduce((n, x) => n + (x.t || 0), 0);
      const dist = doneSets.reduce((n, x) => n + (x.d || 0), 0);
      if (time > 0 && dist > 0) extra = `<p class="ex-pace">${esc(t('Allure : {pace}, vitesse : {speed} km/h', { pace: calc.fmtPace(time / dist), speed: calc.fmt1(dist / (time / 3600)) }))}</p>`;
    }
    const prevItem = idx > 0 ? w.items[idx - 1] : null;
    const insideCircuit = item.circuit && prevItem?.circuit && calc.itemMode(prevItem, store.getAny('exercises', prevItem.exercise_id)) === 'duree';
    // Pour un circuit, le bouton est sur le premier exercice et reste là tant qu'il reste un effort dans le groupe
    let groupEnd = idx;
    if (item.circuit) while (w.items[groupEnd + 1]?.circuit && calc.itemMode(w.items[groupEnd + 1], store.getAny('exercises', w.items[groupEnd + 1].exercise_id)) === 'duree') groupEnd++;
    const todoLeft = w.items.slice(idx, groupEnd + 1).some((it) => it.sets.some((x) => !x.done && !x.warmup && x.t > 0));
    const canTime = mode === 'duree' && live && !insideCircuit && todoLeft;
    const baseText = calc.baseLabel(base);

    return `<section class="ex" data-item="${item.uid}">
      <header class="ex-head">
        <div class="ex-titles">
          ${mode === 'reps'
            ? `<h2 class="ex-name"><button class="ex-name-btn" data-base aria-label="${esc(t('{name} : changer la charge de départ (actuellement {base})', { name, base: baseText }))}">${esc(name)}</button></h2>
               <button class="base-chip" data-base aria-hidden="true" tabindex="-1">${esc(baseText)}${icon('down')}</button>`
            : `<h2 class="ex-name">${esc(name)}</h2>${item.circuit ? `<span class="tag">${t('Circuit')}</span>` : ''}`}
          <p class="ex-meta">${esc(targetText(item, mode))}${item.superset || w.items[idx - 1]?.superset ? ` <span class="tag">${t('Superset')}</span>` : ''}</p>
          <a class="tech-link" href="${esc(calc.techniqueUrl(ex, name))}" target="_blank" rel="noopener noreferrer">${icon('play')}<span>${calc.validVideoUrl(ex?.video_url) ? t('Voir ma vidéo de référence') : t('Voir la technique')}</span></a>
        </div>
        <button class="icon-btn" data-item-menu aria-label="${esc(t('Options de l’exercice {name}', { name }))}">${icon('more')}</button>
      </header>
      ${item.progressed && !item.sets.some((x) => x.done) ? `<p class="ex-hint">${esc(t('Toutes tes séries ont atteint {reps} reps la dernière fois : charge augmentée de {inc} kg.', { reps: item.rep_max, inc: calc.fmt(item.progressed) }))}</p>` : ''}
      ${ex?.notes ? `<p class="ex-notes">${esc(ex.notes)}</p>` : ''}
      ${barbell ? `<div class="plates" data-plates>${platesHtml(nextWeight(item), ex, base)}</div>` : ''}
      ${canTime ? `<button class="btn timer-btn" data-timer>${icon('play')}<span>${item.circuit ? t('Lancer le minuteur du circuit') : t('Lancer le minuteur')}</span></button>` : ''}
      <div class="sets ${setsCls}">
        <div class="set-head" aria-hidden="true">${head}</div>
        ${rows}
      </div>
      ${extra}
      <button class="add-set" data-add-set>${icon('add')}<span>${t('Ajouter une série')}</span></button>
    </section>`;
  }

  function draw() {
    nextInfo = live ? findNext() : null;
    const st = calc.workoutStats(w);
    const summary = [tp(st.sets, '{n} série faite', '{n} séries faites')];
    if (st.tonnage) summary.push(t('{v} soulevés', { v: calc.fmtTonnage(st.tonnage) }));
    if (st.time) summary.push(t('{v} d’effort', { v: calc.fmtSec(st.time) }));
    view.innerHTML = `
      ${ctx.pageHead(dn(w.name) || t('Séance'), {
        back: live ? { attr: 'data-leave' } : `/historique/${w.id}`,
        sub: sub(),
        actions: `<button class="icon-btn" data-wmenu aria-label="${esc(t('Options de la séance'))}">${icon('more')}</button>
          ${live ? `<button class="btn primary small" data-finish>${t('Terminer')}</button>` : `<a class="btn small" href="#/historique/${w.id}">${t('Fermer')}</a>`}`,
      })}
      ${live ? `<button class="switch-bar" data-switch>${icon('back')}<span>${st.sets ? t('Mettre de côté et changer de séance') : t('Changer de séance')}</span></button>` : ''}
      ${w.items.length ? w.items.map(itemHtml).join('') : `<p class="empty">${t('Ajoute un premier exercice pour commencer.')}</p>`}
      <button class="btn ghost block add-ex" data-add-ex>${icon('add')}<span>${t('Ajouter un exercice')}</span></button>
      ${live ? `<button class="btn ghost block add-ex" data-add-core>${icon('add')}<span>${t('Ajouter un circuit abdos')}</span></button>
      <p class="fine add-core-help">${t('Le circuit s’ajoute à cette séance : il ne compte pas comme une séance de plus dans ta semaine.')}</p>
      <button class="btn ghost block add-ex" data-add-pelvis>${icon('add')}<span>${t('Ajouter le bloc bassin')}</span></button>
      <p class="fine add-core-help">${t('Exercices contre l’antéversion du bassin, ajoutés à cette séance sans compter comme une séance de plus.')}</p>` : ''}
      ${w.notes ? `<p class="w-notes">${esc(w.notes)}</p>` : ''}
      ${live ? `<div class="finish-zone">
          ${w.items.length ? `<p>${esc(summary.join(', '))}</p>
          <button class="btn primary block" data-finish>${t('Terminer la séance')}</button>` : ''}
          <div class="leave-row">
            <button class="btn" data-leave>${icon('back')}<span>${t('Reprendre plus tard')}</span></button>
            <button class="btn danger-ghost" data-cancel>${icon('trash')}<span>${t('Annuler la séance')}</span></button>
          </div>
        </div>` : ''}`;
  }

  const rerender = () => {
    save();
    draw();
  };

  // --- Saisie ---
  view.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-field]');
    if (!inp) return;
    const item = findItem(inp);
    const set = findSet(inp, item);
    if (!set) return;
    const v = calc.parseNum(inp.value);
    const f = inp.dataset.field;
    if (f === 'w') set.w = v;
    else if (f === 'd') set.d = v == null ? null : Math.max(0, Math.round(v * 100) / 100);
    else if (f === 'tmin') set.t = v == null ? null : Math.max(0, Math.round(v * 60));
    else set[f] = v == null ? null : Math.max(0, Math.round(v));
    if (inp.dataset.field === 'w') {
      const p = inp.closest('[data-item]').querySelector('[data-plates]');
      if (p) p.innerHTML = platesHtml(nextWeight(item), store.getAny('exercises', item.exercise_id), item.base);
    }
    pending = true;
    saveSoon();
  });
  view.addEventListener('focusin', (e) => {
    if (e.target.matches('input.num')) setTimeout(() => e.target.select(), 0);
  });
  view.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input.num')) return;
    e.preventDefault();
    const inputs = [...view.querySelectorAll('input.num')];
    const i = inputs.indexOf(e.target);
    if (['r', 't', 'd'].includes(e.target.dataset.field)) {
      // Entrée sur la dernière saisie de la ligne valide la série (comme toucher la coche)
      const row = e.target.closest('[data-set]');
      if (row.classList.contains('is-done')) row.querySelector('[data-check]').focus();
      else row.querySelector('[data-check]').click();
    } else if (inputs[i + 1]) inputs[i + 1].focus();
  });

  // Changer de séance : si rien n'est fait on abandonne celle-ci, sinon on la garde de côté pour plus tard
  function switchWorkout() {
    const any = w.items.some((it) => it.sets.some((x) => x.done));
    ctx.rest.stop();
    ctx.nextSet = null;
    ctx.wake.disable();
    if (any) {
      save();
      setParked(w.id);
      toast(t('Séance gardée pour plus tard. Reprends-la depuis l’onglet Séance.'));
    } else {
      store.remove('workouts', w.id);
      setParked(null);
    }
    ctx.go('/seance');
    window.scrollTo(0, 0);
  }

  view.addEventListener('click', async (e) => {
    const el = e.target;

    if (el.closest('[data-check]')) {
      const item = findItem(el);
      const set = findSet(el, item);
      if (!set) return;
      if (!set.done) {
        const mode = calc.itemMode(item, store.getAny('exercises', item.exercise_id));
        if (!calc.setCounts({ ...set, done: true, warmup: false }, mode)) {
          const row = el.closest('[data-set]');
          row.classList.remove('shake');
          void row.offsetWidth;
          row.classList.add('shake');
          row.querySelector({ duree: '[data-field=t]', cardio: '[data-field=tmin]' }[mode] || '[data-field=r]').focus();
          return;
        }
        set.done = true;
        set.at = new Date().toISOString();
        const i = item.sets.indexOf(set);
        const nxt = item.sets[i + 1];
        if (nxt && !nxt.done) {
          for (const f of ['w', 'r', 't']) if (nxt[f] == null && set[f] != null && mode !== 'cardio') nxt[f] = set[f];
        }
        if (navigator.vibrate) navigator.vibrate(12);
        const restFor = mode === 'duree' && item.int_rest != null && nxt ? item.int_rest : item.rest_sec || s.rest;
        // Deux exercices enchaînés (superset) : le repos ne démarre qu'après le second
        if (live && !set.warmup && mode !== 'cardio' && !item.superset) ctx.rest.start(restFor);
        rerender();
        if (live && item.sets.every((x) => x.done)) {
          const nx = findNext();
          if (nx && nx.item !== item) view.querySelector(`[data-item="${nx.item.uid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        if (calc.recordsIn(w).has(`${item.uid}:${set.uid}`)) toast(t('Nouveau record sur cet exercice.'), { kind: 'record' });
      } else {
        set.done = false;
        set.at = null;
        rerender();
      }
      return;
    }

    if (el.closest('[data-unfold]')) {
      expanded.add(el.closest('[data-item]').dataset.item);
      draw();
      return;
    }

    const stepBtn = el.closest('[data-step]');
    if (stepBtn) {
      const item = findItem(stepBtn);
      const set = item?.sets.find((x) => x.uid === stepBtn.closest('[data-for]')?.dataset.for);
      if (!set) return;
      const [field, d] = stepBtn.dataset.step.split(':');
      const delta = Number(d);
      if (field === 'w') {
        const old = set.w;
        const val = Math.max(0, Math.round(((old ?? 0) + delta) * 100) / 100);
        set.w = val;
        // Les séries suivantes qui avaient la même charge suivent
        for (const x of item.sets.slice(item.sets.indexOf(set) + 1)) {
          if (!x.done && !x.warmup && (x.w == null || x.w === old)) x.w = val;
        }
      } else set.r = Math.max(0, Math.round((set.r ?? 0) + delta));
      if (navigator.vibrate) navigator.vibrate(8);
      rerender();
      return;
    }

    if (el.closest('[data-timer]')) {
      const item = findItem(el);
      save();
      ctx.rest.stop();
      ctx.nextSet = null;
      runIntervals(ctx, w, item.uid, {
        onStep: () => save(),
        onEnd: () => rerender(),
      });
      return;
    }

    if (el.closest('[data-base]')) {
      const item = findItem(el);
      const ex = store.getAny('exercises', item.exercise_id);
      const v = await baseSheet(dn(ex?.name || item.name), item.base || calc.defaultBase(ex));
      if (!v) return;
      item.base = v;
      // La barre choisie devient la barre par défaut de l'exercice pour les prochaines fois
      if (v.kind === 'bar' && ex && !ex.deleted && ex.bar_weight !== v.weight) {
        store.save('exercises', { ...ex, bar_weight: v.weight }, { silent: true });
      }
      rerender();
      return;
    }

    if (el.closest('[data-add-set]')) {
      const item = findItem(el);
      const lastSet = item.sets[item.sets.length - 1];
      const mode = calc.itemMode(item, store.getAny('exercises', item.exercise_id));
      if (mode === 'duree') item.sets.push({ uid: store.uuid(), t: lastSet?.t ?? 30, done: false, warmup: false });
      else if (mode === 'cardio') item.sets.push({ uid: store.uuid(), t: null, d: null, done: false, warmup: false });
      else item.sets.push({ uid: store.uuid(), w: lastSet?.w ?? null, r: lastSet?.r ?? null, rir: null, done: false, warmup: false });
      rerender();
      return;
    }

    if (el.closest('[data-set-menu]')) {
      const item = findItem(el);
      const set = findSet(el, item);
      const choice = await menuSheet(t('Série'), [
        { label: set.warmup ? t('Compter comme série de travail') : t('Marquer comme échauffement'), value: 'warm' },
        { label: t('Supprimer la série'), value: 'del', danger: true, icon: 'trash' },
      ]);
      if (choice === 'warm') set.warmup = !set.warmup;
      if (choice === 'del') item.sets.splice(item.sets.indexOf(set), 1);
      if (choice) rerender();
      return;
    }

    if (el.closest('[data-item-menu]')) {
      const item = findItem(el);
      const idx = w.items.indexOf(item);
      const items = [];
      if (idx > 0) items.push({ label: t('Monter'), value: 'up', icon: 'up' });
      if (idx < w.items.length - 1) items.push({ label: t('Descendre'), value: 'down', icon: 'down' });
      items.push({ label: t('Temps de repos'), value: 'rest' });
      const exMode = calc.itemMode(item, store.getAny('exercises', item.exercise_id));
      if (live && exMode === 'reps' && (item.base || calc.defaultBase(store.getAny('exercises', item.exercise_id))).kind === 'bar') {
        items.push({ label: t('Ajouter un échauffement'), value: 'warm' });
      }
      const nextIt = w.items[idx + 1];
      if (exMode === 'reps' && nextIt && calc.itemMode(nextIt, store.getAny('exercises', nextIt.exercise_id)) === 'reps') {
        items.push({ label: item.superset ? t('Retirer du superset') : t('Superset avec l’exercice suivant'), value: 'superset' });
      }
      if (calc.itemMode(item, store.getAny('exercises', item.exercise_id)) === 'duree') {
        items.push({ label: item.circuit ? t('Retirer du circuit') : t('Enchaîner en circuit avec les voisins'), value: 'circuit' });
      }
      items.push({ label: t('Voir la progression'), value: 'progress' });
      const exo = store.get('exercises', item.exercise_id);
      if (exo) items.push({ label: calc.validVideoUrl(exo.video_url) ? t('Changer ma vidéo de référence') : t('Ajouter ma vidéo de référence'), value: 'video', icon: 'play' });
      if (live) items.push({ label: t('Remplacer cet exercice'), value: 'replace', icon: 'edit' });
      items.push({ label: t('Retirer de la séance'), value: 'remove', danger: true, icon: 'trash' });
      const name = dn(store.getAny('exercises', item.exercise_id)?.name || item.name);
      const c = await menuSheet(name, items);
      if (c === 'up' || c === 'down') {
        const j = c === 'up' ? idx - 1 : idx + 1;
        [w.items[idx], w.items[j]] = [w.items[j], w.items[idx]];
        rerender();
      } else if (c === 'rest') {
        const v = await restSheet(item.rest_sec || s.rest);
        if (v) {
          item.rest_sec = v;
          rerender();
        }
      } else if (c === 'video') {
        const saved = await videoSheet(store.get('exercises', item.exercise_id));
        if (saved) {
          toast(saved.video_url ? t('Vidéo de référence enregistrée.') : t('Vidéo de référence retirée.'));
          rerender();
        }
      } else if (c === 'superset') {
        item.superset = !item.superset;
        toast(item.superset ? t('Superset : le repos démarre après le second exercice.') : t('Superset retiré.'));
        rerender();
      } else if (c === 'warm') {
        const work = item.sets.find((x) => !x.warmup && x.w > 0);
        if (!work) {
          toast(t('Saisis d’abord la charge de travail de la première série.'));
          return;
        }
        const exW = store.getAny('exercises', item.exercise_id);
        const barW = (item.base || calc.defaultBase(exW)).weight ?? s.bar;
        const step = Math.max(0.5, 2 * Math.min(...s.plates));
        const round = (x) => Math.round(x / step) * step;
        const seen = new Set();
        const warm = [[barW, 8], [round(work.w * 0.5), 5], [round(work.w * 0.75), 3]]
          .filter(([wt]) => wt >= barW && wt < work.w * 0.95 && !seen.has(wt) && seen.add(wt))
          .map(([wt, r]) => ({ uid: store.uuid(), w: wt, r, rir: null, done: false, warmup: true }));
        if (!warm.length) {
          toast(t('La charge est trop légère pour avoir besoin d’un échauffement.'));
          return;
        }
        const keep = item.sets.filter((x) => !(x.warmup && !x.done));
        item.sets = [...keep.filter((x) => x.warmup), ...warm, ...keep.filter((x) => !x.warmup)];
        toast(t('Échauffement ajouté : {n} séries.', { n: warm.length }));
        rerender();
      } else if (c === 'circuit') {
        item.circuit = !item.circuit;
        if (item.circuit && item.int_rest == null) item.int_rest = 15;
        rerender();
      } else if (c === 'progress') {
        save();
        ctx.go(`/progres/${item.exercise_id}`);
      } else if (c === 'replace') {
        // Remplace l'exercice (même place, mêmes séries et répétitions visées) : matériel manquant, machine prise…
        const id = await pickExercise();
        const ex = id && store.get('exercises', id);
        if (!ex || ex.id === item.exercise_id) return;
        if (item.sets.some((x) => x.done) && !(await confirmSheet(t('Remplacer l’exercice'), t('Les séries déjà faites sur cet exercice seront perdues.'), { ok: t('Remplacer'), danger: true }))) return;
        const oldId = item.exercise_id;
        const fresh = calc.buildItem(ex, {
          sets: item.target_sets ?? (item.sets.filter((x) => !x.warmup).length || null),
          rep_min: item.rep_min ?? null,
          rep_max: item.rep_max ?? null,
          rest_sec: item.rest_sec ?? null,
          target_t: item.target_t ?? null,
          int_rest: item.int_rest ?? null,
          circuit: !!item.circuit,
        }, store.uuid);
        if (item.superset) fresh.superset = true;
        w.items[idx] = fresh;
        rerender();
        const tpl = w.template_id && store.get('templates', w.template_id);
        const inTpl = tpl && (tpl.items || []).some((ti) => ti.exercise_id === oldId);
        toast(t('« {name} » remplacé.', { name: dn(ex.name) }), inTpl ? {
          action: t('Aussi dans le programme'),
          duration: 8000,
          onAction: () => {
            const cur = store.get('templates', tpl.id);
            if (!cur) return;
            cur.items = cur.items.map((ti) => (ti.exercise_id === oldId ? { ...ti, exercise_id: ex.id } : ti));
            store.save('templates', cur);
            toast(t('Programme mis à jour.'));
          },
        } : undefined);
      } else if (c === 'remove') {
        const hasDone = item.sets.some((x) => x.done);
        if (hasDone && !(await confirmSheet(t('Retirer l’exercice'), t('Les séries déjà faites sur cet exercice seront perdues.'), { ok: t('Retirer'), danger: true }))) return;
        w.items.splice(idx, 1);
        rerender();
      }
      return;
    }

    if (el.closest('[data-add-core]')) {
      // Abdos en durée à la suite de la séance (3 séries de chaque, l'un après l'autre) : même séance, donc une seule séance de plus dans la semaine
      const rows = ['Planche', 'Planche latérale', 'Hollow hold', 'Mountain climbers'];
      for (const fr of rows) {
        const ex = presets.ensureExercise(fr);
        w.items.push(calc.buildItem(ex, { sets: 3, target_t: 40, int_rest: 20, rest_sec: 60 }, store.uuid));
      }
      rerender();
      toast(t('Circuit abdos ajouté en fin de séance : 3 séries de chaque exercice.'));
      view.querySelector(`[data-item="${w.items[w.items.length - rows.length].uid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (el.closest('[data-add-pelvis]')) {
      // Bloc bassin (antéversion) à la suite de la séance : même séance, donc rien de plus dans la semaine
      for (const r of presets.PELVIS_BLOCK) w.items.push(calc.buildItem(presets.ensureExercise(r.ex), r, store.uuid));
      rerender();
      toast(t('Bloc bassin ajouté en fin de séance.'));
      view.querySelector(`[data-item="${w.items[w.items.length - presets.PELVIS_BLOCK.length].uid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (el.closest('[data-add-ex]')) {
      const id = await pickExercise();
      const ex = id && store.get('exercises', id);
      if (!ex) return;
      const item = calc.buildItem(ex, null, store.uuid);
      w.items.push(item);
      rerender();
      view.querySelector(`[data-item="${item.uid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (el.closest('[data-switch]')) {
      switchWorkout();
      return;
    }

    if (el.closest('[data-wmenu]')) {
      const c = await menuSheet(dn(w.name) || t('Séance'), [
        { label: t('Renommer'), value: 'rename', icon: 'edit' },
        { label: w.notes ? t('Modifier la note') : t('Ajouter une note'), value: 'notes' },
        { label: t('Date et durée'), value: 'date' },
        ...(live ? [{ label: t('Changer de séance'), value: 'switch' }] : []),
        { label: live ? t('Annuler la séance') : t('Supprimer la séance'), value: 'delete', danger: true, icon: 'trash' },
      ]);
      if (c === 'rename' || c === 'notes') {
        const field = c === 'rename' ? 'name' : 'notes';
        const v = await textSheet(c === 'rename' ? t('Nom de la séance') : t('Note de séance'), (field === 'name' ? dn(w.name) : w[field]) || '', field === 'notes');
        if (v !== null) {
          w[field] = v.trim() || (field === 'name' ? t('Séance') : '');
          rerender();
        }
      } else if (c === 'switch') switchWorkout();
      else if (c === 'date') {
        const r = await dateSheet(w, live);
        if (r) {
          Object.assign(w, r);
          rerender();
        }
      } else if (c === 'delete') {
        const ok = await confirmSheet(live ? t('Annuler la séance') : t('Supprimer la séance'), live ? t('Rien ne sera enregistré : la séance et toutes ses séries seront supprimées.') : t('La séance et toutes ses séries seront supprimées.'), { ok: live ? t('Annuler la séance') : t('Supprimer'), cancel: live ? t('Continuer') : undefined, danger: true });
        if (!ok) return;
        store.remove('workouts', w.id);
        if (live) {
          ctx.rest.stop();
          ctx.nextSet = null;
          ctx.wake.disable();
        }
        ctx.go(live ? '/seance' : '/historique');
      }
      return;
    }

    if (el.closest('[data-leave]')) {
      save();
      setParked(w.id);
      ctx.wake.disable();
      toast(t('Séance gardée pour plus tard. Reprends-la depuis l’onglet Séance.'));
      ctx.go('/seance');
      window.scrollTo(0, 0);
      return;
    }

    if (el.closest('[data-cancel]')) {
      const done = w.items.reduce((n, it) => n + it.sets.filter((x) => x.done).length, 0);
      const ok = await confirmSheet(t('Annuler la séance'), done
        ? tp(done, 'Rien ne sera enregistré : la séance et sa série faite seront supprimées.', 'Rien ne sera enregistré : la séance et ses {n} séries faites seront supprimées.')
        : t('Rien ne sera enregistré.'), { ok: t('Annuler la séance'), cancel: t('Continuer'), danger: true });
      if (!ok) return;
      store.remove('workouts', w.id);
      setParked(null);
      ctx.rest.stop();
      ctx.nextSet = null;
      ctx.wake.disable();
      toast(t('Séance annulée.'));
      ctx.go('/seance');
      window.scrollTo(0, 0);
      return;
    }

    if (el.closest('[data-finish]')) finish();
  });

  view.addEventListener('change', (e) => {
    if (e.target.matches('[data-field]') && pending) save();
  });

  async function finish() {
    save();
    const doneSets = w.items.reduce((n, it) => n + it.sets.filter((x) => x.done).length, 0);
    if (!doneSets) {
      const del = await confirmSheet(t('Aucune série cochée'), t('Coche les séries réalisées avant de terminer. Tu peux aussi annuler cette séance vide.'), { ok: t('Annuler la séance'), cancel: t('Continuer'), danger: true });
      if (del) {
        store.remove('workouts', w.id);
        ctx.rest.stop();
        ctx.nextSet = null;
        ctx.wake.disable();
        ctx.go('/seance');
      }
      return;
    }
    const undone = w.items.reduce((n, it) => n + it.sets.filter((x) => !x.done).length, 0);
    const st = calc.workoutStats(w);
    const rec = calc.recordsIn(w).size;
    const fig = (value, label, cls = '') => `<div class="figure ${cls}"><span class="fig-value">${value}</span><span class="fig-label">${label}</span></div>`;
    const ok = await openSheet({
      title: t('Terminer la séance'),
      body: `<div class="figures compact">
          ${fig(esc(calc.fmtDuration(st.duration)), t('durée'))}
          ${fig(st.sets, tp(st.sets, 'série', 'séries'))}
          ${st.tonnage || !st.time ? fig(esc(calc.fmtTonnage(st.tonnage)), t('soulevés')) : ''}
          ${st.time ? fig(esc(calc.fmtSec(st.time)), t('d’effort')) : ''}
          ${st.dist ? fig(`${esc(calc.fmt1(st.dist))}<small>km</small>`, t('parcourus')) : ''}
          ${rec ? fig(rec, tp(rec, 'record', 'records'), 'is-record') : ''}
        </div>
        ${undone ? `<p class="sheet-text">${esc(tp(undone, '{n} série non cochée sera retirée.', '{n} séries non cochées seront retirées.'))}</p>` : ''}`,
      actions: [
        { label: t('Continuer la séance'), value: false },
        { label: t('Enregistrer'), kind: 'primary', value: true },
      ],
    });
    if (!ok) return;
    for (const it of w.items) it.sets = it.sets.filter((x) => x.done);
    w.items = w.items.filter((it) => it.sets.length);
    w.ended_at = new Date().toISOString();
    save();
    ctx.rest.stop();
    ctx.nextSet = null;
    ctx.wake.disable();
    toast(rec ? tp(rec, 'Séance enregistrée, {n} record battu.', 'Séance enregistrée, {n} records battus.') : t('Séance enregistrée.'), { kind: rec ? 'record' : '' });
    ctx.go(`/historique/${w.id}`);
  }

  if (live) {
    const timer = setInterval(() => {
      const el = view.querySelector('[data-elapsed]');
      if (el) el.textContent = calc.fmtDuration(Date.now() - Date.parse(w.started_at));
    }, 15000);
    ctx.onCleanup(() => clearInterval(timer));
  }
  ctx.onCleanup(() => pending && save());

  draw();
}

// ---------- Petites feuilles de saisie ----------
function baseSheet(name, current) {
  const same = (a, b) => a.kind === b.kind && (a.kind !== 'bar' || a.weight === b.weight);
  const options = [
    ...calc.BAR_PRESETS.map(([, wt, long]) => ({ value: { kind: 'bar', weight: wt }, label: t(long), detail: `${calc.fmt(wt)} kg` })),
    { value: { kind: 'pdc' }, label: t('Poids du corps'), detail: t('tu saisis le lest') },
    { value: { kind: 'none' }, label: t('Sans barre'), detail: t('haltères, machine, poulie') },
  ];
  const customOn = current.kind === 'bar' && !calc.BAR_PRESETS.some(([, wt]) => wt === current.weight);
  return openSheet({
    title: name,
    body: `<p class="sheet-text first">${t('Charge de départ pour cet exercice')}</p>
      <p class="base-help">${t('Avec une barre, saisis toujours la charge totale, barre comprise : l’app ne l’ajoute pas. Exemple : barre de 20 kg et un disque de 10 kg de chaque côté, saisis 40.')}</p>
      <div class="menu-list">${options.map((o, i) => `<button class="menu-item ${same(o.value, current) ? 'is-on' : ''}" data-opt="${i}">
        <span class="mi-main">${esc(o.label)}</span><span class="mi-detail">${esc(o.detail)}</span>${same(o.value, current) ? icon('check') : ''}</button>`).join('')}</div>
      <form class="custom-bar" data-custom>
        <label class="field"><span>${t('Autre barre (kg)')}</span>
          <span class="inline-input"><input name="bar" inputmode="decimal" value="${customOn ? numStr(current.weight) : ''}" placeholder="${esc(t('ex. {v}', { v: numInput(12.5) }))}"><button class="btn" type="submit">${t('Utiliser')}</button></span></label>
      </form>`,
    onMount(el, api) {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-opt]');
        if (b) api.close(options[Number(b.dataset.opt)].value);
      });
      el.querySelector('[data-custom]').addEventListener('submit', (e) => {
        e.preventDefault();
        const v = calc.parseNum(formData(el).bar);
        if (v != null && v >= 0) api.close({ kind: 'bar', weight: v });
      });
    },
  });
}

function restSheet(current) {
  const presets = [60, 90, 120, 150, 180, 240];
  return openSheet({
    title: t('Temps de repos'),
    body: `<div class="chips">${presets.map((p) => `<button class="chip ${p === current ? 'is-on' : ''}" data-preset="${p}">${esc(calc.fmtRest(p))}</button>`).join('')}</div>
      <label class="field"><span>${t('Ou en secondes')}</span><input name="sec" inputmode="numeric" value="${current}"></label>`,
    onMount(el, api) {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-preset]');
        if (b) api.close(Number(b.dataset.preset));
      });
    },
    actions: [
      { label: t('Annuler'), value: null },
      { label: t('Valider'), kind: 'primary', handler: (el) => Math.max(5, Math.round(calc.parseNum(formData(el).sec) || current)) },
    ],
  });
}

export function textSheet(title, value, multiline = false) {
  return openSheet({
    title,
    body: multiline
      ? `<label class="field"><span class="sr-only">${esc(title)}</span><textarea name="v" rows="4" maxlength="1000" autofocus>${esc(value)}</textarea></label>`
      : `<form data-f><label class="field"><span class="sr-only">${esc(title)}</span><input name="v" maxlength="80" value="${esc(value)}" autofocus></label></form>`,
    onMount(el, api) {
      el.querySelector('[data-f]')?.addEventListener('submit', (e) => {
        e.preventDefault();
        api.close(formData(el).v);
      });
    },
    actions: [
      { label: t('Annuler'), value: null },
      { label: t('Enregistrer'), kind: 'primary', handler: (el) => formData(el).v },
    ],
  });
}

function toLocalInput(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function dateSheet(w, live) {
  const dur = w.ended_at ? Math.round((Date.parse(w.ended_at) - Date.parse(w.started_at)) / 60000) : null;
  return openSheet({
    title: t('Date et durée'),
    body: `<label class="field"><span>${t('Début')}</span><input type="datetime-local" name="start" value="${toLocalInput(w.started_at)}"></label>
      ${live ? '' : `<label class="field"><span>${t('Durée (minutes)')}</span><input name="dur" inputmode="numeric" value="${dur ?? ''}"></label>`}`,
    actions: [
      { label: t('Annuler'), value: null },
      {
        label: t('Enregistrer'),
        kind: 'primary',
        handler(el) {
          const f = formData(el);
          const start = new Date(f.start);
          if (Number.isNaN(start.getTime())) return false;
          const out = { started_at: start.toISOString() };
          if (!live) {
            const m = calc.parseNum(f.dur);
            out.ended_at = new Date(start.getTime() + Math.max(1, m ?? dur ?? 60) * 60000).toISOString();
          }
          return out;
        },
      },
    ],
  });
}
