const adminSite = document.body.hasAttribute('data-admin-site') || location.hostname==='admin.svtp.duckdns.org';
document.body.toggleAttribute('data-admin-site',adminSite);
const coachApp = document.body.dataset.app==='coach';
const accountWorkspace = document.body.dataset.workspace==='account';
if (accountWorkspace && !coachApp) {
  const authResult = new URLSearchParams(location.search).get('auth');
  if (authResult) {
    try {
      const flow = sessionStorage.getItem('svoy-athlete-auth-flow');
      sessionStorage.removeItem('svoy-athlete-auth-flow');
      if (flow && ['signed_in','welcome'].includes(authResult)) {
        location.replace('/auth/finish?state=' + encodeURIComponent(flow));
      }
    } catch {}
  }
}
const workspaceUrl = '/account';
if (accountWorkspace && new URLSearchParams(location.search).has('settings')) {
  const query = new URLSearchParams(location.search);
  query.delete('settings');
  const search = query.toString();
  history.replaceState(null, '', location.pathname + (search ? `?${search}` : '') + location.hash);
}
const accountHref = route => (accountWorkspace?'':workspaceUrl)+'#'+route;
const view = document.querySelector('#view');
const nav = document.querySelector('#nav');
const themePreference = matchMedia('(prefers-color-scheme: dark)');
const themeControl = document.querySelector('#landing-theme');
let chosenTheme, chosenTextSize, limitMotion=false, enterToSend=true;
try {
  chosenTheme = localStorage.getItem('svoy-landing-theme');
  chosenTextSize = localStorage.getItem('svoy-text-size');
  limitMotion = localStorage.getItem('svoy-limit-motion')==='true';
  enterToSend = localStorage.getItem('svoy-enter-to-send')!=='false';
} catch {}
document.documentElement.toggleAttribute('data-limit-motion',limitMotion);
document.documentElement.dataset.workspaceText = chosenTextSize || 'normal';
function updateLandingTheme() {
  const dark = chosenTheme==='light'||chosenTheme==='dark' ? chosenTheme === 'dark' : themePreference.matches;
  document.documentElement.dataset.landingTheme = dark ? 'dark' : 'light';
  if (themeControl) {
    themeControl.setAttribute('aria-pressed', String(dark));
    themeControl.textContent = dark ? '☀' : '☾';
  }
}
function setTheme(theme) {
  chosenTheme=theme;
  try { localStorage.setItem('svoy-landing-theme',theme); } catch {}
  if (document.startViewTransition && !limitMotion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.startViewTransition(updateLandingTheme);
  } else {
    updateLandingTheme();
  }
}
themeControl?.addEventListener('click', () => {
  setTheme(document.documentElement.dataset.landingTheme === 'dark' ? 'light' : 'dark');
});
themePreference.addEventListener('change', updateLandingTheme);
updateLandingTheme();

const notice = document.querySelector('#notice');
let metroStations = [];
const statuses = {pending:'На согласовании',confirmed:'Подтверждена',declined:'Отклонена',cancelled:'Отменена',expired:'Истекла'};
const money = n => new Intl.NumberFormat('ru-RU').format(n)+' ₽';
const formatKm = new Intl.NumberFormat('ru-RU',{style:'unit',unit:'kilometer',maximumFractionDigits:1});
const date = value => new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Moscow'}).format(new Date(value));
const esc = value => String(value).replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
let state, requestNumber = 0;
const filter = {progress:0,customSport:false,station:'', center:null, radius:3, sport:'', direction:'visit', located:false, confirmed:false, pendingSignIn:false};
const areaKey = 'svoy-temp-search-area';
function restoreArea() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(areaKey));
    if (saved?.located) { sessionStorage.removeItem(areaKey); return; }
    if (!saved || (!saved.sport && !saved.customSport) || ![1,2,3].includes(saved.progress)) return;
    if (saved.progress===1 || (Array.isArray(saved.center) && saved.center.length===2 && saved.center.every(Number.isFinite)
      && Number.isFinite(saved.radius) && saved.radius>=1 && saved.radius<=25)) {
      Object.assign(filter,saved);
      if (filter.station && filter.center) {
        const samePoint = ([lat,lng]) => lat===filter.center[0] && lng===filter.center[1];
        const sameStation = ([,lat,lng,,,previous]) => samePoint([lat,lng]) || !!previous && samePoint(previous);
        const savedIndex = Number(filter.station);
        const index = metroStations[savedIndex] && sameStation(metroStations[savedIndex])
          ? savedIndex : metroStations.findIndex(sameStation);
        filter.station=index<0?'':String(index);
        if (index>=0) filter.center=metroStations[index].slice(1,3);
      }
      if (!filter.station && filter.center) resetSearch(filter.sport,filter.customSport);
    }
  } catch { /* The search still works without browser storage. */ }
}
function rememberArea() {
  try { sessionStorage.setItem(areaKey,JSON.stringify(filter)); } catch {}
}
function resetSearch(sport='',customSport=false) {
  Object.assign(filter,{progress:sport||customSport?1:0,customSport,sport,station:'',center:null,radius:3,direction:'visit',located:false,confirmed:false,pendingSignIn:false});
  rememberArea();
}
function permittedSearchStep(step) {
  if (step==='custom') return filter.customSport && filter.progress ? 'custom' : '';
  if (!filter.progress) return '';
  if (!filter.sport) return filter.customSport?'custom':'';
  if (step==='area') return 'area';
  if (step==='radius' || step==='results') {
    if (!filter.center || filter.progress<2) return 'area';
    return step==='results' && filter.progress<3 ? 'radius' : step;
  }
  return '';
}
const page = () => location.hash.slice(1).split('/');
async function api(path, payload) {
  const response = await fetch('/api/'+path, payload === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
  });
  const result = await response.json().catch(()=>null);
  if (!response.ok) throw Object.assign(new Error(result?.error || 'Сервис временно недоступен. Попробуйте ещё раз.'),{status:response.status});
  return result;
}
async function refresh() {
  const request = ++requestNumber;
  const updated = await api('state');
  if (request !== requestNumber) return;
  state = updated;
  if (chatListCache?.userId!==state.user?.id) chatListCache=undefined;
  if (accountWorkspace && !adminSite && state.user) {
    if (!chatListCache?.items) void loadChatList().catch(()=>{});
    void loadSignInAccount().catch(()=>{});
  }
}
const searchText = value => value.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
function sportChoices() {
  const values = new Map([...(state.sportTypes||[]),...state.coaches.map(coach=>coach.sport)].map(sport=>[searchText(sport),sport]));
  return [...values.values()].sort((a,b)=>a.localeCompare(b,'ru'));
}
function sportOptions(mode,query,selected) {
  const terms=searchText(query).split(/\s+/);
  const sports=sportChoices().filter(sport=>(mode!=='search'||sport!=='Другое') && terms.every(term=>searchText(sport).includes(term)));
  const buttons=sports.map(sport=>`<button type="button" data-sport-choice="${esc(sport)}" aria-pressed="${searchText(selected)===searchText(sport)}">${esc(sport)}</button>`).join('');
  const empty='<p class="muted">'+(mode==='coach'?'Совпадений нет. Можно оставить свой вариант.':'Совпадений нет.')+'</p>';
  return (buttons||empty)+(mode==='search'?`<button class="other-sport-choice" type="button" data-sport-choice="Другое" aria-pressed="${selected==='Другое'}">Другое</button>`:'');
}

function sportPicker(mode,selected='') {
  const coach=mode==='coach';
  const id=coach?'coach-sport':'search-sport-query';
  return `<div class="sport-picker" data-sport-picker="${mode}">
    <label for="${id}">${coach?'Вид спорта':'Поиск по виду спорта'}</label>
    <input id="${id}" data-sport-query type="search" placeholder="Например, плавание" autocomplete="off"
      ${coach?`name="sport" maxlength="40" required value="${esc(selected)}"`:'maxlength="80"'}>
    <div class="sport-options" role="group" aria-label="Варианты спорта">${sportOptions(mode,'',selected)}</div>
  </div>`;
}

const metroFor = coach => coach.place==='Парк Горького' ? 'Парк культуры' : coach.place;
function trainerCard(coach, source='') {
    const photo = coach.hasPhoto ? '/photo/'+encodeURIComponent(coach.id) : coach.samplePhoto;
    return `<article class="trainer-card">${photo?`<img src="${photo}" alt="" loading="lazy">`:''}
      <div class="trainer-card-body"><div class="row"><span class="tag">${esc(coach.sport)}</span><strong>${money(coach.price)}</strong></div>
      <h3><a class="trainer-card-link" href="#trainer/${encodeURIComponent(coach.id)}${source?'/'+source:''}">${esc(coach.name)}</a></h3><p class="muted">${esc(coach.place)} · 60 мин${Number.isFinite(coach.km)?' · '+formatKm.format(coach.km):''}${coach.samplePhoto?' · Пример анкеты':''}</p><p class="trainer-summary">${coach.experience ? esc(coach.experience) : 'Откройте анкету, чтобы посмотреть условия занятий.'}</p></div></article>`;
}
function catalogPage() {
  return `<a class="button page-back" href="${state.user?'#home':'/'}">${backIcon} На главную</a><div class="row catalog-heading"><h1>Все тренеры</h1><a class="button" href="#search">Найти тренера рядом</a></div>
    <div class="catalog-toolbar svoy-catalog-controls">
      <label>Спорт<select id="catalog-sport"><option value="">Все виды</option>${[...new Set(state.coaches.filter(coach=>!coach.samplePhoto && coach.sport).map(coach=>coach.sport))]
        .sort((a,b)=>a.localeCompare(b,'ru')).map(sport=>`<option>${esc(sport)}</option>`).join('')}</select></label>
      <label>Станция метро<input id="catalog-metro" type="search" placeholder="Например, Динамо"></label>
      <label>Порядок<select id="catalog-order"><option value="">По умолчанию</option><option value="price">Сначала дешевле</option><option value="experience">По стажу</option></select></label>
      <p id="catalog-count" class="muted" role="status"></p>
    </div>
    <div id="catalog-results" class="grid catalog-grid"></div>`;
}
function updateCatalog() {
  const sport=document.querySelector('#catalog-sport').value;
  const metro=searchText(document.querySelector('#catalog-metro').value.trim());
  const order=document.querySelector('#catalog-order').value;
  const matches=state.coaches.filter(coach=>!coach.samplePhoto && (!sport||coach.sport===sport)
    && (!metro||searchText(metroFor(coach)||'').includes(metro)));
  if (order==='price') matches.sort((a,b)=>Number(a.price)-Number(b.price));
  if (order==='experience') matches.sort((a,b)=>(Number(b.years)||0)-(Number(a.years)||0));
  document.querySelector('#catalog-count').textContent='Найдено: '+matches.length;
  document.querySelector('#catalog-results').innerHTML=matches.map(coach=>trainerCard(coach,'catalog')).join('')
    || '<p>'+(sport||metro?'Попробуйте выбрать другой спорт или станцию метро.':'Опубликованных анкет тренеров пока нет.')+'</p>';
}

function landing() {
  const athlete=state.user?.role==='athlete';
  const searchURL=athlete?'/account#search':'#search';
  return `<div class="svoy-public-main"><div class="landing-page">
<section class="hero" aria-labelledby="main-title">
<div class="hero-content">
<p class="hero-location"><span aria-hidden="true">●</span> Тренировки в Москве</p>
<h1 id="main-title">Найди тренера <span>рядом с метро</span></h1>
<p class="hero-description">Выбери спорт и станцию метро. Сравни тренеров рядом и договорись о занятии в чате.</p>
<div class="actions hero-actions"><a class="btn primary" href="${searchURL}">Найти тренера <span aria-hidden="true">↗</span></a><a class="btn subtle" href="/coach-landing.html">Тренерам</a></div>
</div>
<figure class="hero-media"><img src="/svoy-landing-training.webp" width="1448" height="1086" alt="Тренер помогает спортсменке выполнять приседание с мячом" fetchpriority="high"></figure>
</section>
<nav class="athlete-section-nav" aria-label="На этой странице">
<a href="#sports">Виды спорта</a><a href="#checklist">Как выбрать</a><a href="#how">Как это работает</a><a href="#faq">Частые вопросы</a>
</nav>
<section class="section" id="sports" aria-labelledby="sports-title">
<div class="section-top"><div><h2 id="sports-title">Выбери свой спорт</h2><p>Нажми на фотографию, чтобы открыть подборку.</p></div><a class="btn soft" href="${searchURL}">Все виды спорта</a></div>
${sportGallery(athlete?'/account#search/sport/':'#search/sport/')}
</section>
<section class="section svoy-checklist" id="checklist" aria-labelledby="checklist-title">
<div class="section-top"><h2 id="checklist-title">Что смотреть в анкете тренера</h2><a class="btn soft" href="/account#catalog">Открыть каталог</a></div>
<ul class="svoy-checklist-grid">
<li><h3>Опыт и специализация</h3><p>Проверь, работает ли тренер с новичками или готовит к соревнованиям. Скажи, какой результат тебе нужен.</p></li>
<li><h3>Метро и место встречи</h3><p>Посмотри ближайшую станцию. В чате уточни адрес и договорись, где встретиться перед занятием.</p></li>
<li><h3>Цена и условия</h3><p>Сравни стоимость занятия. Заранее спроси про оплату зала, инвентарь и перенос тренировки.</p></li>
</ul></section>
<section class="section how" id="how">
<div class="section-top"><h2>Как это работает</h2></div>
<ol class="how-steps">
<li><h3>Найди рядом</h3><p>Выбери вид спорта и метро. Укажи, как далеко готов ехать.</p></li>
<li><h3>Сравни анкеты</h3><p>Посмотри специализацию, район и стоимость занятия.</p></li>
<li><h3>Договорись в чате</h3><p>Обсуди цель, время и место встречи с тренером.</p></li>
</ol>
</section>
<section class="section coach-callout" aria-labelledby="coach-title">
<div><h2 id="coach-title">Тренируешь в Москве?</h2><p>Заполни анкету, укажи спорт и станцию метро. После проверки она появится в поиске.</p></div>
<a class="btn soft" href="/coach-landing.html">Сайт для тренеров</a>
</section>
${state.androidAvailable !== false ? `<section class="section download-section" id="android">
<div><h2>Свой темп на Android</h2><p>Ищи тренера, договаривайся о занятиях и смотри расписание в одном приложении.</p><small>APK · Android 8.0 и новее</small></div>
<a class="btn primary" href="/download/app.apk" download>Скачать APK</a>
</section>` : ''}

<section class="section faq" id="faq" aria-labelledby="faq-title"><h2 id="faq-title">Частые вопросы</h2>
<details><summary>Как считается радиус?</summary><p>По расстоянию по прямой от выбранной станции до станции тренера. Время в пути зависит от маршрута.</p></details>
<details><summary>Можно искать тренера без аккаунта?</summary><p>Да, поиск и просмотр анкет доступны без входа. Для переписки понадобится аккаунт.</p></details>
<details><summary>Тренеру нужно отдельное приложение?</summary><p>Нет. При входе в «Свой темп» выбери роль тренера или спортсмена.</p></details>
</section><footer class="footer"><div class="footer-inner"><a class="footer-brand" href="/">Свой темп</a><nav aria-label="Ссылки внизу страницы"><a href="${searchURL}">Поиск тренера</a><a href="/coach-landing.html">Тренерам</a>${state.androidAvailable !== false ? `<a href="#android">Android</a>` : ''}</nav></div></footer></div></div>`;
}
function sportGallery(base) {
  return `<div class="sport-gallery" id="sport-gallery">${['Бокс','Плавание','Каратэ','Борьба','Фитнес','Теннис'].map((sport,i)=>
    `<a class="sport-tile" href="${base}${encodeURIComponent(sport)}" data-sport="${sport}"><span class="sport-image" style="--tile-x:${i%2*100}%;--tile-y:${Math.floor(i/2)*50}%"></span><strong>${sport}</strong></a>`).join('')}</div>`;
}
const backIcon='<svg class="back-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let screenTransition;
function animateScreen(element) {
  screenTransition?.cancel();
  if (limitMotion || reducedMotion.matches) return;
  screenTransition=element.animate([
    {opacity:.72,transform:'translateY(7px)'},
    {opacity:1,transform:'translateY(0)'},
  ],{duration:290,easing:'cubic-bezier(.2,0,0,1)'});
}
function coachCertificateLinks(coach,limit=3) {
  const count=coach?.certificatePhotoCount??(coach?.hasCertificate?1:0);
  return Array.from({length:Math.min(count,limit)},(_,index)=>{
    const href=`/certificate/${encodeURIComponent(coach.id)}/${index}`;
    return `<a class="certificate-link" href="${href}" target="_blank" rel="noopener"><img src="${href}" alt="Документ ${index+1}" loading="lazy"><span>Открыть документ ${index+1} ↗</span></a>`;
  }).join('');
}
function coachResumeDetails(coach) {
  return `<div class="trainer-facts"><span>м. ${esc(coach.place)}</span><strong>${money(coach.price)} <small>за 60 мин</small></strong></div>
    <dl>
    ${coach.specialty?`<dt>Специализация</dt><dd>${esc(coach.specialty)}</dd>`:''}
    ${coach.skills?`<dt>Что тренер умеет</dt><dd>${esc(coach.skills)}</dd>`:''}
    ${coach.experience?`<dt>Опыт</dt><dd>${esc(coach.experience)}</dd>`:''}
    ${Number.isInteger(coach.years)?`<dt>Стаж, лет</dt><dd>${coach.years}</dd>`:''}
    ${coach.workHistory?`<dt>Места работы и обучение</dt><dd>${esc(coach.workHistory)}</dd>`:''}
    ${coach.certificates||coach.hasCertificate?`<dt>Грамоты и сертификаты</dt><dd>${esc(coach.certificates||'')}
      ${coach.hasCertificate?`<div class="trainer-certificates">${coachCertificateLinks(coach)}</div>`:''}</dd>`:''}
    </dl>`;
}
function trainerPage(id, from, sourceId, sourceTab) {
  const coach = coachApp && state.ownCoach?.id===id ? state.ownCoach : state.coaches.find(item=>item.id===id);
  if (!coach) return '<article><h1>Тренер не найден</h1><a class="button" href="#trainers">К списку тренеров</a></article>';
  const ownProfile = coachApp && state.user?.id===id;
  const photo = coach.hasPhoto ? '/photo/'+encodeURIComponent(coach.id) : coach.samplePhoto;
  const destination = state.user?.role==='athlete' ? '#book/'
    : state.account ? '#settings/' : '/auth/start?coach=';
  const back = from==='draft' ? '#new-request/trainers' : from==='request' && sourceId ? '#request/'+encodeURIComponent(sourceId)+(sourceTab==='trainers'?'/trainers':'/offers') : from==='catalog' ? '#catalog' : from==='landing' ? '#search' : from==='search' ? '#search/results' : state.user?.role==='athlete' ? '#search' : state.account ? '#cabinet' : '#trainers';
  return `${ownProfile?`<div class="coach-profile-heading"><div><h2>Моя анкета</h2><p class="muted">Так её видят спортсмены.</p></div><a class="button primary" href="#edit-profile">Редактировать</a></div>`:`<a class="button page-back" href="${back}">${backIcon} Назад</a>`}<article class="trainer-profile">
    ${photo?`<img class="trainer-portrait" src="${photo}" alt="Фото профиля">`:''}
    <div><span class="tag">${esc(coach.sport)}</span><h1>${esc(coach.name)}</h1>
    ${coach.samplePhoto?'<p class="muted">Пример анкеты</p>':`<p class="muted">${presenceLabel(coach.lastSeen)}</p>`}
    ${coachResumeDetails(coach)}
    ${ownProfile||state.account?.ownCoachId===coach.id?'':`<div class="location-tools trainer-actions"><a class="button primary" href="${destination}${encodeURIComponent(coach.id)}">Записаться</a>
      ${coach.samplePhoto?'':`<a class="button" href="${state.user?.role==='athlete'?accountHref('chat/'):'/auth/start?chat=1&amp;coach='}${encodeURIComponent(coach.id)}">Написать</a>`}</div>`}
    ${!state.account&&!state.user?'<p class="muted">После входа или регистрации вы вернётесь к записи.</p>':''}</div></article>`;
}
/* Lucide scan-face and images icons. https://lucide.dev/license
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
*/
function athleteAvatar(hasPhoto) {
  return `<div class="athlete-avatar-edit">
    ${hasPhoto?'<img src="/api/athlete/photo" alt="Фото профиля">':athleteAvatarFallback()}
    <button type="button" class="athlete-avatar-plus" data-avatar-options aria-expanded="false" aria-controls="avatar-source-actions" aria-label="Изменить фото">+</button>
  </div>
  <div class="avatar-source-actions" id="avatar-source-actions" hidden>
    <button type="button" data-avatar-gallery><span class="avatar-source-circle"><svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16" /> <path d="M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2" /> <circle cx="13" cy="7" r="1" fill="currentColor" /> <rect x="8" y="2" width="14" height="14" rx="2" /> </svg></span><span>Добавить из галереи</span></button>
    <button type="button" data-avatar-camera><span class="avatar-source-circle"><svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="M3 7V5a2 2 0 0 1 2-2h2" /> <path d="M17 3h2a2 2 0 0 1 2 2v2" /> <path d="M21 17v2a2 2 0 0 1-2 2h-2" /> <path d="M7 21H5a2 2 0 0 1-2-2v-2" /> <path d="M8 14s1.5 2 4 2 4-2 4-2" /> <path d="M9 9h.01" /> <path d="M15 9h.01" /> </svg></span><span>Сделать фото</span></button>
  </div>
  <input id="athlete-photo" type="file" accept="image/jpeg,image/png,image/webp" hidden>
  ${hasPhoto?'<button type="button" class="athlete-avatar-remove" data-remove-athlete-photo>Удалить фото</button>':''}`;
}
function profileActions() {
  return `<section class="profile-account-actions"><h2>Управление аккаунтом</h2>
    <div class="profile-session-actions"><button type="button" data-logout>Выйти из аккаунта</button></div>
    <div class="profile-danger-actions"><a class="button" href="${accountHref('chat/support/delete-account')}">Запросить удаление аккаунта</a></div>
    <p class="muted">Запрос на удаление откроет чат с поддержкой.</p></section>`;
}

