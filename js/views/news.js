// Plus > Nouveautés : ce qui a changé version après version.
import { esc } from '../ui.js';
import { t, lang } from '../i18n.js';
import { NEWS, markNewsSeen } from '../data/news.js';
import * as calc from '../calc.js';

export function renderNews(view, ctx) {
  markNewsSeen();
  view.innerHTML = `
    ${ctx.pageHead(t('Nouveautés'), { back: '/plus' })}
    ${NEWS.map((n) => `<section class="block news-block">
      <h2 class="block-title">Fonte ${esc(n.v)} <small class="news-date">${esc(calc.fmtDate(new Date(n.date)))}</small></h2>
      <ul class="news-list">${(lang() === 'en' ? n.en : n.fr).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    </section>`).join('')}`;
}
