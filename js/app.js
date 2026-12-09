// Point d'entrée : navigation, rendu des écrans, minuteur de repos, maintien de l'écran allumé.
import * as store from './store.js';
import * as sync from './sync.js';
import * as calc from './calc.js';
import { esc, icon, $, toast } from './ui.js';
import { t, tp, resetLang } from './i18n.js';
import { renderSeance, renderWorkoutEdit } from './views/workout.js';
import { renderHistory, renderHistoryDetail } from './views/history.js';
import { renderProgress, renderExerciseProgress } from './views/progress.js';
import { renderBody } from './views/body.js';
import { renderStretches } from './stretch.js';
import { renderMeasures } from './views/measures.js';
import { renderWelcome, needsWelcome } from './views/welcome.js';
import { renderInstall } from './views/install.js';
import { renderNews } from './views/news.js';
import { hasUnseenNews } from './data/news.js';
import {
  renderMore, renderExercises, renderTemplates, renderTemplateEdit,
  renderAccount, renderSettings, renderBackup, renderHelp,
} from './views/more.js';

const APP_VERSION = '1.14.3';

const routes = [
  [/^\/seance$/, renderSeance, 'seance'],
  [/^\/historique$/, renderHistory, 'historique'],
  [/^\/historique\/([\w-]+)$/, renderHistoryDetail, 'historique'],
  [/^\/historique\/([\w-]+)\/modifier$/, renderWorkoutEdit, 'historique'],
  [/^\/progres$/, renderProgress, 'progres'],
  [/^\/progres\/([\w-]+)$/, renderExerciseProgress, 'progres'],
  [/^\/poids$/, renderBody, 'progres'],
  [/^\/mensurations$/, renderMeasures, 'progres'],
  [/^\/bienvenue$/, renderWelcome, 'seance'],
  [/^\/installer$/, renderInstall, 'plus'],
  [/^\/nouveautes$/, renderNews, 'plus'],
  [/^\/plus$/, renderMore, 'plus'],
  [/^\/exercices$/, renderExercises, 'plus'],
  [/^\/programmes$/, renderTemplates, 'plus'],
  [/^\/programmes\/([\w-]+)$/, renderTemplateEdit, 'plus'],
  [/^\/compte$/, renderAccount, 'plus'],
  [/^\/reglages$/, renderSettings, 'plus'],
  [/^\/sauvegarde$/, renderBackup, 'plus'],
  [/^\/aide$/, renderHelp, 'plus'],
  [/^\/etirements$/, renderStretches, 'plus'],
];

const NAV = [
  ['seance', 'Séance'],
  ['historique', 'Historique'],
  ['progres', 'Progrès'],
  ['plus', 'Plus'],
];

let cleanups = [];
let pendingRender = false;
let currentPath = null;

// ---------- Contexte partagé avec les écrans ----------
export const ctx = {
  version: APP_VERSION,
  go(path) {
    if (location.hash === `#${path}`) render();
    else location.hash = path;
  },
  render: () => render(),
  applyTheme: () => applyTheme(),
  onCleanup(fn) {
    cleanups.push(fn);
  },
  pageHead,
  rest: null, // défini plus bas
  wake: null,
  installPrompt: null,
  hasNews: () => hasUnseenNews(),
};

function syncLabel(s) {
  const pending = store.pendingCount();
  switch (s.status) {
    case 'local': return ['is-local', t('Sur cet appareil')];
    case 'signedout': return ['is-warn', t('Non connecté')];
    case 'syncing': return ['is-busy', t('Synchro…')];
    case 'offline': return ['is-warn', pending ? t('Hors ligne, {n} en attente', { n: pending }) : t('Hors ligne')];
    case 'error': return ['is-error', t('Erreur de synchro')];
    default: return ['is-ok', pending ? t('{n} en attente', { n: pending }) : t('Synchronisé')];
  }
}

function syncPill() {
  const [cls, label] = syncLabel(sync.state);
  return `<a class="sync-pill ${cls}" href="#/compte" data-sync-pill><span class="dot"></span><span class="sync-text">${esc(label)}</span></a>`;
}

function pageHead(title, { back = null, actions = '', sub = '' } = {}) {
  return `<header class="page-head">
    ${back?.attr ? `<button class="icon-btn back" ${back.attr} aria-label="${esc(t('Retour'))}">${icon('back')}</button>`
      : back ? `<a class="icon-btn back" href="#${back}" aria-label="${esc(t('Retour'))}">${icon('back')}</a>` : ''}
    <div class="page-title"><h1>${esc(title)}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div>
    <div class="head-actions">${actions}${syncPill()}</div>
  </header>`;
}