function athleteProfile() {
  const {name,firstName,lastName,patronymic,hasAthletePhoto,preferredMetro,preferredMetroLine}=state.user;
  const [given='',...family]=name.trim().split(/\s+/);
  return `<article class="profile-sheet athlete-profile-sheet"><h1>Профиль спортсмена</h1>
   <div class="athlete-avatar-tools">${athleteAvatar(hasAthletePhoto)}</div>
   <p class="muted" data-athlete-photo-status role="status"></p>
   <dialog class="avatar-camera-dialog" aria-label="Фото профиля"><h2>Фото профиля</h2><div class="camera-view"><video autoplay muted playsinline></video><span class="camera-guide" aria-hidden="true"></span></div>
   <p data-camera-status role="status"></p><div class="camera-controls">
   <button type="button" data-camera-cancel>Отмена</button><button type="button" class="primary camera-shutter" aria-label="Сделать фото" data-camera-capture data-athlete-capture disabled></button></div></dialog>
   <form data-form="athlete"><div class="athlete-names">
   <label>Фамилия<input name="lastName" autocomplete="family-name" maxlength="60" required value="${esc(lastName || family.join(' '))}"></label>
   <label>Имя<input name="firstName" autocomplete="given-name" maxlength="60" required value="${esc(firstName || given)}"></label>
   <label>Отчество<input name="patronymic" autocomplete="additional-name" maxlength="60" value="${esc(patronymic || '')}"></label></div>
   <button type="button" class="athlete-metro" data-open-athlete-metro aria-haspopup="dialog">Удобное метро <span data-athlete-metro-label>${esc([preferredMetro,preferredMetroLine].filter(Boolean).join(' · ')||'Не выбрано')}</span></button>
   <dialog class="athlete-metro-dialog" aria-labelledby="athlete-metro-title">
     <h2 id="athlete-metro-title" tabindex="-1" autofocus>Удобное метро</h2>
     <label for="athlete-metro-query">Поиск станции метро</label>
     <input id="athlete-metro-query" type="search" autocomplete="off" placeholder="Например, Косино">
     <input type="hidden" name="preferredMetro" value="${esc(preferredMetro||'')}"><input type="hidden" name="preferredMetroLine" value="${esc(preferredMetroLine||'')}">
     <div class="metro-options" data-athlete-metro-options></div>
     <div class="metro-picker-actions"><button type="button" data-cancel-athlete-metro>Отменить</button><button type="button" class="primary" data-confirm-athlete-metro>Выбрать</button></div>
   </dialog>
   <div class="profile-save-row"><button type="submit" class="primary">Сохранить профиль</button></div></form><section class="account-methods" data-profile-sign-in aria-busy="true"><h2>Способы входа</h2><p class="muted" role="status">Загружаем способы входа…</p></section>${profileActions()}</article>`;
}
async function saveAthleteAvatar(control, file, portrait) {
  const sheet=control.closest('.athlete-profile-sheet');
  const status=sheet.querySelector('[data-athlete-photo-status]');
  const tools=sheet.querySelector('.athlete-avatar-tools');
  if (tools.hasAttribute('inert')) return;
  tools.inert=true;
  status.textContent='Сохраняем фото…';
  try {
    await api('athlete/photo',{photo:portrait||(file?await encodePhoto(file):'')});
    state.user.hasAthletePhoto=!!(file||portrait);
    tools.innerHTML=athleteAvatar(state.user.hasAthletePhoto);
    tools.querySelector('[data-avatar-options]').focus({preventScroll:true});
    status.textContent=state.user.hasAthletePhoto?'Фото обновлено.':'Фото удалено.';
  } catch(error) {
    status.textContent=error.message;
    if (file) control.value='';
  } finally { tools.inert=false; }
}
function chooseRole(coachId) {
  const role=coachApp?'coach':'athlete';
  const has = state.account.roles.includes(role);
  const trainer = state.coaches.find(item=>item.id===coachId);
  return `<section class="hero"><h1>${coachApp?'Кабинет тренера':'Профиль спортсмена'}</h1>
    <p>${coachApp?'Оформите анкету и откликайтесь на заявки.':trainer?`Продолжите запись к тренеру ${esc(trainer.name)}.`:'Настройте профиль, чтобы отправлять заявки и записываться.'}</p>
    <button class="primary" data-choose-role="${role}">${has?'Открыть кабинет':coachApp?'Заполнить анкету':'Создать профиль'}</button></section>`;
}
function coachHome() {
  return `<div class="coach-landing">
    <section class="coach-landing-hero" aria-labelledby="coach-landing-title">
      <div class="coach-landing-copy">
        <h1 id="coach-landing-title">Ваши тренировки.<br><em>Ваши условия.</em></h1>
        <p>Спортсмены находят вас по виду спорта и метро. Вы согласовываете время и стоимость занятия в кабинете.</p>
        <div class="coach-landing-actions">
          <a href="/auth/start?mode=register" class="button primary">Создать анкету</a>
          <a href="/auth/start" class="button">Войти в кабинет</a>
        </div>
      </div>
      <img src="/coach-landing-strength.webp" alt="Тренер помогает спортсменке выполнить жим ногами" fetchpriority="high">
    </section>
    <section class="coach-landing-process" aria-labelledby="coach-landing-steps">
      <h2 id="coach-landing-steps">Как начать</h2>
      <ol class="coach-landing-steps">
        <li><h3>Заполните анкету</h3><p>Добавьте фото, специализацию, стоимость занятия и станцию метро.</p></li>
        <li><h3>Отправьте на проверку</h3><p>После одобрения анкета появится в поиске у спортсменов.</p></li>
        <li><h3>Договоритесь о занятии</h3><p>Обсудите детали в чате и подтвердите время тренировки в кабинете.</p></li>
      </ol>
    </section>
    <section class="coach-landing-bottom" aria-labelledby="coach-landing-tools">
      <img src="/coach-landing-session.webp" width="840" height="560" alt="Тренер объясняет технику упражнения на гребном тренажёре" loading="lazy" decoding="async">
      <div>
        <h2 id="coach-landing-tools">Что есть в кабинете</h2>
        <dl class="coach-landing-tools">
          <div><dt>Анкета и видимость в поиске</dt><dd>Обновляйте специализацию, стоимость и место занятий. В кабинете видно, опубликована анкета или ещё на проверке.</dd></div>
          <div><dt>Согласование тренировок</dt><dd>Обсудите детали в чате. Если предложенное время или цена не подходят, отправьте встречное предложение.</dd></div>
          <div><dt>Расписание и статистика</dt><dd>Смотрите ближайшую подтверждённую тренировку, посещения анкеты и историю занятий.</dd></div>
        </dl>
      </div>
    </section>
    <section class="coach-landing-faq" aria-labelledby="coach-landing-faq">
      <h2 id="coach-landing-faq">Частые вопросы</h2>
      <details><summary>Как спортсмены найдут мою анкету?</summary><p>По виду спорта и станции метро. Анкета появится в результатах после одобрения.</p></details>
      <details><summary>Кто указывает цену занятия?</summary><p>Вы указываете стоимость 60 минут в анкете. При согласовании конкретной тренировки можно предложить другую цену.</p></details>
      <details><summary>Можно ли изменить опубликованную анкету?</summary><p>Да. Откройте «Редактировать анкету» в кабинете, внесите изменения и отправьте анкету на проверку.</p></details>
      <details><summary>Можно загрузить грамоты и сертификаты?</summary><p>Да. В анкету можно добавить до трёх фотографий документов.</p></details>
      <details><summary>Можно проводить занятия с выездом?</summary><p>Да. Укажите в анкете радиус, в пределах которого готовы выезжать.</p></details>
      <details><summary>Как войти в кабинет тренера?</summary><p>Войдите через Google или запросите код на подтверждённую почту.</p></details>
      <details><summary>Что делать, если время тренировки не подходит?</summary><p>Откройте тренировку в кабинете и предложите другое время или цену. Спортсмен сможет ответить на предложение.</p></details>
    </section>
    <section class="coach-landing-start" aria-labelledby="coach-start-title">
      <div><h2 id="coach-start-title">Готовы принимать заявки?</h2><p>Добавьте специализацию, фото и условия занятий.</p></div>
      <a class="button primary" href="/auth/start?mode=register">Создать анкету</a>
    </section>
  </div>`;
}
function coachMetroDot(station) {
  const color=/^[0-9a-f]{6}$/i.test(station?.[4]||'')?station[4]:'';
  return color?`<span class="metro-dot" style="--metro-color:#${color}" aria-hidden="true"></span>`:'';
}
function coachMetroOptions(query, mode='coach') {
  const words=searchText(query).match(/[\p{L}\p{N}]+/gu)||[];
  const items=metroStations.map((station,index)=>({station,index}))
    .filter(({station})=>words.every(word=>searchText(metroStationLabel(station)).includes(word)));
  return (mode==='athlete'?items:items.slice(0,20)).map(({station,index})=>`<button type="button" class="metro-option" data-${mode}-station="${index}">
    ${coachMetroDot(station)}<span><strong>${esc(station[0])}</strong><small>${esc(station[3]||'')}</small></span></button>`).join('')||
    '<p class="muted">Станция не найдена. Проверьте название.</p>';
}
function coachMetroPicker(profile) {
  const place=profile?.place||'';
  const line=profile?.stationLine||'';
  const matches=metroStations.filter(station=>station[0]===place && (!line || station[3]===line));
  const colorDot=matches.length===1?coachMetroDot(matches[0]):'';
  return `<div data-coach-metro>
    <label for="coach-metro-query">Где проходят занятия</label>
    <input id="coach-metro-query" type="search" autocomplete="off" placeholder="Например, Вавиловская" value="${esc(line?place+' · '+line:place)}" required aria-describedby="coach-metro-status">
    <input type="hidden" name="place" value="${esc(place)}"><input type="hidden" name="stationLine" value="${esc(line)}">
    <div id="coach-metro-results" class="metro-options" hidden></div>
    <p id="coach-metro-status" class="muted" role="status">${place?colorDot+'Станция выбрана':'Введите название станции или линии и выберите станцию из списка.'}</p>
  </div>`;
}
function coachProfile() {
  const profile=state.ownCoach;
  const [firstName='',...lastNames] = state.user.name.trim().split(/\s+/);
  const required = state.user.needsCoachProfile;
  return `<article class="profile-sheet coach-onboarding"><h1>${required?'Заполните профиль тренера':'Анкета тренера'}</h1>
  <p class="muted">${required?'Заполните обязательные поля, чтобы работать с заявками.':'После сохранения отправим анкету на проверку.'}</p>
  <form data-form="coach" data-step="0" novalidate><div class="coach-progress"><span data-coach-position>Шаг 1 из 7</span><progress aria-label="Заполнение анкеты" max="7" value="1"></progress></div><section class="coach-step" data-coach-step><h2 tabindex="-1">Как вас зовут?</h2>
  <div class="grid"><label>Имя<input name="firstName" autocomplete="given-name" maxlength="60" data-russian-name required value="${esc(profile?.firstName||state.user.firstName||firstName)}"></label>
  <label>Фамилия<input name="lastName" autocomplete="family-name" maxlength="60" data-russian-name required value="${esc(profile?.lastName||state.user.lastName||lastNames.join(' '))}"></label></div>
  <p class="muted coach-field-hint">Укажите имя и фамилию русскими буквами.</p><label>Отчество<input name="patronymic" data-russian-name autocomplete="additional-name" maxlength="60" required placeholder="Если нет, поставьте —" value="${esc(profile ? profile.patronymic || '—' : state.user.patronymic || '')}"></label></section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Добавьте фото</h2><div class="coach-photo-card" data-existing-photo="${!!profile?.hasPhoto}">
  <button type="button" class="avatar coach-camera-button" data-open-camera aria-label="Открыть камеру">
    <img id="photo-preview" ${profile?.hasPhoto?`src="/photo/${profile.id}"`:'hidden'} alt=""><span id="photo-placeholder" ${profile?.hasPhoto?'hidden':''} aria-hidden="true"><span class="portrait-smile"></span></span>
  </button>
  <div><p data-photo-status role="status">${profile?.hasPhoto?'Фото добавлено':'Нажмите на портрет, чтобы открыть камеру'}</p>
  <div class="coach-photo-actions"><button type="button" data-open-camera>Открыть камеру</button><button type="button" data-pick-photo>Загрузить из файлов</button></div>
  <input id="coach-photo" type="file" accept="image/jpeg,image/png,image/webp" hidden aria-hidden="true">
  <p class="muted">JPG, PNG или WebP до 10 МБ.</p></div>
  </div>
  <dialog class="coach-camera-dialog" aria-labelledby="camera-title">
    <h2 id="camera-title">Фото для анкеты</h2><p class="muted">Поместите лицо целиком в круг.</p>
    <div class="camera-view"><video autoplay muted playsinline></video><span class="camera-guide" aria-hidden="true"></span></div>
    <p data-camera-status role="status"></p><div class="camera-controls">
    <button type="button" data-camera-cancel>Отмена</button><button type="button" class="primary camera-shutter" aria-label="Сделать фото" data-camera-capture disabled></button></div>
  </dialog>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Что вы преподаёте?</h2>${sportPicker('coach',profile?.sport||'')}
  <label>Специализация<input name="specialty" maxlength="80" required placeholder="Например, тренер по боксу для начинающих" value="${esc(profile?.specialty||'')}"></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Ваши навыки</h2><label>Навыки<textarea name="skills" maxlength="600" rows="3" required placeholder="Например, постановка техники и подготовка к первому спаррингу">${esc(profile?.skills||'')}</textarea></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Стаж и опыт</h2><div class="grid"><label>Стаж, лет<input name="years" type="number" min="0" max="80" required value="${profile?.years??''}"></label>
  <label>Где работали или учились<textarea name="workHistory" maxlength="600" rows="3" required placeholder="Клубы, секции, образование или самостоятельная практика">${esc(profile?.workHistory||'')}</textarea></label></div>
  <label>Опыт работы<textarea name="experience" maxlength="600" rows="4" placeholder="Например, сколько лет вы тренируете и с кем работаете">${esc(profile?.experience||'')}</textarea></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Условия занятий</h2>${coachMetroPicker(profile)}
  <label>Цена за 60 минут, ₽<input type="number" name="price" min="0" max="100000" required value="${profile?.price??''}"></label>
  <label>Радиус выезда, км (0 — без выезда)<input type="number" name="travel" min="0" max="25" required value="${profile?.travel??0}"></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Грамоты и сертификаты</h2>
  <p class="muted">Можно оставить этот шаг пустым и сохранить анкету.</p>
  <label>Название и год<textarea name="certificates" maxlength="400" rows="2">${esc(profile?.certificates||'')}</textarea></label>
  <input id="coach-certificate" name="certificate" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
  <button type="button" data-pick-certificate>Выбрать фото грамот</button>
  <p class="muted" data-certificate-status role="status">До трёх фото. Если выберете новые фотографии, они заменят текущие.</p>
  ${profile?.hasCertificate?`<section class="admin-profile-section"><h3>Документы</h3><div class="trainer-certificates">${coachCertificateLinks(profile,20)}</div></section>`:''}
  </section><div class="coach-step-actions">${required?'':'<a class="button" href="#home">Отмена</a>'}<button type="button" data-coach-back hidden>Назад</button><button type="button" class="primary" data-coach-next>Далее</button><button type="submit" class="primary" data-coach-save hidden>${'Отправить на проверку'}</button></div></form></article>`;
}
function setSearchPoint(point,station) {
  Object.assign(filter,{progress:1,center:point,station,located:false,confirmed:false,pendingSignIn:false});
  document.querySelectorAll('[data-metro-station]').forEach(button=>{
    button.setAttribute('aria-pressed',String(button.dataset.metroStation===station));
  });
  rememberArea();
  updateSearch();
}
function distance(point, origin = filter.center) {
  const radians = n => n * Math.PI / 180;
  const [a,b] = origin.map(radians);
  const [c,d] = point.map(radians);
  return 12742*Math.asin(Math.min(1,Math.sqrt(Math.sin((c-a)/2)**2 + Math.cos(a)*Math.cos(c)*Math.sin((d-b)/2)**2)));
}
function updateSearch() {
  const next=document.querySelector('[data-next-radius]');
  if (next) next.disabled=!filter.center;
  const radius=document.querySelector('#radius-value');
  if (radius) radius.textContent=filter.radius+' км';

}
function metroStationLabel([name,,,line]) {
  return line ? name+' · '+line : name;
}
const metroLineNumbers = {
  'Сокольническая':'1', 'Замоскворецкая':'2', 'Арбатско-Покровская':'3',
  'Филевская':'4', 'Кольцевая':'5', 'Калужско-Рижская':'6',
  'Таганско-Краснопресненская':'7', 'Калининская':'8', 'Солнцевская':'8А',
  'Серпуховско-Тимирязевская':'9', 'Люблинско-Дмитровская':'10',
  'Большая кольцевая линия':'11', 'Бутовская':'12', 'МЦК':'14',
  'Некрасовская':'15', 'Троицкая':'16', 'Рублёво-Архангельская':'17',
};
function renderMetroStations(query='') {
  const normalize = value => value.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
  const words=normalize(query).split(/\s+/);
  const items=metroStations.map((station,index)=>({station,index}))
    .filter(({station})=>words.every(word=>normalize(metroStationLabel(station)).includes(word)));
  return items.length ? items.map(({station:[name,,,line,color],index})=>
    `<button type="button" class="metro-option" data-metro-station="${index}" aria-pressed="${String(index)===filter.station}">
      <span class="metro-dot" style="--metro-color:#${/^[0-9a-f]{6}$/i.test(color)?color:'1d5ce8'}" aria-hidden="true"></span>
      <span><strong>${esc(name)}</strong>${line?`<small>${esc([metroLineNumbers[line],line].filter(Boolean).join(" · "))}</small>`:''}</span>
    </button>`).join('') : '<p class="muted">Станция не найдена.</p>';
}
function searchPage(step) {
  const back={custom:'#search',area:filter.customSport?'#search/custom':'#search',radius:'#search/area',results:'#search/radius'}[step]||(accountWorkspace?workspaceUrl:'/');
  const backLink=`<a class="button search-back" href="${back}" aria-label="Назад">${backIcon}</a>`;
  const stepHeading=label=>`<div class="search-step-heading">${backLink}<p class="search-step-label">${label}</p></div>`;
  if (step==='custom') return `<article class="search-panel">${stepHeading('Шаг 2 из 4')}
    <h2>Напишите название спорта</h2><form data-form="search-custom-sport">
      <label>Вид спорта<input name="sport" type="search" required minlength="2" maxlength="80" value="${esc(filter.sport)}" placeholder="Например, ММА"></label>
      <div class="location-tools"><button class="primary">Далее</button></div></form></article>`;
  if (step==='area') return searchArea(stepHeading(filter.customSport?'Шаг 3 из 4':'Шаг 2 из 3'));
  if (step==='radius') return searchRadius(stepHeading(filter.customSport?'Шаг 4 из 4':'Шаг 3 из 3'));
  if (step==='results') return `<section class="search-sports">${stepHeading('Результаты')}<h2>Подходящие тренеры</h2>
    <p class="muted" id="search-count" role="status"></p></section><div id="results" class="grid catalog-grid"></div>`;
  return `<article class="search-wizard search-list-step athlete-sport-picker">${stepHeading('Шаг 1 из '+(filter.customSport||filter.sport==='Другое'?4:3))}
    <h1>Выберите вид спорта</h1>${sportPicker('search',filter.customSport?'Другое':filter.sport)}
    <div class="location-tools"><button class="primary" type="button" data-next-area ${filter.sport||filter.customSport?'':'disabled'}>Далее</button></div></article>`;
}
function normalizeSport(value) {
  return searchText(value||'').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
    .replace(/^(?:mma|м м а|смешанные единоборства)$/, 'мма');
}
function relatedSports(value) {
  const groups=[
    ['мма','бокс','дзюдо','борьба','самбо','кикбоксинг','тайский бокс','грэпплинг','джиу джитсу'],
    ['каратэ','тхэквондо','кикбоксинг','дзюдо'],
    ['плавание','синхронное плавание','водное поло'],
    ['фитнес','офп','кроссфит','калистеника','пилатес'],
    ['теннис','падел','сквош','настольный теннис','бадминтон'],
    ['бег','легкая атлетика','триатлон'],
  ];
  return groups.filter(group=>group.includes(value)).flat().filter(item=>item!==value);
}
function similarSportName(a,b) {
  if (!a || !b || Math.min(a.length,b.length)<4) return false;
  if (a.includes(b)||b.includes(a)) return true;
  if (Math.abs(a.length-b.length)>2) return false;
  let previous=Array.from({length:b.length+1},(_,i)=>i);
  for (let i=1;i<=a.length;i++) {
    const current=[i];
    for (let j=1;j<=b.length;j++) {
      current[j]=Math.min(previous[j]+1,current[j-1]+1,previous[j-1]+Number(a[i-1]!==b[j-1]));
    }
    previous=current;
  }
  return previous[b.length]<=Math.max(1,Math.floor(Math.max(a.length,b.length)/4));
}
function renderSearchResults() {
  const term=normalizeSport(filter.sport);
  const nearby = state.coaches.filter(coach=>!coach.samplePhoto)
    .map(coach=>({...coach,km:Array.isArray(coach.point) ? distance(coach.point) : null}))
    .filter(coach=>coach.km!==null && coach.km<=filter.radius
      && (filter.direction!=='travel' || (coach.travel>0 && coach.travel>=coach.km)))
    .sort((a,b)=>a.km-b.km);
  const matches=nearby.filter(coach=>{
    const sport=normalizeSport(coach.sport);
    if (sport===term) return true;
    return filter.customSport&&[sport,normalizeSport(coach.specialty)].some(text=>text.includes(term));
  });
  const related=new Set(filter.customSport?relatedSports(term):[]);
  const available=new Set(nearby.map(coach=>normalizeSport(coach.sport)));
  const choices=sportChoices().filter(sport=>sport!=='Другое' && normalizeSport(sport)!==term);
  const similar=filter.customSport?choices.filter(sport=>{
    const name=normalizeSport(sport);
    return related.has(name)||similarSportName(term,name);
  }):[];
  const suggestions=similar.length?similar:filter.customSport?choices.filter(sport=>available.has(normalizeSport(sport))):[];
  suggestions.sort((a,b)=>Number(available.has(normalizeSport(b)))-Number(available.has(normalizeSport(a))));
  document.querySelector('#results').innerHTML = matches.map(coach=>trainerCard(coach,'search')).join('') ||
    `<article class="search-empty"><h3>Тренеры не найдены</h3>
      <p class="muted">${suggestions.length?(similar.length?'Похожие виды спорта':'Другие виды спорта рядом'):state.coaches.length?'Попробуйте увеличить радиус или выбрать другой вид спорта.':'Опубликованных анкет тренеров пока нет.'}</p>
      ${suggestions.length?`<div class="location-tools">${suggestions.slice(0,5).map(sport=>`<button type="button" data-related-sport="${esc(sport)}">${esc(sport)}</button>`).join('')}</div>`:''}
      <div class="location-tools"><a class="button" href="#search/radius">Изменить радиус</a><a class="button" href="#search">Выбрать другой спорт</a></div>
    </article>`;
  document.querySelector('#search-count').textContent =
    `Найдено: ${matches.length} · ${filter.sport} · радиус ${filter.radius} км`;
}
function searchArea(stepHeading) {
  return `<article class="search-panel search-list-step search-metro-step">${stepHeading}<h1>Выберите станцию метро</h1>
    <div class="metro-picker-body">
      <input id="metro-query" type="search" aria-label="Название станции или линии" placeholder="Поиск станции или линии" autocomplete="off">
      <div id="metro-options" class="metro-options">${renderMetroStations()}</div>
    </div>
  <div class="location-tools"><button type="button" class="primary" data-next-radius>Далее</button></div></article>`;
}
function searchRadius(stepHeading) {
  return `<article class="search-panel">${stepHeading}<h2>Как далеко готовы ехать?</h2>
  <div class="search-radius">
    <div class="radius-heading"><label for="radius">Радиус поиска</label><output id="radius-value" for="radius">${filter.radius} км</output></div>
    <input id="radius" type="range" min="1" max="25" step="1" value="${filter.radius}">
    <div class="radius-scale" aria-hidden="true"><span>1 км</span><span>25 км</span></div>
    <fieldset class="travel-options"><legend>Где пройдёт тренировка?</legend>
      <label><input type="radio" name="travel-direction" value="visit" ${filter.direction==='visit'?'checked':''}><span><strong>У тренера</strong><small>Я готов приехать в пределах радиуса</small></span></label>
      <label><input type="radio" name="travel-direction" value="travel" ${filter.direction==='travel'?'checked':''}><span><strong>В моём районе</strong><small>Тренер готов выехать ко мне</small></span></label>
    </fieldset>
    <div class="location-tools"><button class="primary" type="button" data-next-results>Показать тренеров</button></div>
  </div></article>`;
}
function timeInput(value='') {
  return `<label>Время по Москве<input name="time" type="datetime-local" value="${value?new Date(Date.parse(value)+10800000).toISOString().slice(0,16):''}" required></label>`;
}
function book(id) {
  if (state.account?.ownCoachId===id) return '<article><p>Нельзя записаться к самому себе.</p><a class="button" href="/account#catalog">Все тренеры</a></article>';
  const coach = state.coaches.find(c=>c.id===id);
  if (!coach) return '<p>Тренер не найден.</p>';
  const photo = coach.hasPhoto ? '/photo/'+encodeURIComponent(coach.id) : coach.samplePhoto;
  return `<a class="button page-back" href="#trainer/${encodeURIComponent(coach.id)}">Профиль тренера</a><article>${photo?`<div class="avatar"><img src="${photo}" alt=""></div>`:''}<h1>${esc(coach.name)}</h1><p>${esc(coach.sport)} · ${coach.place} · 60 минут</p><p>${money(coach.price)}</p><form data-form="book" data-id="${coach.id}">${timeInput()}<button class="primary">Отправить заявку</button></form></article>`;
}
const requestDrafts = new Map();
function requestDraft() {
  const userId = state.user.id;
  if (!requestDrafts.has(userId)) requestDrafts.set(userId,{id:'draft:'+userId,draft:true,sport:'',metro:state.user.preferredMetro||'',budget:'',description:state.user.goal||''});
  return requestDrafts.get(userId);
}
function trainingRequestPage(tab) {
  const draft = requestDraft();
  const trainers = tab==='trainers';
  const sports = [...new Set(state.coaches.map(coach=>coach.sport))].sort((a,b)=>a.localeCompare(b,'ru'));
  const options = (entries,value) => entries.map(name=>`<option value="${esc(name)}" ${name===value?'selected':''}>${esc(name)}</option>`).join('');
  const header = `<a class="button page-back" href="#requests">${backIcon} К заявкам</a><div class="request-heading"><h1>Новая заявка</h1></div>
    <nav class="request-tabs" aria-label="Разделы новой заявки">
      <a href="#new-request" ${!trainers?'aria-current="page"':''}>Детали</a>
      <a href="#new-request/trainers" ${trainers?'aria-current="page"':''}>Тренеры</a>
    </nav>`;
  if (trainers) return header+requestTrainerPanel(draft);
  return header+`<article class="request-form">
    <p class="muted">Укажите, где и чем хотите заниматься. Тренеры смогут предложить время и цену после публикации.</p>
    <form data-form="training-request">
      <div class="grid"><label>Вид спорта<select name="sport" required><option value="">Выберите спорт</option>${options(sports,draft.sport)}</select></label>
      <label>Метро<select name="metro" required><option value="">Выберите станцию</option>${options([...new Set(metroStations.map(([name])=>name))],draft.metro)}</select></label></div>
      <label>Бюджет за занятие, ₽<input name="budget" type="number" min="0" max="100000" value="${esc(draft.budget)}" required></label>
      <label>Что хотите от тренировки?<textarea name="description" rows="4" maxlength="600" placeholder="Например, хочу научиться подавать в теннисе и могу заниматься по вечерам" required>${esc(draft.description)}</textarea></label>
      <button class="primary">Опубликовать заявку</button>
    </form></article>`;
}
const requestLabels = {open:'Ожидает предложений',matched:'Тренер выбран',closed:'Закрыта'};
const requestTabs = [['details','Детали'],['offers','Отклики'],['trainers','Тренеры']];
const requestTrainerFilters = new Map();
function requestTrainerFilter(request) {
  if (!requestTrainerFilters.has(request.id)) requestTrainerFilters.set(request.id,{sport:request.sport,metro:''});
  return requestTrainerFilters.get(request.id);
}
function requestTrainerPanel(request) {
  const values = requestTrainerFilter(request);
  const options = (options,selected) => [...new Set(options)].sort((a,b)=>a.localeCompare(b,'ru')).map(value=>
    `<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(value)}</option>`).join('');
  return `<article class="grid catalog-filters">
    <label>Вид спорта<select id="request-trainer-sport"><option value="">Все виды спорта</option>${options(state.coaches.map(coach=>coach.sport),values.sport)}</select></label>
    <label>Метро<select id="request-trainer-metro"><option value="">Все станции</option>${options([request.metro,...state.coaches.map(metroFor)].filter(Boolean),values.metro)}</select></label>
  </article><p id="request-trainer-count" class="muted" role="status"></p><div id="request-trainers" class="grid catalog-grid"></div>`;
}
function updateRequestTrainers(request) {
  const {sport,metro} = requestTrainerFilter(request);
  const matches = state.coaches.filter(coach=>(!sport || coach.sport===sport) && (!metro || metroFor(coach)===metro));
  document.querySelector('#request-trainer-count').textContent = 'Найдено: '+matches.length;
  document.querySelector('#request-trainers').innerHTML = matches.map(coach=>trainerCard(coach,request.draft?'draft':'request/'+encodeURIComponent(request.id)+'/trainers')).join('') ||
    '<p>Опубликованных анкет тренеров пока нет.</p>';
}
function requestDetail(id, tab) {
  const request = state.trainingRequests?.find(item=>item.id===id);
  if (!request) return `<a class="button page-back" href="#requests">${backIcon} К заявкам</a><p>Заявка не найдена.</p>`;
  const open = request.status==='open';
  const offers = state.bookings.filter(booking=>booking.requestId===id);
  const active = requestTabs.some(([key])=>key===tab)?tab:'details';
  const base = '#request/'+encodeURIComponent(id)+'/';
  const header = `<a class="button page-back" href="#requests">${backIcon} Мои заявки</a>
    <div class="request-heading"><span class="tag">${requestLabels[request.status]}</span><h1>${esc(request.sport)} · ${esc(request.metro)}</h1></div>
    <nav class="request-tabs" aria-label="Разделы заявки">${requestTabs.map(([key,label])=>
      `<a href="${base+key}" ${key===active?'aria-current="page"':''}>${label}${key==='offers'?` <span class="tag">${offers.length}</span>`:''}</a>`).join('')}</nav>`;
  if (active==='trainers') return header+requestTrainerPanel(request);
  if (active==='details') return header+`<article class="request-form">
    <p class="request-description">${esc(request.description)}</p><p><strong>Бюджет до ${money(request.budget)}</strong></p>
    ${open?`<details class="request-editor"><summary>Изменить описание или бюджет</summary>
      <form data-form="edit-request" data-id="${request.id}">
      <label>Описание<textarea name="description" rows="4" maxlength="600" required>${esc(request.description)}</textarea></label>
      <label>Бюджет за занятие, ₽<input name="budget" type="number" min="0" max="100000" value="${request.budget}" required></label>
      <button class="primary">Сохранить изменения</button></form></details>
      <details class="request-editor"><summary>Закрыть заявку</summary><p class="muted">Тренеры больше не смогут откликнуться. Не выбранные предложения будут отменены.</p>
      <button type="button" data-close-request="${request.id}">Подтвердить закрытие</button></details>`:''}</article>`;
  return header+`<div class="row"><h2>Отклики тренеров <span class="tag">${offers.length}</span></h2><button data-refresh>Обновить</button></div>
    <div class="grid request-grid">${offers.map(offer=>{
      const coach = state.coaches.find(item=>item.id===offer.coachId);
      const selectable=open && offer.status==='pending' && !offer.agreed.includes(state.user.id);
      const photo=coach?.hasPhoto?'/photo/'+encodeURIComponent(coach.id):coach?.samplePhoto;
      return `<article><div class="row">${photo?`<img class="offer-photo" src="${photo}" alt="">`:''}<span class="tag">${statuses[offer.status]}</span></div>
        <h3>${coach?`<a class="button" href="#trainer/${encodeURIComponent(coach.id)}/request/${request.id}/offers">${esc(coach.name)}</a>`:'Анкета недоступна'}</h3>
        <p>${date(offer.time)} · <strong>${money(offer.price)}</strong></p>
        ${selectable?`<div data-booking="${offer.id}" data-version="${offer.version}"><button type="button" class="primary" data-action="accept">Выбрать тренера</button></div>`:''}</article>`;
    }).join('') || '<p>Пока откликов нет. Они появятся здесь, когда тренеры предложат время и цену.</p>'}</div>`;
}
function trainingRequestsPage(filterName) {
  const coach = state.user.role==='coach';
  const requests=state.trainingRequests||[];
  const offered=filterName==='offered';
  const items=coach?requests.filter(request=>Boolean(request.offered)===offered):requests;
  const filters=coach?`<nav class="coach-training-filters coach-request-filters" aria-label="Фильтры заявок">
    <a class="button" href="#requests" ${!offered?'aria-current="page"':''}>Новые <span>${requests.filter(request=>!request.offered).length}</span></a>
    <a class="button" href="#requests/offered" ${offered?'aria-current="page"':''}>С откликом <span>${requests.filter(request=>request.offered).length}</span></a>
    </nav>`:'';
  return `${coach?'':'<a class="button page-back" href="#cabinet">${backIcon} В кабинет</a>'}
    <div class="row${coach?' coach-requests-heading':''}"><h1>${coach?'Открытые заявки':'Мои заявки'}</h1>
    ${coach?'<button type="button" data-refresh>Обновить</button>':'<a class="button primary" href="#new-request">Создать заявку</a>'}</div>
    ${filters}<div class="grid request-grid">${items.map(request=>`<article><div class="row"><span class="tag">${esc(request.sport)}</span><strong>До ${money(request.budget)}</strong></div>
      <h2>${esc(request.metro)}</h2>${coach&&request.athleteName?`<p class="muted">${esc(request.athleteName)}</p>`:''}<p class="request-description">${esc(request.description)}</p>
      ${coach ? (request.offered ? '<p class="muted">Предложение отправлено</p>' : `<details class="request-editor"><summary>Предложить тренировку</summary><form data-form="training-offer" data-id="${esc(request.id)}">
        ${timeInput()}<label>Цена, ₽<input name="price" type="number" min="0" max="100000" value="${Number(request.budget)}" required></label><button class="primary">Отправить предложение</button></form></details>`)
        : `<span class="tag">${requestLabels[request.status]}</span><p><a class="button" href="#request/${request.id}">Открыть заявку</a></p>`}</article>`).join('') || (coach?`<article class="coach-requests-empty"><h2>${offered?'Откликов пока нет':'Новых заявок пока нет'}</h2><p class="muted">${offered?'Здесь будут заявки, на которые вы предложили тренировку.':'Новые заявки спортсменов появятся здесь.'}</p></article>`:'<p>Заявок пока нет.</p>')}</div>`;
}
function cabinet(filterName) {
  const user = state.user;
  const coachRole = user.role==='coach';
  const title = coachRole?'Тренировки':'Кабинет спортсмена';
  const name = esc(user.name);
  const initial = esc(user.name.trim().slice(0,1).toUpperCase());
  const needsReply=booking=>booking.status==='pending'&&!booking.agreed?.includes(user.id);
  const bookings=state.bookings||[];
  const now=Date.now();
  const inFuture=booking=>Date.parse(booking.time)>now;
  const upcoming=booking=>inFuture(booking)&&['confirmed','pending'].includes(booking.status);
  const tabs=[
    ['upcoming','Предстоящие',upcoming,'Предстоящих тренировок пока нет.'],
    ['reply','Ждут ответа',booking=>inFuture(booking)&&needsReply(booking),'Нет заявок, которые ждут вашего ответа.'],
    ['history','История',booking=>!upcoming(booking),'История тренировок пока пуста.']
  ];
  const active=tabs.find(([key])=>key===filterName)||tabs[0];
  const ordered=coachRole?bookings.filter(active[2]).sort((first,second)=>{
    const difference=Date.parse(first.time)-Date.parse(second.time);
    return active[0]==='history'?-difference:Number(needsReply(second))-Number(needsReply(first))||difference;
  }):bookings;
  const filters=coachRole?`<nav class="coach-training-filters" aria-label="Фильтры тренировок">${tabs.map(([key,label,test])=>
    `<a class="button" href="#cabinet/${key}" ${key===active[0]?'aria-current="page"':''}>${label} <span>${bookings.filter(test).length}</span></a>`).join('')}</nav>`:'';
  return `<section class="dashboard-head"><div class="avatar">${user.hasAthletePhoto?'<img src="/api/athlete/photo" alt="">':user.hasCoachPhoto?`<img src="/photo/${user.id}" alt="">`:coachRole?initial:athleteAvatarFallback()}</div><div><h1>${title}</h1><p class="muted">${name}</p></div></section>
  ${filters}<div class="dashboard-content dashboard-training"><section><div class="row"><h2>${coachRole?'Мои тренировки и согласования':'Мои тренировки'}</h2><button data-refresh>Обновить</button></div>` + (ordered.map(b=>{
    const coach = state.coaches.find(c=>c.id===b.coachId) || b.coach;
    const accept = needsReply(b);
    const pending = b.status==='pending';
    const cancel = ['pending','confirmed'].includes(b.status) && Date.parse(b.time)>Date.now();
    const previous = b.previous? `<p class="muted">Предыдущие условия · ${date(b.previous.time)} · ${money(b.previous.price)}</p>`:'';
    const waiting = pending ? (b.agreed?.includes(user.id)?'Ждём ответа второго участника':'Нужно ваше подтверждение'):'';
    return `<article><span class="tag">${statuses[b.status]}</span><h2>${user.role==='coach'?esc(b.athleteName):esc(coach?.name||'Тренер')}</h2>
    ${coach?`<p>${esc(coach.sport)} · ${esc(coach.place)} · 60 минут</p>`:''}<p><strong>${date(b.time)} · ${money(b.price)}</strong></p>${previous}<p>${waiting}</p>
    <div data-booking="${b.id}" data-version="${b.version}" class="stack">
    ${accept?'<button class="primary" data-action="accept">Подтвердить условия</button>':''}
    ${pending&&user.role==='coach'?'<button data-action="decline">Отклонить</button>':''}
    ${cancel?'<button data-action="cancel">Отменить</button>':''}
    ${pending?`<details><summary>Предложить другое время или цену</summary>
    <form data-form="propose">${timeInput(b.time)}<label>Цена, ₽<input type="number" min="0" max="100000" name="price" value="${b.price}" required></label><button class="primary">Отправить предложение</button></form></details>`:''}</div></article>`;
  }).join('') || `<article><p class='muted'>${coachRole?active[3]:'Заявок пока нет.'}</p></article>`) + '</section></div>';
}
function presenceLabel(lastSeen) {
  if (!lastSeen) return 'Нет данных о последнем посещении';
  return Date.now()-lastSeen<85_000 ? 'В сети' : 'Последнее посещение · '+date(lastSeen);
}
let chatTimer;
let chatEvents;
let chatEventsOwner;
let messageAudio;
let unreadSnapshot;
let chatAlertTimer;
let notificationRequest=0;
let pushWorker;
let pushEnabled=false;
let syncedPushEndpoint;
const pushOwnerKey='svoy-push-account';
function rememberPushOwner(owner) {
  try {
    if (owner) localStorage.setItem(pushOwnerKey,owner);
    else localStorage.removeItem(pushOwnerKey);
  } catch {}
}
const supportsPush=()=>('Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator);
function pushRegistration() {
  return pushWorker ||= navigator.serviceWorker.register('/push-worker.js').then(()=>navigator.serviceWorker.ready)
    .catch(error=>{pushWorker=undefined;throw error;});
}
function updatePushButton() {
  for (const button of view.querySelectorAll('[data-push-settings="profile"]')) {
    button.setAttribute('aria-checked',String(pushEnabled));
    const status=button.closest('.push-preferences').querySelector('[data-push-current]');
    status.textContent=pushEnabled?'Включены на этом устройстве':'Выключены на этом устройстве';
    button.closest('.push-preferences').querySelector('[data-push-hint]').hidden=pushEnabled;
    button.closest('.push-preferences').querySelector('[data-test-push]').hidden=!pushEnabled;
  }
}
function pushSettingsPanel() {
  if (!state?.pushKey) return '<article class="push-preferences"><h2>Уведомления</h2><p>Уведомления пока недоступны.</p></article>';
  return `<article class="push-preferences">
    <h2>Уведомления</h2><p class="muted">Сообщения, ответы поддержки и изменения по тренировкам.</p>
    <div class="push-control"><span data-push-current>${pushEnabled?'Включены на этом устройстве':'Выключены на этом устройстве'}</span>
    <button type="button" class="push-switch" role="switch" aria-label="Уведомления на этом устройстве" aria-checked="${pushEnabled}" data-push-settings="profile"><span aria-hidden="true"></span></button></div>
    <p class="muted" data-push-hint ${pushEnabled?'hidden':''}>Уведомления будут приходить после разрешения в браузере.</p>
    <div class="push-test-row">
      <button type="button" class="button push-test" data-test-push ${pushEnabled?'':'hidden'}>Проверить звук</button>
      <p data-push-feedback role="status"></p>
    </div></article>`;
}
function pushApplicationKey() {
  return Uint8Array.from(atob(state.pushKey.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0));
}
async function syncPushSettings() {
  if (!state?.pushKey || !supportsPush()) return;
  try {
    const registration=await pushRegistration();
    let owner;
    try { owner=localStorage.getItem(pushOwnerKey); } catch {}
    let subscription=Notification.permission==='granted' && await registration.pushManager.getSubscription();
    pushEnabled=!!subscription && (owner===state.user?.id || syncedPushEndpoint===subscription.endpoint);
    if (pushEnabled) {
      const key=pushApplicationKey();
      const current=subscription.options?.applicationServerKey;
      const currentKey=current && new Uint8Array(current);
      if (currentKey && (currentKey.length!==key.length || !key.every((byte,index)=>currentKey[index]===byte))) {
        await api('push/unsubscribe',{endpoint:subscription.endpoint});
        await subscription.unsubscribe();
        subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      }
      await api('push/subscribe',{subscription:subscription.toJSON()});
      syncedPushEndpoint=subscription.endpoint;
    }
  } catch { pushEnabled=false; }
  updatePushButton();
}
async function togglePushSettings(button) {
  const feedback=button.closest('.push-preferences')?.querySelector('[data-push-feedback]')||notice;
  feedback.textContent='';
  if (!supportsPush()) {
    feedback.textContent=/iPhone|iPad|iPod/.test(navigator.userAgent)
      ?'На iPhone или iPad добавьте сайт на экран «Домой» через меню «Поделиться». Затем откройте его с домашнего экрана.'
      :'В этом браузере веб-уведомления недоступны.';
    return;
  }
  button.disabled=true;
  try {
    if (!pushEnabled && await Notification.requestPermission()!=='granted') {
      feedback.textContent=Notification.permission==='denied'
        ?'Уведомления заблокированы. Разрешите их для этого сайта в настройках браузера.'
        :'';
      return;
    }
    const registration=await pushRegistration();
    let subscription=await registration.pushManager.getSubscription();
    if (pushEnabled && subscription) {
      await api('push/unsubscribe',{endpoint:subscription.endpoint});
      await subscription.unsubscribe();
      syncedPushEndpoint=undefined;
      rememberPushOwner(null);
      pushEnabled=false;
      return;
    }
    if (!subscription) {
      const applicationServerKey=pushApplicationKey();
      subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
    }
    await api('push/subscribe',{subscription:subscription.toJSON()});
    syncedPushEndpoint=subscription.endpoint;
    rememberPushOwner(state.user?.id);
    pushEnabled=true;
  } catch(error) {
    feedback.textContent=error.message||'Не удалось настроить уведомления.';
  } finally { button.disabled=false; updatePushButton(); }
}
let sessionRecovery;
let lastSessionRecovery=0;
function recoverWorkspaceSession() {
  if (sessionRecovery) return sessionRecovery;
  if (Date.now()-lastSessionRecovery<15000) return Promise.resolve(false);
  lastSessionRecovery=Date.now();
  sessionRecovery=refresh().then(()=>true).catch(()=>false).finally(()=>{sessionRecovery=undefined;});
  return sessionRecovery;
}
function stopChatUpdates() {
  clearInterval(chatTimer);
}
function syncChatEvents(user) {
  const owner=user?.id;
  if (owner===chatEventsOwner) return;
  chatEvents?.close();
  chatEvents=undefined;
  chatEventsOwner=owner;
  unreadSnapshot=undefined;
  if (!owner || !window.EventSource) return;
  chatEvents=new EventSource('/api/chat/events');
  chatEvents.addEventListener('chat',async()=>{
    await refreshNotifications();
    if (chatEventsOwner!==owner) return;
    const surface=view.querySelector('[data-chat-list], .chat-panel[data-chat-peer]:not([data-admin-athlete])');
    if (surface && !document.hidden) void updateChat(surface);
  });
}
async function prepareMessageSound() {
  const AudioEngine=window.AudioContext || window.webkitAudioContext;
  if (!accountWorkspace || adminSite || !state?.user || !AudioEngine) return;
  try {
    messageAudio ||= new AudioEngine();
    if (messageAudio.state!=='running') await messageAudio.resume();
  } catch {}
}
document.addEventListener('pointerup',prepareMessageSound);
document.addEventListener('keydown',prepareMessageSound);
function playMessageSound() {
  if (document.hidden || messageAudio?.state!=='running') return false;
  const notes=coachApp ? [440,554.37] : [587.33,783.99];
  const start=messageAudio.currentTime+.02;
  notes.forEach((frequency,index)=>{
    const time=start+index*.095;
    const oscillator=messageAudio.createOscillator();
    const gain=messageAudio.createGain();
    oscillator.type='sine';
    oscillator.frequency.value=frequency;
    gain.gain.setValueAtTime(.0001,time);
    gain.gain.exponentialRampToValueAtTime(index===0?.18:.13,time+.016);
    gain.gain.exponentialRampToValueAtTime(.0001,time+.24);
    oscillator.connect(gain);
    gain.connect(messageAudio.destination);
    oscillator.start(time);
    oscillator.stop(time+.25);
  });
  return true;
}
const chatPreviewTime=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
const chatPreviewDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'Europe/Moscow'});
const chatThreadDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Moscow'});
function athleteAvatarFallback() {
  return `<picture class="athlete-avatar-fallback"><source media="(prefers-reduced-motion: reduce)" srcset="/athlete-avatar-still.webp">
    <img src="/athlete-avatar.webp" alt="" width="128" height="128"></picture>`;
}
function chatAvatar(peer) {
  if (peer.id==='support') return '<span class="chat-avatar support-avatar"><img src="/support-icon.webp" alt=""></span>';
  return `<span class="chat-avatar" aria-hidden="true">${coachApp && !peer.hasPhoto?athleteAvatarFallback():'<span class="chat-avatar-shape"></span>'}${peer.hasPhoto?
    `<img src="/api/chat/photo?peer=${encodeURIComponent(peer.id)}" alt="" loading="lazy">`:''}</span>`;
}
document.addEventListener('error',event=>{
  if (event.target instanceof HTMLImageElement && event.target.parentElement?.matches('.chat-avatar')) {
    if (coachApp) event.target.parentElement.innerHTML=athleteAvatarFallback();
    else event.target.remove();
  }
},true);
const supportContact={id:'support',name:'Поддержка'};
function openChatPage(peer) {
  const support=peer===supportContact.id;
  if (peer && !support && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(peer)) {
    view.innerHTML='<article><h1>Диалог не найден</h1><a class="button" href="#chats">К списку чатов</a></article>';
    return;
  }
  if (peer) setWorkspaceDockVisible(false);
  view.innerHTML = peer ? `<section class="chat-panel" data-chat-peer="${esc(peer)}">
    <header class="chat-header"><a href="#chats" class="button chat-back" aria-label="К списку чатов">${backIcon}</a>
    <button type="button" class="chat-peer-heading" data-open-chat-profile aria-label="Открыть профиль собеседника"><span data-chat-avatar>${support?chatAvatar(supportContact):''}</span><span class="chat-peer-copy"><strong data-chat-name>${support?'Поддержка':'Диалог'}</strong><span class="muted" data-chat-presence></span></span></button>
    </header>
    <div class="chat-messages" data-chat-messages role="log" aria-label="Сообщения" tabindex="0"><p class="muted chat-empty">Загружаем переписку…</p></div>
    <p class="muted" data-chat-status role="status"></p>
    <form data-form="chat-message" class="chat-compose"><textarea aria-label="Сообщение" name="text" rows="1" maxlength="1500" placeholder="Напишите сообщение…" enterkeyhint="send" required disabled>${support&&page()[2]==='delete-account'?'Прошу удалить мой аккаунт и связанные с ним данные.':''}</textarea>
    <button class="primary" aria-label="Отправить сообщение" disabled><span aria-hidden="true">↑</span><span class="chat-send-label">Отправить</span></button></form></section>`
    : `<section class="chat-inbox"><h1>Сообщения</h1><div class="chat-list">
      <a class="chat-preview support-pinned" href="#chat/support">${chatAvatar(supportContact)}<span class="chat-preview-copy"><strong>Поддержка</strong><small>Обращения и уведомления</small></span><span class="chat-preview-meta"><span class="support-pin">Закреплён</span><span class="chat-unread" data-support-unread hidden></span></span></a>
      <div data-chat-list aria-label="Другие диалоги"><p class="muted chat-empty">Загружаем чаты…</p></div></div><p data-chat-status class="muted" role="status"></p></section>`;
  const surface=view.querySelector(peer?'[data-chat-peer]':'[data-chat-list]');
  if (peer) {
    mountChatProfile(surface, support);
    const form=surface.querySelector('form');
    const field=form.elements.text;
    field.addEventListener('input',()=>syncChatComposer(form));
    field.addEventListener('keydown',event=>{
      if (!enterToSend || event.key!=='Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
          event.isComposing || event.keyCode===229) return;
      event.preventDefault();
      if (!event.repeat && !form.querySelector('button').disabled) form.requestSubmit();
    });
  }
  if (!peer && chatListCache?.userId===state.user.id && chatListCache.items) renderChatList(surface,chatListCache.items);
  void updateChat(surface);
  chatTimer=window.setInterval(()=>{if (!document.hidden) void updateChat(surface);},12000);
}
const chatProfileData=new WeakMap();
function mountChatProfile(surface,support) {
  const dialog=document.createElement('dialog');
  dialog.className='chat-contact-dialog';
  dialog.setAttribute('aria-labelledby','chat-contact-title');
  dialog.innerHTML=`<form method="dialog" class="row"><strong id="chat-contact-title">Собеседник</strong>
    <button aria-label="Закрыть профиль">✕</button></form>
    <div data-contact-details></div>
    <div class="location-tools contact-actions">
      <button type="button" data-contact-block hidden></button>
      <button type="button" data-open-contact-report aria-expanded="false" hidden>Пожаловаться</button>
    </div>
    <section class="contact-report" data-contact-report hidden>
      <h3>Жалоба на собеседника</h3><p class="muted">Обращение увидит команда поддержки.</p>
      <form data-contact-report-form>
        <label>Причина<select name="reason" required><option value="">Выберите причину</option><option>Оскорбления</option><option>Спам</option><option>Мошенничество</option><option>Другое</option></select></label>
        <label>Что произошло?<textarea name="text" required maxlength="1400" rows="3" placeholder="Опишите ситуацию"></textarea></label>
        <div class="location-tools"><button type="submit" class="primary">Отправить жалобу</button><button type="button" data-cancel-contact-report>Отмена</button></div>
      </form>
    </section><p data-contact-status role="status"></p>`;
  surface.append(dialog);
  const details=dialog.querySelector('[data-contact-details]');
  const block=dialog.querySelector('[data-contact-block]');
  const report=dialog.querySelector('[data-contact-report]');
  const status=dialog.querySelector('[data-contact-status]');
  const reportToggle=dialog.querySelector('[data-open-contact-report]');
  const reportForm=report.querySelector('form');
  const showReport=visible=>{
    report.hidden=!visible;
    reportToggle.setAttribute('aria-expanded',String(visible));
    if (visible) reportForm.elements.reason.focus();
  };
  reportToggle.addEventListener('click',()=>{ status.textContent=''; showReport(report.hidden); });
  dialog.querySelector('[data-cancel-contact-report]').addEventListener('click',()=>{
    showReport(false);
    reportToggle.focus();
  });
  const open=surface.querySelector('[data-open-chat-profile]');
  open.disabled=!support;
  const refresh=()=>{
    const data=chatProfileData.get(surface);
    if (!data) return;
    block.textContent=data.blockedByYou?'Разблокировать':'Заблокировать';
    reportToggle.hidden=!data.canReport;
    if (!data.canReport) showReport(false);
  };
  open.addEventListener('click',()=>{
    const data=chatProfileData.get(surface);
    const contact=support?supportContact:data?.peer;
    if (!contact) return;
    const created=new Date(contact.createdAt||NaN);
    details.innerHTML=`${chatAvatar(contact)}<h2>${esc(contact.fullName||contact.name)}</h2>`+(support?
      '<p>Официальный чат поддержки «Свой темп».</p>':
      `<p><strong>ID профиля</strong><br>${esc(contact.profileNumber??"—")}</p><p><strong>Дата регистрации</strong><br>${Number.isNaN(created.getTime())?'Не указана':new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeZone:'Europe/Moscow'}).format(created)}</p>`);
    block.hidden=support;
    status.textContent='';
    showReport(false);
    refresh();
    dialog.showModal();
  });
  block.addEventListener('click',async()=>{
    block.disabled=true;
    try {
      const current=chatProfileData.get(surface);
      await api('chat/block',{peer:surface.dataset.chatPeer,blocked:!current.blockedByYou});
      await updateChat(surface);
      refresh();
      status.textContent=current.blockedByYou?'Собеседник разблокирован.':'Собеседник заблокирован.';
    } catch (error) { status.textContent=error.message; }
    finally { block.disabled=false; }
  });
  dialog.addEventListener('submit',event=>{
    event.stopPropagation();
    const form=event.target;
    if (!form.hasAttribute('data-contact-report-form')) return;
    event.preventDefault();
    const button=form.querySelector('button');
    if (button.disabled || !form.elements.text.value.trim()) return;
    button.disabled=true;
    form.dataset.reportId ||= crypto.randomUUID();
    void api('support',{id:form.dataset.reportId,subjectId:surface.dataset.chatPeer,
      text:`Жалоба: ${form.elements.reason.value}\n${form.elements.text.value.trim()}`})
      .then(()=>{form.reset(); delete form.dataset.reportId; showReport(false); reportToggle.focus(); status.textContent='Жалоба отправлена. Ответ появится в чате поддержки.';})
      .catch(error=>{status.textContent=error.message;})
      .finally(()=>{button.disabled=false;});
  });
}
function syncChatComposer(form) {
  const field=form.elements.text;
  field.style.height='auto';
  field.style.height=`${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  form.querySelector('button').disabled=field.disabled || !!form.dataset.sending || !field.value.trim();
}
const chatUpdates=new WeakSet();
const queuedChatUpdates=new WeakSet();
// Keep previews in memory for this signed-in account.
let chatListCache;
function loadChatList() {
  const userId=state.user.id;
  if (chatListCache?.userId!==userId) chatListCache={userId};
  const cache=chatListCache;
  if (!cache.pending) {
    cache.pending=api('chats').then(items=>{
      cache.items=items;
      return items;
    }).catch(error=>{
      if ((error.status===401 || error.status===403) && chatListCache===cache) chatListCache=undefined;
      throw error;
    }).finally(()=>{ cache.pending=undefined; });
  }
  return cache.pending;
}

function renderChatList(surface,data) {
  const focused=document.activeElement?.getAttribute('href');
  const today=chatPreviewDay.format(Date.now());
  const html=data.map(({peer,last,unread})=>`<a class="chat-preview${unread?' unread':''}" href="#chat/${encodeURIComponent(peer.id)}">
    ${chatAvatar(peer)}<span class="chat-preview-copy"><strong>${esc(peer.name)}</strong><small>${last.sender===state.user.id?'Вы: ':''}${esc(last.text)}</small></span>
    <span class="chat-preview-meta"><time datetime="${new Date(last.time).toISOString()}">${chatPreviewDay.format(last.time)===today?chatPreviewTime.format(last.time):chatPreviewDay.format(last.time)}</time>
    ${unread?`<span class="chat-unread" aria-label="Непрочитанных: ${unread}">${unread}</span>`:''}</span></a>`).join('')
    || '<p class="muted chat-empty">Диалогов пока нет.</p>';
  if (surface.dataset.content!==html) {
    const keepFocus=surface.contains(document.activeElement);
    surface.innerHTML=html;
    surface.dataset.content=html;
    if (keepFocus) [...surface.querySelectorAll('a')].find(link=>link.getAttribute('href')===focused)?.focus({preventScroll:true});
  }
}
async function updateChat(surface) {
  if (!surface.isConnected || surface.dataset.chatClosed) return;
  if (chatUpdates.has(surface)) { queuedChatUpdates.add(surface); return; }
  chatUpdates.add(surface);
  const peer=surface.dataset.chatPeer;
  const support=peer===supportContact.id;
  try {
    const data=await (peer?api(support?'support':'chat?peer='+encodeURIComponent(peer)):loadChatList());
    if (!surface.isConnected) return;
    if (!peer) {
      renderChatList(surface,data);
    } else {
      if (!support) {
        chatProfileData.set(surface,data);
        surface.querySelector('[data-open-chat-profile]').disabled=false;
        surface.querySelector('[data-chat-name]').textContent=data.peer.name;
        const avatar=surface.querySelector('[data-chat-avatar]');
        const avatarMarkup=chatAvatar(data.peer);
        if (avatar.dataset.content!==avatarMarkup) {
          avatar.innerHTML=avatarMarkup;
          avatar.dataset.content=avatarMarkup;
        }
        if (!coachApp) surface.querySelector('[data-chat-presence]').textContent=presenceLabel(data.peer.lastSeen);
      }
      const messages=surface.querySelector('[data-chat-messages]');
      let previousDay='';
      const html=data.messages.map(message=>{
        const own=message.sender===state.user.id;
        const supportMessage=message.sender==='admin' || message.sender==='support';
        const day=message.time?chatThreadDay.format(message.time):'';
        const separator=day && day!==previousDay?`<div class="chat-day"><span>${day}</span></div>`:'';
        if (day) previousDay=day;
        return `${separator}<div class="chat-line${own?' own':''}">${own?'':chatAvatar(support||supportMessage?supportContact:data.peer)}<div class="chat-message${own?' own':''}">${supportMessage?`<strong class="support-notice-label">${message.sender==='admin'?'Администратор':'Поддержка'}</strong>`:''}${message.notice&&!supportMessage?'<strong class="support-notice-label">Уведомление</strong>':''}<p>${esc(message.text)}</p>
          ${message.training?`<p><strong>${date(message.training.time)} · ${money(message.training.price)}</strong></p><a class="button chat-training-link" href="${accountHref('cabinet')}">Тренировки</a>`:''}
          ${message.subjectId?`<small> ID пользователя: ${esc(message.subjectNumber??message.subjectId)}</small>`:''}
          ${message.time?`<small class="chat-message-meta">${chatPreviewTime.format(message.time)}${own?` <span class="chat-receipt" role="img" aria-label="${message.readAt?'Прочитано':'Отправлено'}" title="${message.readAt?'Прочитано':'Отправлено'}"><svg viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 8 3 3 7-7"/>${message.readAt?'<path d="m9 10 1 1 7-7"/>':''}</svg></span>`:''}</small>`:''}</div></div>`;
      }).join('') || `<p class="muted chat-empty">${support?'Напишите, чем вам помочь.':'Сообщений пока нет. Напишите первым.'}</p>`;
      if (messages.dataset.content!==html) {
        const stick=!messages.dataset.content || messages.scrollHeight-messages.scrollTop-messages.clientHeight<60;
        messages.innerHTML=html;
        messages.dataset.content=html;
        if (stick) messages.scrollTop=messages.scrollHeight;
      }
      const form=surface.querySelector('form');
      const canSend=support || data.canSend!==false;
      form.elements.text.disabled=!canSend;
      form.elements.text.placeholder=canSend?'Напишите сообщение…':'Отправка сообщений недоступна';
      syncChatComposer(form);
      const incoming=data.messages.findLast(message=>message.sender!==state.user.id && !message.readAt);
      if (support && data.unreadNoticeIds?.length && !document.hidden && messages.scrollHeight-messages.scrollTop-messages.clientHeight<60) {
        await api('notifications/read',{ids:data.unreadNoticeIds});
        void refreshNotifications();
      }
      if (!support && incoming && !document.hidden && messages.scrollHeight-messages.scrollTop-messages.clientHeight<60) {
        await api('chat/read',{peer,through:incoming.id});
        if (chatListCache?.userId===state.user?.id) chatListCache=undefined;
        const list=view.querySelector('[data-chat-list]');
        if (list) void updateChat(list);
        void refreshNotifications();
      }
    }
    const status=view.querySelector('[data-chat-status]');
    if (surface.isConnected && status.dataset.loadError) { status.textContent=''; delete status.dataset.loadError; }
  } catch(error) {
    if (surface.isConnected) {
      const status=view.querySelector('[data-chat-status]');
      status.dataset.loadError='true';
      status.textContent=error.message;
      if ([401,403,404].includes(error.status)) {
        surface.dataset.chatClosed='true';
        stopChatUpdates();
        const history=surface.querySelector('[data-chat-messages]') || surface;
        history.replaceChildren();
        const field=surface.querySelector('textarea');
        if (field) { field.disabled=true; syncChatComposer(field.form); }
        if (error.status===401) {
          if (await recoverWorkspaceSession() && surface.isConnected) render();
        }
        if (peer && surface.isConnected && error.status!==401) {
          view.innerHTML=`<article><h1>Диалог недоступен</h1><p>${esc(error.message)}</p><a class="button" href="#chats">К списку чатов</a></article>`;
          setWorkspaceDockVisible(true);
        }
      }
    }
  } finally {
    chatUpdates.delete(surface);
    if (queuedChatUpdates.delete(surface)) void updateChat(surface);
  }
}
function reviewPanel() {
  const {status,text} = state.review || {};
  const labels={pending:'На проверке',approved:'Опубликована',changes:'Нужны исправления',rejected:'Заявка отклонена',archived:'Анкета в архиве'};
  if (!labels[status]) return '';
  return `<section class="review-status"><strong>${labels[status]}</strong>
    <p>${status==='approved'?'Анкета видна спортсменам.':['changes','rejected'].includes(status)?esc(text):status==='archived'?'Анкета скрыта из поиска.':'Анкета появится в поиске после одобрения.'}</p></section>`;
}
const workspaceDock=document.createElement('nav');
workspaceDock.className='workspace-dock';
workspaceDock.setAttribute('aria-label','Главная навигация кабинета');
workspaceDock.hidden=true;
document.body.append(workspaceDock);
function setWorkspaceDockVisible(visible) {
  workspaceDock.hidden=!visible;
  document.body.toggleAttribute('data-workspace-dock',visible);
}
/* Lucide icons · https://lucide.dev
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
*/
const menuIcons={
  'calendar-days': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="M8 2v3" /> <path d="M16 2v3" /> <rect x="3" y="3" width="18" height="18" rx="2" /> <path d="M3 9h18" /> <path d="M8 13h.01" /> <path d="M12 13h.01" /> <path d="M16 13h.01" /> <path d="M8 17h.01" /> <path d="M12 17h.01" /> <path d="M16 17h.01" /> </svg>`,
  'clipboard-list': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <rect width="8" height="4" x="8" y="2" rx="1" ry="1" /> <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /> <path d="M12 11h4" /> <path d="M12 16h4" /> <path d="M8 11h.01" /> <path d="M8 16h.01" /> </svg>`,
  'life-buoy': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <circle cx="12" cy="12" r="10" /> <path d="m4.93 4.93 4.24 4.24" /> <path d="m14.83 9.17 4.24-4.24" /> <path d="m14.83 14.83 4.24 4.24" /> <path d="m9.17 14.83-4.24 4.24" /> <circle cx="12" cy="12" r="4" /> </svg>`,
  'menu': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="M4 5h16" /> <path d="M4 12h16" /> <path d="M4 19h16" /> </svg>`,
  'pencil': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /> <path d="m15 5 4 4" /> </svg>`,
  'search': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="m21 21-4.34-4.34" /> <circle cx="11" cy="11" r="8" /> </svg>`,
  'users': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /> <path d="M16 3.128a4 4 0 0 1 0 7.744" /> <path d="M22 21v-2a4 4 0 0 0-3-3.87" /> <circle cx="9" cy="7" r="4" /> </svg>`,
  'x': `<svg class="drawer-icon" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" > <path d="M18 6 6 18" /> <path d="m6 6 12 12" /> </svg>`,
};
const workspaceIcons={
  home: `<svg class="dock-icon" aria-hidden="true" focusable="false"
  xmlns="http://www.w3.org/2000/svg"
  width="24"
  height="24"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
  <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
</svg>`,
  chats: `<svg class="dock-icon" aria-hidden="true" focusable="false"
  xmlns="http://www.w3.org/2000/svg"
  width="24"
  height="24"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" />
</svg>`,
  profile: `<svg class="dock-icon" aria-hidden="true" focusable="false"
  xmlns="http://www.w3.org/2000/svg"
  width="24"
  height="24"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <circle cx="12" cy="8" r="5" />
  <path d="M20 21a8 8 0 0 0-16 0" />
</svg>`
};
function workspaceNav(route) {
  if (adminSite && state.isAdmin) {
    delete workspaceDock.dataset.items;
    const active=['chat','chats'].includes(route)?'chats':route==='support'?'support':
      route==='reviews'?'reviews':route==='users'?'users':'overview';
    const sections=[
      ['overview','Обзор',workspaceIcons.home],
      ['reviews','Модерация',menuIcons['clipboard-list']],
      ['users','Пользователи',menuIcons.users],
      ['chats','Чаты',workspaceIcons.chats],
      ['support','Поддержка',menuIcons['life-buoy']]
    ];
    workspaceDock.setAttribute('aria-label','Разделы админки');
    workspaceDock.innerHTML=`<a class="admin-dock-brand" href="#overview"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span><strong>Свой темп</strong><small>Администрирование</small></span></a>
      ${sections.map(([id,label,icon])=>`<a href="#${id}" ${active===id?'aria-current="page"':''}>${icon}<span>${label}</span></a>`).join('')}
      <button class="admin-dock-exit" type="button" data-logout>Выйти из админки</button>`;
    return '<button type="button" class="admin-header-exit" data-logout>Выйти</button>';
  }
  const active=['chat','chats'].includes(route)?'chats':route==='settings'?'settings':['profile','edit-profile',''].includes(route)?'profile':'home';
  workspaceDock.dataset.items='4';
  workspaceDock.innerHTML=[['home','Главная'],['chats','Чаты'],['profile','Профиль'],['settings','Настройки']].map(([id,label])=>
    `<a href="#${id}" ${active===id?'aria-current="page"':''}>${workspaceIcons[id]||'<svg class="dock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="8" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="17" r="2" fill="currentColor"/></svg>'}
      <span>${label}</span>${id==='chats'?'<span data-unread-badge hidden></span>':''}</a>`).join('');
  return '';
}
const accountProviderIcons={
  google: `<svg aria-hidden="true" focusable="false" width="118px" height="120px" viewBox="0 0 118 120" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
    <!-- Generator: Sketch 3.6 (26304) - http://www.bohemiancoding.com/sketch -->
    <title>google_buttn</title>
    <desc>Created with Sketch.</desc>
    <defs></defs>
    <g id="Page-1" stroke="none" stroke-width="1" fill="none" fill-rule="evenodd">
        <g id="Artboard-1" transform="translate(-332.000000, -639.000000)">
            <g id="google_buttn" transform="translate(332.000000, 639.000000)">
                <g id="logo_googleg_48dp">
                    <path d="M117.6,61.3636364 C117.6,57.1090909 117.218182,53.0181818 116.509091,49.0909091 L60,49.0909091 L60,72.3 L92.2909091,72.3 C90.9,79.8 86.6727273,86.1545455 80.3181818,90.4090909 L80.3181818,105.463636 L99.7090909,105.463636 C111.054545,95.0181818 117.6,79.6363636 117.6,61.3636364 L117.6,61.3636364 Z" id="Shape" fill="#4285F4"></path>
                    <path d="M60,120 C76.2,120 89.7818182,114.627273 99.7090909,105.463636 L80.3181818,90.4090909 C74.9454545,94.0090909 68.0727273,96.1363636 60,96.1363636 C44.3727273,96.1363636 31.1454545,85.5818182 26.4272727,71.4 L6.38181818,71.4 L6.38181818,86.9454545 C16.2545455,106.554545 36.5454545,120 60,120 L60,120 Z" id="Shape" fill="#34A853"></path>
                    <path d="M26.4272727,71.4 C25.2272727,67.8 24.5454545,63.9545455 24.5454545,60 C24.5454545,56.0454545 25.2272727,52.2 26.4272727,48.6 L26.4272727,33.0545455 L6.38181818,33.0545455 C2.31818182,41.1545455 0,50.3181818 0,60 C0,69.6818182 2.31818182,78.8454545 6.38181818,86.9454545 L26.4272727,71.4 L26.4272727,71.4 Z" id="Shape" fill="#FBBC05"></path>
                    <path d="M60,23.8636364 C68.8090909,23.8636364 76.7181818,26.8909091 82.9363636,32.8363636 L100.145455,15.6272727 C89.7545455,5.94545455 76.1727273,0 60,0 C36.5454545,0 16.2545455,13.4454545 6.38181818,33.0545455 L26.4272727,48.6 C31.1454545,34.4181818 44.3727273,23.8636364 60,23.8636364 L60,23.8636364 Z" id="Shape" fill="#EA4335"></path>
                    <path d="M0,0 L120,0 L120,120 L0,120 L0,0 Z" id="Shape"></path>
                </g>
            </g>
        </g>
    </g>
</svg>`,
};
function signInMethods(account) {
  const google=account.identities?.find(item=>item.provider==='google');
  const email=(account.emailVerified && account.email) || account.emails?.[0];
  return `<h2>Способы входа</h2><div class="profile-sign-in-grid">
    <div class="profile-sign-in-card">${accountProviderIcons.google}<div><strong>Google</strong>
      <small>${google?'Подключён':'Не подключён'}</small>
      ${google?.email?`<span>${esc(google.email)}</span>`:''}</div></div>
    <div class="profile-sign-in-card"><svg class="profile-email-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg><div><strong>Код на почту</strong>
      <small>${email?'Доступен':'Нет подтверждённой почты'}</small>
      ${email?`<span>${esc(email)}</span>`:''}</div></div>
  </div>`;
}

