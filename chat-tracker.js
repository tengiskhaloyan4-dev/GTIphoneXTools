/* GTIphonexTools report tracker. Parses supplied chat text and shares detected reports with the iOS keyboard. */
let chatTrackerConfig = {
 version: 4, enabled: false,
 widget: { size: "medium", opacity: 0.94, position: "bottom-right" },
 adminNick: "",
 patterns: {
  report: ["пришло новый репорт", "поступил репорт", "новый репорт", "репорт от игрока", "репорт", "/report"],
  punishment: ["выдал наказание", "наказание выдано", "забанил", "выдал мут", "выдал варн"],
  acceptedForm: ["форма принята", "принял форму", "принята форма"]
 },
 source: { type: "manual", connected: false }
};
let chatTrackerStats = { date: "", answered: 0, punishments: 0, forms: 0, seen: [] };
let trackerReportQueue = [];
let trackerBroadcastPollTimer = null;

function trackerToday(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");}
function loadChatTrackerConfig(){
 try{
  const saved=JSON.parse(localStorage.getItem("gtiChatTrackerConfig")||"{}");
  chatTrackerConfig={...chatTrackerConfig,...saved,patterns:{...chatTrackerConfig.patterns,...(saved.patterns||{})}};
  chatTrackerStats={...chatTrackerStats,...JSON.parse(localStorage.getItem("gtiChatTrackerStats")||"{}")};
  trackerReportQueue=JSON.parse(localStorage.getItem("gtiTrackerReportQueue")||"[]");
 }catch(e){console.warn("Tracker load failed",e);}
 resetTrackerDayIfNeeded();saveChatTrackerConfig();updateChatTrackerSwitch();renderChatTrackerWidget();syncTrackerReportToKeyboard();
}
function resetTrackerDayIfNeeded(){const today=trackerToday();if(chatTrackerStats.date!==today)chatTrackerStats={date:today,answered:0,punishments:0,forms:0,seen:[]};saveChatTrackerStats();}
function saveChatTrackerConfig(){try{localStorage.setItem("gtiChatTrackerConfig",JSON.stringify(chatTrackerConfig));}catch(e){}}
function saveChatTrackerStats(){try{localStorage.setItem("gtiChatTrackerStats",JSON.stringify(chatTrackerStats));}catch(e){}}
function saveTrackerQueue(){try{localStorage.setItem("gtiTrackerReportQueue",JSON.stringify(trackerReportQueue));}catch(e){}}
function updateChatTrackerSwitch(){const toggle=document.getElementById("chatTrackerSwitch");if(toggle)toggle.classList.toggle("on",!!chatTrackerConfig.enabled);}
function toggleChatTracker(){chatTrackerConfig.enabled=!chatTrackerConfig.enabled;saveChatTrackerConfig();updateChatTrackerSwitch();renderChatTrackerWidget();}
function escapeTrackerValue(value){return String(value||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function syncTrackerReportToKeyboard(){
 const report=trackerReportQueue.find(x=>!x.dismissed)||null;
 const plugin=window.Capacitor?.Plugins?.SharedCommands;
 if(plugin&&typeof plugin.saveTrackerReport==="function"){
  plugin.saveTrackerReport({json:JSON.stringify(report||{})}).catch(e=>console.warn("Tracker report sync failed",e));
 }
}
function renderChatTrackerWidget(){
 const widget=document.getElementById("chatTrackerWidget");if(!widget)return;
 widget.classList.toggle("show",!!chatTrackerConfig.enabled);
 widget.style.width=({small:"145px",medium:"190px",large:"230px"})[chatTrackerConfig.widget.size]||"190px";
 widget.style.opacity=String(chatTrackerConfig.widget.opacity||0.94);
 const active=trackerReportQueue.find(x=>!x.dismissed);
 widget.innerHTML='<div class="tracker-head"><b>ЧАТ-ТРЕКЕР</b><span>'+(chatTrackerConfig.enabled?"● ВКЛ":"○ ВЫКЛ")+'</span></div>'+
  '<div class="tracker-widget-note">Репортов: '+chatTrackerStats.answered+'<br>Наказания: '+chatTrackerStats.punishments+'<br>Формы: '+chatTrackerStats.forms+'</div>'+
  (active?'<div class="tracker-widget-note" style="color:#8cffb5">Новый репорт #'+escapeTrackerValue(active.id)+'</div>':'<div class="tracker-widget-note">Ожидание репортов</div>');
}
function classifyReport(text){
 const t=text.toLocaleLowerCase("ru");
 if(/застрял|застряла|застрял[аи]?|помогите|помощь|не могу выйти/.test(t))return "help";
 if(/чит|софт|бот|макрос/.test(t))return "cheat";
 if(/оскорб|мат|угрож/.test(t))return "abuse";
 return "general";
}
function suggestedAnswer(text){
 const kind=classifyReport(text);
 if(kind==="help")return "Приветствую, спешу на помощь!";
 if(kind==="cheat")return "Приветствую! Спасибо за информацию, проверю.";
 if(kind==="abuse")return "Приветствую! Рассмотрю Ваше обращение.";
 return "Приветствую! Сейчас рассмотрю Ваш репорт.";
}
function parseIncomingReport(line,createdAt=Date.now()){
 const text=String(line||"").trim();
 const m=text.match(/(?:приш[её]л[оа]?\s+)?(?:новый\s+)?репорт\s+от\s+игрока\s+([A-Za-zА-Яа-яЁё0-9_]{2,24})\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i)
  || text.match(/(?:приш[её]л[оа]?\s+)?(?:новый\s+)?репорт\s+от\s+игрока\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i)
  || text.match(/репорт\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i);
 if(!m)return null;
 const hasNickname=m.length===4;
 const nickname=hasNickname?m[1]:"Игрок";
 const id=hasNickname?m[2]:m[1],body=(hasNickname?m[3]:m[2]).trim();if(!body)return null;
 return {nickname,id,text:body,answer:suggestedAnswer(body),kind:classifyReport(body),createdAt,dismissed:false};
}
function addTrackerReport(report){
 if(trackerReportQueue.some(x=>x.id===report.id&&x.text===report.text))return false;
 trackerReportQueue.unshift(report);trackerReportQueue=trackerReportQueue.slice(0,10);
 chatTrackerStats.answered++;saveTrackerQueue();saveChatTrackerStats();syncTrackerReportToKeyboard();renderChatTrackerWidget();return true;
}
function processTrackerTranscript(raw,capturedAt=Date.now()){
 resetTrackerDayIfNeeded();const lines=String(raw||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);let added=0;
 for(const line of lines){
  const report=parseIncomingReport(line,capturedAt);
  if(report&&addTrackerReport(report)){added++;continue;}
  const normalized=line.toLocaleLowerCase("ru");
  let type="";if(chatTrackerConfig.patterns.punishment.some(k=>normalized.includes(k)))type="punishments";
  else if(chatTrackerConfig.patterns.acceptedForm.some(k=>normalized.includes(k)))type="forms";
  if(type){const key=type+":"+line;if(!chatTrackerStats.seen.includes(key)){chatTrackerStats[type]++;chatTrackerStats.seen.push(key);}}
 }
 if(chatTrackerStats.seen.length>2000)chatTrackerStats.seen=chatTrackerStats.seen.slice(-1500);
 saveChatTrackerStats();return {lines:lines.length,added};
}
function dismissTrackerReport(id){
 trackerReportQueue=trackerReportQueue.map(x=>x.id===String(id)?{...x,dismissed:true}:x);
 saveTrackerQueue();syncTrackerReportToKeyboard();renderChatTrackerWidget();
}

async function refreshTrackerBroadcastStatus(){
 const statusEl=document.getElementById("gtiBroadcastStatus");
 const previewEl=document.getElementById("gtiBroadcastPreview");
 if(!statusEl)return;
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(!native||typeof native.getBroadcastStatus!=="function"){
  statusEl.textContent="ReplayKit недоступен в этой сборке приложения.";
  return;
 }
 try{
  const state=await native.getBroadcastStatus();
  if(!state.available){
   statusEl.textContent="Нет доступа к общей папке App Group. Проверь подпись IPA и разрешения.";
   return;
  }
  const status=state.status||"waiting";
  const lastFrame=Number(state.lastFrameAt)||0;
  const fresh=lastFrame>0&&(Date.now()/1000-lastFrame)<8;
  let label="Ожидание трансляции";
  if(status==="broadcasting")label=fresh?"Трансляция активна":"Трансляция запущена, ожидаются кадры";
  else if(status==="paused")label="Трансляция приостановлена";
  else if(status==="stopped")label="Трансляция остановлена";
  else if(status==="error")label="Ошибка захвата экрана";
  statusEl.textContent=label+" · кадров обработано: "+(Number(state.frameCount)||0);
  if(state.lastError)statusEl.textContent+=" · "+state.lastError;
  if(previewEl)previewEl.textContent=state.latestOCRText||"Кадры поступают, но распознанный текст пока не найден.";
  const events=Array.isArray(state.events)?state.events:[];
  let processed=[];
  try{processed=JSON.parse(localStorage.getItem("gtiBroadcastProcessedEvents")||"[]");if(!Array.isArray(processed))processed=[];}catch(e){processed=[];}
  let changed=false;
  for(const event of events){
   if(!event||!event.id||processed.includes(event.id)||!event.text)continue;
   const capturedAt=(Number(event.capturedAt)||Date.now()/1000)*1000;
   processTrackerTranscript(event.text,capturedAt);
   processed.push(event.id);
   changed=true;
  }
  if(changed){
   localStorage.setItem("gtiBroadcastProcessedEvents",JSON.stringify(processed.slice(-200)));
   renderChatTrackerWidget();
  }
 }catch(e){
  statusEl.textContent="Не удалось получить состояние трансляции: "+(e?.message||e);
 }
}

function renderChatTrackerSettings(container){
 resetTrackerDayIfNeeded();const panel=document.createElement("div");panel.className="tracker-setting-panel";
 const intro=document.createElement("p");intro.style.cssText="font-size:12px;color:#cdebd9;line-height:1.5";
 intro.textContent="Распознаёт репорт вида: «Пришло новый репорт от игрока (456): помогите я застряла!», извлекает ID и текст, подбирает ответ и передаёт репорт в системную клавиатуру.";
 panel.appendChild(intro);
 const mode=document.createElement("div");mode.style.cssText="padding:12px;border:1px solid #35d98155;border-radius:12px;margin-top:12px;line-height:1.5;font-size:12px";
 mode.innerHTML="<b>Подключение игрового чата</b><br>Сейчас можно распознавать вставленный текст. Автоматическое чтение экрана Grand Mobile ещё не подключено: для него требуется ReplayKit Broadcast Extension, запуск трансляции пользователем и OCR.";
 panel.appendChild(mode);

 const broadcastCard=document.createElement("div");
 broadcastCard.style.cssText="padding:13px;margin-top:12px;border:1px solid #35d98166;border-radius:12px;background:#07130f";
 const broadcastTitle=document.createElement("strong");
 broadcastTitle.textContent="Живой захват экрана через ReplayKit";
 broadcastCard.appendChild(broadcastTitle);
 const broadcastHint=document.createElement("p");
 broadcastHint.style.cssText="font-size:12px;color:#cdebd9;line-height:1.5;margin:8px 0";
 broadcastHint.textContent="Нажми кнопку, выбери GT Screen Tracker в системном окне iOS и запусти трансляцию. Затем переключись в Grand Mobile RP. Микрофон не используется.";
 broadcastCard.appendChild(broadcastHint);
 const broadcastButton=document.createElement("button");
 broadcastButton.className="tracker-save";
 broadcastButton.textContent="Подключить захват экрана";
 broadcastButton.onclick=async()=>{
  const native=window.Capacitor?.Plugins?.SharedCommands;
  if(!native||typeof native.showBroadcastPicker!=="function"){showMessage("Нативный модуль ReplayKit отсутствует. Установи IPA со встроенным расширением.");return;}
  try{await native.showBroadcastPicker();showMessage("Открылось системное окно трансляции. Выбери GT Screen Tracker и нажми «Начать трансляцию».");}
  catch(e){showMessage("Не удалось открыть трансляцию: "+(e?.message||e));}
 };
 broadcastCard.appendChild(broadcastButton);
 const broadcastStatus=document.createElement("div");
 broadcastStatus.id="gtiBroadcastStatus";
 broadcastStatus.style.cssText="font-size:12px;line-height:1.6;margin-top:10px;color:#d7e8df";
 broadcastStatus.textContent="Проверка подключения…";
 broadcastCard.appendChild(broadcastStatus);
 const broadcastPreview=document.createElement("pre");
 broadcastPreview.id="gtiBroadcastPreview";
 broadcastPreview.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:120px;overflow:auto;padding:9px;margin:8px 0 0;border-radius:8px;background:#020806;color:#b9d8c8;font-size:11px";
 broadcastPreview.textContent="Здесь появится распознанный текст игрового экрана.";
 broadcastCard.appendChild(broadcastPreview);
 panel.appendChild(broadcastCard);


 const sizeLabel=document.createElement("label");sizeLabel.textContent="Размер индикатора";panel.appendChild(sizeLabel);
 const size=document.createElement("select");[["small","Маленький"],["medium","Средний"],["large","Большой"]].forEach(([v,t])=>{const o=document.createElement("option");o.value=v;o.textContent=t;size.appendChild(o);});size.value=chatTrackerConfig.widget.size||"medium";panel.appendChild(size);
 const opacityLabel=document.createElement("label");opacityLabel.textContent="Прозрачность индикатора";panel.appendChild(opacityLabel);
 const opacity=document.createElement("input");opacity.type="range";opacity.min="0.45";opacity.max="1";opacity.step="0.05";opacity.value=String(chatTrackerConfig.widget.opacity||0.94);panel.appendChild(opacity);
 const stats=document.createElement("div");stats.style.cssText="padding:12px;margin-top:14px;border:1px solid #35d98155;border-radius:12px;line-height:1.9;font-size:13px";
 const updateStats=()=>{stats.innerHTML="<b>Статистика за сегодня</b><br>Найдено репортов: <b>"+chatTrackerStats.answered+"</b><br>Выданных наказаний: <b>"+chatTrackerStats.punishments+"</b><br>Принятых форм: <b>"+chatTrackerStats.forms+"</b>";};updateStats();panel.appendChild(stats);
 const inputLabel=document.createElement("label");inputLabel.textContent="Текст игрового чата для распознавания";panel.appendChild(inputLabel);
 const transcript=document.createElement("textarea");transcript.rows=5;transcript.placeholder="Пришло новый репорт от игрока (456): помогите я застряла!";transcript.style.cssText="width:100%;padding:12px;border-radius:10px;background:#080f0c;border:1px solid #35b97888;color:white;font:inherit";panel.appendChild(transcript);
 const parse=document.createElement("button");parse.className="tracker-save";parse.textContent="Распознать сообщения";parse.onclick=()=>{const result=processTrackerTranscript(transcript.value);updateStats();showMessage("Проверено строк: "+result.lines+". Новых репортов: "+result.added+". Открой клавиатуру GTIphonexTools.");};panel.appendChild(parse);
 const queue=document.createElement("div");queue.style.cssText="margin-top:12px;font-size:12px;line-height:1.6";queue.textContent="В очереди: "+trackerReportQueue.filter(x=>!x.dismissed).length+" репортов";panel.appendChild(queue);
 const save=document.createElement("button");save.className="tracker-save";save.style.marginTop="8px";save.textContent="Сохранить настройки";save.onclick=()=>{chatTrackerConfig.widget.size=size.value;chatTrackerConfig.widget.opacity=Number(opacity.value);saveChatTrackerConfig();renderChatTrackerWidget();showMessage("Настройки сохранены.");};panel.appendChild(save);
 const note=document.createElement("p");note.style.cssText="font-size:11px;color:#b8c8bf;line-height:1.5;margin-top:12px";note.textContent="Клавиатура подставляет ID в /ans и /sp. Команды вставляются в поле ввода — отправить их нужно вручную. Живое распознавание экрана пока не работает.";panel.appendChild(note);
 container.appendChild(panel);

 if(trackerBroadcastPollTimer)clearInterval(trackerBroadcastPollTimer);
 refreshTrackerBroadcastStatus();
 trackerBroadcastPollTimer=window.setInterval(()=>{
  if(document.visibilityState==="visible")refreshTrackerBroadcastStatus();
 },2000);
}
loadChatTrackerConfig();