function updateSyncPills() {
  const [cls, label] = syncLabel(sync.state);
  for (const el of document.querySelectorAll('[data-sync-pill]')) {
    el.className = `sync-pill ${cls}`;
    el.querySelector('.sync-text').textContent = label;
  }
}

// ---------- Rendu ----------
function render() {
  const path = (location.hash.replace(/^#/, '') || '/seance').split('?')[0];
  const main = $('#main');
  for (const fn of cleanups) {
    try { fn(); } catch (e) { console.error(e); }
  }
  cleanups = [];
  pendingRender = false;

  let match = null;
  for (const [re, fn, tab] of routes) {
    const m = path.match(re);
    if (m) {
      match = { fn, tab, params: m.slice(1) };
      break;
    }
  }
  if (!match) {
    location.hash = '/seance';
    return;
  }
  // Premier lancement : l'écran de bienvenue (une seule fois, tant que l'app est vide)
  if (path !== '/bienvenue' && path !== '/compte' && needsWelcome()) {
    location.hash = '/bienvenue';
    return;
  }
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === match.tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (match.tab !== 'seance') wake.disable();
  const view = document.createElement('div');
  view.className = 'view';
  main.replaceChildren(view);
  const samePage = currentPath === path;
  currentPath = path;
  try {
    match.fn(view, ctx, ...match.params);
  } catch (e) {
    console.error(e);
    view.innerHTML = `${pageHead(t('Erreur'))}<p class="empty">${esc(t('Cet écran n’a pas pu s’afficher : {msg}', { msg: e.message }))}</p>`;
  }
  if (!samePage) window.scrollTo(0, 0);
}

// Re-rendu après une synchro, sans interrompre une saisie en cours.
function renderWhenIdle() {
  const a = document.activeElement;
  if (a && a.matches('input, textarea, select') && $('#main').contains(a)) {
    if (pendingRender) return;
    pendingRender = true;
    a.addEventListener('blur', () => setTimeout(() => pendingRender && render(), 50), { once: true });
    return;
  }
  if (document.querySelector('.sheet-wrap')) {
    pendingRender = true;
    return;
  }
  render();
}

// ---------- Minuteur de repos ----------
const REST_KEY = 'fonte-rest';
let audioCtx = null;
let primed = false;

// Sur iPhone, le son n'est débloqué que par un vrai toucher (fin du toucher, clic),
// pas par le début du toucher : on débloque à chaque interaction, et on joue un son muet
// la première fois, ce qui active la sortie audio de la page.
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
    if (!primed) {
      const src = audioCtx.createBufferSource();
      src.buffer = audioCtx.createBuffer(1, 1, 22050);
      src.connect(audioCtx.destination);
      src.start(0);
      primed = true;
    }
  } catch {}
}

function schedule(list) {
  const t0 = audioCtx.currentTime + 0.02;
  for (const [d, f, len] of list) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + d);
    g.gain.exponentialRampToValueAtTime(0.5, t0 + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + len);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + d);
    o.stop(t0 + d + len + 0.02);
  }
}

// Joue une suite de bips : [[délai, fréquence, durée], …]
function tones(list) {
  if (!calc.settings().sound || !audioCtx) return;
  try {
    // Le son a pu être suspendu (écran verrouillé, appel, autre app) : on le relance avant de jouer
    if (audioCtx.state !== 'running') {
      audioCtx.resume().then(() => schedule(list)).catch(() => {});
      return;
    }
    schedule(list);
  } catch {}
}

// Signal visuel en plus du son (et de la vibration, que l'iPhone ne permet pas aux sites)
function flash() {
  document.body.classList.remove('rest-flash');
  void document.body.offsetWidth;
  document.body.classList.add('rest-flash');
  setTimeout(() => document.body.classList.remove('rest-flash'), 1600);
}

function beep() {
  tones([[0, 880, 0.18], [0.22, 880, 0.18], [0.44, 1175, 0.18]]);
}