let signInAccountRequest;
function loadSignInAccount() {
  const owner=state.account?.id || state.user?.id;
  if (signInAccountRequest?.owner===owner && signInAccountRequest) return signInAccountRequest.promise;
  const request={owner};
  request.promise=api('auth/session').then(({account})=>{
    if (!account && signInAccountRequest===request) signInAccountRequest=undefined;
    return account;
  }).catch(error=>{
    if (signInAccountRequest===request) signInAccountRequest=undefined;
    throw error;
  });
  signInAccountRequest=request;
  return request.promise;
}

function renderAthleteMetroChoices(picker) {
  const query=picker.querySelector('input[type=search]');
  const list=picker.querySelector('[data-athlete-metro-options]');
  list.innerHTML=coachMetroOptions(query.value,'athlete')+
    '<button type="button" class="metro-option" data-athlete-station="">Без станции</button>';
  for (const option of list.querySelectorAll('[data-athlete-station]')) {
    option.setAttribute('aria-pressed',String(option.dataset.athleteStation===picker.dataset.athleteStation));
  }
}

async function showAthleteSignIn(surface) {
  try {
    const account=await loadSignInAccount();
    if (surface.isConnected && account) {
      surface.innerHTML=signInMethods(account);
      return;
    }
  } catch {}
  finally { surface.removeAttribute('aria-busy'); }
  if (surface.isConnected) surface.querySelector('[role="status"]').textContent='Не удалось загрузить способы входа.';
}

