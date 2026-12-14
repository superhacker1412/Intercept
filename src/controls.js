import {clamp,districts} from './drive.js'

export const weatherTypes=['Sunny','Overcast','Rain','Storm']
export const views=['Близко','Погоня','Капот','Обзор']
export const defaults={
  cam:0,camRig:3,laneAssist:true,quality:'Auto',weather:'Overcast',exposure:1,blur:.74,shake:.86,density:.67,
  volume:.55,hud:true,stats:true,record:0,muted:false,rays:true
}
const qualities=['Eco','Auto','High','Ultra']
const ranges=[
  ['density','Поток машин',0,100],['shake','Тряска камеры',0,130],['blur','Размытие скорости',0,100],
  ['exposure','Экспозиция',70,135],['volume','Громкость',0,100]
]
const memory='intercept-1'
export function isMobile(){
  return !!navigator.userAgentData?.mobile||/iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent)
    ||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
}
export function readSettings(test){
  const settings={...defaults}
  if(test)return settings
  let saved
  try{
    saved=JSON.parse(localStorage.getItem(memory))
  }catch{return settings}
  if(!saved||typeof saved!=='object'||Array.isArray(saved))return settings
  // Start once on the new close view, then remember any later camera selection.
  if(saved.camRig===settings.camRig&&Number.isInteger(saved.cam)&&saved.cam>=0&&saved.cam<views.length)settings.cam=saved.cam
  if(qualities.includes(saved.quality))settings.quality=saved.quality
  if(weatherTypes.includes(saved.weather))settings.weather=saved.weather
  for(const k of ['hud','stats','muted','rays','laneAssist'])if(typeof saved[k]==='boolean')settings[k]=saved[k]
  for(const [k,,min,max] of ranges){
    if(Number.isFinite(saved[k]))settings[k]=clamp(Math.round(saved[k]*100),min,max)/100
  }
  if(Number.isFinite(saved.record)&&saved.record>=0&&saved.record<=Number.MAX_SAFE_INTEGER)settings.record=saved.record
  return settings
}
const ico=(d,size=22)=>'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="'+d+'"/></svg>'
const icons={
  assist:ico('M7 3 3 21M17 3 21 21M12 4v3m0 4v3m0 4v2'),
  fullscreen:ico('M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5'),
  settings:ico('M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z'),
  cam:ico('M2 7h5l2-3h6l2 3h5v13H2zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0'),
  pause:ico('M8 5v14m8-14v14'),mute:ico('M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6'),
  sound:ico('M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6m3-10q6 7 0 14'),
  next:ico('M3 12h18m-7-7 7 7-7 7'),back:ico('M21 12H3m7-7-7 7 7 7'),
  bolt:ico('M13 2 5 14h6l-1 8 9-13h-6l1-7',17),
  flag:ico('M5 21V4c6-5 9 4 15 0v10c-6 4-9-5-15 0'),
  play:ico('M6 4v16l14-8z')
}
const mark='<svg viewBox="0 0 51 32" width="40" height="28" fill="currentColor"><path d="M0 32 16 0h13L13 32zM22 32 38 0h13L35 32z"/></svg>'
const weather=['Солнце','Пасмурно','Дождь','Гроза']
const keyList=[['W / S','Газ / тормоз и задний ход'],['A / D','Руль'],['Shift','Нитро'],['Пробел','Ручник и дрифт'],['G','Удержание полосы'],['Q / E / X','Поворотники / аварийка'],['L','Фары'],['C / V','Камера / взгляд назад'],['Мышь','Обзор вокруг машины'],['T / M','Погода / звук'],['H / P','Приборы / FPS'],['R / Esc','Заново / пауза'],['F11','На весь экран']]
const command=(id,t,i=id)=>'<button data-click="'+id+'" title="'+t+'" aria-label="'+t+'">'+icons[i]+'</button>'
const choices=(key,title,items)=>'<div class="row"><label>'+title+'</label><div class="select">'+items.map((v,i)=>'<button data-key="'+key+'" data-n="'+i+'">'+v+'</button>').join('')+'</div></div>'
const map={laneAssist:[false,true],cam:[0,1,2,3],weather:weatherTypes,quality:qualities,rays:[false,true],hud:[false,true],stats:[false,true]}
const slider=([k,title,min,max])=>'<div class="row"><label for="'+k+'">'+title+'</label><div class="slider"><input id="'+k+'" type="range" min="'+min+'" max="'+max+'"><output id="'+k+'Val"></output></div></div>'
const touchKey=(id,t)=>'<button data-touch="'+id+'">'+t+'</button>'
const logo='<div class="brand">'+mark+' MORAX HUB</div>'
export function ui(app,s,a,qa){
  let mode='loading',parent='menu',retry='chase',timer
  const $=id=>document.getElementById(id)
  app.innerHTML=`
    <main id="menu" class="screen">
      <header>${logo}<div class="tools">${command('mute','Звук','sound')}${command('fullscreen','Во весь экран')}</div></header>
      <div class="start">
        <div class="eyebrow"><i></i> HAKONE &nbsp; / &nbsp; JAPAN &nbsp; 35°12′ N</div>
        <h1>INTERCEPT</h1>
        <p>Три цели на горном кольце. Держись за целью на расстоянии до 33 м, чтобы заполнить шкалу перехвата.</p>
        <div class="stack">
          <button data-click="chase" class="prime">Начать погоню ${icons.next}</button>
          <button data-click="free">Заезд без таймера ${icons.flag}</button>
          <button data-click="settings">Настройки ${icons.settings}</button>
        </div>
      </div>
      <footer><div class="legend"><kbd>WASD</kbd> Езда <kbd>SHIFT</kbd> Нитро <kbd>SPACE</kbd> Дрифт</div>
        <div class="edition"><em>AVENTADOR SVJ</em> &nbsp;/&nbsp; KATANA</div></footer>
    </main>
    <section class="screen" id="settings">
      <div class="prefs"><div class="paneTitle"><h2>Настройки</h2><button data-click="back">${icons.back} Назад</button></div>
        <div class="tabs"><button data-click="video">Графика и звук</button><button data-click="input">Управление</button></div>
        <div id="video">
          ${choices('quality','Качество',['Эко','Авто','Высокое','Ультра'])}
          ${choices('weather','Погода',weather)}
          ${choices('cam','Камера',views)}
          ${choices('rays','Отражения кузова',['Окружение','С трассировкой'])}
          ${ranges.map(slider).join('')}
          ${choices('stats','Счётчик FPS',['Нет','Да'])}
          ${choices('hud','Приборы',['Нет','Да'])}
        </div>
        <div id="input">${choices('laneAssist','Удержание полосы',['Выкл.','Вкл.'])}${keyList.map(([key,desc])=>'<div class="row"><kbd>'+key+'</kbd>'+desc+'</div>').join('')}</div>
      </div>
    </section>
    <section class="screen dim" id="pause"><div class="stack"><h2>Пауза</h2>
      <button class="prime" data-click="pause">Продолжить ${icons.play}</button>
      <button data-click="settings">Настройки ${icons.settings}</button>
      <button data-click="menu">В меню ${icons.back}</button></div></section>
    <section class="screen dim" id="result"><div class="stack"><div id="stageResult" class="eyebrow"></div>
      <h2 id="outcome"></h2><p id="summary"></p>
      <button class="prime" data-click="retry">Ещё раз ${icons.next}</button>
      <button data-click="menu">В меню ${icons.back}</button></div></section>
    <div class="screen" id="run">
      <div id="race">
        <div id="target"><div class="eyebrow"><i></i><span id="badge"></span></div>
          <div class="score"><b id="time"></b><span id="gap"></span></div>
          <div class="line"><div id="progress"></div></div><small id="hint"></small>
        </div>
        <div class="dial">
          <div id="signals"><span id="left">◀</span><span id="right">▶</span></div>
          <div class="speed"><div id="gear"></div><b id="km">0</b><em>КМ/Ч</em></div>
          <div class="rpm"><div id="tach"></div></div>
          <div class="jet">${icons.bolt} N₂O <div class="line"><div id="tank"></div></div><b id="percent"></b></div>
        </div>
        <div class="roadInfo"><strong id="place"></strong><div id="route"></div></div>
        <div id="drift"></div>
      </div>
      <div class="hudtools tools"><small id="fps"></small>${command('assist','Удержание полосы · G')}${command('cam','Камера')}${command('pause','Пауза')}</div>
      <div id="mobile">
        <div>${touchKey('left','❮')}${touchKey('right','❯')}${touchKey('rear','Вид')}</div>
        <div>${touchKey('hand','Ручник')}${touchKey('nitro','N₂O')}${touchKey('brake','Тормоз')}${touchKey('gas','Газ')}</div>
      </div>
    </div><div id="toast"></div>
    <div id="loading">${mark} <b>INTERCEPT</b><div class="load"></div><small>Подготовка трассы</small></div>`
  const put=(id,v)=>{const el=$(id);if(el.textContent!==String(v))el.textContent=v}
  const save=()=>{if(!qa)try{localStorage.setItem(memory,JSON.stringify(s))}catch{}}
  function tab(name){
    for(const t of ['video','input']){
      $(t).hidden=t!==name
      app.querySelector('[data-click="'+t+'"]').classList.toggle('on',name===t)
    }
  }
  function set(next){
    if(next==='settings'){parent=mode;tab('video')}
    mode=next;app.dataset.mode=next
    for(const el of app.querySelectorAll('.screen,#loading'))el.hidden=el.id!==mode
    $('toast').hidden=true
    if(next==='settings')$('settings').scrollTop=0
    document.activeElement?.blur()
  }
  function sync(){
    for(const b of app.querySelectorAll('[data-key]')){
      const k=b.dataset.key
      b.classList.toggle('on',s[k]===map[k][b.dataset.n])
    }
    for(const [key] of ranges){
      $(key).value=Math.round(s[key]*100)
      put(key+'Val',$(key).value+'%')
    }
    app.querySelector('[data-click="mute"]').innerHTML=s.muted?icons.mute:icons.sound
    const assist=app.querySelector('[data-click="assist"]')
    assist.setAttribute('aria-pressed',String(s.laneAssist))
    assist.title='Удержание полосы '+(s.laneAssist?'включено':'выключено')+' · G'
    assist.setAttribute('aria-label',assist.title)
    $('fps').hidden=!s.stats;$('race').hidden=!s.hud
    for(const b of app.querySelectorAll('.hudtools button'))b.hidden=!s.hud&&$('mobile').hidden
    save()
  }
  function notify(msg){
    clearTimeout(timer);put('toast',msg);$('toast').hidden=false
    timer=setTimeout(()=>$('toast').hidden=true,1500)
  }
  const back=()=>{set(parent);a.settings('quality')}
  app.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return
    const {click,key,n}=b.dataset
    if(key){s[key]=map[key][n];a.settings(key);sync();return}
    if(click==='video'||click==='input')tab(click)
    else if(click==='settings')set('settings')
    else if(click==='back')back()
    else if(click==='free'||click==='chase'){retry=click;a.run(click)}
    else if(click==='retry')a.run(retry)
    else if(click&&a[click]){a[click]();b.blur()}
  })
  for(const [k] of ranges)$(k).oninput=e=>{
    s[k]=Number(e.target.value)/100
    if(k==='volume')s.muted=false
    a.settings(k);sync()
  }
  $('mobile').hidden=!isMobile()&&!matchMedia('(pointer:coarse)').matches
  app.classList.toggle('touch',!$('mobile').hidden)
  for(const b of app.querySelectorAll('[data-touch]')){
    b.onpointerdown=e=>{e.preventDefault();b.setPointerCapture(e.pointerId);a.touch(b.dataset.touch,true);b.classList.add('held')}
    b.onlostpointercapture=()=>{a.touch(b.dataset.touch,false);b.classList.remove('held')}
  }
  function show(p,fps,m){
    put('fps',fps)
    if(!s.hud)return
    const free=m.mode==='free',secured=m.status==='secured'
    const seconds=Math.ceil(m.time)
    put('badge',free?'СВОБОДНЫЙ ЗАЕЗД':'0'+m.stage+' / 03     '+m.name)
    put('time',free?(Math.max(0,p.s)/1000).toFixed(2)+' км':Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'))
    put('gap',free?p.passes+' обг.':secured?'ГОТОВО':(m.gap<0?'↓ ':'↑ ')+Math.round(Math.abs(m.gap))+' м')
    $('progress').style.transform='scaleX('+(free?((p.s%6144+6144)%6144)/6144:m.progress)+')'
    $('time').classList.toggle('urgent',!free&&!secured&&seconds<11)
    $('target').classList.toggle('locked',m.lock||secured)
    put('hint',free?'Рекорд без контакта  '+Math.round(Math.max(p.record,s.record))+' м':secured?'Цель перехвачена':m.lock?'В захвате   ×'+m.combo+'     /     '+m.score+' очк.':m.gap<0?'Цель сзади · сбрось газ':m.gap>33?'Догони цель · дистанция до 33 м':m.x<p.x?'←  Сместись влево':'Сместись вправо  →')
    put('gear',p.gear<0?'R':p.gear);put('km',Math.round(Math.abs(p.speed)*3.6))
    $('tach').style.transform='scaleX('+clamp(p.rpm/9250)+')'
    $('tach').classList.toggle('hot',p.rpm>8330)
    $('tank').style.transform='scaleX('+p.nitro+')'
    put('percent',Math.round(p.nitro*100)+'%')
    $('run').classList.toggle('boost',p.boost>.12)
    const blink=p.time%.8<.4
    $('left').classList.toggle('lit',blink&&(p.indicator===-1||p.indicator===2))
    $('right').classList.toggle('lit',blink&&p.indicator>0)
    put('drift',p.driftDistance>1?(p.boost>.2?'NITRO DRIFT   ':'DRIFT   ')+Math.round(p.driftDistance)+' M':'')
    put('place',districts[p.district][1].toUpperCase())
    put('route','КРУГ '+String(1+Math.max(0,Math.floor(p.s/6144))).padStart(2,'0')+'   /   '+m.score+' ОЧК.')
    if(free)put('route','МАКС. '+Math.round(p.peak*3.6)+' КМ/Ч')
  }
  function end(p,m){
    const won=m.status==='won'
    retry=m.mode;set('result')
    put('stageResult','INTERCEPT    /    '+(won?3:m.stage-1)+' ИЗ 3')
    put('outcome',won?'Все цели взяты':'Время вышло')
    put('summary',m.score+' очков   ·   '+(Math.max(0,p.s)/1000).toFixed(2)+' км   ·   Пик '+Math.round(p.peak*3.6)+' км/ч')
  }
  sync();set('loading')
  return {sync,save,set,show,notify,end,back,mode:()=>mode}
}