ctx.sound = {
  tick: () => tones([[0, 660, 0.1]]),
  go: () => tones([[0, 1175, 0.35]]),
  rest: () => tones([[0, 880, 0.15], [0.18, 660, 0.25]]),
  done: () => tones([[0, 880, 0.15], [0.18, 1175, 0.15], [0.36, 1568, 0.35]]),
  test: () => {
    unlockAudio();
    beep();
    flash();
    if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
  },
};

const rest = {
  state: null, // {endsAt, duration}
  tick: null,
  start(seconds) {
    if (!seconds) return;
    this.state = { endsAt: Date.now() + seconds * 1000, duration: seconds };
    localStorage.setItem(REST_KEY, JSON.stringify(this.state));
    this.loop();
  },
  add(sec) {
    if (!this.state) return;
    this.state.endsAt += sec * 1000;
    this.state.duration = Math.max(1, this.state.duration + sec);
    localStorage.setItem(REST_KEY, JSON.stringify(this.state));
    this.draw();
  },
  stop() {
    this.state = null;
    localStorage.removeItem(REST_KEY);
    clearInterval(this.tick);
    this.tick = null;
    this.draw();
  },
  restore() {
    try {
      const s = JSON.parse(localStorage.getItem(REST_KEY) || 'null');
      if (s && s.endsAt > Date.now() - 5000) {
        this.state = s;
        this.loop();
      }
    } catch {}
  },
  loop() {
    clearInterval(this.tick);
    this.tick = setInterval(() => this.draw(), 250);
    this.draw();
  },
  draw() {
    const bar = $('#rest-bar');
    if (!this.state) {
      bar.hidden = true;
      bar.classList.remove('is-over');
      return;
    }
    const left = (this.state.endsAt - Date.now()) / 1000;
    bar.hidden = false;
    if (left <= 0) {
      if (!bar.classList.contains('is-over')) {
        bar.classList.add('is-over');
        beep();
        flash();
        if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]);
        $('.rest-time', bar).textContent = t('Repos terminé');
        setTimeout(() => {
          if (this.state && this.state.endsAt <= Date.now()) this.stop();
        }, 6000);
      }
      return;
    }
    bar.classList.remove('is-over');
    const nx = $('[data-rest-next]', bar);
    const info = ctx.nextSet?.();
    nx.hidden = !info;
    if (info && nx.textContent !== info.text) nx.textContent = info.text;
    $('.rest-time', bar).textContent = calc.fmtClock(left);
    $('.rest-progress', bar).style.transform = `scaleX(${Math.max(0, Math.min(1, left / this.state.duration))})`;
  },
};
ctx.rest = rest;

// ---------- Écran allumé pendant la séance ----------
const wake = {
  lock: null,
  want: false,
  async enable() {
    this.want = true;
    if (!calc.settings().wakeLock || !('wakeLock' in navigator) || this.lock) return;
    try {
      this.lock = await navigator.wakeLock.request('screen');
      this.lock.addEventListener('release', () => { this.lock = null; });
    } catch {}
  },
  disable() {
    this.want = false;
    if (this.lock) this.lock.release().catch(() => {});
    this.lock = null;
  },
};
ctx.wake = wake;

// ---------- Thème ----------
function applyTheme() {
  const { theme, accent } = calc.settings();
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = theme;
  if (!accent || accent === 'blue') document.documentElement.removeAttribute('data-accent');
  else document.documentElement.dataset.accent = accent;
}

// ---------- Service worker (hors ligne + mises à jour) ----------
// Une app installée reste ouverte en arrière-plan pendant des jours : le navigateur ne
// revérifie la version qu'au chargement d'une page. On vérifie donc nous-mêmes à chaque
// retour au premier plan, puis on applique la mise à jour tout seul si aucune séance
// n'est en cours ; sinon, on propose de mettre à jour.
const UPDATED_KEY = 'fonte-updated';

function canUpdateSilently() {
  if (store.all('workouts').some((w) => !w.ended_at)) return false;
  if (document.querySelector('.sheet-wrap')) return false;
  const a = document.activeElement;
  return !(a && a.matches('input, textarea, select'));
}

let swReg = null;
let applyUpdate = null;
const HARD_KEY = 'fonte-hard-refresh';