async function showCoachAccount(surface) {
  const account=await loadSignInAccount();
  if (!surface.isConnected) return;
  if (!account) {
    surface.innerHTML='<h1>Профиль</h1><a class="button primary" href="/auth/start">Войти в аккаунт</a>';
    return;
  }
  const coach=coachApp ? state.ownCoach : null;
  const firstName=coachApp ? coach?.firstName : account.firstName;
  const lastName=coachApp ? coach?.lastName : account.lastName;
  const displayName=coach?.name||[firstName,lastName].filter(Boolean).join(' ')||(!coachApp && state.user?.name)||'Профиль';
  const photo=coach?.hasPhoto ? '/photo/'+encodeURIComponent(coach.id) : '';
  const initials=displayName.trim().split(/\s+/).slice(0,2).map(part=>part.charAt(0)).join('').toLocaleUpperCase('ru');
  const created=Number.isFinite(Date.parse(account.createdAt))
    ? new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeZone:'Europe/Moscow'}).format(new Date(account.createdAt)) : '—';
  surface.innerHTML=`<h1>Профиль</h1><article class="account-profile-card">
    <div class="account-identity">${photo?`<img class="account-portrait" src="${photo}" alt="Фото профиля">`:`<span class="account-initials" aria-hidden="true">${esc(initials)}</span>`}<h2>${esc(displayName)}</h2></div>
    <dl class="account-rows">
      <div><dt>Имя</dt><dd>${esc(firstName||'—')}</dd></div>
      <div><dt>Фамилия</dt><dd>${esc(lastName||'—')}</dd></div>
      ${coach?.patronymic?`<div><dt>Отчество</dt><dd>${esc(coach.patronymic)}</dd></div>`:''}
      <div><dt>Дата создания</dt><dd>${esc(created)}</dd></div>
    </dl>
    ${coach?`<section class="account-resume"><div class="row"><h2>Анкета тренера</h2><a class="button" href="#edit-profile">Редактировать</a></div><p class="tag">${esc(coach.sport)}</p>${coachResumeDetails(coach)}</section>`:''}
    <section class="account-methods">${signInMethods(account)}</section>
    ${profileActions()}</article>`;
}

