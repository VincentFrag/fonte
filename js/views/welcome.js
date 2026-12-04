// Premier lancement : langue, programme de départ, poids, barre et disques.
import * as store from '../store.js';
import * as calc from '../calc.js';
import * as sync from '../sync.js';
import * as presets from '../presets.js';
import { esc, formData, toast } from '../ui.js';
import { t, numInput } from '../i18n.js';

// Écran proposé une seule fois, tant que l'app est vide et qu'il n'a pas été fermé.
export function needsWelcome() {
  if (calc.settings().onboarded) return false;
  return !store.all('workouts').length && !store.all('templates').length && !store.all('exercises').length;
}

export function renderWelcome(view, ctx) {
  const s = calc.settings();
  const opt = (v, cur, label) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${label}</option>`;
  const programs = presets.PROGRAMS.filter((p) => p.family !== 'cardio');

  view.innerHTML = `
    <header class="welcome-head"><h1>${t('Bienvenue dans Fonte')}</h1>
      <p>${t('Quatre réglages rapides pour bien démarrer. Tout se change ensuite dans Plus.')}</p></header>
    <form class="form block" data-form>
      <h2 class="block-title">${t('Langue')}</h2>
      <label class="field"><span class="sr-only">${t('Langue de l’app')}</span><select name="lang">
        ${opt('auto', s.lang, t('Comme l’appareil'))}${opt('fr', s.lang, 'Français')}${opt('en', s.lang, 'English')}</select></label>

      <h2 class="block-title">${t('Un programme pour commencer')}</h2>
      <div class="welcome-programs">
        <label class="radio-row"><input type="radio" name="program" value="" checked><span>${t('Aucun, je composerai mes séances moi-même')}</span></label>
        ${programs.map((p) => `<label class="radio-row"><input type="radio" name="program" value="${esc(p.id)}"><span>${esc(t(p.name))}<small>${esc(t(p.summary))}</small></span></label>`).join('')}
      </div>

      <h2 class="block-title">${t('Ton poids de départ')}</h2>
      <label class="field"><span>${t('Poids (kg), facultatif')}</span><input name="weight" inputmode="decimal" autocomplete="off"></label>

      <h2 class="block-title">${t('Ta salle')}</h2>
      <label class="field"><span>${t('Poids de la barre (kg)')}</span><input name="bar" inputmode="decimal" value="${numInput(s.bar)}"></label>
      <label class="field"><span>${t('Disques disponibles (kg, séparés par des espaces)')}</span><input name="plates" value="${esc(s.plates.map((p) => numInput(p)).join(' '))}"></label>

      <button class="btn primary block" type="submit">${t('Commencer')}</button>
    </form>
    <p class="fine welcome-links">
      ${sync.isConfigured() ? `<a href="#/compte" data-account>${t('J’ai déjà un compte : me connecter')}</a><br>` : ''}
      <button class="link-btn" data-skip>${t('Passer')}</button></p>`;

  const finish = () => {
    calc.saveSettings({ onboarded: true });
    ctx.go('/seance');
  };

  view.addEventListener('change', (e) => {
    if (!e.target.matches('[name=lang]')) return;
    calc.saveSettings({ lang: e.target.value });
    ctx.applyLang();
  });
  view.addEventListener('click', (e) => {
    if (e.target.closest('[data-skip]')) finish();
  });
  view.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(view.querySelector('[data-form]'));
    const plates = f.plates.split(/[\s;]+/).map(calc.parseNum).filter((x) => x > 0);
    calc.saveSettings({
      onboarded: true,
      bar: calc.parseNum(f.bar) ?? 20,
      plates: plates.length ? plates : calc.DEFAULT_SETTINGS.plates,
    });
    const w = calc.parseNum(f.weight);
    if (w && w >= 20 && w <= 400) store.save('bodyweights', { day: calc.localDay(), weight: Math.round(w * 100) / 100 }, { silent: true });
    const p = presets.PROGRAMS.find((x) => x.id === f.program);
    if (p) {
      presets.addProgram(p);
      toast(t('Programme ajouté : {name}.', { name: t(p.name) }));
    }
    ctx.go('/seance');
  });

  // Les données d'un compte existant arrivent après la connexion : l'écran n'a plus lieu d'être
  ctx.onCleanup(store.onChange((d) => {
    if (d.remote && !needsWelcome()) ctx.go('/seance');
  }));
}