// Lit la version publiée sur le serveur en contournant tous les caches.
async function publishedSw() {
  const res = await fetch(`./sw.js?v=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const version = (text.match(/VERSION = 'fonte-v([^']+)'/) || [])[1] || null;
  return { text, version };
}

// Solution de secours si le navigateur ne voit pas la nouvelle version (iPhone) :
// on retélécharge chaque fichier de l'app sans cache, on vide le cache hors ligne,
// puis on recharge. Limité à une fois toutes les 5 minutes pour éviter toute boucle.
async function hardRefresh(swText) {
  try {
    const last = Number(localStorage.getItem(HARD_KEY) || 0);
    if (Date.now() - last < 5 * 60 * 1000) return false;
    localStorage.setItem(HARD_KEY, String(Date.now()));
    sessionStorage.setItem(UPDATED_KEY, '1');
  } catch {}
  const list = (swText.match(/const ASSETS = \[([\s\S]*?)\];/) || [])[1] || '';
  const assets = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  await Promise.all(assets.map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
  // Seulement le service worker et les caches de Fonte : d'autres apps peuvent partager le même site
  const scope = new URL('./', location.href).href;
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(regs.filter((r) => r.scope === scope).map((r) => r.unregister()));
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith('fonte-')).map((k) => caches.delete(k)));
  location.reload();
  return true;
}

let checking = false;
async function checkPublished({ force = false } = {}) {
  if (checking || !swReg || !navigator.onLine) return 'skip';
  checking = true;
  try {
    const pub = await publishedSw();
    if (!pub.version || pub.version === APP_VERSION) return 'uptodate';
    // Une version plus récente est en ligne : on demande au navigateur de l'installer
    if (!swReg.waiting) {
      await swReg.update().catch(() => {});
      const w = swReg.installing;
      if (w) {
        await new Promise((res) => {
          const t = setTimeout(res, 15000);
          w.addEventListener('statechange', () => {
            if (w.state === 'installed' || w.state === 'redundant') {
              clearTimeout(t);
              res();
            }
          });
        });
      }
    }
    if (swReg.waiting) {
      if (force || canUpdateSilently()) {
        applyUpdate(swReg.waiting);
        return 'applying';
      }
      return 'waiting';
    }
    // Le navigateur n'a pas vu la nouvelle version : secours
    if (force || canUpdateSilently()) {
      if (await hardRefresh(pub.text)) return 'applying';
    }
    return 'waiting';
  } catch {
    return 'error';
  } finally {
    checking = false;
  }
}

// Vérification déclenchée à la main depuis l'écran Plus.
// Renvoie 'applying' (rechargement imminent), 'uptodate', 'waiting', 'error' ou 'unsupported'.
ctx.checkUpdate = async () => {
  if (!swReg) return 'unsupported';
  if (swReg.waiting) {
    applyUpdate(swReg.waiting);
    return 'applying';
  }
  try { localStorage.removeItem(HARD_KEY); } catch {}
  const r = await checkPublished({ force: true });
  if (r === 'error') throw new Error('réseau');
  return r === 'skip' ? 'uptodate' : r;
};

function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  let updating = false;
  const apply = (worker) => {
    updating = true;
    try { sessionStorage.setItem(UPDATED_KEY, '1'); } catch {}
    worker.postMessage('skipWaiting');
  };
  applyUpdate = (worker) => apply(worker);
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    swReg = reg;
    let asked = false;
    const ask = (worker) => {
      if (canUpdateSilently()) return apply(worker);
      if (asked) return;
      asked = true;
      toast(t('Nouvelle version disponible.'), {
        action: t('Mettre à jour'),
        duration: 0,
        onAction: () => apply(worker),
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w);
      });
    });

    let lastCheck = 0;
    const check = async () => {
      if (reg.waiting && navigator.serviceWorker.controller) return ask(reg.waiting);
      if (Date.now() - lastCheck < 15 * 1000) return;
      lastCheck = Date.now();
      const r = await checkPublished();
      if (r === 'waiting') {
        if (reg.waiting) ask(reg.waiting);
        else if (!asked) {
          asked = true;
          toast(t('Nouvelle version disponible.'), {
            action: t('Mettre à jour'),
            duration: 0,
            onAction: () => ctx.checkUpdate(),
          });
        }
      }
    };
    setTimeout(check, 3000);
    window.addEventListener('pageshow', (e) => e.persisted && check());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    setInterval(() => document.visibilityState === 'visible' && check(), 10 * 60 * 1000);
  }).catch((e) => console.warn('SW', e));

  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded || !updating) return;
    reloaded = true;
    location.reload();
  });
}

function announceUpdate() {
  try {
    if (sessionStorage.getItem(UPDATED_KEY)) {
      sessionStorage.removeItem(UPDATED_KEY);
      toast(t('Fonte mise à jour (version {v}).', { v: APP_VERSION }), {
        duration: 6000,
        action: t('Nouveautés'),
        onAction: () => ctx.go('/nouveautes'),
      });
    }
  } catch {}
}

// ---------- Démarrage ----------
function shell() {
  const nav = NAV.map(([id, label]) => `<a href="#/${id}" data-nav="${id}">${icon(id)}<span>${t(label)}</span></a>`).join('');
  document.body.innerHTML = `
    <a class="skip" href="#main">${t('Aller au contenu')}</a>
    <div class="app">
      <nav class="nav" aria-label="${t('Navigation principale')}">
        <div class="brand" aria-hidden="true"><span class="brand-mark"></span>Fonte</div>
        ${nav}
      </nav>
      <main id="main" tabindex="-1"></main>
    </div>
    <div id="rest-bar" class="rest-bar" hidden>
      <div class="rest-progress"></div>
      <div class="rest-main">
        <div class="rest-row"><span class="rest-label">${t('Repos')}</span><span class="rest-time" aria-live="off">0:00</span></div>
        <button class="rest-next" data-rest-next hidden></button>
      </div>
      <button class="rest-btn" data-rest="-15" aria-label="${t('Retirer 15 secondes')}">−15</button>
      <button class="rest-btn" data-rest="15" aria-label="${t('Ajouter 15 secondes')}">+15</button>
      <button class="rest-btn rest-skip" data-rest="stop">${t('Passer')}</button>
    </div>`;
  $('#rest-bar').addEventListener('click', (e) => {
    if (e.target.closest('[data-rest-next]')) {
      const n = ctx.nextSet?.();
      ctx.go('/seance');
      if (n) setTimeout(() => document.querySelector(`[data-set="${n.uid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
      return;
    }
    const b = e.target.closest('[data-rest]');
    if (!b) return;
    if (b.dataset.rest === 'stop') rest.stop();
    else rest.add(Number(b.dataset.rest));
  });
}