function workspaceHome() {
  if (!coachApp) {
    return `<section class="athlete-home"><article class="athlete-home-hero">
      <h1>Найти тренера</h1><p>Выбери спорт, станцию метро и радиус поиска.</p>
      <a class="button primary" href="#search" data-start-search>Начать поиск</a>
    </article></section>`;
  }
  const coach=state.ownCoach;
  if (!coach) return '<article><h1>Анкета тренера</h1><p>Добавьте фото, специализацию и условия занятий.</p><a class="button primary" href="#edit-profile">Заполнить анкету</a></article>';
  const {viewers=0,past=0,upcoming=0,days=[]}=state.coachStats||{};
  const peak=Math.max(1,...days.flatMap(day=>[day.views,day.trainings]));
  const now=Date.now();
  const upcomingBookings=(state.bookings||[]).filter(booking=>Date.parse(booking.time)>now);
  const needsReply=upcomingBookings.filter(booking=>booking.status==='pending'&&!booking.agreed?.includes(state.user.id));
  const next=upcomingBookings.filter(booking=>booking.status==='confirmed')
    .sort((first,second)=>Date.parse(first.time)-Date.parse(second.time))[0];
  const name=coach.name||'Тренер';
  const initials=name.trim().split(/\s+/).slice(0,2).map(part=>part.charAt(0)).join('').toLocaleUpperCase('ru');
  return `<section class="coach-overview coach-dashboard">
    <article class="coach-dashboard-hero">
      <div class="coach-dashboard-identity">
        <div class="coach-dashboard-avatar" aria-hidden="true"><span>${esc(initials)}</span>
          ${coach.hasPhoto?`<img src="/photo/${encodeURIComponent(coach.id)}" alt="">`:''}
        </div>
        <div><h1>Кабинет тренера</h1><p class="coach-dashboard-name">${esc(name)}</p></div>
      </div>
      <div class="coach-dashboard-actions">
        <a class="button primary" href="#edit-profile">${menuIcons.pencil} Редактировать анкету</a>
        <a class="button" href="#chats">${workspaceIcons.chats} Чаты</a>
        <a class="button" href="#cabinet">${menuIcons['calendar-days']} Тренировки</a>
        <a class="button" href="#requests">${menuIcons['clipboard-list']} Заявки спортсменов</a>
      </div>
    </article>
    ${needsReply.length?`<article class="coach-dashboard-attention">
      <div><h2>Нужно ваше подтверждение <span class="tag">${needsReply.length}</span></h2>
      <p class="muted">Откройте тренировки, чтобы ответить спортсменам.</p></div>
      <a class="button primary" href="#cabinet/reply">Ответить на заявки</a>
    </article>`:''}
    <div class="coach-dashboard-summary">
      <article class="coach-next-training"><h2>Ближайшая тренировка</h2>
        ${next?`<p><strong>${date(next.time)}</strong></p><p class="muted">${esc(next.athleteName||'')} · ${money(next.price)}</p>
          <a class="button" href="#cabinet/upcoming">К расписанию</a>`:'<p class="muted">Подтверждённых тренировок пока нет.</p>'}
      </article>
      <section class="coach-publication" aria-labelledby="coach-publication-title">
        <h2 id="coach-publication-title">Публичная анкета</h2>
        ${reviewPanel() || '<p class="muted">Статус публикации пока недоступен.</p>'}
        <a class="button" href="#profile">Открыть профиль</a>
      </section>
    </div>
    <section aria-labelledby="coach-stats-title"><h2 id="coach-stats-title">Статистика</h2>
    <div class="coach-stat-cards"><article><strong>${viewers}</strong>Посетители анкеты за 7 дней</article><article><strong>${past}</strong>Прошедшие тренировки</article><article><strong>${upcoming}</strong>Предстоящие тренировки</article></div>
    <article class="coach-chart"><h3>Последние 7 дней</h3>
    ${!days.some(day=>day.views||day.trainings)?'<p class="muted">За последние 7 дней просмотров и тренировок пока нет.</p>':`
      <div class="coach-chart-key"><span>Просмотры анкеты</span><span>Тренировки</span></div>
      <ul>${days.map(({day,views,trainings})=>`<li aria-label="${day.slice(8)}.${day.slice(5,7)}: просмотры ${views}, тренировки ${trainings}">
        <div class="coach-chart-bars" aria-hidden="true"><div><small>${views}</small><i style="--height:${views/peak*100}%"></i></div><div><small>${trainings}</small><i style="--height:${trainings/peak*100}%"></i></div></div>
        <span aria-hidden="true">${day.slice(8)}.${day.slice(5,7)}</span></li>`).join('')}</ul>`}
    </article></section></section>`;
}
async function refreshNotifications() {
  if (!state?.user || document.hidden) return;
  const owner=state.user.id;
  const request=++notificationRequest;
  try {
    const {messages,unreadChats}=await api('notifications');
    if (request!==notificationRequest || state.user?.id!==owner) return;
    if (accountWorkspace && !adminSite && unreadSnapshot?.owner===owner && unreadChats>unreadSnapshot.count) {
      void playMessageSound();
      if (!view.querySelector('.chat-panel[data-chat-peer]')) {
        let alert=document.querySelector('.chat-live-alert');
        if (!alert) {
          alert=document.createElement('a');
          alert.className='chat-live-alert button';
          alert.href='#chats';
          alert.setAttribute('role','status');
          document.body.append(alert);
        }
        alert.textContent='Новое сообщение · Открыть чаты';
        clearTimeout(chatAlertTimer);
        chatAlertTimer=setTimeout(()=>alert.remove(),6000);
      }
    }
    unreadSnapshot={owner,count:unreadChats};
    const unreadSupport=messages.filter(item=>!item.read).length;
    const count=unreadSupport+unreadChats;
    for (const badge of document.querySelectorAll('[data-unread-badge]')) {
      badge.textContent=String(count);
      badge.hidden=!count;
    }
    for (const badge of document.querySelectorAll('[data-menu-unread]')) {
      const unread=badge.dataset.menuUnread==='chats'?unreadChats:unreadSupport;
      badge.textContent=String(unread);
      badge.hidden=!unread;
      badge.setAttribute('aria-label',`Непрочитанных: ${unread}`);
    }
    const supportBadge=document.querySelector('[data-support-unread]');
    if (supportBadge) {
      supportBadge.textContent=String(unreadSupport);
      supportBadge.hidden=!unreadSupport;
    }
  } catch (error) {
    if (error.status===401 && await recoverWorkspaceSession() && !state.user) render();
  }
}
function documentReviewCheck(profile) {
  return profile?.hasCertificate
    ? '<label class="admin-document-check"><input type="checkbox" name="documentsChecked"> Документы просмотрены и читаемы</label>'
    : '';
}
const adminProfilePage=document.body.hasAttribute('data-admin-profile');
function adminProfileHref(id,from='users') {
  return '/admin-profile.html?'+new URLSearchParams({id,from});
}
function adminProfileBack() {
  const from = new URLSearchParams(location.search).get('from');
  return '/account#'+(['overview','reviews'].includes(from)?from:'users');
}
function adminReviewQueue(queue,from) {
  return `<div class="admin-review-list">${queue.map(({profile})=>`
    <a class="admin-review-row" href="${esc(adminProfileHref(profile.id,from))}">
      ${profile.hasPhoto?`<span class="admin-review-avatar"><img alt="" src="/photo/${encodeURIComponent(profile.id)}"></span>`:`<span class="admin-review-avatar" aria-hidden="true">${menuIcons.users}</span>`}
      <span class="admin-row-name"><strong>${esc(profile.name)}</strong><small>${esc([profile.sport,profile.place].filter(Boolean).join(' · '))}</small></span>
      <span class="admin-review-chip">${profile.certificatePhotoCount || (profile.hasCertificate?1:0)} док.</span>
      <span class="admin-review-action">Открыть анкету <span aria-hidden="true">→</span></span>
    </a>`).join('') || '<p class="admin-queue-empty">Анкет на проверке пока нет.</p>'}</div>`;
}
async function showModeration(surface, tab) {
  if (tab==='users') return showAdminUsers(surface);
  const overview=tab==='overview';
  const [{queue=[],tickets=[],dialogs=[]}, users]=await Promise.all([
    api('moderation'), overview?api('moderation?view=users'):Promise.resolve(null)
  ]);
  if (!surface.isConnected) return;
  const stats=[
    ['На проверке',queue.length,'reviews',menuIcons['clipboard-list']],
    ['Профили',users?.total,'users',menuIcons.users],
    ['Открытые обращения',tickets.length,'support',menuIcons['life-buoy']],
    ['Диалоги',dialogs.length,'chats',workspaceIcons.chats]
  ];
  surface.innerHTML=`<div class="admin-page-heading"><div><h1>${overview?'Обзор':'Модерация анкет'}</h1>
    <p>${overview?'Анкеты тренеров, пользователи и поддержка.':'Просматривайте грамоты и принимайте решение о публикации анкеты.'}</p></div>
    ${overview?'<a class="button admin-shortcut" href="#users">Управление пользователями →</a>':''}</div>
    ${overview?`<div class="admin-metrics">${stats.map(([label,count,route,icon])=>`
      <a class="admin-metric" href="#${route}"><span class="admin-metric-icon">${icon}</span><strong>${count ?? '—'}</strong>
      <span>${label}</span></a>`).join('')}</div>`:''}
    <section class="admin-queue"><div class="admin-queue-heading"><h2>Очередь на проверку <span>${queue.length}</span></h2>
      ${overview?'<a href="#reviews">Вся очередь →</a>':''}</div>
      ${adminReviewQueue(overview?queue.slice(0,5):queue,tab)}</section>`;
}
const adminUsersFilters={q:'',page:1,order:'asc',status:''};
async function showAdminUsers(surface) {
  surface.innerHTML=`<div class="admin-page-heading"><div><h1>Пользователи</h1><p>Поиск анкет и управление аккаунтами.</p></div></div><article class="admin-user-search">
    <label>Поиск по ID или имени<input type="search" maxlength="100" placeholder="Например, 12 или Иванов" value="${esc(adminUsersFilters.q)}"></label>
    <label>Порядок по ID<select name="order">
      <option value="asc" ${adminUsersFilters.order==='asc'?'selected':''}>Сначала меньшие ID</option>
      <option value="desc" ${adminUsersFilters.order==='desc'?'selected':''}>Сначала большие ID</option>
    </select></label>
  </article><details class="admin-profile-section">
    <summary>Помочь с регистрацией</summary>
    <form class="admin-profile-edit" data-form="admin-registration">
      <label>Фамилия<input name="lastName" required maxlength="50"></label>
      <label>Имя<input name="firstName" required maxlength="50"></label>
      <label>Имя пользователя<input name="username" required pattern="[A-Za-z][A-Za-z0-9_]{2,31}"></label>
      <label>Почта<input type="email" name="email" required maxlength="254"></label>
      <button class="primary">Отправить код пользователю</button>
      <div data-registration-result aria-live="polite"></div>
    </form>
  </details><div class="location-tools admin-user-filters" aria-label="Фильтр пользователей">
    <button type="button" data-users-status="">Все пользователи</button>
    <button type="button" data-users-status="pending">На проверке <span data-pending-count></span></button>
  </div><div data-user-results></div>
`;
  const results=surface.querySelector('[data-user-results]');
  let version=0,timer;
  const load=async()=>{
    const request=++version;
    const query=new URLSearchParams({view:'users',...adminUsersFilters});
    const {users,page,pages,total,pendingCount,start}=await api('moderation?'+query);
    if (!surface.isConnected || request!==version) return;
    adminUsersFilters.page=page;
    surface.querySelector('[data-pending-count]').textContent=pendingCount ? `(${pendingCount})` : '';
    for (const filter of surface.querySelectorAll('[data-users-status]')) {
      const selected=filter.dataset.usersStatus===adminUsersFilters.status;
      filter.classList.toggle('primary',selected);
      filter.setAttribute('aria-pressed',String(selected));
    }
    results.innerHTML=`<p class="muted" role="status">Найдено: ${total}</p><div class="admin-user-grid">${users.map((user,index)=>`
      <a class="admin-user-row" href="${esc(adminProfileHref(user.id))}">
        <span class="admin-user-number"><span aria-label="Номер в списке">${start+index+1}.</span>
        <span class="admin-user-id">ID ${esc(user.profileNumber??'—')}</span></span>
        <span class="admin-user-copy"><strong>${esc(user.name)}</strong><small>${user.role==='coach'?'Тренер':'Спортсмен'}</small>
          <span class="admin-user-status" data-banned="${!!user.banned}">${user.banned?'Заблокирован':({pending:'На проверке',approved:'Опубликован',changes:'На доработке',rejected:'Отклонена',archived:'В архиве',draft:'Черновик'}[user.review?.status]||'Активен')}</span></span>
        ${backIcon}
      </a>`).join('')||'<p>Пользователи не найдены.</p>'}</div>
      ${pages>1?`<nav class="row admin-pagination" aria-label="Страницы пользователей">
        <button type="button" data-user-page="${page-1}" ${page===1?'disabled':''}>Назад</button>
        <span>Страница ${page} из ${pages}</span>
        <button type="button" data-user-page="${page+1}" ${page===pages?'disabled':''}>Далее</button>
      </nav>`:''}`;
    results.onclick=event=>{
      const button=event.target.closest('button');
      if (!button) return;
      if (button.dataset.userPage!==undefined) {
        adminUsersFilters.page=Number(button.dataset.userPage);
        void run(load);
      }
    };
  };
  surface.querySelector('input').addEventListener('input',event=>{
    adminUsersFilters.q=event.target.value.trim();
    adminUsersFilters.page=1;
    version++;
    clearTimeout(timer);
    timer=setTimeout(()=>{if(surface.isConnected) void run(load);},220);
  });
  surface.querySelector('select').addEventListener('change',event=>{
    clearTimeout(timer);
    adminUsersFilters.order=event.target.value;
    adminUsersFilters.page=1;
    void run(load);
  });
  for (const filter of surface.querySelectorAll('[data-users-status]')) {
    filter.addEventListener('click',()=>{
      clearTimeout(timer);
      adminUsersFilters.status=filter.dataset.usersStatus;
      adminUsersFilters.page=1;
      void run(load);
    });
  }
  await load();
}
function adminDisplayDate(value) {
  return value && Number.isFinite(new Date(value).getTime()) ? date(value) : '';
}
function adminAccountOverview({user,profiles=[],bookings=[],historyTotal=0,viewers7d}) {
  const fullName=[user.lastName,user.firstName,user.patronymic].filter(Boolean).join(' ');
  const born=user.birthDate ? user.birthDate.split('-').reverse().join('.') : user.birthYear;
  const facts=[['ФИО',fullName],['Дата рождения или год',born],['Регистрация',adminDisplayDate(user.createdAt)],
    ['Последняя активность',adminDisplayDate(user.lastSeen)]].filter(([,value])=>value);
  return `<section class="admin-profile-section admin-account-overview"><h2>Сведения об аккаунте</h2>
    <div class="admin-profile-stats">
      <div><strong>${bookings.length}</strong><span>Предстоящие тренировки</span></div>
      <div><strong>${historyTotal}</strong><span>Записи в истории</span></div>
      ${Number.isInteger(viewers7d)?`<div><strong>${viewers7d}</strong><span>Посетители анкеты за 7 дней</span></div>`:''}
    </div>
    ${facts.length?`<dl>${facts.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`:''}
    ${profiles.length?`<div class="admin-linked-profiles"><strong>Профили аккаунта</strong>
    ${profiles.map(profile=>profile.id===user.id
      ? `<span>${profile.role==='coach'?'Тренер':'Спортсмен'} · текущий</span>`
      : `<a href="${esc(adminProfileHref(profile.id))}">${profile.role==='coach'?'Тренер':'Спортсмен'}${profile.profileNumber!=null?' #'+esc(profile.profileNumber):''} →</a>`).join('')}</div>`:''}
  </section>`;
}
function renderAdminUserActions(page,{bookings,history=[],historyTotal=0,addRole,canAdd,user}) {
  const actions=page.querySelector('[data-admin-user-actions]');
  actions.innerHTML=`<section class="admin-profile-section admin-user-bookings"><h3>Предстоящие тренировки</h3>
    ${bookings.map(booking=>`<details class="admin-training-item">
      <summary><span><strong>${esc(booking.partnerName||'Участник')}</strong><small>${esc(date(booking.time))}</small></span><span class="admin-training-status" data-confirmed="${booking.status==='confirmed'}">${booking.status==='confirmed'?'Подтверждена':'На согласовании'}</span><span class="admin-training-chevron" aria-hidden="true">${backIcon}</span></summary>
      <form data-form="admin-booking" data-id="${esc(booking.id)}" data-version="${esc(booking.version)}">
        <label>Причина изменения<input name="reason" maxlength="300" required></label>
        ${timeInput(booking.time)}
        <div class="location-tools"><button type="submit" value="move">Перенести тренировку</button>
        <button type="submit" value="cancel">Отменить тренировку</button></div>
      </form></details>`).join('')||'<p class="muted">Тренировок пока нет.</p>'}</section>
    <details class="admin-profile-section admin-booking-history"><summary>История тренировок <span>${historyTotal}</span></summary>
      ${history.length?`<ul>${history.map(booking=>`<li><span><strong>${esc(booking.partnerName||'Участник')}</strong><small>${esc(adminDisplayDate(booking.time)||'Дата не указана')}</small></span><span class="admin-training-status">${esc(({confirmed:'Была подтверждена',cancelled:'Отменена',declined:'Отклонена',expired:'Истекла',completed:'Завершена',pending:'На согласовании'})[booking.status]||'Другая запись')}</span></li>`).join('')}</ul>
        ${historyTotal>history.length?`<p class="muted">Последние ${history.length} из ${historyTotal}</p>`:''}`:'<p class="muted">Записей пока нет.</p>'}
    </details>
    ${canAdd?`<form data-form="admin-profile" data-id="${esc(user.id)}" data-role="${addRole}">
      <button type="submit" value="add">Добавить анкету ${addRole==='coach'?'тренера':'спортсмена'}</button></form>`:''}`;
}
async function showAdminProfile(surface) {
  const id=new URLSearchParams(location.search).get('id');
  if (!id) { surface.textContent='Укажите анкету пользователя.'; return; }
  let details;
  try {
    details=await api('moderation?view=user&id='+encodeURIComponent(id));
  } catch (error) {
    surface.textContent=error.message;
    return;
  }
  if (!surface.isConnected) return;
  const {user}=details;
  const {profile,review}=user;
  surface.dataset.userId=user.id;
  const name=profile?.name||user.name||'Пользователь';
  const initials=name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toLocaleUpperCase('ru');
  const facts=(profile?[
    ['Вид спорта',profile.sport],['Метро',profile.place],['Специализация',profile.specialty],['Навыки',profile.skills],
    ['Опыт',profile.experience],['Стаж',profile.years],['Обучение и работа',profile.workHistory],['Сертификаты',profile.certificates],['Стоимость',Number.isFinite(profile.price)?money(profile.price):'']
  ]:[['Цель тренировок',user.goal],['Удобное метро',user.metro]]).filter(([,value])=>value!==undefined && value!==null && value!=='');
  document.title=name+' · Свой темп';
  surface.innerHTML=`<div class="admin-profile-header">
    <div class="admin-profile-avatar" aria-hidden="true">${esc(initials||'—')}</div>
    <div class="admin-profile-identity">
      <h1 id="admin-profile-title">${esc(name)}</h1>
      <p>${user.profileNumber!=null?`<span>ID #${esc(user.profileNumber)}</span>`:""}<span>${user.role==='coach'?'Тренер':'Спортсмен'}</span>
        <span class="admin-user-status" data-banned="${!!user.banned}">${user.banned?'Заблокирован':({pending:'На проверке',approved:'Опубликована',changes:'На доработке',archived:'В архиве',rejected:'Отклонена',draft:'Черновик'}[review?.status]||'Активен')}</span></p>
    </div>
  </div><div class="admin-profile-body">
    <div class="admin-profile-main">
    ${facts.length||profile?.hasPhoto?`<section class="admin-profile-section admin-profile-overview"><h2>Данные анкеты</h2>
      <div class="admin-profile-overview-grid ${profile?.hasPhoto?'has-portrait':''}">
        ${profile?.hasPhoto?`<a class="admin-portrait-link" href="/photo/${encodeURIComponent(user.id)}" target="_blank" rel="noopener" aria-label="Открыть фото в полном размере"><img class="admin-profile-photo" src="/photo/${encodeURIComponent(user.id)}" alt="Фото тренера"></a>`:''}
        ${facts.length?`<dl>${facts.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`:''}
      </div></section>`:''}
    ${profile?.hasCertificate?`<section class="admin-profile-section"><h3>Документы</h3><div class="trainer-certificates">${coachCertificateLinks(profile,20)}</div></section>`:''}
    ${adminAccountOverview(details)}
    <div data-admin-user-actions><p class="muted">Загружаем тренировки…</p></div>
    <details class="admin-profile-section admin-profile-controls"><summary>Управление аккаунтом ${backIcon}</summary>
      <form class="admin-profile-edit" data-form="admin-profile-details" data-id="${esc(user.id)}">
        <label>Фамилия<input name="lastName" value="${esc(user.lastName||'')}" required maxlength="60"></label>
        <label>Имя<input name="firstName" value="${esc(user.firstName||'')}" required maxlength="60"></label>
        <label>Отчество<input name="patronymic" value="${esc(user.patronymic||'')}" maxlength="60"></label>
        ${user.role==='athlete'?`<label>Дата рождения<input type="date" name="birthDate" value="${esc(user.birthDate||'')}"></label>`:''}
        <button class="primary">Сохранить данные профиля</button>
      </form>
      <form data-form="admin-manage-account" data-action="email" data-id="${esc(user.id)}">
        <label>Новая основная почта<input type="email" name="email" required maxlength="254"></label>
        <p class="muted">Пользователь сначала добавляет и подтверждает этот адрес в своём аккаунте.</p>
        <button>Сменить основную почту</button>
        <p data-account-result role="status"></p>
      </form>
      <form data-form="admin-account-ban" data-id="${esc(user.id)}" data-banned="${!user.banned}">
        <button>${user.banned?'Разблокировать':'Заблокировать аккаунт'}</button>
      </form>
      <form class="admin-danger" data-form="admin-manage-account" data-action="delete" data-id="${esc(user.id)}">
        <p>Удаление затронет аккаунт и все его анкеты.</p>
        <label>Введите «УДАЛИТЬ»<input name="confirm" required pattern="УДАЛИТЬ" autocomplete="off"></label>
        <button>Удалить аккаунт</button>
        <p data-account-result role="status"></p>
      </form></details></div>
    ${profile&&review?`<aside class="admin-profile-section admin-profile-moderation" aria-label="Модерация анкеты">
      <h2>Модерация</h2>
    ${review?.time || review?.text?`<div class="admin-review-note">${review.time?`<small>Последнее решение · ${esc(adminDisplayDate(review.time))}</small>`:""}${review.text?`<p>${esc(review.text)}</p>`:""}</div>`:''}
    ${['pending','approved'].includes(review?.status)?`
      <form data-form="moderation-review" data-id="${esc(user.id)}" data-version="${review.version}">
        ${review.status==='pending'?documentReviewCheck(profile):''}
        <label>Причина решения<textarea name="text" maxlength="1500" placeholder="Что тренеру нужно исправить"></textarea></label>
        <div class="location-tools">${review.status==='pending'?'<button class="primary" value="approved">Одобрить</button>':''}
        <button value="changes">Вернуть на доработку</button>
        </div><p data-review-result role="status"></p>
      </form>`:''}
    ${profile?`<form data-form="admin-profile" data-id="${esc(user.id)}" data-version="${review.version}">
      <button type="submit" value="${review.status==='archived'?'restore':'archive'}">${review.status==='archived'?'Вернуть из архива':'Убрать анкету в архив'}</button></form>`:''}
    </aside>`:''}</div>`;
  renderAdminUserActions(surface,details);
}
async function showAdminChats(surface) {
  const {dialogs=[]}=await api('moderation');
  if (!surface.isConnected) return;
  surface.innerHTML=`<h1>Чаты пользователей</h1><div class="chat-list">${dialogs.map(dialog=>`
    <a class="chat-preview" href="#chat/${encodeURIComponent(dialog.coachId)}/${encodeURIComponent(dialog.athleteId)}">
      <span class="chat-avatar"><span class="chat-avatar-shape"></span></span>
      <span class="chat-preview-copy"><strong>${esc(dialog.athleteName)} ↔ ${esc(dialog.coachName)}</strong><small>${esc(dialog.last||'')}</small></span>
      <span class="chat-preview-meta">${dialog.time?chatPreviewDay.format(dialog.time):''}</span>
    </a>`).join('')||'<p class="muted">Диалогов пока нет.</p>'}</div>`;
}
function adminSupportReadKey(userId) {
  const admin=state.account?.id||state.user?.id;
  return admin?`svoy-admin-support-read:${admin}:${userId}`:'';
}
function adminSupportUnread(item) {
  const key=adminSupportReadKey(item.userId);
  try { return Number(item.lastPendingAt)>Number(key && localStorage.getItem(key)); }
  catch { return Boolean(item.lastPendingAt); }
}
function markAdminSupportRead(userId,messages) {
  if (document.hidden) return;
  const key=adminSupportReadKey(userId);
  if (!key) return;
  const last=messages.reduce((time,message)=>message.sender===userId?Math.max(time,Number(message.time)||0):time,0);
  try {
    if (last>Number(localStorage.getItem(key))) localStorage.setItem(key,String(last));
  } catch {}
}
async function showAdminSupport(surface) {
  const {threads,reports}=await api('moderation?view=support');
  if (!surface.isConnected) return;
  const preview=(item,report=false)=>`<a class="chat-preview" href="#support/${encodeURIComponent(item.userId)}${report?'/'+encodeURIComponent(item.id):''}">
      <span class="chat-avatar"><span class="chat-avatar-shape"></span></span>
      <span class="chat-preview-copy"><strong>${esc(item.name||'Пользователь')}</strong><small>${esc(item.text||'')}</small></span>
      <span class="chat-preview-meta">${item.time?chatPreviewDay.format(item.time):''}
        ${!report&&adminSupportUnread(item)?'<span class="chat-unread" aria-label="Новое сообщение">Новое</span>':''}</span>
    </a>`;
  const html=`<h1>Обращения</h1>
    ${reports.length?`<h2>Жалобы</h2><div class="chat-list">${reports.map(item=>preview(item,true)).join('')}</div>`:''}
    <h2>Диалоги с поддержкой</h2><div class="chat-list">${threads.map(item=>preview(item)).join('')||'<p class="chat-empty">Обращений пока нет.</p>'}</div>`;
  if (surface.dataset.content!==html) {
    surface.innerHTML=html;
    surface.dataset.content=html;
  }
}

const adminChatBookings=new WeakMap();
function openAdminBookingEditor(panel) {
  const dialog=panel.querySelector('[data-admin-booking-editor]');
  const content=dialog.querySelector('[data-booking-editor-content]');
  const {bookings,athleteName,peer}=adminChatBookings.get(panel)||{bookings:[]};
  content.innerHTML=bookings.map(booking=>`<details class="admin-chat-booking">
    <summary><strong>${esc(date(booking.time))}</strong> <small>${booking.status==='confirmed'?'Подтверждена':'На согласовании'}</small></summary>
    <form data-form="admin-booking" data-id="${esc(booking.id)}" data-version="${esc(booking.version)}">
      ${timeInput(booking.time)}
      <label>Дополнительные детали<textarea name="details" rows="3" maxlength="600" placeholder="Место встречи, ориентир или что взять с собой">${esc(booking.details||'')}</textarea></label>
      <label>По чьей просьбе<select name="requestedBy">
        <option value="">Не указано</option>
        <option value="athlete">Спортсмен · ${esc(athleteName||'')}</option>
        <option value="coach">Тренер · ${esc(peer?.name||'')}</option>
      </select></label>
      <label>Причина изменения<input name="reason" maxlength="300" required></label>
      <div class="admin-booking-buttons">
        <button type="submit" class="primary" value="edit">Сохранить изменения</button>
        <button type="submit" value="cancel">Отменить тренировку</button>
      </div>
      <p role="status" data-booking-result></p>
    </form></details>`).join('')||'<p class="muted">Предстоящих тренировок нет.</p>';
  if (bookings.length===1) content.querySelector('details').open=true;
  if (!dialog.open) dialog.showModal();
}
function openAdminChat(coach,athlete,supportUser='',report='') {
  setWorkspaceDockVisible(false);
  view.innerHTML=`<section class="chat-panel admin-chat-panel" data-chat-peer="${esc(coach)}" data-admin-athlete="${esc(athlete)}" data-admin-support="${esc(supportUser)}" data-report-id="${esc(report)}">
    <header class="chat-header"><a class="button chat-back" href="${supportUser?'#support':'#chats'}" aria-label="${supportUser?'К обращениям':'К списку чатов'}">${backIcon}</a>
      <div class="chat-peer-heading"><span class="chat-peer-copy"><strong data-admin-chat-title>Диалог</strong></span></div>
      ${supportUser?'':'<button type="button" class="admin-chat-training-button" data-open-admin-bookings disabled>Тренировки</button>'}
    </header>
    ${report?`<div class="admin-support-report" hidden><strong data-report-title></strong>
      <button type="button" data-view-evidence>Переписка по жалобе</button>
      <dialog class="chat-contact-dialog"><form method="dialog"><button aria-label="Закрыть переписку">Закрыть</button></form><div data-evidence></div></dialog>
    </div>`:''}
    <div class="chat-messages" data-chat-messages role="log" aria-label="Сообщения" tabindex="0"><p class="chat-empty">Загружаем переписку…</p></div>
    <p data-chat-status role="status"></p>
    <form class="chat-compose" data-form="admin-chat-send" hidden>
      <textarea name="text" aria-label="Сообщение" placeholder="${supportUser?'Ответ поддержки…':'Сообщение от администратора…'}" rows="1" maxlength="1500" required></textarea>
      <button type="submit" class="primary" aria-label="${report?'Ответить и закрыть жалобу':'Отправить сообщение'}">↑ <span class="chat-send-label">${report?'Ответить и закрыть':'Отправить'}</span></button>
    </form>
    ${supportUser?'':`<dialog class="chat-contact-dialog admin-booking-editor" data-admin-booking-editor aria-labelledby="admin-booking-editor-title">
      <form method="dialog" class="admin-booking-editor-head"><h2 id="admin-booking-editor-title">Тренировки в этом чате</h2><button aria-label="Закрыть">×</button></form>
      <div data-booking-editor-content></div>
    </dialog>`}</section>`;
  const panel=view.firstElementChild;
  const form=panel.querySelector('.chat-compose');
  panel.querySelector('[data-open-admin-bookings]')?.addEventListener('click',()=>openAdminBookingEditor(panel));
  form.elements.text.addEventListener('keydown',event=>{
    if(!enterToSend || event.key!=='Enter'||event.shiftKey||event.isComposing||event.repeat) return;
    event.preventDefault();
    if(!form.querySelector('button').disabled) form.requestSubmit();
  });
  panel.querySelector('[data-view-evidence]')?.addEventListener('click',async()=>{
    const dialog=panel.querySelector('dialog');
    const content=dialog.querySelector('[data-evidence]');
    content.textContent='Загружаем переписку…';
    dialog.showModal();
    try {
      const result=await api('moderation/conversation?ticket='+encodeURIComponent(report));
      content.innerHTML=adminChatMessages(result.messages,()=>false);
    } catch (error) {
      content.textContent=error.message;
    }
  });
  void run(()=>loadAdminChat(panel));
  chatTimer=window.setInterval(()=>{if(panel.isConnected && !document.hidden) void loadAdminChat(panel).catch(()=>{});},10000);
}
async function loadAdminChat(panel) {
  const history=panel.querySelector('[data-chat-messages]');
  const supportUser=panel.dataset.adminSupport;
  const reportId=panel.dataset.reportId;
  const query=new URLSearchParams(supportUser?
    {supportUser,report:reportId}:{peer:panel.dataset.chatPeer,athlete:panel.dataset.adminAthlete});
  const request=Number(panel.dataset.request||0)+1;
  panel.dataset.request=String(request);
  const data=await api('moderation/conversation?'+query);
  if (!panel.isConnected || Number(panel.dataset.request)!==request) return;
  const {messages,peer,athleteName,canReply,report}=data;
  if (!supportUser) {
    adminChatBookings.set(panel,{bookings:data.bookings||[],athleteName,peer});
    panel.querySelector('[data-open-admin-bookings]').disabled=false;
  }
  panel.querySelector('[data-admin-chat-title]').textContent=supportUser?(data.name||'Пользователь'):athleteName+' ↔ '+peer.name;
  panel.querySelector('.chat-compose').hidden=supportUser?Boolean(reportId&&(!report||report.closed)):!canReply;
  const reportBar=panel.querySelector('.admin-support-report');
  if (reportBar && report) {
    reportBar.hidden=false;
    reportBar.querySelector('[data-report-title]').textContent='Жалоба'+(report.subjectNumber?` на профиль #${report.subjectNumber}`:'')+(report.closed?' · закрыта':'');
    reportBar.querySelector('button').hidden=Boolean(report.closed||!report.peerId);
  }
  const html=adminChatMessages(messages,message=>supportUser?message.sender==='support':message.admin||message.sender===peer.id);
  if (history.dataset.content!==html) {
    const nearBottom=!history.dataset.content||history.scrollHeight-history.scrollTop-history.clientHeight<60;
    history.innerHTML=html;
    history.dataset.content=html;
    if (nearBottom) history.scrollTop=history.scrollHeight;
  }
  if (supportUser && history.scrollHeight-history.scrollTop-history.clientHeight<60) {
    markAdminSupportRead(supportUser,messages);
  }
}
function adminChatMessages(messages,isOwn) {
  let previousDay='';
  return messages.map(message=>{
    const day=message.time?chatThreadDay.format(message.time):'';
    const separator=day && day!==previousDay?`<div class="chat-day"><span>${day}</span></div>`:'';
    previousDay=day;
    const right=isOwn(message)?' own':'';
    return `${separator}<div class="chat-line${right}"><div class="chat-message${right}">${message.name?`<strong>${esc(message.name)}</strong>`: ''}
      <p>${esc(message.text)}</p>${message.time?`<small class="chat-message-meta">${chatPreviewTime.format(message.time)}</small>`:''}</div></div>`;
  }).join('')||'<p class="chat-empty">Сообщений пока нет.</p>';
}
function render() {
  document.querySelector('.chat-live-alert')?.remove();
  stopCoachCamera();
  stopChatUpdates();
  const [route,id,from,sourceId,sourceTab] = page();
  if (!adminSite && route==='moderation') {
    location.replace(accountWorkspace?'#home':'/');
    return;
  }

  if (adminProfilePage) {
    setWorkspaceDockVisible(false);
    nav.innerHTML='';
    document.querySelector('header a').href=adminProfileBack();
    if (!state.isAdmin) {
      view.innerHTML='<article><h1>Вход для администраторов</h1><a class="button primary" href="/auth/start">Войти</a></article>';
      return;
    }
    view.innerHTML=`<p><a class="admin-profile-back" href="${adminProfileBack()}">← К списку</a></p><section class="admin-user-page"><p role="status">Загружаем анкету…</p></section>`;
    void run(()=>showAdminProfile(view.querySelector('.admin-user-page')));
    return;
  }
  const user = state.user;
  const account = state.account;
  if (accountWorkspace && !adminSite) syncChatEvents(user?.needsAthleteProfile || user?.needsCoachProfile ? null : user);
  if (!accountWorkspace && !coachApp && route==='catalog') {
    location.replace('/account#catalog');
    return;
  }
  if (!coachApp && ['find','trainers'].includes(route)) {
    location.replace(route==='trainers' && user?.role==='athlete' ? '/account#catalog' : '#search');
    return;
  }
  document.body.toggleAttribute('data-coach-onboarding',coachApp && !!user?.needsCoachProfile);
  const coachCabinet=coachApp && !!user && !user.needsCoachProfile;
  if (coachCabinet && !accountWorkspace) {
    const coachRoutes=['home','cabinet','requests','chats','chat','profile','edit-profile','settings','notifications','moderation'];
    location.replace(workspaceUrl+(coachRoutes.includes(route)?location.hash:'#home'));
    return;
  }
  const sideMenu = user && !adminSite && (!coachApp || coachCabinet) ? `<button type="button" data-open-menu aria-controls="athlete-menu" aria-expanded="false">${menuIcons.menu} Меню <span data-unread-badge hidden></span></button>
    <dialog id="athlete-menu" class="athlete-drawer" aria-label="${coachApp?'Меню тренера':'Меню спортсмена'}"><div class="drawer-header"><strong>Меню</strong><button type="button" data-close-menu aria-label="Закрыть меню">${menuIcons.x}</button></div>
    <div class="drawer-links">
      <a class="button" href="${accountHref('home')}" ${route==='home'?'aria-current="page"':''}>${workspaceIcons.home}<span>Главная</span></a>
      <a class="button" href="${accountHref('chats')}" ${route==='chats'||route==='chat'?'aria-current="page"':''}>${workspaceIcons.chats}<span>Чаты</span><span data-menu-unread="chats" hidden></span></a>
      <a class="button" href="${accountHref('profile')}" ${route==='profile'?'aria-current="page"':''}>${workspaceIcons.profile}<span>Мой профиль</span></a>
      ${coachApp?`<a class="button" href="#edit-profile"> ${menuIcons.pencil}<span>Редактировать анкету</span></a><a class="button" href="#requests" ${route==='requests'?'aria-current="page"':''}>${menuIcons['clipboard-list']}<span>Заявки спортсменов</span></a>`:`<a class="button" href="/account#search" data-start-search>${menuIcons.search}<span>Найти тренера</span></a><a class="button" href="/account#catalog">${menuIcons.users}<span>Все тренеры</span></a><a class="button" href="/account#requests">${menuIcons['clipboard-list']}<span>Мои заявки</span></a>`}
      <a class="button" href="${coachApp?'#cabinet':'/#cabinet'}">${menuIcons['calendar-days']}<span>Мои тренировки</span></a><a class="button" href="${workspaceUrl}#chat/support">${menuIcons['life-buoy']}<span>Поддержка</span><span data-menu-unread="support" hidden></span></a></div></dialog>` : '';
  const showWorkspaceNav=accountWorkspace && (user || state.isAdmin) && !(coachApp && user?.needsCoachProfile && !state.isAdmin);
  setWorkspaceDockVisible(!!showWorkspaceNav);
  nav.innerHTML = adminSite && !state.isAdmin ? '<a class="button" href="/auth/start">Войти</a>' : showWorkspaceNav
    ? workspaceNav(route)+sideMenu
    : coachApp && user?.needsCoachProfile ? '' : user && !coachApp ? sideMenu : account ? '<a class="button" href="/account#profile">Профиль</a><button data-logout>Выйти</button>' : coachApp ? '' :
    '<a class="button" href="/auth/start">Войти</a><a class="button primary" href="/auth/start?mode=register">Регистрация</a>';
  if (accountWorkspace) document.querySelector('header a')?.setAttribute('href',showWorkspaceNav?(adminSite?'#overview':'#home'):'/');
  void refreshNotifications();
  const accountRoute=['profile','edit-profile','settings','chat','chats','notifications','moderation'].includes(route);
  if (!accountWorkspace && accountRoute && (user || state.isAdmin)) {
    location.replace(workspaceUrl+location.hash);
    return;
  }
  if (showWorkspaceNav && route==='home' && !adminSite) { view.innerHTML=workspaceHome(); return; }
  if (accountWorkspace && adminSite && !state.isAdmin) {
    view.innerHTML='<article><h1>Вход для администраторов</h1><a class="button primary" href="/auth/start">Войти</a></article>';
    return;
  }
  if (accountWorkspace && adminSite && ['chat','chats'].includes(route)) {
    if (!state.isAdmin) {
      view.innerHTML='<article><h1>Чаты пользователей</h1><p>Раздел доступен администраторам.</p><a class="button" href="/auth/start">Войти</a></article>';
      return;
    }
    if (route==='chat' && id && from) { openAdminChat(id,from); return; }
    view.innerHTML='<section class="chat-inbox" data-admin-chats><p role="status">Загружаем чаты…</p></section>';
    void run(()=>showAdminChats(view.querySelector('[data-admin-chats]')));
    return;
  }
  if (accountWorkspace && adminSite && state.isAdmin) {
    if (route==='support' && id) { openAdminChat('','',id,from||''); return; }
    if (route==='support') {
      view.innerHTML='<section class="chat-inbox" data-admin-support-list><p role="status">Загружаем обращения…</p></section>';
      const surface=view.firstElementChild;
      void run(()=>showAdminSupport(surface));
      chatTimer=window.setInterval(()=>{if(surface.isConnected && !document.hidden) void showAdminSupport(surface).catch(()=>{});},10000);
      return;
    }
    view.innerHTML='<section class="admin-workspace" data-moderation><p role="status">Загружаем данные…</p></section>';
    void run(()=>showModeration(view.querySelector('[data-moderation]'),route==='reviews'?'reviews':route==='users'?'users':'overview'));
    return;
  }

  if (showWorkspaceNav && route==='settings') {
    const options=(name,choices,selected)=>choices.map(([value,label])=>`<label>
      <input type="radio" name="${name}" data-workspace-${name} value="${value}" ${value===selected?'checked':''}><span>${label}</span></label>`).join('');
    view.innerHTML=`<section class="workspace-settings"><h1>Настройки</h1>
      <article class="appearance-settings"><h2>Оформление</h2>
      <fieldset><legend>Тема</legend><div class="appearance-segments">${options('theme',[['system','Системная'],['light','Светлая'],['dark','Тёмная']],chosenTheme||'system')}</div></fieldset>
      <fieldset><legend>Размер текста</legend><div class="appearance-segments appearance-fonts">${options('text',[['normal','Обычный'],['large','Крупный'],['xlarge','Очень крупный']],chosenTextSize||'normal')}</div></fieldset>
      <label class="settings-toggle"><span><strong>Меньше анимации</strong><small>Убирает анимацию переходов и смены темы.</small></span><input type="checkbox" role="switch" data-workspace-motion ${limitMotion?'checked':''}></label>
      </article>${pushSettingsPanel()}
      <article><h2>Чаты</h2>
        <label class="settings-toggle"><span><strong>Отправлять по Enter</strong><small>При выключении Enter добавляет новую строку.</small></span><input type="checkbox" role="switch" data-workspace-enter ${enterToSend?'checked':''}></label>
      </article>
      <article><h2 id="settings-account">Аккаунт</h2><nav class="settings-links" aria-labelledby="settings-account">
        <a class="button" href="#profile">${workspaceIcons.profile}<span><strong>Мой профиль</strong><small>Личные данные и способы входа</small></span>${backIcon}</a>
        <a class="button" href="#chat/support">${workspaceIcons.chats}<span><strong>Поддержка</strong><small>Открыть чат с поддержкой</small></span>${backIcon}</a>
      </nav></article></section>`;
    void syncPushSettings();
    return;
  }
  if (accountWorkspace && route==='notifications' && user) {
    location.replace('#chat/support'); return;
  }
  if (accountWorkspace && !coachApp && route==='catalog') {
    view.innerHTML=catalogPage();
    updateCatalog();
    return;
  }
  if (accountWorkspace && !user && !account) {
    view.innerHTML=coachApp?`<article class="coach-sign-in"><h1>Кабинет тренера</h1>
      <div class="coach-landing-actions"><a class="button primary" href="/auth/start">Войти</a></div></article>`:
      '<article class="athlete-sign-in"><h1>Кабинет спортсмена</h1><a class="button primary" href="/auth/start">Войти</a></article>'; return;
  }
  if (coachApp && !user && !account) { view.innerHTML=coachHome(); return; }
  if (coachCabinet && route==='requests') { view.innerHTML=trainingRequestsPage(id); return; }
  if (coachCabinet && route==='profile') {
    view.innerHTML='<section class="account-settings" data-account-settings><h1>Профиль</h1><p role="status">Загружаем настройки…</p></section>';
    void run(()=>showCoachAccount(view.querySelector('[data-account-settings]')));
    return;
  }
  if (coachApp && user && (route==='edit-profile'||user.needsCoachProfile)) {
    view.innerHTML = state.coaches.some(coach=>coach.id===user.id && coach.samplePhoto)
      ? '<article><h1>Анкета тренера</h1><p>Это пример анкеты.</p></article>' : coachProfile();
    return;
  }
  if (['chat','chats'].includes(route) && user && !user.needsAthleteProfile) {
    openChatPage(route==='chat'?id:'');
    return;
  }
  if (coachApp) {
    view.innerHTML = !user ? chooseRole(null) : route==='cabinet' ? cabinet(id) : workspaceHome();
    return;
  }
  if (route==='trainer') {
    view.innerHTML=trainerPage(id,from,sourceId,sourceTab);
    if (state.coaches.some(coach=>coach.id===id && !coach.samplePhoto)) void api('profile-view',{id}).catch(()=>{});
    return;
  }
  if (route==='search') {
    if (!accountWorkspace && user?.role==='athlete') {
      location.replace(workspaceUrl+location.hash);
      return;
    }
    if (id==='sport' && from) {
      const sport=sportChoices().find(item=>encodeURIComponent(item)===from);
      if (sport) {
        if (sport==='Другое') {resetSearch('',true); location.replace('#search/custom');}
        else {resetSearch(sport); location.replace('#search/area');}
        return;
      }
    }
    const step=permittedSearchStep(id);
    if (id && step!==id) {
      location.replace(step?'#search/'+step:'#search');
      return;
    }
    view.innerHTML=searchPage(step);
    if (step==='results') renderSearchResults();
    else updateSearch();
    return;
  }
  if (!accountWorkspace && ((!user && !account) || (['', 'trainers', 'how', 'find', 'android', 'sports', 'checklist', 'faq'].includes(route)))) {
    if (!user && new URLSearchParams(location.search).has('auth')) {
      view.innerHTML = '<a class="button primary" href="/auth/start">Повторить вход</a>';
    } else {
      view.innerHTML = landing();
      const section = ['how','android','sports','checklist','faq'].includes(route) && document.getElementById(route);
      if (section) section.scrollIntoView();
      else window.scrollTo(0,0);
    }
    return;
  }
  if (account && !user) { view.innerHTML=chooseRole(id); return; }
  if (user.needsAthleteProfile || (!coachApp && (['profile','settings'].includes(route) || accountWorkspace && !route))) {
    view.innerHTML=athleteProfile();
    void showAthleteSignIn(view.querySelector('[data-profile-sign-in]'));
    return;
  }
  if (route==='new-request' && user.role==='athlete') {
    view.innerHTML=trainingRequestPage(id);
    if (id==='trainers') updateRequestTrainers(requestDraft());
    return;
  }
  if (route==='request' && user.role==='athlete') {
    view.innerHTML=requestDetail(id,from);
    const request = state.trainingRequests?.find(item=>item.id===id);
    if (request && from==='trainers') updateRequestTrainers(request);
    return;
  }
  if (route==='requests') { view.innerHTML=trainingRequestsPage(); return; }
  view.innerHTML = route==='book'&&user.role==='athlete'?book(id):cabinet();
}
function move(hash) {
  if (location.hash===hash) render(); else location.hash=hash;
}
async function run(task) {
  notice.textContent='';
  try { await task(); } catch(error) { notice.textContent=error.message; notice.scrollIntoView({block:'nearest'}); }
}
async function encodePhoto(file, documentImage=false) {
  if (file.size > 10 * 1024 * 1024 || !['image/jpeg','image/png','image/webp'].includes(file.type)) {
    throw new Error('Выберите JPG, PNG или WebP до 10 МБ');
  }
  let image,url;
  try { image=await createImageBitmap(file); }
  catch {
    url=URL.createObjectURL(file);
    image=new Image();
    image.src=url;
    try { await image.decode(); }
    catch { URL.revokeObjectURL(url); throw new Error('Не удалось открыть изображение'); }
  }
  try {
    const canvas = document.createElement('canvas');
    const side = Math.min(image.width,image.height);
    const scale = Math.min(1,1100/Math.max(image.width,image.height));
    canvas.width = documentImage?Math.max(1,Math.round(image.width*scale)):512;
    canvas.height = documentImage?Math.max(1,Math.round(image.height*scale)):512;
    const context = canvas.getContext('2d',{alpha:false});
    context.fillStyle = '#ffffff';
    context.fillRect(0,0,canvas.width,canvas.height);
    if (documentImage) context.drawImage(image,0,0,canvas.width,canvas.height);
    else context.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,512,512);
    const encoded = encodePortrait(canvas,documentImage ? .82 : .86);
    if (encoded.length>390000) throw new Error('Изображение слишком большое. Попробуйте другое.');
    return encoded;
  } finally { image.close?.(); if (url) URL.revokeObjectURL(url); }
}
const coachPhotoState = new WeakMap();
let cameraStream, cameraRequest=0;
function encodePortrait(canvas,quality=.86) {
  let webp='';
  try { webp=canvas.toDataURL('image/webp',quality); } catch {}
  const data=webp.startsWith('data:image/webp;base64,')?webp:canvas.toDataURL('image/jpeg',.84);
  const photo=data.split(',')[1];
  if (!photo || photo.length>390000) throw new Error('Фото слишком большое. Попробуйте другое.');
  return photo;
}
function setCoachPhoto(form,photo) {
  const preview = form.querySelector('#photo-preview');
  coachPhotoState.set(form,photo);
  preview.src='data:image/'+(photo.startsWith('/9j/')?'jpeg':'webp')+';base64,'+photo;
  preview.hidden=false;
  form.querySelector('#photo-placeholder').hidden=true;
  form.querySelector('[data-photo-status]').textContent='Фото добавлено';
}
let cameraScanTimer;
let readCameraFrame;
function stopCoachCamera() {
  cameraRequest++;
  clearInterval(cameraScanTimer);
  readCameraFrame=undefined;
  cameraStream?.getTracks().forEach(track=>track.stop());
  cameraStream=null;
}
window.addEventListener('pagehide',stopCoachCamera);
async function openProfileCamera(dialog) {
  const status=dialog.querySelector('[data-camera-status]');
  const video=dialog.querySelector('video');
  const capture=dialog.querySelector('[data-camera-capture]');
  capture.disabled=true;
  dialog.dataset.face='loading';
  status.textContent='Запрашиваем доступ к камере…';
  dialog.showModal();
  const request=++cameraRequest;
  dialog.addEventListener('close',stopCoachCamera,{once:true});
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error();
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});
    if (request!==cameraRequest || !dialog.open || !dialog.isConnected) {stream.getTracks().forEach(track=>track.stop()); return;}
    cameraStream=stream;
    video.srcObject=stream;
    await video.play();
    if (request!==cameraRequest || !dialog.open) return;
    status.textContent='Загружаем проверку кадра…';
    const {createFaceFrameReader}=await import('/assets/profile-face-detector.js');
    if (request!==cameraRequest || !dialog.open) return;
    readCameraFrame=createFaceFrameReader();
    const check=()=>{
      if (request!==cameraRequest || !dialog.open) return;
      try { updateCameraFrame(dialog,readCameraFrame(video)); }
      catch {
        stopCoachCamera();
        updateCameraFrame(dialog,'unavailable');
      }
    };
    cameraScanTimer=setInterval(check,260);
    check();
  } catch {
    if (request!==cameraRequest) return;
    stopCoachCamera();
    if (dialog.open) updateCameraFrame(dialog,'unavailable');
  }
}
function updateCameraFrame(dialog,face) {
  if (dialog.dataset.face===face) return;
  const messages={
    missing:'Лицо не видно. Посмотрите в камеру.',
    adjust:'Лицо видно частично или смещено. Можно сделать фото или выровнять кадр.',
    ready:'Лицо в круге. Можно сделать фото.',
    unavailable:'Камера или проверка кадра недоступна. Выберите фото из файлов.'
  };
  dialog.dataset.face=face;
  dialog.querySelector('[data-camera-capture]').disabled=face!=='ready' && face!=='adjust';
  dialog.querySelector('[data-camera-status]').textContent=messages[face];
}
function cameraPortrait(dialog) {
  const video=dialog.querySelector('video');
  const face=readCameraFrame?.(video);
  if (!face) return;
  updateCameraFrame(dialog,face);
  if (face==='missing') return;
  const side=Math.min(video.videoWidth,video.videoHeight);
  if (!side) return;
  const crop=side*.82;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const context=canvas.getContext('2d');
  context.translate(512,0);
  context.scale(-1,1);
  context.drawImage(video,(video.videoWidth-crop)/2,(video.videoHeight-crop)/2,crop,crop,0,0,512,512);
  return encodePortrait(canvas);
}
function captureCoachPhoto(form) {
  const dialog=form.querySelector('dialog');
  const photo=cameraPortrait(dialog);
  if (!photo) return;
  form.querySelector('#coach-photo').value='';
  setCoachPhoto(form,photo);
  dialog.close();
}
function coachHasPhoto(form) {
  const card=form.querySelector('[data-existing-photo]');
  if (coachPhotoState.has(form) || card.dataset.existingPhoto==='true') return true;
  form.querySelector('[data-photo-status]').textContent='Добавьте фото, чтобы продолжить.';
  form.querySelector('[data-pick-photo]').focus();
  return false;
}
function showCoachMetroOptions(field) {
  const results=field.parentElement.querySelector('#coach-metro-results');
  const selected=field.form.elements.place.value;
  results.innerHTML=coachMetroOptions(selected?selected:field.value);
  results.hidden=false;
}
document.addEventListener('focusin',event=>{
  if (event.target.id==='coach-metro-query') showCoachMetroOptions(event.target);
});
document.addEventListener('input',event=>{
  if (event.target.id==='catalog-metro') { updateCatalog(); return; }
  const field = event.target;
  if (field.form?.dataset.form==='search-custom-sport') field.setCustomValidity('');
  if (field.id==='athlete-metro-query') {
    renderAthleteMetroChoices(field.closest('dialog'));
    return;
  }
  if (field.id==='coach-metro-query') {
    field.form.elements.place.value='';
    field.form.elements.stationLine.value='';
    field.setCustomValidity('Выберите станцию из списка.');
    field.parentElement.querySelector('#coach-metro-status').textContent='Выберите станцию из списка.';
    showCoachMetroOptions(field);
    return;
  }

  if (field.hasAttribute('data-sport-query')) {
    const picker=field.closest('[data-sport-picker]');
    const mode=picker.dataset.sportPicker;
    picker.querySelector('.sport-options').innerHTML=sportOptions(mode,field.value,mode==='coach'?field.value:filter.sport);
    return;
  }
  if (field.id==='metro-query') {
    document.querySelector('#metro-options').innerHTML=renderMetroStations(field.value);
    return;
  }
  if (field.form?.dataset.form==='training-request') requestDraft()[field.name] = field.value;
  if (event.target.id!=='radius') return;
  filter.radius=Number(event.target.value);
  if (filter.center) rememberArea();
  updateSearch();
});
document.addEventListener('change', event=>{
  if (['catalog-sport','catalog-order'].includes(event.target.id)) { updateCatalog(); return; }
  const {id,value}=event.target;
  if (event.target.hasAttribute('data-workspace-motion')) {
    limitMotion=event.target.checked;
    document.documentElement.toggleAttribute('data-limit-motion',limitMotion);
    try { localStorage.setItem('svoy-limit-motion',String(limitMotion)); } catch {}
    return;
  }
  if (event.target.hasAttribute('data-workspace-enter')) {
    enterToSend=event.target.checked;
    try { localStorage.setItem('svoy-enter-to-send',String(enterToSend)); } catch {}
    return;
  }
  if (event.target.hasAttribute('data-workspace-theme')) { setTheme(value); return; }
  if (event.target.hasAttribute('data-workspace-text')) {
    chosenTextSize=value;
    document.documentElement.dataset.workspaceText=value;
    try { localStorage.setItem('svoy-text-size',value); } catch {}
    return;
  }
  if (id==='athlete-photo') {
    if (event.target.files[0]) void saveAthleteAvatar(event.target,event.target.files[0]);
    return;
  }
  if (id==='coach-certificate') {
    const files=[...event.target.files];
    event.target.form.querySelector('[data-certificate-status]').textContent=files.length?files.map(file=>file.name).join(', '):'До трёх фото.';
    return;
  }
  if (id==='coach-photo') {
    const file = event.target.files[0];
    const form = event.target.form;
    if (!file) return;
    const status=form.querySelector('[data-photo-status]');
    status.textContent='Подготавливаем фото…';
    encodePhoto(file).then(photo=>{
      if (form.isConnected && event.target.files[0]===file) setCoachPhoto(form,photo);
    }).catch(error=>{
      if (form.isConnected && event.target.files[0]===file) status.textContent=error.message;
    });
    return;
  }
  if (id==='request-trainer-sport' || id==='request-trainer-metro') {
    const [route,requestId] = page();
    const request = route==='new-request' ? requestDraft() : state.trainingRequests?.find(item=>item.id===requestId);
    if (!request) return;
    requestTrainerFilter(request)[id==='request-trainer-sport'?'sport':'metro']=value;
    updateRequestTrainers(request);
    return;
  }
  if (event.target.name==='travel-direction') {
    filter.direction=value;
    if (filter.center) rememberArea();
  }
  else return;
  updateSearch();
});
function bookingInput(element) {
  const box=element.closest('[data-booking]');
  return {id:box.dataset.booking,version:Number(box.dataset.version)};
}
function showCoachStep(form,index) {
  const steps = [...form.querySelectorAll('[data-coach-step]')];
  form.dataset.step=String(index);
  steps.forEach((step,i)=>step.hidden=i!==index);
  form.querySelector('progress').value=index+1;
  form.querySelector('[data-coach-position]').textContent=`Шаг ${index+1} из ${steps.length}`;
  form.querySelector('[data-coach-back]').hidden=index===0;
  form.querySelector('[data-coach-next]').hidden=index===steps.length-1;
  form.querySelector('[data-coach-save]').hidden=index!==steps.length-1;
  steps[index].querySelector('h2').focus({preventScroll:true});
  if (coachApp && matchMedia('(max-width:680px)').matches) window.scrollTo({top:0,behavior:'instant'});
  animateScreen(steps[index]);
}
const coachFields = step => [...step.querySelectorAll('input,select,textarea')].map(field=>{
  if (field.id==='coach-metro-query') {
    field.setCustomValidity(field.form.elements.place.value?'':'Выберите станцию из списка.');
  }
  if (field.hasAttribute('data-russian-name')) {
    const value=field.value.trim();
    const valid=/^[А-Яа-яЁё]+(?:[ -][А-Яа-яЁё]+)*$/.test(value) || (field.name==='patronymic' && /^[-–—]$/.test(value));
    field.setCustomValidity(!value?'Заполните это поле.':valid?'':field.name==='patronymic'?'Введите отчество русскими буквами или поставьте прочерк.':'Используйте русские буквы, пробелы или дефисы.');
  }
  return field;
});
async function advanceCoach(form) {
  const index = Number(form.dataset.step);
  const step = form.querySelectorAll('[data-coach-step]')[index];
  if (!coachFields(step).every(field=>field.reportValidity())) return;
  if (step.querySelector('#coach-photo') && !coachHasPhoto(form)) return;
  showCoachStep(form,index+1);
}
document.addEventListener('submit',event=>{
  const form=event.target;
  if (form.matches('.admin-booking-editor-head[method=dialog]')) return;
  if (form.dataset.form==='search-custom-sport') {
    event.preventDefault();
    const name=form.elements.sport.value.trim();
    if (name.length<2) {form.elements.sport.setCustomValidity('Введите название спорта.'); form.elements.sport.reportValidity(); return;}
    resetSearch(name,true);
    move('#search/area');
    return;
  }
  event.preventDefault();
  if (form.dataset.form==='chat-message') {
    if (form.dataset.sending) return;
    const field=form.elements.text;
    const text=field.value.trim();
    if (!text) return;
    const panel=form.closest('[data-chat-peer]');
    const status=panel.querySelector('[data-chat-status]');
    const button=form.querySelector('button');
    form.dataset.sending='true';
    button.disabled=true;
    status.textContent='';
    const draft=text;
    if (form.dataset.retryText!==draft) {
      form.dataset.messageId=crypto.randomUUID();
      form.dataset.retryText=draft;
    }
    const peer=panel.dataset.chatPeer;
    void api(peer===supportContact.id?'support':'chat/send',{peer,text,id:form.dataset.messageId}).then(()=>{
      if (field.value.trim()===text) {
        field.value='';
      }
      delete form.dataset.messageId;
      delete form.dataset.retryText;
      return updateChat(panel);
    }).catch(error=>{status.textContent=error.message;}).finally(()=>{
      delete form.dataset.sending;
      syncChatComposer(form);
    });
    return;
  }
  if (form.dataset.form==='coach') {
    const steps = [...form.querySelectorAll('[data-coach-step]')];
    if (Number(form.dataset.step)<steps.length-1) { run(()=>advanceCoach(form)); return; }
    if (!coachPhotoState.has(form) && form.querySelector('[data-existing-photo]').dataset.existingPhoto!=='true') {
      showCoachStep(form,1); coachHasPhoto(form); return;
    }
    for (const [index,step] of steps.entries()) {
      const invalid = coachFields(step).find(field=>!field.checkValidity());
      if (invalid) {
        showCoachStep(form,index);
        invalid.reportValidity();
        return;
      }
    }
  }
  const fields=Object.fromEntries(new FormData(form));
  const button = event.submitter || form.querySelector('[data-coach-save],button[type=submit]') || form.querySelector('button');
  button.disabled = true;
  run(async()=>{
    try {
      if (form.dataset.form==='admin-chat-send') {
        const panel=form.closest('.chat-panel');
        if (panel.dataset.adminSupport) {
          await api('moderation/respond',{id:panel.dataset.reportId,supportUser:panel.dataset.adminSupport,text:fields.text});
        } else {
          await api('moderation/chat/send',{peer:panel.dataset.chatPeer,athlete:panel.dataset.adminAthlete,text:fields.text});
        }
        form.reset();
        await loadAdminChat(panel);
        return;
      }
      if (form.dataset.form==='admin-profile') {
        const action=button.value;
        if (action==='archive' && !window.confirm('Убрать анкету из поиска и сохранить её в архиве?')) return;
        await api('moderation/profile',{id:form.dataset.id,action,role:form.dataset.role,version:Number(form.dataset.version)});
        render();
        return;
      }
      if (form.dataset.form==='admin-booking') {
        const action=button.value;
        if (action==='cancel' && !window.confirm('Отменить тренировку и уведомить обоих участников?')) return;
        const panel=form.closest('.admin-chat-panel');
        const feedback=form.querySelector('[data-booking-result]');
        if (feedback) feedback.textContent='';
        try {
          await api('moderation/booking',{id:form.dataset.id,version:Number(form.dataset.version),action,
            reason:fields.reason,time:fields.time+'+03:00',details:fields.details,requestedBy:fields.requestedBy});
          if (panel) {
            panel.querySelector('[data-admin-booking-editor]').close();
            await loadAdminChat(panel);
          } else {
            render();
          }
        } catch (error) {
          if (!feedback) throw error;
          feedback.textContent=error.message;
        }
        return;
      }
      if (form.dataset.form==='admin-registration') {
        const output=form.querySelector('[data-registration-result]');
        output.textContent='';
        const {mailChallenge}=await api('moderation/registration',{email:fields.email,
          profile:{firstName:fields.firstName,lastName:fields.lastName,username:fields.username}});
        const url=new URL('/registration-help.html',location.origin);
        url.hash=new URLSearchParams({challenge:mailChallenge.challengeId});
        const link=document.createElement('a');
        link.href=url.href;
        link.textContent='Ссылка для завершения регистрации';
        const copy=document.createElement('button');
        copy.type='button';
        copy.textContent='Скопировать ссылку';
        copy.onclick=async()=>{ await navigator.clipboard.writeText(url.href); copy.textContent='Ссылка скопирована'; };
        output.append('Код отправлен на указанную почту. Передайте пользователю ссылку. ', link, ' ', copy);
        return;
      }
      if (form.dataset.form==='admin-manage-account') {
        const action=form.dataset.action;
        const feedback=form.querySelector('[data-account-result]');
        feedback.textContent='';
        if (action==='delete' && !window.confirm('Удалить аккаунт и все его анкеты?')) return;
        try {
          await api('moderation/manage-account',{...fields,action,id:form.dataset.id});
          if (action==='delete') {
            location.assign(adminProfileBack());
          } else {
            feedback.textContent='Основная почта обновлена.';
          }
        } catch (error) {
          feedback.textContent=error.message;
        }
        return;
      }
      if (form.dataset.form==='admin-profile-details') {
        await api('moderation/profile-details',{...fields,id:form.dataset.id});
        await render();
        return;
      }
      if (form.dataset.form==='admin-account-ban') {
        const banned=form.dataset.banned==='true';
        if (banned && !window.confirm('Заблокировать аккаунт и все его профили?')) return;
        await api('moderation/account',{id:form.dataset.id,banned});
        render();
        return;
      }
      if (form.dataset.form.startsWith('moderation-')) {
        const mode=form.dataset.form;
        const feedback=form.querySelector('[data-review-result]');
        if (feedback) feedback.textContent='';
        try {
          await api('moderation/'+mode.slice('moderation-'.length),{id:form.dataset.id,version:Number(form.dataset.version),text:fields.text,
            decision:event.submitter?.value,documentsChecked:fields.documentsChecked==='on'});
        } catch (error) {
          if (!feedback) throw error;
          feedback.textContent=error.message;
          return;
        }
        await refresh(); render(); return;
      }
      if (form.dataset.form==='athlete') {
        const wasIncomplete=state.user.needsAthleteProfile;
        await api('athlete',fields); await refresh();
        if (accountWorkspace && wasIncomplete && page()[0]!=='chat') location.assign(workspaceUrl+'#search');
        else move(accountWorkspace || page()[0]==='book'?location.hash:'#search');
        return;
      }
      if (form.dataset.form==='coach') {
        const {certificate,...profile} = fields;
        const photos=[...form.elements.certificate.files];
        if(photos.length>3) throw new Error('Выберите до трёх фотографий грамот.');
        const certificatePhotos=[];
        for(const file of photos) certificatePhotos.push(await encodePhoto(file,true));
        await api('coach',{...profile,photo:coachPhotoState.get(form),
          certificatePhotos:photos.length?certificatePhotos:undefined,
          years:Number(fields.years),price:Number(fields.price),travel:Number(fields.travel)});
        await refresh();
        if(accountWorkspace) move('#home'); else location.assign(workspaceUrl+'#home');
        return;
      }
      if (form.dataset.form==='edit-request') {
        await api('training-requests/manage',{...fields,id:form.dataset.id,action:'edit',budget:Number(fields.budget)});
        await refresh(); render(); return;
      }
      if (form.dataset.form==='training-request') {
        await api('training-requests',{...fields,budget:Number(fields.budget)});
        requestTrainerFilters.delete(requestDraft().id);
        requestDrafts.delete(state.user.id);
        await refresh(); move('#requests'); return;
      }
      const time=fields.time+'+03:00';
      if (form.dataset.form==='training-offer') {
        await api('training-requests/offer',{id:form.dataset.id,time,price:Number(fields.price)}); await refresh(); render(); return;
      }
      if (form.dataset.form==='book') {
        const booking=await api('bookings',{coachId:form.dataset.id,time});
        if (booking.chatPeerId) {
          location.assign(accountHref('chat/'+encodeURIComponent(booking.chatPeerId)));
          return;
        }
      }
      else await api('respond',{...bookingInput(form),action:'propose',time,price:Number(fields.price)});
      await refresh(); move('#cabinet');
    } finally { button.disabled=false; }
  });
});
document.addEventListener('click',event=>{
  const startSearch=event.target.closest('[data-start-search]');
  if (startSearch) {
    resetSearch();
    if (startSearch.href===location.href) {event.preventDefault(); render(); return;}
  }
  const menu=document.querySelector('.athlete-drawer');
  if (menu?.open && (event.target===menu || event.target.closest('.drawer-links a, [data-close-menu], .drawer-links [data-logout]'))) menu.close();
  const openMenu=event.target.closest('[data-open-menu]');
  if (openMenu && menu && !menu.open) {
    menu.addEventListener('close',()=>openMenu.setAttribute('aria-expanded','false'),{once:true});
    menu.showModal();
    openMenu.setAttribute('aria-expanded','true');
    return;
  }
  const button=event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-avatar-options')) {
    const actions=button.closest('.athlete-avatar-tools').querySelector('.avatar-source-actions');
    actions.hidden=!actions.hidden;
    button.setAttribute('aria-expanded',String(!actions.hidden));
    return;
  }
  if (button.hasAttribute('data-avatar-gallery')) {
    button.closest('.athlete-avatar-tools').querySelector('#athlete-photo').click();
    return;
  }
  if (button.hasAttribute('data-avatar-camera')) {
    void openProfileCamera(button.closest('.athlete-profile-sheet').querySelector('.avatar-camera-dialog'));
    return;
  }
  if (button.hasAttribute('data-remove-athlete-photo')) { void saveAthleteAvatar(button); return; }
  if (button.hasAttribute('data-open-athlete-metro')) {
    const picker=button.form.querySelector('.athlete-metro-dialog');
    const {preferredMetro,preferredMetroLine}=button.form.elements;
    const index=metroStations.findIndex(station=>station[0]===preferredMetro.value &&
      (!preferredMetroLine.value || station[3]===preferredMetroLine.value));
    picker.dataset.athleteStation=index<0?'':String(index);
    const query=picker.querySelector('input[type=search]');
    query.value='';
    query.onkeydown=event=>{ if (event.key==='Enter') event.preventDefault(); };
    renderAthleteMetroChoices(picker);
    picker.showModal();
    return;
  }
  if (button.hasAttribute('data-cancel-athlete-metro')) {
    button.closest('dialog').close();
    return;
  }
  if (button.hasAttribute('data-confirm-athlete-metro')) {
    const picker=button.closest('dialog');
    const index=picker.dataset.athleteStation;
    const selected=index===''?null:metroStations[Number(index)];
    button.form.elements.preferredMetro.value=selected?.[0]||'';
    button.form.elements.preferredMetroLine.value=selected?.[3]||'';
    button.form.querySelector('[data-athlete-metro-label]').textContent=selected?metroStationLabel(selected):'Не выбрано';
    picker.close();
    return;
  }
  if (button.hasAttribute('data-athlete-station')) {
    const picker=button.closest('dialog');
    picker.dataset.athleteStation=button.dataset.athleteStation;
    for (const option of picker.querySelectorAll('[data-athlete-station]')) {
      option.setAttribute('aria-pressed',String(option===button));
    }
    return;
  }
  if (button.hasAttribute('data-test-push')) {
    void prepareMessageSound().then(playMessageSound).catch(()=>{});
    return;
  }
  if (button.hasAttribute('data-push-settings')) { void togglePushSettings(button); return; }
  const {action}=button.dataset;
  if (button.hasAttribute('data-pick-certificate')) { button.form.querySelector('#coach-certificate').click(); return; }
  if (button.hasAttribute('data-pick-photo')) { button.form.querySelector('#coach-photo').click(); return; }
  if (button.hasAttribute('data-open-camera')) { void openProfileCamera(button.form.querySelector('dialog')); return; }
  if (button.hasAttribute('data-camera-cancel')) { button.closest('dialog').close(); return; }
  if (button.hasAttribute('data-camera-capture')) {
    try {
      if (button.hasAttribute('data-athlete-capture')) {
        const dialog=button.closest('dialog');
        const photo=cameraPortrait(dialog);
        if (photo) { dialog.close(); void saveAthleteAvatar(button,null,photo); }
      } else captureCoachPhoto(button.form);
    } catch(error) { button.closest('dialog').querySelector('[data-camera-status]').textContent=error.message; }
    return;
  }
  if (button.hasAttribute('data-coach-back')) { showCoachStep(button.form,Number(button.form.dataset.step)-1); return; }
  if (button.hasAttribute('data-coach-next')) {
    button.disabled=true;
    run(async()=>{try {await advanceCoach(button.form);} finally {button.disabled=false;}});
    return;
  }
  if (button.dataset.coachStation!==undefined) {
    const station=metroStations[Number(button.dataset.coachStation)];
    if (!station) return;
    const field=button.form.querySelector('#coach-metro-query');
    button.form.elements.place.value=station[0];
    button.form.elements.stationLine.value=station[3]||'';
    field.value=metroStationLabel(station);
    field.setCustomValidity('');
    field.focus({preventScroll:true});
    field.parentElement.querySelector('#coach-metro-results').hidden=true;
    field.parentElement.querySelector('#coach-metro-status').innerHTML=coachMetroDot(station)+'Станция выбрана';
    return;
  }
  if (button.dataset.metroStation!==undefined) {
    const index=button.dataset.metroStation;
    const station=metroStations[Number(index)];
    setSearchPoint(station.slice(1,3),index);
  } else if (button.hasAttribute('data-sport-choice')) {
    const picker=button.closest('[data-sport-picker]');
    const sport=button.dataset.sportChoice;
    const input=picker.querySelector('[data-sport-query]');
    if (picker.dataset.sportPicker==='coach') {
      input.value=sport;
    } else {
      filter.sport=sport;
      filter.customSport=false;
      document.querySelector('.search-step-label').textContent='Шаг 1 из '+(sport==='Другое'?4:3);
      document.querySelector('[data-next-area]').disabled=false;
    }
    picker.querySelectorAll('[data-sport-choice]').forEach(option=>option.setAttribute('aria-pressed',String(option===button)));
  } else if (button.hasAttribute('data-next-area')) {
    if (filter.sport==='Другое' || filter.customSport) {resetSearch('',true); move('#search/custom');}
    else if (filter.sport) {resetSearch(filter.sport); move('#search/area');}
  } else if (button.hasAttribute('data-next-radius')) {
    if (filter.center && filter.progress>=1) {filter.progress=2; rememberArea(); move('#search/radius');}
  } else if (button.hasAttribute('data-next-results')) {
    if (filter.center && filter.progress>=2) {filter.progress=3; rememberArea(); move('#search/results');}
  } else if (button.dataset.relatedSport) {
    filter.sport=button.dataset.relatedSport;
    rememberArea();
    renderSearchResults();
  } else if (button.dataset.chooseRole) {
    button.disabled = true;
    run(async()=>{
      try {
        const profile = await api('role',{role:button.dataset.chooseRole});
        const coachId = page()[1];
        const fromTrainer = state.coaches.some(coach=>coach.id===coachId);
        await refresh();
        move(fromTrainer ? (profile.role==='athlete'?(page()[2]==='chat'?'#chat/':'#book/'):'#trainer/')+encodeURIComponent(coachId) : profile.role==='coach'?'#cabinet':'#search');
      } finally { button.disabled=false; }
    });
  } else if (button.hasAttribute('data-refresh')) {
    run(async()=>{ await refresh(); render(); });
  } else if (button.hasAttribute('data-logout')) {
    run(async()=>{
      const subscription=supportsPush()?await navigator.serviceWorker.getRegistration()
        .then(registration=>registration?.pushManager.getSubscription()).catch(()=>null):null;
      await api('logout',{pushEndpoint:subscription?.endpoint});
      chatListCache=undefined;
      signInAccountRequest=undefined;
      if (subscription) await subscription.unsubscribe().catch(()=>{});
      pushEnabled=false;
      syncedPushEndpoint=undefined;
      rememberPushOwner(null);
      await refresh();
      if(accountWorkspace) location.assign('/'); else move('');
    });
  } else if (button.dataset.closeRequest) {
    button.disabled=true;
    run(async()=>{
      try { await api('training-requests/manage',{id:button.dataset.closeRequest,action:'close'}); await refresh(); render(); }
      finally { button.disabled=false; }
    });
  } else if (action) {
    button.disabled=true;
    run(async()=>{
      try { await api('respond',{...bookingInput(button),action}); await refresh(); render(); }
      finally { button.disabled=false; }
    });
  }
});
// Update the hash without triggering a separate browser jump before scrolling.
view.addEventListener('click', event => {
  const link = event.target.closest('.athlete-section-nav a[href^="#"]');
  if (!link || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const section = document.getElementById(link.hash.slice(1));
  if (!section) return;
  event.preventDefault();
  if (location.hash !== link.hash) history.pushState(null, '', link.hash);
  section.setAttribute('tabindex', '-1');
  section.focus({preventScroll: true});
  section.scrollIntoView({behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start'});
});

window.addEventListener('hashchange',()=>{
  notice.textContent='';
  const [route]=page();
  const landingSection=!accountWorkspace && ['','how','android','sports','checklist','faq'].includes(route);
  if (landingSection && view.querySelector('.svoy-public-main')) {
    const behavior = reducedMotion.matches ? 'instant' : 'smooth';
    if (route) document.getElementById(route)?.scrollIntoView({behavior});
    else window.scrollTo({top:0,behavior});
    return;
  }
  render();
  if (accountWorkspace) view.closest('main').scrollTop=0;
  else if (!view.querySelector('.svoy-public-main') || !route) window.scrollTo({top:0,behavior:'instant'});
  animateScreen(view);
});
run(async()=>{
  const metroReady=fetch('/metro.json').then(response=>response.json()).then(data=>{
    metroStations=data.sort((a,b)=>a[0].localeCompare(b[0],'ru'));
  }).catch(()=>{});
  await refresh();
  if (accountWorkspace && ['chats','chat'].includes(page()[0])) {
    render();
    await metroReady;
    restoreArea();
    if (['profile','edit-profile','search'].includes(page()[0])) render();
  } else {
    await metroReady;
    restoreArea();
    render();
  }
  const auth = new URLSearchParams(location.search).get('auth');
  if (auth) {
    const url=new URL(location.href);
    url.searchParams.delete('auth');
    history.replaceState(null,'',url);
    const authMessages = {
      linked: 'Способ входа добавлен.',
      already_used: 'Эта почта уже привязана к аккаунту. Войдите по коду на эту почту или через сервис, который использовали при регистрации.',
      email_unverified: 'Подтвердите почту в сервисе входа или войдите по коду на почту.',
      oauth_failed: 'Не удалось завершить вход через внешний сервис. Начните вход заново.',
      unavailable: 'Вход временно недоступен. Попробуйте ещё раз.',
      expired: 'Время входа истекло. Начните вход заново.',
      limit: 'Достигнут лимит. Обратитесь в поддержку.',
      signed_in: '',
      welcome: '',
    };
    notice.textContent = (Object.hasOwn(authMessages, auth) ? authMessages[auth] : null) ?? 'Сначала войдите в аккаунт.';
  }
});

window.setInterval(()=>{
  if (coachApp && state?.user && !document.hidden) void api('presence',{}).catch(()=>{});
  void refreshNotifications();
},26000);

/* Role navigation opens the other workspace through its own sign-in flow. */
(() => {
  const host = location.hostname;
  const local = ["localhost", "127.0.0.1"].includes(host);
  if (local ? !["4182", "4183"].includes(location.port) :
      !["svtp.duckdns.org", "coach.svtp.duckdns.org"].includes(host)) return;
  const header = document.querySelector("body[data-workspace='account'] > header > div");
  if (!header) return;
  const coach = document.body.dataset.app === "coach";
  const link = document.createElement("a");
  link.className = "workspace-roles";
  link.textContent = coach ? "К спортсменам" : "К тренерам";
  const target = new URL("/account", location.origin);
  if (local) target.port = coach ? "4182" : "4183";
  else target.hostname = coach ? "svtp.duckdns.org" : "coach.svtp.duckdns.org";
  link.href = target.href;
  header.append(link);
})();
