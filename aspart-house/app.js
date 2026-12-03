const adminSite = location.hostname==='admin.svtp.duckdns.org';
const coachApp = document.body.dataset.app==='coach';
const accountWorkspace = document.body.dataset.workspace==='account';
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
const notice = document.querySelector('#notice');
let metroStations = [];
let yandexReady = false;
let yandexLoading;
let yandexPreconnected=false;
function ensureYandexMaps() {
  if (!state.yandexMapsKey) return Promise.resolve(false);
  if (yandexReady) return Promise.resolve(true);
  if (!yandexPreconnected) {
    yandexPreconnected=true;
    for (const host of ['https://api-maps.yandex.ru','https://yastatic.net']) {
      const link=document.createElement('link');
      link.rel='preconnect';
      link.href=host;
      document.head.append(link);
    }
  }
  return yandexLoading ||= loadYandexMaps(state.yandexMapsKey).then(ready=>{
    yandexLoading=undefined;
    return yandexReady=ready;
  });
}
function loadYandexMaps(key) {
  return new Promise(resolve=>{
    const finish = ready => {
      clearTimeout(timeout);
      if (!ready) script.remove();
      resolve(ready);
    };
    const script = document.createElement('script');
    const timeout=setTimeout(()=>finish(false),18000);
    if (window.ymaps?.ready) {
      ymaps.ready(()=>finish(true),()=>finish(false));
      return;
    }
    script.src = 'https://api-maps.yandex.ru/2.1/?'+new URLSearchParams({apikey:key,lang:'ru_RU'});
    script.onload = ()=>window.ymaps ? ymaps.ready(()=>finish(true),()=>finish(false)) : finish(false);
    script.onerror = ()=>finish(false);
    document.head.append(script);
  });
}
async function showMapWhenReady(box, mode) {
  const catalog=mode==='catalog';
  const fallback=catalog?'Карта недоступна. Список тренеров ниже.':'Карта недоступна. Выберите станцию метро для поиска.';
  box.dataset.loading='true';
  box.innerHTML=`<div class="map-loading" role="status">${catalog?'Загружаем карту. Список тренеров уже доступен.':'Загружаем карту. Метро можно выбрать сейчас.'}</div>`;
  const slow=setTimeout(()=>{
    if (!box.isConnected) return;
    box.querySelector('.map-loading').textContent=catalog?'Яндекс отвечает медленно. Список тренеров доступен ниже.':'Яндекс отвечает медленно. Выберите станцию метро.';
  },2300);
  const ready=await ensureYandexMaps();
  clearTimeout(slow);
  if (!box.isConnected) return false;
  delete box.dataset.loading;
  if (!ready) {
    box.dataset.failed='true';
    box.innerHTML=`<div class="map-loading"><p role="status">${fallback}</p><button type="button" data-retry-map="${mode}">Повторить загрузку</button></div>`;
    return false;
  }
  delete box.dataset.failed;
  box.textContent='';
  return true;
}
const statuses = {pending:'На согласовании',confirmed:'Подтверждена',declined:'Отклонена',cancelled:'Отменена',expired:'Истекла'};
const money = n => new Intl.NumberFormat('ru-RU').format(n)+' ₽';
const formatKm = new Intl.NumberFormat('ru-RU',{style:'unit',unit:'kilometer',maximumFractionDigits:1});
const date = value => new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Moscow'}).format(new Date(value));
const esc = value => String(value).replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
let state, map, pins, circle, mapResize, requestNumber = 0;
const filter = {station:'', center:null, radius:3, sport:'', direction:'visit', locationStatus:'', located:false, confirmed:false, pendingSignIn:false};
const areaKey = 'svoy-temp-search-area';
function restoreArea() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(areaKey));
    if (saved?.located) { sessionStorage.removeItem(areaKey); return; }
    if (saved && Array.isArray(saved.center) && saved.center.length===2 && saved.center.every(Number.isFinite)
      && Number.isFinite(saved.radius) && saved.radius>=1 && saved.radius<=25) {
      Object.assign(filter,saved);
      if (filter.station) {
        const samePoint = ([lat,lng]) => lat===filter.center[0] && lng===filter.center[1];
        const sameStation = ([,lat,lng,,,previous]) => samePoint([lat,lng]) || !!previous && samePoint(previous);
        const savedIndex = Number(filter.station);
        const index = metroStations[savedIndex] && sameStation(metroStations[savedIndex])
          ? savedIndex : metroStations.findIndex(sameStation);
        filter.station=index<0?'':String(index);
        if (index>=0) filter.center=metroStations[index].slice(1,3);
      }
    }
  } catch { /* The map can still work without browser storage. */ }
}
function rememberArea() {
  try { sessionStorage.setItem(areaKey,JSON.stringify(filter)); } catch {}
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
  if (request === requestNumber) state = updated;
}
const catalogFilter = {mode:'list'};
const searchText = value => value.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
function sportChoices() {
  const values = new Map([...(state.sportTypes||[]),...state.coaches.map(coach=>coach.sport)].map(sport=>[searchText(sport),sport]));
  return [...values.values()].sort((a,b)=>a.localeCompare(b,'ru'));
}
function sportOptions(mode,query,selected) {
  const terms=searchText(query).split(/\s+/);
  const sports=sportChoices().filter(sport=>terms.every(term=>searchText(sport).includes(term)));
  if (mode==='search' && !query.trim()) sports.unshift('');
  return sports.length ? sports.map(sport=>
    `<button type="button" data-sport-choice="${esc(sport)}" aria-pressed="${searchText(selected)===searchText(sport)}">${esc(sport||'Все виды спорта')}</button>`).join('')
    : `<p class="muted">${mode==='coach'?'Совпадений нет. Можно оставить свой вариант.':'Ничего не найдено. Попробуйте другое название.'}</p>`;
}
function sportPicker(mode,selected='') {
  const coach=mode==='coach';
  const id=coach?'coach-sport':'search-sport-query';
  return `<div class="sport-picker" data-sport-picker="${mode}">
    <label for="${id}">${coach?'Вид спорта':'Поиск по виду спорта'}</label>
    <input id="${id}" data-sport-query type="search" placeholder="Например, плавание" autocomplete="off"
      ${coach?`name="sport" maxlength="40" required value="${esc(selected)}"`:'maxlength="80"'}>
    ${coach?'':`<p class="muted sport-selection" role="status">Выбрано: ${esc(selected||'Все виды спорта')}</p>`}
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
  return `<a class="button page-back" href="/">← На главную</a><div class="row"><h1>Все тренеры</h1><a class="button" href="#search">Найти тренера рядом</a></div>
    <div class="row"><p id="catalog-count" class="muted" role="status"></p>
      <div class="catalog-toggle" role="group" aria-label="Вид каталога">
        <button type="button" data-catalog-mode="list">Список</button>
        <button type="button" data-catalog-mode="map">Карта</button>
      </div>
    </div>
    <div id="catalog-map" class="map" aria-label="Карта тренеров" hidden></div>
    <div id="catalog-results" class="grid catalog-grid"></div>`;
}
function updateCatalog() {
  const matches = state.coaches;
  document.querySelector('#catalog-count').textContent = 'Найдено: '+matches.length;
  const results = document.querySelector('#catalog-results');
  const box = document.querySelector('#catalog-map');
  const mapMode = catalogFilter.mode==='map';
  for (const button of document.querySelectorAll('[data-catalog-mode]')) {
    button.setAttribute('aria-pressed',String(button.dataset.catalogMode===catalogFilter.mode));
  }
  const mappable = matches.filter(({point})=>Array.isArray(point) && point.length===2 && point.every(Number.isFinite));
  box.hidden = !mapMode || !mappable.length;
  if (!mapMode || !mappable.length || !yandexReady) {
    results.hidden = false;
    results.innerHTML = matches.map(coach=>trainerCard(coach,'catalog')).join('') ||
      '<p>Опубликованных анкет тренеров пока нет.</p>';
    if (mapMode && mappable.length && !yandexReady && !box.dataset.loading && !box.dataset.failed) {
      void showMapWhenReady(box,'catalog').then(ready=>{
        if (ready && box.isConnected && catalogFilter.mode==='map') updateCatalog();
      });
    }
    return;
  }
  results.hidden = true;
  if (!map) createMap(box,[55.765,37.635],11);
  map.container.fitToViewport();
  clearPins();
  const locations = new Map();
  for (const coach of mappable) {
    const key = coach.point.join(',');
    if (!locations.has(key)) locations.set(key,[]);
    locations.get(key).push(coach);
  }
  const coachLink = coach => '#trainer/'+encodeURIComponent(coach.id)+'/catalog';
  for (const group of locations.values()) {
    const coach = group[0];
    const label = group.length===1 ? coach.name : coach.place+' · '+group.length+' тренера';
    const popup = group.length>1 ? group.map(item=>`<a class="button map-profile-link" href="${coachLink(item)}">${esc(item.name)}</a>`).join('<br>') : '';
    addMapPin(coach.point,label,group.length===1?'●':String(group.length),popup,
      group.length===1 ? ()=>move(coachLink(coach)) : null);
  }
  if (locations.size===1) centerMap(matches[0].point,14);
  else {
    const points = matches.map(coach=>coach.point);
    const extent = axis => points.map(point=>point[axis]);
    map.setBounds([[Math.min(...extent(0)),Math.min(...extent(1))],[Math.max(...extent(0)),Math.max(...extent(1))]],{zoomMargin:35,checkZoomRange:true});
  }
}

function landing() {
  return `<div class="svoy-public-main"><div class="landing-page">
<section class="hero" aria-labelledby="main-title">
<div class="hero-content">
<p class="hero-location"><span aria-hidden="true">●</span> Тренировки в Москве</p>
<h1 id="main-title">Найди тренера <span>рядом с метро</span></h1>
<p class="hero-description">Выбери спорт и удобную станцию. Сравни анкеты, стоимость и место занятий, а время обсуди с тренером в чате.</p>
<div class="actions hero-actions"><a class="btn primary" href="#find">Найти тренера <span aria-hidden="true">↗</span></a><a class="btn subtle" href="/download/app.apk" download>Скачать на Android</a></div>
</div>
<figure class="hero-media"><img src="/svoy-landing-training.jpg" width="1448" height="1086" alt="Тренер помогает спортсменке выполнять приседание с мячом" fetchpriority="high"></figure>
</section>
<section class="section" id="sports" aria-labelledby="sports-title">
<div class="section-top"><div><h2 id="sports-title">Выбери свой спорт</h2><p>Нажми на фотографию, чтобы открыть подборку.</p></div></div>
<div class="sport-gallery" id="sport-gallery"></div>
</section>
<section class="section coach-showcase" aria-labelledby="showcase-title">
<div class="section-top"><div><h2 id="showcase-title">Тренеры рядом</h2></div></div>
<div class="carousel-stage" id="carousel-stage" role="group" aria-label="Карусель тренеров"></div>

</section>
<section class="section" id="find" aria-labelledby="coaches-title">
<div class="section-top"><div><h2 id="coaches-title">Найти тренера в Москве</h2><p>Укажи станцию метро и сколько километров готов проехать.</p></div></div>
<form class="web-filters search-filters" id="web-filters">
<div class="station-field">
<label for="sport-input">Вид спорта</label>
<input id="sport-input" name="sport" placeholder="Например, бокс" autocomplete="off" aria-controls="sport-options" aria-expanded="false">
<div id="sport-options" class="metro-options" hidden></div>
</div>
<div class="station-field">
<label for="metro-input">Станция метро</label>
<input id="metro-input" name="metro" placeholder="Например, Динамо" autocomplete="off" aria-controls="metro-options" aria-expanded="false">
<div id="metro-options" class="metro-options" hidden></div>
</div>
<fieldset class="radius"><legend>Радиус поиска</legend><div class="radius-options">
<label><input name="radius" type="radio" value="1"><span>1 км</span></label>
<label><input name="radius" type="radio" value="3" checked><span>3 км</span></label>
<label><input name="radius" type="radio" value="5"><span>5 км</span></label>
<label><input name="radius" type="radio" value="10"><span>10 км</span></label>
</div></fieldset>
<button class="btn primary">Показать тренеров</button>
</form>
<section class="search-map" aria-label="Зона поиска">
<div class="map-bar"><div><h3 id="map-station">Зона поиска</h3><p class="note" id="map-caption">Выбери станцию метро, чтобы увидеть радиус.</p></div>
<a class="btn soft" id="google-link" href="https://www.google.com/maps/search/?api=1&amp;query=Москва" target="_blank" rel="noopener">Открыть Google Карты ↗</a></div>
<canvas id="radius-map" role="img" aria-label="Схема радиуса вокруг выбранной станции метро" hidden></canvas>
</section>
<div class="section-top results-heading"><div><h3>Тренеры</h3><p class="note" id="web-search-status" role="status"></p></div></div>
<div class="coaches" id="coaches"></div>
</section>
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
<a class="btn soft" href="#android">Приложение для тренеров</a>
</section>
<section class="section download-section" id="android">
<div><h2>Свой темп на Android</h2><p>Ищи тренера, договаривайся о занятиях и смотри расписание в одном приложении.</p><small>APK · Android 8.0 и новее</small></div>
<a class="btn primary" href="/download/app.apk" download>Скачать APK</a>
</section>

<section class="section faq" aria-labelledby="faq-title"><h2 id="faq-title">Частые вопросы</h2>
<details><summary>Как считается радиус?</summary><p>По расстоянию по прямой от выбранной станции до станции тренера. Время в пути зависит от маршрута.</p></details>
<details><summary>Можно искать тренера без аккаунта?</summary><p>Да, поиск и просмотр анкет доступны без входа. Для переписки понадобится аккаунт.</p></details>
<details><summary>Тренеру нужно отдельное приложение?</summary><p>Нет. При входе в «Свой темп» выбери роль тренера или спортсмена.</p></details>
</section><footer class="footer"><div class="footer-inner"><strong>Свой темп</strong><a href="#find">Поиск тренера</a><a href="#android">Android</a></div></footer></div></div>`;
}
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let screenTransition;
function animateScreen(element) {
  screenTransition?.cancel();
  if (reducedMotion.matches) return;
  screenTransition=element.animate([
    {opacity:.72,transform:'translateY(7px)'},
    {opacity:1,transform:'translateY(0)'},
  ],{duration:240,easing:'cubic-bezier(.42,0,.24,1)'});
}
const landingFilters={sport:'',metro:null,radius:3};
let stopPublicLanding;
function setupPublicLanding() {
 const trainers=state.coaches.filter(coach=>!coach.samplePhoto);
const webForm=document.querySelector('#web-filters');
const sports=sportChoices();
const sportInput=webForm.elements.sport;
const sportList=document.querySelector('#sport-options');
const metroInput=webForm.elements.metro;
const stationList=document.querySelector('#metro-options');
const googleLink=document.querySelector('#google-link');
const mapStation=document.querySelector('#map-station');
const mapCaption=document.querySelector('#map-caption');
const canvas=document.querySelector('#radius-map');
const context=canvas.getContext('2d');
const normalize=text=>text.trim().toLocaleLowerCase('ru').replaceAll('ё','е');
const stationLabel=station=>station[0]+' · '+station[3];
const coordinateByName=new Map();
for(const station of metroStations){
 const key=normalize(station[0]);
 if(!coordinateByName.has(key))coordinateByName.set(key,station);
}
let station=landingFilters.metro;
sportInput.value=landingFilters.sport;
metroInput.value=station?stationLabel(station):'';
webForm.elements.radius.value=String(landingFilters.radius);
const radius=()=>Number(webForm.elements.radius.value);
const toRad=value=>value*Math.PI/180;
function distance(from,to){
 const dLat=toRad(to[1]-from[1]),dLon=toRad(to[2]-from[2]);
 const a=Math.sin(dLat/2)**2+Math.cos(toRad(from[1]))*Math.cos(toRad(to[1]))*Math.sin(dLon/2)**2;
 return 12742*Math.asin(Math.sqrt(Math.min(1,a)));
}
function drawRadius(){
 if(canvas.hidden)return;
 const width=canvas.clientWidth,height=canvas.clientHeight;
 const scale=Math.min(2,window.devicePixelRatio||1);
 canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
 context.setTransform(scale,0,0,scale,0,0);
 context.fillStyle='#f0f5ff';context.fillRect(0,0,width,height);
 context.strokeStyle='#dbe6f8';context.lineWidth=1;
 for(let x=0;x<width;x+=26){context.beginPath();context.moveTo(x,0);context.lineTo(x,height);context.stroke();}
 for(let y=0;y<height;y+=26){context.beginPath();context.moveTo(0,y);context.lineTo(width,y);context.stroke();}
 if(!station)return;
 const x=width/2,y=height/2,ring=Math.min(width,height)*.4,km=radius();
 const dot=(px,py,size,fill)=>{
  context.beginPath();context.arc(px,py,size,0,Math.PI*2);context.fillStyle=fill;context.fill();
 };
 dot(x,y,ring,'#d7e4ff');
 context.strokeStyle='#3c69d8';context.lineWidth=2;context.stroke();
 for(const target of metroStations){
  if(distance(station,target)>km)continue;
  const dx=(target[2]-station[2])*111.195*Math.cos(toRad(station[1]))*ring/km;
  const dy=(target[1]-station[1])*111.195*ring/km;
  dot(x+dx,y-dy,2.5,'#718ab9');
 }
 for(const trainer of trainers){
  const target=trainer.point?.length===2?[null,...trainer.point]:coordinateByName.get(normalize(trainer.place));
  if(!target)continue;
  if(!matchesSport(trainer.sport))continue;
  if(distance(station,target)>km)continue;
  const dx=(target[2]-station[2])*111.195*Math.cos(toRad(station[1]))*ring/km;
  const dy=(target[1]-station[1])*111.195*ring/km;
  dot(x+dx,y-dy,5,'#1748d8');
 }
 dot(x,y,9,'#fff');dot(x,y,5,'#1748d8');
}
function updateMap(){
 mapStation.textContent=station?'м. '+station[0]:'Зона поиска';
 mapCaption.textContent=station?'Радиус '+radius()+' км · по прямой':'Выбери станцию метро, чтобы увидеть радиус.';
 canvas.hidden=!station;
 const query=station?station[1]+','+station[2]:'Москва';
 googleLink.href=mapsURL(query);
 if(station)drawRadius();
}
function mapsURL(query){
 return 'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(query);
}
function matchesSport(sport){
 return normalize(sport).includes(normalize(sportInput.value));
}
function chooseStation(value){
 station=value;
 metroInput.value=stationLabel(station);
 metroInput.setCustomValidity('');
 renderWebSearch();
}
function setupPicker(input,list,matches,details,choose,onInput){
 const field=input.closest('.station-field');
 function hide(){
  list.hidden=true;
  input.setAttribute('aria-expanded','false');
 }
 function show(){
  list.replaceChildren();
  for(const item of matches(input.value)){
   const data=details(item);
   const button=document.createElement('button');
   button.type='button';
   if(data.color){
    const dot=document.createElement('span');
    dot.className='line-dot';
    if(/^[\da-f]{6}$/i.test(data.color))dot.style.backgroundColor='#'+data.color;
    button.append(dot);
   }
   const copy=document.createElement('span');
   const name=document.createElement('strong');
   name.textContent=data.title;
   copy.append(name);
   if(data.line){
    const line=document.createElement('small');
    line.textContent=data.line;
    copy.append(line);
   }
   button.append(copy);
   button.onclick=()=>{choose(item);hide();};
   list.append(button);
  }
  if(!list.children.length){
   const empty=document.createElement('p');
   empty.textContent='Ничего не найдено';
   list.append(empty);
  }
  list.hidden=false;
  input.setAttribute('aria-expanded','true');
 }
 input.addEventListener('focus',show);
 input.addEventListener('input',()=>{
  input.setCustomValidity('');
  onInput();
  show();
 });
 field.addEventListener('keydown',event=>{
  if(event.key==='Escape'){hide();return;}
  if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
  if(list.hidden)show();
  const buttons=[...list.querySelectorAll('button')];
  if(!buttons.length)return;
  event.preventDefault();
  const current=buttons.indexOf(document.activeElement);
  const next=event.key==='ArrowDown'?current+1:current<0?buttons.length-1:current-1;
  (buttons[next]||input).focus();
 });
 field.addEventListener('focusout',event=>{
  if(!field.contains(event.relatedTarget))hide();
 });
 return hide;
}
const closeSport=setupPicker(sportInput,sportList,
 value=>['',...sports.filter(sport=>normalize(sport).includes(normalize(value)))],
 sport=>({title:sport||'Все виды спорта'}),
 sport=>{sportInput.value=sport;renderWebSearch();},renderWebSearch);
const closeMetro=setupPicker(metroInput,stationList,
 value=>{
  const query=normalize(value.split(' · ')[0]);
  return metroStations.filter(item=>normalize(item[0]).includes(query))
   .sort((a,b)=>Number(normalize(b[0]).startsWith(query))-Number(normalize(a[0]).startsWith(query))).slice(0,20);
 },
 item=>({title:item[0],line:item[3],color:item[4]}),chooseStation,
 ()=>{if(!metroInput.value.trim()){station=null;renderWebSearch();}});
const resize=new ResizeObserver(drawRadius);
resize.observe(canvas);
webForm.addEventListener('change',event=>{
 if(event.target.name==='radius'||event.target.name==='sport')renderWebSearch();
});
const webStatus=document.querySelector('#web-search-status');
const webCards=document.querySelector('#coaches');
function renderWebSearch(){
 landingFilters.sport=sportInput.value;
 landingFilters.metro=station;
 landingFilters.radius=radius();
 const results=trainers.map(t=>{
  const target=t.point?.length===2?[null,...t.point]:coordinateByName.get(normalize(t.place));
  return {trainer:t,km:station?(target?distance(station,target):Infinity):null};
 })
  .filter(({trainer,km})=>matchesSport(trainer.sport)&&(km===null||km<=radius()))
  .sort((a,b)=>(a.km??0)-(b.km??0));
 webStatus.textContent=results.length?'Найдено: '+results.length:'По этим параметрам тренеров нет. Измени станцию или радиус.';
 webCards.innerHTML=results.map(({trainer,km})=>trainerCard({...trainer,km:km??undefined},'landing')).join('');
 updateMap();
}
webForm.addEventListener('submit',event=>{
 event.preventDefault();
 const name=normalize(metroInput.value);
 if(name&&(!station||normalize(stationLabel(station))!==name)){
  const found=metroStations.find(s=>normalize(stationLabel(s))===name||normalize(s[0])===name);
  if(!found){metroInput.setCustomValidity('Выбери станцию из подсказок.');metroInput.reportValidity();return;}
  chooseStation(found);
 }else renderWebSearch();
 closeSport();
 closeMetro();
});
const gallery=document.querySelector('#sport-gallery');
const gallerySports=['Бокс','Плавание','Каратэ','Борьба','Фитнес','Теннис'];
gallery.innerHTML=gallerySports.map((sport,i)=>`<a class="sport-tile" href="#find" data-sport="${sport}"><span class="sport-image" style="--tile-x:${i%2*100}%;--tile-y:${Math.floor(i/2)*50}%"></span><strong>${sport}</strong></a>`).join('');
gallery.addEventListener('click',event=>{
 const tile=event.target.closest('[data-sport]');
 if(!tile)return;
 event.preventDefault();
 sportInput.value=tile.dataset.sport;
 renderWebSearch();
 document.querySelector('#find').scrollIntoView();
});

const stage=document.querySelector('#carousel-stage');
const motion=matchMedia('(prefers-reduced-motion: reduce)');
let current=0, visible=false, timer;
const cards=trainers.map((t,i)=>{
 const card=document.createElement('a');
 card.href='#trainer/'+encodeURIComponent(t.id)+'/landing';
 card.className='carousel-card';
 card.setAttribute('aria-label','Открыть анкету: '+t.name);
 const photo=t.hasPhoto?'/photo/'+encodeURIComponent(t.id):'/app-icon-192.png';
 card.innerHTML=`<img src="${photo}" alt="" loading="lazy"><span class="carousel-copy"><strong>${esc(t.name)}</strong><small>${esc(t.sport)} · м. ${esc(t.place)}</small></span>`;
 card.onclick=event=>{
  if(i!==current){event.preventDefault();setCoach(i,true);}
 };
 stage.append(card);
 return card;
});
function paintCarousel(){
 cards.forEach((card,i)=>{
  let offset=(i-current+cards.length)%cards.length;
  if(offset>cards.length/2)offset-=cards.length;
  const depth=Math.abs(offset);
  card.style.setProperty('--shift',offset);
  card.style.setProperty('--size',1-depth*.15);
  card.style.setProperty('--tilt',offset*-17+'deg');
  card.style.zIndex=String(4-depth);
  card.dataset.depth=String(depth);
  card.tabIndex=depth===0?0:-1;
  if(depth===0)card.setAttribute('aria-current','true');
  else card.removeAttribute('aria-current');
 });
}
function syncCarousel(){
 clearInterval(timer);
 if(cards.length>1&&!motion.matches&&visible&&!document.hidden)timer=setInterval(()=>{
  if(!stage.contains(document.activeElement))setCoach(current+1,false);
 },3000);
}
function setCoach(index,manual){
 if(!cards.length)return;
 current=(index+cards.length)%cards.length;
 paintCarousel();
 if(manual)syncCarousel();
}
stage.addEventListener('keydown',event=>{
 if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
 event.preventDefault();
 setCoach(current+(event.key==='ArrowRight'?1:-1),true);
 cards[current]?.focus({preventScroll:true});
});
let touchX=null;
stage.addEventListener('touchstart',event=>{touchX=event.changedTouches[0].clientX;},{passive:true});
stage.addEventListener('touchend',event=>{
 if(touchX===null)return;
 const delta=event.changedTouches[0].clientX-touchX;
 touchX=null;
 if(Math.abs(delta)>35)setCoach(current+(delta<0?1:-1),true);
},{passive:true});
const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;syncCarousel();},{threshold:.2});
observer.observe(stage);
document.addEventListener('visibilitychange',syncCarousel);
motion.addEventListener('change',syncCarousel);
paintCarousel();
if(!cards.length){stage.classList.add('carousel-empty');stage.textContent='Одобренные анкеты появятся здесь после публикации.';}
renderWebSearch();
return ()=>{
 clearInterval(timer);
 observer.disconnect();
 resize.disconnect();
 document.removeEventListener('visibilitychange',syncCarousel);
 motion.removeEventListener('change',syncCarousel);
};
}
function coachCertificateLinks(coach) {
  const count=coach?.certificatePhotoCount??(coach?.hasCertificate?1:0);
  return Array.from({length:Math.min(count,3)},(_,index)=>{
    const href=`/certificate/${encodeURIComponent(coach.id)}/${index}`;
    return `<a class="certificate-link" href="${href}" target="_blank" rel="noopener"><img src="${href}" alt="Документ ${index+1}" loading="lazy"><span>Открыть документ ${index+1} ↗</span></a>`;
  }).join('');
}
function coachTrainingLocation(coach) {
  const point=coach.trainingPoint||coach.point;
  if (!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)) return '';
  const position=point.join(',');
  const embedKey=state.googleMapsEmbedKey;
  const embed=embedKey?new URLSearchParams({key:embedKey,q:position,zoom:'16'}):null;
  const map=new URLSearchParams({api:'1',query:position});
  const route=new URLSearchParams({api:'1',destination:position});
  return `<section class="trainer-map-section"><h3>Где проходят занятия</h3>
    <p class="muted">${coach.trainingPoint?'Точка места занятий':'Ориентир — ближайшая станция метро'}</p>
    ${embed?`<iframe class="trainer-embedded-map" title="Место занятий на Google Картах" src="https://www.google.com/maps/embed/v1/place?${esc(embed.toString())}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>`:''}
    <div class="location-tools"><a class="button" href="https://www.google.com/maps/search/?${esc(map.toString())}" target="_blank" rel="noopener">Google Карты ↗</a>
    <a class="button" href="https://www.google.com/maps/dir/?${esc(route.toString())}" target="_blank" rel="noopener">Построить маршрут ↗</a></div></section>`;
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
    </dl>${coachTrainingLocation(coach)}`;
}
function trainerPage(id, from, sourceId, sourceTab) {
  const coach = coachApp && state.ownCoach?.id===id ? state.ownCoach : state.coaches.find(item=>item.id===id);
  if (!coach) return '<article><h1>Тренер не найден</h1><a class="button" href="#trainers">К списку тренеров</a></article>';
  const ownProfile = coachApp && state.user?.id===id;
  const photo = coach.hasPhoto ? '/photo/'+encodeURIComponent(coach.id) : coach.samplePhoto;
  const destination = state.user?.role==='athlete' ? '#book/'
    : state.account ? '#settings/' : '/auth/start?coach=';
  const back = from==='draft' ? '#new-request/trainers' : from==='request' && sourceId ? '#request/'+encodeURIComponent(sourceId)+(sourceTab==='trainers'?'/trainers':'/offers') : from==='catalog' ? '#catalog' : from==='landing' ? '#find' : from==='search' ? '#search/results' : state.user?.role==='athlete' ? '#search' : state.account ? '#cabinet' : '#trainers';
  return `${ownProfile?`<div class="coach-profile-heading"><div><h2>Моя анкета</h2><p class="muted">Так её видят спортсмены.</p></div><a class="button primary" href="#edit-profile">Редактировать</a></div>`:`<a class="button page-back" href="${back}"><span aria-hidden="true">←</span> Назад</a>`}<article class="trainer-profile">
    ${photo?`<img class="trainer-portrait" src="${photo}" alt="Фото профиля">`:''}
    <div><span class="tag">${esc(coach.sport)}</span><h1>${esc(coach.name)}</h1>
    ${coach.samplePhoto?'<p class="muted">Пример анкеты</p>':`<p class="muted">${presenceLabel(coach.lastSeen)}</p>`}
    ${coachResumeDetails(coach)}
    ${ownProfile||state.account?.ownCoachId===coach.id?'':`<div class="location-tools"><a class="button primary" href="${destination}${encodeURIComponent(coach.id)}">Записаться</a>
      ${coach.samplePhoto?'':`<a class="button" href="${state.user?.role==='athlete'?accountHref('chat/'):'/auth/start?chat=1&amp;coach='}${encodeURIComponent(coach.id)}">Написать</a>`}</div>`}
    ${!state.account&&!state.user?'<p class="muted">После входа или регистрации вы вернётесь к записи.</p>':''}</div></article>`;
}
function athleteProfile() {
  const {name,firstName,lastName,patronymic,hasAthletePhoto,goal,preferredMetro}=state.user;
  const [given='',...family]=name.trim().split(/\s+/);
  const metros=[...new Set(metroStations.map(([name])=>name))];
  return `<article class="profile-sheet"><h1 style="font-size:2rem">Профиль спортсмена</h1><p class="muted profile-id">ID профиля: ${esc(state.user.profileNumber??"—")}</p>
   <div class="avatar">${hasAthletePhoto?'<img src="/api/athlete/photo" alt="Фото профиля">':athleteAvatarFallback()}</div>
   <form data-form="athlete"><label>Имя<input name="firstName" autocomplete="given-name" maxlength="60" required value="${esc(firstName || given)}"></label>
   <label>Фамилия<input name="lastName" autocomplete="family-name" maxlength="60" required value="${esc(lastName || family.join(' '))}"></label>
   <label>Отчество<input name="patronymic" autocomplete="additional-name" maxlength="60" value="${esc(patronymic || '')}"></label>
   <label>Цель тренировок<textarea name="goal" rows="3" maxlength="240" placeholder="Например, научиться плавать">${esc(goal||'')}</textarea></label>
   <label>Удобное метро<select name="preferredMetro"><option value="">Не выбрано</option>${metros.map(metro=>`<option value="${esc(metro)}" ${metro===preferredMetro?'selected':''}>${esc(metro)}</option>`).join('')}</select></label>
   <button class="primary">Сохранить профиль</button></form>
   <div class="location-tools"><a class="button" href="${workspaceUrl}#profile">Способы входа</a><button type="button" data-logout>Выйти</button></div></article>`;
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
  return `<section class="coach-intro"><div><h1>Тренируйте.<br>Находите учеников.</h1><p>Расскажите о специализации, укажите цену и откликайтесь на заявки спортсменов.</p>
    <div class="location-tools"><a href="/auth/start" class="button primary">Войти в кабинет</a><a href="/auth/start?mode=register" class="button">Создать аккаунт</a></div></div>
    <div class="stack coach-preview"><article><h2>Публичная анкета</h2><p>Фото, специализация, навыки и стоимость занятия.</p></article><article><h2>Заявки спортсменов</h2><p>Выберите подходящую заявку и предложите время и цену.</p></article></div></section>`;
}
function coachMetroDot(station) {
  const color=/^[0-9a-f]{6}$/i.test(station?.[4]||'')?station[4]:'';
  return color?`<span class="metro-dot" style="--metro-color:#${color}" aria-hidden="true"></span>`:'';
}
function coachMetroOptions(query) {
  const words=searchText(query).match(/[\p{L}\p{N}]+/gu)||[];
  const items=metroStations.map((station,index)=>({station,index}))
    .filter(({station})=>words.every(word=>searchText(metroStationLabel(station)).includes(word)));
  return items.slice(0,20).map(({station,index})=>`<button type="button" class="metro-option" data-coach-station="${index}">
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
  <p class="muted">${required?'Заполните обязательные поля, чтобы работать с заявками.':'После сохранения отправим анкету на проверку.'}</p><p class="muted profile-id">ID профиля: ${esc(state.user.profileNumber??"—")}</p>
  <form data-form="coach" data-step="0" novalidate><div class="coach-progress"><span data-coach-position>Шаг 1 из 7</span><progress aria-label="Заполнение анкеты" max="7" value="1"></progress></div><section class="coach-step" data-coach-step><h2 tabindex="-1">Как вас зовут?</h2>
  <div class="grid"><label>Имя<input name="firstName" autocomplete="given-name" maxlength="60" data-russian-name required value="${esc(profile?.firstName||state.user.firstName||firstName)}"></label>
  <label>Фамилия<input name="lastName" autocomplete="family-name" maxlength="60" data-russian-name required value="${esc(profile?.lastName||state.user.lastName||lastNames.join(' '))}"></label></div>
  <p class="muted coach-field-hint">Укажите имя и фамилию русскими буквами.</p><label>Отчество<input name="patronymic" data-russian-name autocomplete="additional-name" maxlength="60" required placeholder="Если нет, поставьте —" value="${esc(profile ? profile.patronymic || '—' : state.user.patronymic || '')}"></label></section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Добавьте фото</h2><div class="coach-photo-card" data-existing-photo="${!!profile?.hasPhoto}">
  <button type="button" class="avatar coach-camera-button" data-open-camera aria-label="Открыть камеру">
    <img id="photo-preview" ${profile?.hasPhoto?`src="/photo/${profile.id}"`:'hidden'} alt=""><span id="photo-placeholder" ${profile?.hasPhoto?'hidden':''} aria-hidden="true"><span class="portrait-smile"></span></span>
  </button>
  <div><p data-photo-status role="status">${profile?.hasPhoto?'Фото добавлено':'Нажмите на портрет, чтобы открыть камеру'}</p>
  <button type="button" data-pick-photo>Загрузить из файлов</button>
  <input id="coach-photo" type="file" accept="image/jpeg,image/png,image/webp" hidden aria-hidden="true">
  <p class="muted">JPG, PNG или WebP до 10 МБ.</p></div>
  </div>
  <dialog class="coach-camera-dialog" aria-labelledby="camera-title">
    <h2 id="camera-title">Фото для анкеты</h2><p class="muted">Поместите лицо целиком в круг.</p>
    <div class="camera-view"><video autoplay muted playsinline></video><span class="camera-guide" aria-hidden="true"></span></div>
    <p data-camera-status role="status"></p><div class="coach-step-actions">
    <button type="button" data-camera-cancel>Отмена</button><button type="button" class="primary" data-camera-capture disabled>Сделать фото</button></div>
  </dialog>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Что вы преподаёте?</h2>${sportPicker('coach',profile?.sport||'')}
  <label>Специализация<input name="specialty" maxlength="80" required placeholder="Например, тренер по боксу для начинающих" value="${esc(profile?.specialty||'')}"></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Ваши навыки</h2><label>Навыки<textarea name="skills" maxlength="600" rows="3" required placeholder="Например, постановка техники и подготовка к первому спаррингу">${esc(profile?.skills||'')}</textarea></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Стаж и опыт</h2><div class="grid"><label>Стаж, лет<input name="years" type="number" min="0" max="80" required value="${profile?.years??''}"></label>
  <label>Где работали или учились<textarea name="workHistory" maxlength="600" rows="3" required placeholder="Клубы, секции, образование или самостоятельная практика">${esc(profile?.workHistory||'')}</textarea></label></div>
  <label>Опыт работы<textarea name="experience" maxlength="600" rows="4" placeholder="Например, сколько лет вы тренируете и с кем работаете">${esc(profile?.experience||'')}</textarea></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Условия занятий</h2>${coachMetroPicker(profile)}
  <fieldset class="training-point-fields"><legend>Точка места занятий</legend>
    <div class="grid"><label>Широта<input name="trainingLatitude" type="number" step="any" min="-90" max="90" value="${profile?.trainingPoint?.[0]??''}"></label>
    <label>Долгота<input name="trainingLongitude" type="number" step="any" min="-180" max="180" value="${profile?.trainingPoint?.[1]??''}"></label></div>
    <div class="location-tools"><a class="button" href="https://www.google.com/maps/@?api=1&amp;map_action=map&amp;center=55.7558%2C37.6176&amp;zoom=12" target="_blank" rel="noopener">Выбрать точку в Google Картах ↗</a>
    <button type="button" data-use-training-location>Взять моё текущее место</button></div>
    <p class="muted" data-training-location-status role="status">Введите координаты точки из карты или укажите своё текущее место.</p>
  </fieldset>
  <label>Цена за 60 минут, ₽<input type="number" name="price" min="0" max="100000" required value="${profile?.price??''}"></label>
  <label>Радиус выезда, км (0 — без выезда)<input type="number" name="travel" min="0" max="25" required value="${profile?.travel??0}"></label>
  </section><section class="coach-step" data-coach-step hidden><h2 tabindex="-1">Грамоты и сертификаты</h2>
  <p class="muted">Можно оставить этот шаг пустым и сохранить анкету.</p>
  <label>Название и год<textarea name="certificates" maxlength="400" rows="2">${esc(profile?.certificates||'')}</textarea></label>
  <input id="coach-certificate" name="certificate" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
  <button type="button" data-pick-certificate>Выбрать фото грамот</button>
  <p class="muted" data-certificate-status role="status">До трёх фото. Если выберете новые фотографии, они заменят текущие.</p>
  ${profile?.hasCertificate?`<div class="trainer-certificates">${coachCertificateLinks(profile)}</div>`: ''}
  </section><div class="coach-step-actions">${required?'':'<a class="button" href="#home">Отмена</a>'}<button type="button" data-coach-back hidden>Назад</button><button type="button" class="primary" data-coach-next>Далее</button><button type="submit" class="primary" data-coach-save hidden>${'Отправить на проверку'}</button></div></form></article>`;
}
function createMap(box, center, zoom) {
  map = new ymaps.Map(box,{center,zoom,controls:['zoomControl']},{suppressMapOpenBlock:true});
  pins = new ymaps.GeoObjectCollection();
  map.geoObjects.add(pins);
  const currentMap = map;
  mapResize = new ResizeObserver(()=>{
    if (map===currentMap && box.clientWidth && box.clientHeight) currentMap.container.fitToViewport();
  });
  mapResize.observe(box);
}
function clearPins() {
  pins.removeAll();
}
function addMapPin(point,label,glyph,popup,onClick) {
  const marker = new ymaps.Placemark(point,{hintContent:esc(label),iconContent:glyph,balloonContent:popup},
    {preset:'islands#blueStretchyIcon',openBalloonOnClick:!!popup});
  if (onClick) marker.events.add('click',onClick);
  pins.add(marker);
}
function centerMap(point,zoom) {
  map?.setCenter(point,zoom);
}
function toggleMapPick(active) {
  const button = document.querySelector('[data-pick-map-point]');
  button.setAttribute('aria-pressed',String(active));
  button.textContent = active ? 'Отменить выбор' : 'Выбрать точку на карте';
  document.querySelector('#map-pick-hint').hidden = !active;
}
function setSearchPoint(point,station,message) {
  Object.assign(filter,{center:point,station,locationStatus:message,located:false,confirmed:false,pendingSignIn:false});
  const picker=document.querySelector('#metro-picker');
  picker.querySelector('[data-metro-label]').textContent=station===''?'Выбрать станцию метро':metroStationLabel(metroStations[Number(station)]);
  picker.open=false;
  document.querySelectorAll('[data-metro-station][aria-pressed=true]').forEach(button=>button.setAttribute('aria-pressed','false'));
  toggleMapPick(false);
  rememberArea();
  if (point) frameSearchArea(); else centerMap([55.765,37.635],11);
  updateSearch();
}
async function setupMap() {
  const box = document.querySelector('#map');
  if (box.dataset.loading || !await showMapWhenReady(box,'search')) return;
  document.querySelector('[data-pick-map-point]').disabled=false;
  createMap(box,filter.center || [55.765,37.635],filter.center?13:11);
  map.events.add('click',pickSearchPoint);
  frameSearchArea();
  updateSearch();
}
function pickSearchPoint(event) {
  if (document.querySelector('[data-pick-map-point]').getAttribute('aria-pressed')!=='true') return;
  setSearchPoint(event.get('coords'),'','Точка выбрана и закреплена.');
}
function distance(point, origin = filter.center) {
  const radians = n => n * Math.PI / 180;
  const [a,b] = origin.map(radians);
  const [c,d] = point.map(radians);
  return 12742*Math.asin(Math.min(1,Math.sqrt(Math.sin((c-a)/2)**2 + Math.cos(a)*Math.cos(c)*Math.sin((d-b)/2)**2)));
}
function frameSearchArea() {
  if (filter.center) centerMap(filter.center,Math.max(9,Math.min(15,Math.floor(15-Math.log2(filter.radius)))));
}
function updateSearch() {
  const status=document.querySelector('#location-status');
  if (status) status.textContent=filter.locationStatus;
  const next=document.querySelector('[data-next-radius]');
  if (next) next.disabled=!filter.center;
  const radius=document.querySelector('#radius-value');
  if (radius) radius.textContent=filter.radius+' км';
  if (!map) return;
  if (circle) {
    map.geoObjects.remove(circle);
    circle=null;
  }
  clearPins();
  if (filter.center) {
    circle = new ymaps.Circle([filter.center,filter.radius*1000],{}, {fillColor:'#1d5ce833',strokeColor:'#1d5ce8',strokeWidth:2});
    circle.events.add('click',pickSearchPoint);
    map.geoObjects.add(circle);
    const metro = filter.station==='' ? null : metroStations[Number(filter.station)];
    addMapPin(filter.center,metro?metroStationLabel(metro):'Центр поиска',metro?esc(metro[0]):'◎','');
  }
}
function metroStationLabel([name,,,line]) {
  return line ? name+' · '+line : name;
}
function renderMetroStations(query='') {
  const normalize = value => value.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
  const words=normalize(query).split(/\s+/);
  const items=metroStations.map((station,index)=>({station,index}))
    .filter(({station})=>words.every(word=>normalize(metroStationLabel(station)).includes(word)));
  return items.length ? items.map(({station:[name,,,line,color],index})=>
    `<button type="button" class="metro-option" data-metro-station="${index}" aria-pressed="${String(index)===filter.station}">
      <span class="metro-dot" style="--metro-color:#${/^[0-9a-f]{6}$/i.test(color)?color:'1d5ce8'}" aria-hidden="true"></span>
      <span><strong>${esc(name)}</strong>${line?`<small>${esc(line)}</small>`:''}</span>
    </button>`).join('') : '<p class="muted">Станция не найдена.</p>';
}
function searchPage(step) {
  const back={area:'#search',radius:'#search/area',results:'#search/radius'}[step]||'#catalog';
  const heading=`<a class="button page-back" href="${back}">← Назад</a><h1>Найти тренера</h1>`;
  if (step==='area') return heading+searchArea();
  if (step==='radius') return heading+searchRadius();
  if (step==='results') return heading+`<section class="search-sports"><h2>Подходящие тренеры</h2>
    <p class="muted" id="search-count" role="status"></p></section><div id="results" class="grid catalog-grid"></div>`;
  return heading+`<article class="search-wizard"><p class="search-step-label">Шаг 1 из 3</p>
    <h2>Выберите вид спорта</h2>${sportPicker('search',filter.sport)}
    <div class="location-tools"><a class="button primary" href="#search/area">Далее</a></div></article>`;
}
function renderSearchResults() {
  const matches = state.coaches
    .filter(coach=>!filter.sport || searchText(filter.sport)===searchText(coach.sport))
    .map(coach=>({...coach,km:filter.center && Array.isArray(coach.point) ? distance(coach.point) : null}))
    .filter(coach=>!filter.center || (coach.km!==null && coach.km<=filter.radius
      && (filter.direction!=='travel' || (coach.travel>0 && coach.travel>=coach.km))))
    .sort((a,b)=>(a.km??0)-(b.km??0));
  document.querySelector('#results').innerHTML = matches.map(coach=>trainerCard(coach,'search')).join('') ||
    `<article class="search-empty"><h3>Тренеры не найдены</h3>
      <p class="muted">${state.coaches.length?'Попробуйте увеличить радиус или выбрать другой вид спорта.':'Опубликованных анкет тренеров пока нет.'}</p></article>`;
  document.querySelector('#search-count').textContent =
    `Найдено: ${matches.length} · ${filter.sport||'Все виды спорта'} · ${filter.center?'радиус '+filter.radius+' км':'вся Москва'}`;
}
function searchArea() {
  return `<article class="search-panel"><p class="search-step-label">Шаг 2 из 3</p><h2>Выберите метро или точку на карте</h2>
  <div class="search-point-tools">
    <details id="metro-picker" ${filter.center?'':'open'}>
      <summary class="button"><span data-metro-label>${filter.station===''?'Выбрать станцию метро':esc(metroStationLabel(metroStations[Number(filter.station)]))}</span></summary>
      <div class="metro-picker-body">
        <label for="metro-query">Название станции или линии</label>
        <input id="metro-query" type="search" placeholder="Например, Арбатская" autocomplete="off">
        <div id="metro-options" class="metro-options">${renderMetroStations()}</div>
      </div>
    </details>
    <button type="button" data-pick-map-point aria-pressed="false"  >Выбрать точку на карте</button>
  </div>
  <p class="muted" id="map-pick-hint" hidden>Нажмите в нужном месте на карте, чтобы закрепить точку.</p>
  <p class="muted" id="location-status" role="status"></p>
  <div id="map" class="map" hidden aria-label="Карта тренеров Москвы"></div>
  <div class="location-tools"><button type="button" class="primary" data-next-radius>Далее</button></div></article>`;
}
function searchRadius() {
  return `<article class="search-panel"><p class="search-step-label">Шаг 3 из 3</p><h2>Как далеко готовы ехать?</h2>
  <div class="search-radius">
    <div class="radius-heading"><label for="radius">Радиус поиска</label><output id="radius-value" for="radius">${filter.radius} км</output></div>
    <input id="radius" type="range" min="1" max="25" step="1" value="${filter.radius}">
    <div class="radius-scale" aria-hidden="true"><span>1 км</span><span>25 км</span></div>
    <fieldset class="travel-options"><legend>Где пройдёт тренировка?</legend>
      <label><input type="radio" name="travel-direction" value="visit" ${filter.direction==='visit'?'checked':''}><span><strong>У тренера</strong><small>Я готов приехать в пределах радиуса</small></span></label>
      <label><input type="radio" name="travel-direction" value="travel" ${filter.direction==='travel'?'checked':''}><span><strong>В моём районе</strong><small>Тренер готов выехать ко мне</small></span></label>
    </fieldset>
    <div class="location-tools"><a class="button primary" href="#search/results">Показать тренеров</a></div>
  </div></article>`;
}
function timeInput(value='') {
  return `<label>Время по Москве<input name="time" type="datetime-local" value="${value?new Date(Date.parse(value)+10800000).toISOString().slice(0,16):''}" required></label>`;
}
function book(id) {
  if (state.account?.ownCoachId===id) return '<article><p>Нельзя записаться к самому себе.</p><a class="button" href="#catalog">Все тренеры</a></article>';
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
  const header = `<a class="button page-back" href="#requests">← К заявкам</a><div class="request-heading"><h1>Новая заявка</h1></div>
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
  if (!request) return '<a class="button page-back" href="#requests">← К заявкам</a><p>Заявка не найдена.</p>';
  const open = request.status==='open';
  const offers = state.bookings.filter(booking=>booking.requestId===id);
  const active = requestTabs.some(([key])=>key===tab)?tab:'details';
  const base = '#request/'+encodeURIComponent(id)+'/';
  const header = `<a class="button page-back" href="#requests">← Мои заявки</a>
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
function trainingRequestsPage() {
  const coach = state.user.role==='coach';
  const items = state.trainingRequests||[];
  return `${coach?'':'<a class="button page-back" href="#cabinet">← В кабинет</a>'}
    <div class="row${coach?' coach-requests-heading':''}"><h1>${coach?'Открытые заявки':'Мои заявки'}</h1>
    ${coach?'<button data-refresh>Обновить</button>':'<a class="button primary" href="#new-request">Создать заявку</a>'}</div>
    <div class="grid request-grid">${items.map(request=>`<article><div class="row"><span class="tag">${esc(request.sport)}</span><strong>До ${money(request.budget)}</strong></div>
      <h2>${esc(request.metro)}</h2><p class="request-description">${esc(request.description)}</p>
      ${coach ? (request.offered ? '<p class="muted">Предложение отправлено</p>' : `<details><summary>Предложить тренировку</summary><form data-form="training-offer" data-id="${request.id}">
        ${timeInput()}<label>Цена, ₽<input name="price" type="number" min="0" max="100000" required></label><button class="primary">Отправить предложение</button></form></details>`)
        : `<span class="tag">${requestLabels[request.status]}</span><p><a class="button" href="#request/${request.id}">Открыть заявку</a></p>`}</article>`).join('') || (coach?'<article class="coach-requests-empty"><h2>Пока нет открытых заявок</h2><p class="muted">Новые заявки появятся здесь.</p></article>':'<p>Заявок пока нет.</p>')}</div>`;
}
function cabinet() {
  const user = state.user;
  const coachRole = user.role==='coach';
  const title = coachRole?'Кабинет тренера':'Кабинет спортсмена';
  const name = esc(user.name);
  const initial = esc(user.name.trim().slice(0,1).toUpperCase());
  return `<section class="dashboard-head"><div class="avatar">${user.hasAthletePhoto?'<img src="/api/athlete/photo" alt="">':user.hasCoachPhoto?`<img src="/photo/${user.id}" alt="">`:coachRole?initial:athleteAvatarFallback()}</div><div><h1>${title}</h1><p class="muted">${name}</p><p class="muted profile-id">ID профиля: ${esc(user.profileNumber??"—")}</p></div></section>
  <div class="dashboard-content dashboard-training"><section><div class="row"><h2>${coachRole?'Мои тренировки и согласования':'Мои тренировки'}</h2><button data-refresh>Обновить</button></div>` + (state.bookings.map(b=>{
    const coach = state.coaches.find(c=>c.id===b.coachId) || b.coach;
    const accept = b.status==='pending'&&!b.agreed.includes(user.id);
    const pending = b.status==='pending';
    const cancel = ['pending','confirmed'].includes(b.status) && Date.parse(b.time)>Date.now();
    const previous = b.previous? `<p class="muted">Предыдущие условия · ${date(b.previous.time)} · ${money(b.previous.price)}</p>`:'';
    const waiting = pending ? (b.agreed.includes(user.id)?'Ждём ответа второго участника':'Нужно ваше подтверждение'):'';
    return `<article><span class="tag">${statuses[b.status]}</span><h2>${user.role==='coach'?esc(b.athleteName):esc(coach?.name||'Тренер')}</h2>
    ${coach?`<p>${esc(coach.sport)} · ${esc(coach.place)} · 60 минут</p>`:''}<p><strong>${date(b.time)} · ${money(b.price)}</strong></p>${previous}<p>${waiting}</p>
    <div data-booking="${b.id}" data-version="${b.version}" class="stack">
    ${accept?'<button class="primary" data-action="accept">Подтвердить условия</button>':''}
    ${pending&&user.role==='coach'?'<button data-action="decline">Отклонить</button>':''}
    ${cancel?'<button data-action="cancel">Отменить</button>':''}
    ${pending?`<details><summary>Предложить другое время или цену</summary>
    <form data-form="propose">${timeInput(b.time)}<label>Цена, ₽<input type="number" min="0" max="100000" name="price" value="${b.price}" required></label><button class="primary">Отправить предложение</button></form></details>`:''}</div></article>`;
  }).join('') || '<article>Заявок пока нет.</article>') + '</section></div>';
}
function presenceLabel(lastSeen) {
  if (!lastSeen) return 'Нет данных о последнем посещении';
  return Date.now()-lastSeen<85_000 ? 'В сети' : 'Последнее посещение · '+date(lastSeen);
}
let chatTimer;
let chatEvents;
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
  const prompt=nav.querySelector('[data-push-settings="prompt"]');
  if (prompt) prompt.hidden=pushEnabled || (supportsPush() && Notification.permission==='granted');
  for (const button of view.querySelectorAll('[data-push-settings="profile"]')) {
    button.textContent=pushEnabled?'Выключить уведомления':'Включить уведомления';
    const status=button.closest('details').querySelector('[data-push-current]');
    status.textContent=pushEnabled?'Включены на этом устройстве':'Выключены на этом устройстве';
  }
}
function pushSettingsPanel() {
  if (!state?.pushKey) return '';
  return `<details class="push-preferences">
    <summary>Настройки уведомлений <span data-push-current>${pushEnabled?'Включены на этом устройстве':'Выключены на этом устройстве'}</span></summary>
    <div><p>Сообщения, ответы поддержки и изменения по тренировкам.</p>
    <button type="button" class="button" data-push-settings="profile">${pushEnabled?'Выключить уведомления':'Включить уведомления'}</button>
    <p data-push-feedback role="status"></p></div></details>`;
}
async function syncPushSettings() {
  if (!state?.pushKey || !supportsPush()) return;
  try {
    const registration=await pushRegistration();
    let owner;
    try { owner=localStorage.getItem(pushOwnerKey); } catch {}
    const subscription=Notification.permission==='granted' && await registration.pushManager.getSubscription();
    pushEnabled=!!subscription && (owner===state.user?.id || syncedPushEndpoint===subscription.endpoint);
    if (pushEnabled && syncedPushEndpoint!==subscription.endpoint) {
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
        :'Уведомления будут приходить после разрешения в браузере.';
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
      const applicationServerKey=Uint8Array.from(atob(state.pushKey.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0));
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
  chatEvents?.close();
  chatEvents=undefined;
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
    <header class="chat-header"><a href="#chats" class="button chat-back" aria-label="К списку чатов">←</a>
    <button type="button" class="chat-peer-heading" data-open-chat-profile aria-label="Открыть профиль собеседника"><span data-chat-avatar>${support?chatAvatar(supportContact):''}</span><span class="chat-peer-copy"><strong data-chat-name>${support?'Поддержка':'Диалог'}</strong><span class="muted" data-chat-presence></span></span></button>
    </header>
    <div class="chat-messages" data-chat-messages role="log" aria-label="Сообщения" tabindex="0"><p class="muted chat-empty">Загружаем переписку…</p></div>
    <p class="muted" data-chat-status role="status"></p>
    <form data-form="chat-message" class="chat-compose"><textarea aria-label="Сообщение" name="text" rows="1" maxlength="1500" placeholder="Напишите сообщение…" enterkeyhint="send" required disabled></textarea>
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
      if (event.key!=='Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
          event.isComposing || event.keyCode===229) return;
      event.preventDefault();
      if (!event.repeat && !form.querySelector('button').disabled) form.requestSubmit();
    });
  }
  void updateChat(surface);
  if (window.EventSource) {
    chatEvents=new EventSource('/api/chat/events');
    chatEvents.addEventListener('chat',()=>{void updateChat(surface); void refreshNotifications();});
  }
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
    <div class="location-tools"><button type="button" data-contact-block hidden></button></div>
    <details data-contact-report hidden><summary class="button">Пожаловаться</summary><p class="muted">Поддержка получит причину жалобы и ID пользователя.</p>
      <form data-contact-report-form><label>Причина жалобы<textarea name="text" required maxlength="1480"></textarea></label>
        <button class="primary">Отправить жалобу</button></form>
    </details><p data-contact-status role="status"></p>`;
  surface.append(dialog);
  const details=dialog.querySelector('[data-contact-details]');
  const block=dialog.querySelector('[data-contact-block]');
  const report=dialog.querySelector('[data-contact-report]');
  const status=dialog.querySelector('[data-contact-status]');
  const open=surface.querySelector('[data-open-chat-profile]');
  open.disabled=!support;
  const refresh=()=>{
    const data=chatProfileData.get(surface);
    if (!data) return;
    block.textContent=data.blockedByYou?'Разблокировать':'Заблокировать';
    report.hidden=!data.canReport;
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
    void api('support',{subjectId:surface.dataset.chatPeer,text:'Жалоба: '+form.elements.text.value.trim()})
      .then(()=>{form.reset(); report.open=false; status.textContent='Жалоба отправлена в поддержку.';})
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
async function updateChat(surface) {
  if (!surface.isConnected || surface.dataset.chatClosed) return;
  if (chatUpdates.has(surface)) { queuedChatUpdates.add(surface); return; }
  chatUpdates.add(surface);
  const peer=surface.dataset.chatPeer;
  const support=peer===supportContact.id;
  try {
    const data=await api(support?'support':peer?'chat?peer='+encodeURIComponent(peer):'chats');
    if (!surface.isConnected) return;
    if (!peer) {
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
        return `${separator}<div class="chat-line${own?' own':''}">${own?'':chatAvatar(support||supportMessage?supportContact:data.peer)}<div class="chat-message${own?' own':''}">${supportMessage?'<strong class="support-notice-label">Поддержка</strong>':''}${message.notice&&!supportMessage?'<strong class="support-notice-label">Уведомление</strong>':''}<p>${esc(message.text)}</p>
          ${message.training?`<p><strong>${date(message.training.time)} · ${money(message.training.price)}</strong></p><a class="button chat-training-link" href="${coachApp?'#cabinet':'/#cabinet'}">Мои тренировки</a>`:''}
          ${message.subjectId?`<small> ID пользователя: ${esc(message.subjectNumber??message.subjectId)}</small>`:''}
          ${message.time?`<small class="chat-message-meta">${chatPreviewTime.format(message.time)}${own?` <span class="chat-receipt" role="img" aria-label="${message.readAt?'Прочитано':'Отправлено'}" title="${message.readAt?'Прочитано':'Отправлено'}">${message.readAt?'✓✓':'✓'}</span>`:''}</small>`:''}</div></div>`;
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
  const labels={pending:'На проверке',approved:'Опубликована',changes:'Нужны исправления'};
  if (!labels[status]) return '';
  return `<section class="review-status"><strong>${labels[status]}</strong>
    <p>${status==='approved'?'Анкета видна спортсменам.':status==='changes'?esc(text):'Анкета появится в поиске после одобрения.'}</p></section>`;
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
    const active=['chat','chats'].includes(route)?'chats':route==='support'?'support':'users';
    workspaceDock.innerHTML=[['users','Пользователи','profile'],['chats','Чаты','chats'],['support','Обращения','chats']].map(([id,label,icon])=>
      `<a href="#${id}" ${active===id?'aria-current="page"':''}>${workspaceIcons[icon]}<span>${label}</span></a>`).join('');
    return '';
  }
  const active=['chat','chats'].includes(route)?'chats':['profile','edit-profile','settings',''].includes(route)?'profile':'home';
  workspaceDock.innerHTML=[['home','Главная'],['chats','Чаты'],['profile','Профиль']].map(([id,label])=>
    `<a href="#${id}" ${active===id?'aria-current="page"':''}>${workspaceIcons[id]}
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
  github: `<svg aria-hidden="true" focusable="false" fill="#24292f" role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>GitHub</title><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>`,
  discord: `<svg aria-hidden="true" focusable="false" fill="#5865f2" role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Discord</title><path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>`
};
async function showCoachAccount(surface) {
  const [{account},{providers=[]}]=await Promise.all([api('auth/session'),api('auth/providers')]);
  if (!surface.isConnected) return;
  if (!account) {
    surface.innerHTML='<h1>Профиль</h1><a class="button primary" href="/auth/start">Войти в аккаунт</a>';
    return;
  }
  const labels={google:'Google',github:'GitHub',discord:'Discord'};
  const coach=coachApp ? state.ownCoach : null;
  const firstName=coachApp ? coach?.firstName : account.firstName;
  const lastName=coachApp ? coach?.lastName : account.lastName;
  const displayName=coach?.name||[firstName,lastName].filter(Boolean).join(' ')||(!coachApp && state.user?.name)||'Профиль';
  const photo=coach?.hasPhoto ? '/photo/'+encodeURIComponent(coach.id) : '';
  const initials=displayName.trim().split(/\s+/).slice(0,2).map(part=>part.charAt(0)).join('').toLocaleUpperCase('ru');
  const providerEmail=account.identities?.find(method=>method.email);
  const email=account.email||providerEmail?.email;
  const emails=[...new Set([account.email,...(account.emails||[]),...(account.identities||[]).map(method=>method.email)].filter(Boolean))];
  const created=Number.isFinite(Date.parse(account.createdAt))
    ? new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeZone:'Europe/Moscow'}).format(new Date(account.createdAt)) : '—';
  surface.innerHTML=`<h1>Профиль</h1><article class="account-profile-card">
    <div class="account-identity">${photo?`<img class="account-portrait" src="${photo}" alt="Фото профиля">`:`<span class="account-initials" aria-hidden="true">${esc(initials)}</span>`}<h2>${esc(displayName)}</h2></div>
    <dl class="account-rows"><div><dt>ID профиля</dt><dd>${esc(state.user?.profileNumber??"—")}</dd></div>
      <div><dt>Имя</dt><dd>${esc(firstName||'—')}</dd></div>
      <div><dt>Фамилия</dt><dd>${esc(lastName||'—')}</dd></div>
      ${coach?.patronymic?`<div><dt>Отчество</dt><dd>${esc(coach.patronymic)}</dd></div>`:''}
      <div><dt>Email</dt><dd class="account-email-row"><span>${esc(email||'—')}
        ${account.email && account.emailVerified?'<small class="account-verified">Подтверждён</small>':!account.email && providerEmail?`<small>Из аккаунта ${esc(labels[providerEmail.provider]||providerEmail.provider)}</small>`:''}</span>
        <button type="button" class="account-add-email" aria-label="Добавить email">+</button></dd></div>
      <div><dt>Дата создания</dt><dd>${esc(created)}</dd></div>
    </dl>
    ${coach?`<section class="account-resume"><div class="row"><h2>Анкета тренера</h2><a class="button" href="#edit-profile">Редактировать</a></div><p class="tag">${esc(coach.sport)}</p>${coachResumeDetails(coach)}</section>`:''}
    <section class="account-methods"><h2>Способы входа</h2><p class="muted">Добавьте другую почту или аккаунт, чтобы входить в этот же профиль.</p>
    ${emails.length?`<ul class="account-emails">${emails.map(email=>`<li>${esc(email)}</li>`).join('')}</ul>`:''}
    <div class="account-providers">${Object.entries(labels).map(([id,label])=>{
      const linked=account.identities?.some(method=>method.provider===id);
      const available=providers.some(provider=>provider.provider===id && provider.available);
      if (linked) return `<div class="account-provider-linked">${accountProviderIcons[id]}<span>${label}<small>Подключён</small></span></div>`;
      return `<button type="button" data-account-provider="${id}" ${available?'':'disabled'}>${accountProviderIcons[id]}<span>${label}</span></button>`;
    }).join('')}</div>
    <form><label>Другой email<input type="email" name="email" autocomplete="email" placeholder="name@example.com" required></label>
      <label data-code-row hidden>Код из письма<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" disabled></label>
      <button class="primary" data-account-submit>Отправить код</button>
      <button type="button" data-account-resend hidden>Отправить код ещё раз</button></form>
    <p data-account-status role="status"></p></section>
    ${pushSettingsPanel()}
    <button type="button" class="account-logout" data-logout>Выйти из аккаунта</button></article>`;
  const status=surface.querySelector('[data-account-status]');
  for (const button of surface.querySelectorAll('[data-account-provider]:not(:disabled)')) {
    button.addEventListener('click',async ()=>{
      button.disabled=true;
      button.setAttribute('aria-busy','true');
      try {
        const {url}=await api('auth/oauth/'+button.dataset.accountProvider+'/start',{link:true});
        location.assign(url);
      } catch(error) { status.textContent=error.message; button.disabled=false; button.removeAttribute('aria-busy'); }
    });
  }
  const form=surface.querySelector('form');
  surface.querySelector('.account-add-email').addEventListener('click',()=>form.elements.email.focus());
  const submit=form.querySelector('[data-account-submit]');
  const resend=form.querySelector('[data-account-resend]');
  let challenge;
  let busy=false;
  async function submitEmail(retry=false) {
    if (busy) return;
    busy=true;
    submit.disabled=resend.disabled=true;
    status.textContent='';
    try {
      if (challenge && !retry) {
        await api('auth/email/verify',{challengeId:challenge,code:form.elements.code.value});
        if (surface.isConnected) {
          await showCoachAccount(surface);
          surface.querySelector('[data-account-status]').textContent='Email подтверждён.';
        }
        return;
      }
      const result=retry
        ?await api('auth/email/resend',{challengeId:challenge})
        :await api('account/email/start',{email:form.elements.email.value});
      challenge=result.mailChallenge.challengeId;
      form.elements.email.readOnly=true;
      form.elements.code.value='';
      form.elements.code.disabled=false;
      form.elements.code.required=true;
      form.querySelector('[data-code-row]').hidden=false;
      submit.textContent='Подтвердить email';
      resend.hidden=false;
      form.elements.code.focus();
      status.textContent='Код отправлен на почту.';
    } catch(error) { status.textContent=error.message; }
    finally { busy=false; submit.disabled=resend.disabled=false; }
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    event.stopPropagation();
    void submitEmail();
  });
  resend.addEventListener('click',()=>void submitEmail(true));
}
function workspaceHome() {
  if (!coachApp) {
    const links=[['/#search','Найти тренера'],['/#catalog','Все тренеры'],['/#requests','Мои заявки'],['/#cabinet','Тренировки']];
    const actions=links.map(([href,label])=>`<a class="button" href="${href}">${label}</a>`).join('');
    return `<article><h1>Главная</h1><div class="location-tools">${actions}</div></article>`;
  }
  const coach=state.ownCoach;
  if (!coach) return '<article><h1>Главная</h1></article>';
  const {viewers=0,past=0,upcoming=0,days=[]}=state.coachStats||{};
  const peak=Math.max(1,...days.flatMap(day=>[day.views,day.trainings]));
  return `<section class="coach-overview"><h1>Главная</h1>
    <div class="coach-profile-page">${reviewPanel()}${trainerPage(coach.id)}</div>
    <section aria-labelledby="coach-stats-title"><h2 id="coach-stats-title">Статистика</h2>
    <div class="coach-stat-cards"><article><strong>${viewers}</strong>Посетители анкеты за 7 дней</article><article><strong>${past}</strong>Прошедшие тренировки</article><article><strong>${upcoming}</strong>Предстоящие тренировки</article></div>
    <article class="coach-chart"><h3>Последние 7 дней</h3><div class="coach-chart-key"><span>Просмотры анкеты</span><span>Тренировки</span></div>
      <ul>${days.map(({day,views,trainings})=>`<li aria-label="${day.slice(8)}.${day.slice(5,7)}: просмотры ${views}, тренировки ${trainings}">
        <div class="coach-chart-bars" aria-hidden="true"><div><small>${views}</small><i style="--height:${views/peak*100}%"></i></div><div><small>${trainings}</small><i style="--height:${trainings/peak*100}%"></i></div></div>
        <span aria-hidden="true">${day.slice(8)}.${day.slice(5,7)}</span></li>`).join('')}</ul>
      <p class="muted">Учитываются гости и вошедшие посетители, а также подтверждённые тренировки.</p></article></section></section>`;
}
async function refreshNotifications() {
  if (!state?.user || document.hidden) return;
  try {
    const {messages,unreadChats}=await api('notifications');
    const unreadSupport=messages.filter(item=>!item.read).length;
    const count=unreadSupport+unreadChats;
    for (const badge of document.querySelectorAll('[data-unread-badge]')) {
      badge.textContent=String(count);
      badge.hidden=!count;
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
async function showModeration(surface, tab) {
  if (tab==='users') return showAdminUsers(surface);
  const {queue,tickets}=await api('moderation');
  if (!surface.isConnected) return;
  if (tab==='support') {
    surface.innerHTML=`<h1>Обращения</h1>${tickets.map(ticket=>`<article><h2>${esc(ticket.name)}</h2><p>${esc(ticket.text)}</p>
      ${ticket.subjectId || ticket.peerId ? `<p>ID пользователя: <code>${esc(ticket.subjectNumber??(ticket.subjectId||ticket.peerId))}</code></p>` : ''}
      <form data-form="moderation-respond" data-id="${esc(ticket.id)}"><label>Ответ<textarea name="text" maxlength="1500" required></textarea></label><button class="primary">Ответить и закрыть</button></form></article>`).join('')||'<p class="muted">Открытых обращений нет.</p>'}`;
    return;
  }
  surface.innerHTML=`<h1>Администрирование</h1><h2>Анкеты на проверке</h2>${queue.map(({profile,review})=>`<article class="moderation-card">
    <img class="moderation-photo" src="/photo/${encodeURIComponent(profile.id)}" alt="Фото тренера"><div><h3>${esc(profile.name)}</h3>
    <p>${esc(profile.sport)} · ${esc(profile.place)} · ${money(profile.price)}</p><p>${esc(profile.specialty)}</p><p>${esc(profile.skills)}</p>
    <p>Стаж: ${esc(profile.years)} · ${esc(profile.workHistory)}</p><p>${esc(profile.experience||'')}</p><p>${esc(profile.certificates||'')}</p>
    ${profile.hasCertificate?`<div class="trainer-certificates">${coachCertificateLinks(profile)}</div>`: ''}
    <form data-form="moderation-review" data-id="${esc(profile.id)}" data-version="${review.version}">
      <label>Замечания тренеру<textarea name="text" maxlength="1500" placeholder="Что нужно исправить в анкете"></textarea></label>
      <button class="primary" value="approved">Одобрить</button> <button value="changes">Вернуть на исправление</button>
    </form></div></article>`).join('')||'<p class="muted">Ожидающих анкет нет.</p>'}
    <h2>Обращения</h2>${tickets.map(ticket=>`<article><h3>${esc(ticket.name)}</h3><p>${esc(ticket.text)}</p>
      ${ticket.subjectId || ticket.peerId ? `<p>ID пользователя: <code>${esc(ticket.subjectNumber??(ticket.subjectId||ticket.peerId))}</code></p>` : ''}
      <form data-form="moderation-respond" data-id="${esc(ticket.id)}"><label>Ответ в чат поддержки<textarea name="text" maxlength="1500" required></textarea></label><button class="primary">Ответить и закрыть</button></form></article>`).join('')||'<p class="muted">Открытых обращений нет.</p>'}`;


}
const adminUsersFilters={q:'',page:1};
async function showAdminUsers(surface) {
  surface.innerHTML=`<h1>Пользователи</h1><article class="admin-user-search">
    <label>Поиск по ID или имени<input type="search" maxlength="100" placeholder="Например, 12 или Иванов" value="${esc(adminUsersFilters.q)}"></label>
  </article><div data-user-results></div>`;
  const results=surface.querySelector('[data-user-results]');
  let version=0,timer;
  const load=async()=>{
    const request=++version;
    const query=new URLSearchParams({view:'users',...adminUsersFilters});
    const {users,page,pages,total}=await api('moderation?'+query);
    if (!surface.isConnected || request!==version) return;
    adminUsersFilters.page=page;
    results.innerHTML=`<p class="muted" role="status">Найдено: ${total}</p><div class="chat-list">${users.map((user,index)=>`
      <button type="button" class="chat-preview admin-user-row" data-user-index="${index}">
        <span class="chat-avatar"><strong>#${esc(user.profileNumber)}</strong></span>
        <span class="chat-preview-copy"><strong>${esc(user.name)}</strong><small>${user.role==='coach'?'Тренер':'Спортсмен'} · ${user.banned?'Заблокирован':({pending:'На проверке',approved:'Опубликован',changes:'На доработке'}[user.review?.status]||'Активен')}</small></span>
        <span aria-hidden="true">›</span>
      </button>`).join('')||'<p>Пользователи не найдены.</p>'}</div>
      ${pages>1?`<nav class="row admin-pagination" aria-label="Страницы пользователей">
        <button type="button" data-user-page="${page-1}" ${page===1?'disabled':''}>Назад</button>
        <span>Страница ${page} из ${pages}</span>
        <button type="button" data-user-page="${page+1}" ${page===pages?'disabled':''}>Далее</button>
      </nav>`:''}`;
    results.onclick=event=>{
      const button=event.target.closest('button');
      if (!button) return;
      if (button.dataset.userIndex!==undefined) openAdminUser(surface,users[Number(button.dataset.userIndex)]);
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
  await load();
}
function openAdminUser(surface,user) {
  const {profile,review}=user;
  const dialog=document.createElement('dialog');
  dialog.className='chat-contact-dialog admin-user-dialog';
  dialog.setAttribute('aria-label','Анкета пользователя');
  const facts=profile?[
    ['Вид спорта',profile.sport],['Метро',profile.place],['Специализация',profile.specialty],['Навыки',profile.skills],
    ['Опыт',profile.experience],['Стаж',profile.years],['Обучение и работа',profile.workHistory],['Сертификаты',profile.certificates],['Стоимость',Number.isFinite(profile.price)?money(profile.price):'']
  ]:[['Цель тренировок',user.goal],['Удобное метро',user.metro]];
  dialog.innerHTML=`<div class="row"><strong>ID #${esc(user.profileNumber)}</strong><button type="button" data-close-user aria-label="Закрыть анкету">✕</button></div>
    ${profile?.hasPhoto?`<img class="moderation-photo" src="/photo/${encodeURIComponent(user.id)}" alt="Фото тренера">`:''}
    <h2>${esc(profile?.name||user.name)}</h2><p class="muted">${user.role==='coach'?'Тренер':'Спортсмен'} · ${user.banned?'Аккаунт заблокирован':'Аккаунт активен'}</p>
    <dl>${facts.filter(([,value])=>value!==undefined && value!==null && value!=='').map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    ${profile?.hasCertificate?`<div class="trainer-certificates">${coachCertificateLinks(profile)}</div>`: ''}
    ${review?.text?`<p class="muted">${esc(review.text)}</p>`:''}
    ${['pending','approved'].includes(review?.status)?`
      <form data-form="moderation-review" data-id="${esc(user.id)}" data-version="${review.version}">
        <label>Замечания к анкете<textarea name="text" maxlength="1500" placeholder="Что тренеру нужно исправить"></textarea></label>
        <div class="location-tools">${review.status==='pending'?'<button class="primary" value="approved">Одобрить</button>':''}
        <button value="changes">Вернуть на доработку</button></div>
      </form>`:''}
    <details class="admin-account-actions"><summary>Управление аккаунтом</summary>
      <form data-form="admin-account-ban" data-id="${esc(user.id)}" data-banned="${!user.banned}">
        <button>${user.banned?'Разблокировать':'Заблокировать аккаунт'}</button>
      </form></details>`;
  surface.append(dialog);
  dialog.querySelector('[data-close-user]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.showModal();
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
function openAdminChat(coach,athlete) {
  setWorkspaceDockVisible(false);
  view.innerHTML=`<section class="chat-panel" data-chat-peer="${esc(coach)}" data-admin-athlete="${esc(athlete)}">
    <header class="chat-header"><a class="button chat-back" href="#chats" aria-label="К списку чатов">←</a>
      <div class="chat-peer-heading"><span class="chat-peer-copy"><strong data-admin-chat-title>Диалог</strong></span></div></header>
    <div class="chat-messages" data-chat-messages role="log" aria-label="Сообщения" tabindex="0"><p class="chat-empty">Загружаем переписку…</p></div>
    <p data-chat-status role="status"></p>
    <form class="chat-compose" data-form="admin-chat-send" hidden>
      <textarea name="text" aria-label="Сообщение от поддержки" placeholder="Сообщение от поддержки…" rows="1" maxlength="1500" required></textarea>
      <button type="submit" class="primary" aria-label="Отправить сообщение">↑ <span class="chat-send-label">Отправить</span></button>
    </form></section>`;
  const panel=view.firstElementChild;
  const form=panel.querySelector('form');
  form.elements.text.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.shiftKey||event.isComposing||event.repeat) return;
    event.preventDefault();
    if(!form.querySelector('button').disabled) form.requestSubmit();
  });
  void run(()=>loadAdminChat(panel));
  chatTimer=window.setInterval(()=>{if(panel.isConnected && !document.hidden) void loadAdminChat(panel).catch(()=>{});},10000);
}
async function loadAdminChat(panel) {
  const history=panel.querySelector('[data-chat-messages]');
  const query=new URLSearchParams({peer:panel.dataset.chatPeer,athlete:panel.dataset.adminAthlete});
  const {messages,peer,athleteName,canReply}=await api('moderation/conversation?'+query);
  if (!panel.isConnected) return;
  panel.querySelector('[data-admin-chat-title]').textContent=athleteName+' ↔ '+peer.name;
  panel.querySelector('form').hidden=!canReply;
  let previousDay='';
  const html=messages.map(message=>{
    const day=message.time?chatThreadDay.format(message.time):'';
    const separator=day && day!==previousDay?`<div class="chat-day"><span>${day}</span></div>`:'';
    previousDay=day;
    const right=message.admin||message.sender===peer.id?' own':'';
    return `${separator}<div class="chat-line${right}"><div class="chat-message${right}"><strong>${esc(message.name)}</strong>
      <p>${esc(message.text)}</p>${message.time?`<small class="chat-message-meta">${chatPreviewTime.format(message.time)}</small>`:''}</div></div>`;
  }).join('')||'<p class="chat-empty">Сообщений пока нет.</p>';
  if (history.dataset.content!==html) {
    const nearBottom=!history.dataset.content||history.scrollHeight-history.scrollTop-history.clientHeight<60;
    history.innerHTML=html;
    history.dataset.content=html;
    if (nearBottom) history.scrollTop=history.scrollHeight;
  }
}
function render() {
  stopCoachCamera();
  stopChatUpdates();
  stopPublicLanding?.();
  stopPublicLanding=undefined;
  if (mapResize) { mapResize.disconnect(); mapResize=null; }
  if (map) { map.destroy(); map=null; circle=null; }
  const [route,id,from,sourceId,sourceTab] = page();
  if (!adminSite && route==='moderation') {
    location.replace('https://admin.svtp.duckdns.org/account#users');
    return;
  }

  const user = state.user;
  const account = state.account;
  document.body.toggleAttribute('data-coach-onboarding',coachApp && !!user?.needsCoachProfile);
  const coachCabinet=coachApp && !!user && !user.needsCoachProfile;
  if (coachCabinet && !accountWorkspace) {
    const coachRoutes=['home','cabinet','chats','chat','profile','edit-profile','notifications','moderation'];
    location.replace(workspaceUrl+(route==='requests'?'#chats':coachRoutes.includes(route)?location.hash:'#home'));
    return;
  }
  const athleteLinks = `<button type="button" data-open-menu><span class="menu-icon" aria-hidden="true"></span> Меню <span data-unread-badge hidden></span></button>
    <dialog class="athlete-drawer" aria-label="Меню спортсмена"><div class="drawer-header"><strong>Меню</strong><button type="button" data-close-menu aria-label="Закрыть меню">✕</button></div>
    <div class="drawer-links"><a class="button" href="/">Главная</a><a class="button" href="/#search">Поиск рядом</a><a class="button" href="/#catalog">Все тренеры</a>
    <a class="button" href="${workspaceUrl}#chats">Сообщения</a>
    <a class="button" href="/#requests">Мои заявки</a><a class="button" href="/#cabinet">Тренировки</a><a class="button" href="${workspaceUrl}#profile">Профиль</a><button type="button" data-logout>Выйти</button></div></dialog>`;
  const showWorkspaceNav=accountWorkspace && (user || state.isAdmin) && !(coachApp && user?.needsCoachProfile && !state.isAdmin);
  setWorkspaceDockVisible(!!showWorkspaceNav);
  nav.innerHTML = showWorkspaceNav
    ? workspaceNav(route)+(user && !coachApp?athleteLinks:'')
    : coachApp && user?.needsCoachProfile ? '' : user && !coachApp ? athleteLinks : account ? '<a class="button" href="/account#profile">Профиль</a><button data-logout>Выйти</button>' : coachApp ? '' :
    (route==='catalog'?'':'<a class="button" href="#catalog">Все тренеры</a>')+
    '<a class="button" href="/auth/start">Войти</a><a class="button primary" href="/auth/start?mode=register">Регистрация</a>';
  if (accountWorkspace) document.querySelector('header a')?.setAttribute('href',coachCabinet?'#home':'/');
  if (showWorkspaceNav && state.pushKey && route!=='chat') {
    nav.insertAdjacentHTML('beforeend','<button type="button" data-push-settings="prompt" hidden>Включить уведомления</button>');
    updatePushButton();
    void syncPushSettings();
  }
  void refreshNotifications();
  const accountRoute=['profile','edit-profile','chat','chats','notifications','moderation'].includes(route);
  if (!accountWorkspace && accountRoute && (user || state.isAdmin)) {
    location.replace(workspaceUrl+location.hash);
    return;
  }
  if (showWorkspaceNav && route==='home' && !adminSite) { view.innerHTML=workspaceHome(); return; }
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
    view.innerHTML='<section data-moderation><p role="status">Загружаем данные…</p></section>';
    void run(()=>showModeration(view.querySelector('[data-moderation]'),route==='support'?'support':'users'));
    return;
  }

  if (accountWorkspace && route==='notifications' && user) {
    location.replace('#chat/support'); return;
  }
  if (accountWorkspace && !user && !account) {
    view.innerHTML='<article><h1>Личный кабинет</h1><a class="button primary" href="/auth/start">Войти</a></article>'; return;
  }
  if (coachApp && !user && !account) { view.innerHTML=coachHome(); return; }
  if (coachCabinet && route==='requests') { location.replace('#chats'); return; }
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
    view.innerHTML = !user ? chooseRole(null) : route==='cabinet' ? cabinet() : workspaceHome();
    return;
  }
  if (route==='trainer') {
    view.innerHTML=trainerPage(id,from,sourceId,sourceTab);
    if (state.coaches.some(coach=>coach.id===id && !coach.samplePhoto)) void api('profile-view',{id}).catch(()=>{});
    return;
  }
  if (route==='catalog') { view.innerHTML=catalogPage(); updateCatalog(); return; }
  if (route==='search') {
    const step=['radius','results'].includes(id) && !filter.center ? 'area' : id;
    view.innerHTML=searchPage(step);
    if (step==='results') renderSearchResults();
    else updateSearch();
    return;
  }
  if (!accountWorkspace && ((!user && !account) || (['', 'trainers', 'how', 'find', 'android'].includes(route)))) {
    if (!user && new URLSearchParams(location.search).has('auth')) {
      view.innerHTML = '<a class="button primary" href="/auth/start">Повторить вход</a>';
    } else {
      view.innerHTML = landing();
      stopPublicLanding=setupPublicLanding();
      const section = ['trainers','how','android','find'].includes(route) && document.getElementById(route);
      if (section) section.scrollIntoView();
      else window.scrollTo(0,0);
    }
    return;
  }
  if (account && !user) { view.innerHTML=chooseRole(id); return; }
  if (user.needsAthleteProfile || (!coachApp && (['profile','settings'].includes(route) || accountWorkspace && !route))) {
    view.innerHTML=athleteProfile()+(accountWorkspace?pushSettingsPanel():'');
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
    const encoded = documentImage ? canvas.toDataURL('image/jpeg',.76).split(',')[1] : encodePortrait(canvas);
    if (encoded.length>390000) throw new Error('Изображение слишком большое. Попробуйте другое.');
    return encoded;
  } finally { image.close?.(); if (url) URL.revokeObjectURL(url); }
}
const coachPhotoState = new WeakMap();
let cameraStream, cameraRequest=0;
function encodePortrait(canvas) {
  let webp='';
  try { webp=canvas.toDataURL('image/webp',.86); } catch {}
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
function stopCoachCamera() {
  cameraRequest++;
  cameraStream?.getTracks().forEach(track=>track.stop());
  cameraStream=null;
}
window.addEventListener('pagehide',stopCoachCamera);
async function openCoachCamera(form) {
  const dialog=form.querySelector('dialog');
  const status=dialog.querySelector('[data-camera-status]');
  const video=dialog.querySelector('video');
  const capture=dialog.querySelector('[data-camera-capture]');
  capture.disabled=true;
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
    capture.disabled=false;
    status.textContent='';
  } catch {
    if (request!==cameraRequest) return;
    stopCoachCamera();
    if (dialog.open) status.textContent='Камера недоступна. Закройте окно и выберите фото из файлов.';
  }
}
function captureCoachPhoto(form) {
  const dialog=form.querySelector('dialog');
  const video=dialog.querySelector('video');
  const side=Math.min(video.videoWidth,video.videoHeight);
  if (!side) return;
  const crop=side*.82;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const context=canvas.getContext('2d');
  context.translate(512,0);
  context.scale(-1,1);
  context.drawImage(video,(video.videoWidth-crop)/2,(video.videoHeight-crop)/2,crop,crop,0,0,512,512);
  const photo=encodePortrait(canvas);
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
  const field = event.target;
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
  frameSearchArea();
  updateSearch();
});
document.addEventListener('change', event=>{
  const {id,value}=event.target;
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
  const button = form.querySelector('[data-coach-save]') || form.querySelector('button');
  button.disabled = true;
  run(async()=>{
    try {
      if (form.dataset.form==='admin-chat-send') {
        const panel=form.closest('.chat-panel');
        await api('moderation/chat/send',{peer:panel.dataset.chatPeer,athlete:panel.dataset.adminAthlete,text:fields.text});
        form.reset();
        await loadAdminChat(panel);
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
        await api('moderation/'+mode.slice('moderation-'.length),{id:form.dataset.id,version:Number(form.dataset.version),text:fields.text,decision:event.submitter?.value});
        await refresh(); render(); return;
      }
      if (form.dataset.form==='athlete') {
        const wasIncomplete=state.user.needsAthleteProfile;
        await api('athlete',fields); await refresh();
        if (accountWorkspace && wasIncomplete && page()[0]!=='chat') location.assign('/#search');
        else move(accountWorkspace || page()[0]==='book'?location.hash:'#search');
        return;
      }
      if (form.dataset.form==='coach') {
        const {certificate,trainingLatitude,trainingLongitude,...profile} = fields;
        if (!!trainingLatitude!==!!trainingLongitude) throw new Error('Введите широту и долготу места занятий.');
        const photos=[...form.elements.certificate.files];
        if(photos.length>3) throw new Error('Выберите до трёх фотографий грамот.');
        const certificatePhotos=[];
        for(const file of photos) certificatePhotos.push(await encodePhoto(file,true));
        await api('coach',{...profile,photo:coachPhotoState.get(form),
          trainingPoint:trainingLatitude?[Number(trainingLatitude),Number(trainingLongitude)]:null,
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
  const menu=document.querySelector('.athlete-drawer');
  if (menu?.open && (event.target===menu || event.target.closest('.drawer-links a, [data-close-menu], .drawer-links [data-logout]'))) menu.close();
  if (event.target.closest('[data-open-menu]')) { menu?.showModal(); return; }
  const button=event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-push-settings')) { void togglePushSettings(button); return; }
  const {action}=button.dataset;
  if(button.hasAttribute('data-use-training-location')){
    const form=button.form, status=form.querySelector('[data-training-location-status]');
    if(!navigator.geolocation){status.textContent='Геолокация недоступна. Введите координаты вручную.';return;}
    status.textContent='Определяем местоположение…';
    navigator.geolocation.getCurrentPosition(({coords})=>{
      form.elements.trainingLatitude.value=coords.latitude.toFixed(6);
      form.elements.trainingLongitude.value=coords.longitude.toFixed(6);
      status.textContent='Координаты заполнены. Проверьте, что это место занятий.';
    },()=>{status.textContent='Не удалось определить место. Введите координаты вручную.';},{timeout:8000});
    return;
  }
  if (button.hasAttribute('data-pick-certificate')) { button.form.querySelector('#coach-certificate').click(); return; }
  if (button.hasAttribute('data-pick-photo')) { button.form.querySelector('#coach-photo').click(); return; }
  if (button.hasAttribute('data-open-camera')) { void openCoachCamera(button.form); return; }
  if (button.hasAttribute('data-camera-cancel')) { button.closest('dialog').close(); return; }
  if (button.hasAttribute('data-camera-capture')) {
    try { captureCoachPhoto(button.form); } catch(error) { button.closest('dialog').querySelector('[data-camera-status]').textContent=error.message; }
    return;
  }
  if (button.hasAttribute('data-coach-back')) { showCoachStep(button.form,Number(button.form.dataset.step)-1); return; }
  if (button.hasAttribute('data-coach-next')) {
    button.disabled=true;
    run(async()=>{try {await advanceCoach(button.form);} finally {button.disabled=false;}});
    return;
  }
  if (button.hasAttribute('data-retry-map')) {
    if (button.dataset.retryMap==='catalog') {
      delete button.closest('#catalog-map').dataset.failed;
      updateCatalog();
    } else void setupMap();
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
    setSearchPoint(station.slice(1,3),index,'Метро выбрано. Точка закреплена.');
    document.querySelector('#metro-query').value='';
    document.querySelector('#metro-options').innerHTML=renderMetroStations();
    document.querySelector('#metro-picker summary').focus({preventScroll:true});
  } else if (button.hasAttribute('data-pick-map-point')) {
    const box=document.querySelector('#map');
    box.hidden=false;
    document.querySelector('#metro-picker').open=false;
    if (!map) {
      button.disabled=true;
      void setupMap().finally(()=>{
        button.disabled=false;
        if (button.isConnected && map) toggleMapPick(true);
      });
    } else toggleMapPick(button.getAttribute('aria-pressed')!=='true');
  } else if (button.hasAttribute('data-sport-choice')) {
    const picker=button.closest('[data-sport-picker]');
    const sport=button.dataset.sportChoice;
    const input=picker.querySelector('[data-sport-query]');
    if (picker.dataset.sportPicker==='coach') {
      input.value=sport;
    } else {
      filter.sport=sport;
      picker.querySelector('.sport-selection').textContent='Выбрано: '+(sport||'Все виды спорта');
      if (filter.center) rememberArea();
    }
    picker.querySelectorAll('[data-sport-choice]').forEach(option=>option.setAttribute('aria-pressed',String(option===button)));
  } else if (button.hasAttribute('data-next-radius')) {
    if (filter.center) move('#search/radius');
  } else if (button.dataset.catalogMode) {
    catalogFilter.mode = button.dataset.catalogMode;
    updateCatalog();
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
window.addEventListener('hashchange',()=>{
  notice.textContent='';
  const [route]=page();
  const landingSection=['','trainers','how','android'].includes(route);
  if (landingSection && view.querySelector('.public-hero')) {
    if (route) document.getElementById(route)?.scrollIntoView();
    else window.scrollTo({top:0});
    return;
  }
  render();
  if (!view.querySelector('.public-hero') || !route) window.scrollTo({top:0,behavior:'instant'});
  animateScreen(view);
});
run(async()=>{
  await Promise.all([refresh(),fetch('/metro.json').then(response=>response.json()).then(data=>{metroStations=data.sort((a,b)=>a[0].localeCompare(b[0],'ru'));}).catch(()=>{})]);
  restoreArea();
  render();
  const auth = new URLSearchParams(location.search).get('auth');
  if (auth) {
    const url=new URL(location.href);
    url.searchParams.delete('auth');
    history.replaceState(null,'',url);
    notice.textContent = auth==='linked' ? 'Способ входа добавлен.' : auth==='unavailable' ? 'Вход временно недоступен. Попробуйте ещё раз.'
      : auth==='expired' ? 'Время входа истекло. Начните вход заново.' : 'Сначала войдите в аккаунт.';
  }
});

window.setInterval(()=>{
  if (coachApp && state?.user && !document.hidden) void api('presence',{}).catch(()=>{});
  void refreshNotifications();
},26000);