// Changement de langue : on reconstruit toute l'interface
ctx.applyLang = () => {
  resetLang();
  const keepRest = rest.state;
  shell();
  if (keepRest) rest.loop();
  render();
};

async function start() {
  // Protection contre l'affichage de l'app dans un cadre d'un autre site (clics piégés)
  if (window.top !== window.self) {
    document.body.textContent = 'Fonte ne peut pas s’afficher dans un cadre. / Fonte can’t be displayed in a frame.';
    return;
  }
  resetLang();
  applyTheme();
  shell();
  try {
    await store.load();
  } catch (e) {
    $('#main').innerHTML = `<div class="view"><p class="empty">${esc(t('Le stockage local est indisponible ({msg}). Vérifie que la navigation privée est désactivée.', { msg: e.message }))}</p></div>`;
    return;
  }
  window.addEventListener('hashchange', render);
  for (const ev of ['pointerup', 'touchend', 'click', 'keydown']) window.addEventListener(ev, unlockAudio, { capture: true, passive: true });
  store.onChange((d) => {
    if (d.remote && d.table === 'settings') {
      // Réglages modifiés sur un autre appareil : on les applique ici
      const lang0 = calc.settings().lang;
      if (calc.applyRemoteSettings()) {
        applyTheme();
        if (calc.settings().lang !== lang0) ctx.applyLang();
        else renderWhenIdle();
      }
      return;
    }
    if (d.silent) return;
    if (d.remote || d.wipe) renderWhenIdle();
  });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    ctx.installPrompt = e;
    if (location.hash.startsWith('#/installer')) render();
  });
  window.addEventListener('appinstalled', () => { ctx.installPrompt = null; });
  sync.onStatus(updateSyncPills);
  store.onChange(() => updateSyncPills());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (audioCtx && audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
      rest.draw();
      if (wake.want) wake.enable();
    }
  });
  let lastW = window.innerWidth;
  window.addEventListener('resize', () => {
    if (Math.abs(window.innerWidth - lastW) < 40) return;
    lastW = window.innerWidth;
    if (document.querySelector('.chart-wrap, .chart-empty')) renderWhenIdle();
  });
  rest.restore();
  render();
  registerSW();
  announceUpdate();
  sync.init().catch((e) => console.error(e));
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

start();
