// Plus > Installer sur ton téléphone : les étapes selon l'appareil.
import { esc } from '../ui.js';
import { t } from '../i18n.js';

// Vrai quand l'app est déjà ouverte comme une app installée
export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

const STEPS = {
  iphone: [
    'Ouvre Fonte dans Safari (pas dans une autre app).',
    'Touche le bouton Partager, le carré avec une flèche vers le haut.',
    'Fais défiler et touche « Sur l’écran d’accueil ».',
    'Touche Ajouter. Fonte apparaît avec les autres apps, en plein écran.',
  ],
  android: [
    'Ouvre Fonte dans Chrome.',
    'Touche le menu ⋮ en haut à droite.',
    'Touche « Installer l’application » (ou « Ajouter à l’écran d’accueil »).',
    'Confirme. Fonte apparaît avec les autres apps.',
  ],
  desktop: [
    'Ouvre Fonte dans Chrome ou Edge.',
    'Clique sur l’icône d’installation à droite de la barre d’adresse (un écran avec une flèche).',
    'Clique sur Installer. Fonte s’ouvre dans sa propre fenêtre.',
    'Sur Safari (Mac) : menu Fichier > Ajouter au Dock.',
  ],
};

export function renderInstall(view, ctx) {
  const ua = navigator.userAgent || '';
  let tab = /iPhone|iPad|iPod/.test(ua) ? 'iphone' : /Android/.test(ua) ? 'android' : 'desktop';
  const done = isStandalone();

  const draw = () => {
    view.innerHTML = `
      ${ctx.pageHead(t('Installer sur ton téléphone'), { back: '/plus' })}
      ${done ? `<p class="block-sub">${t('Fonte est déjà installée sur cet appareil.')}</p>` : ''}
      <p class="block-sub">${t('Installée, Fonte s’ouvre comme une vraie app, en plein écran, et marche aussi sans réseau.')}</p>
      <div class="tabs three" role="tablist">${[['iphone', 'iPhone'], ['android', 'Android'], ['desktop', t('Ordinateur')]]
        .map(([id, l]) => `<button class="tab" role="tab" data-tab="${id}" aria-selected="${tab === id}">${esc(l)}</button>`).join('')}</div>
      <ol class="steps">${STEPS[tab].map((x) => `<li>${esc(t(x))}</li>`).join('')}</ol>
      ${ctx.installPrompt && tab !== 'iphone' ? `<button class="btn primary block" data-install>${t('Installer maintenant')}</button>` : ''}`;
  };

  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) {
      tab = b.dataset.tab;
      draw();
      return;
    }
    if (e.target.closest('[data-install]') && ctx.installPrompt) {
      const p = ctx.installPrompt;
      ctx.installPrompt = null;
      p.prompt();
      await p.userChoice.catch(() => {});
      draw();
    }
  });
  draw();
}
