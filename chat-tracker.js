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
let trackerAnswerMappings = [];

function trackerToday(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");}
function loadChatTrackerConfig(){
 try{
  const saved=JSON.parse(localStorage.getItem("gtiChatTrackerConfig")||"{}");
  chatTrackerConfig={...chatTrackerConfig,...saved,patterns:{...chatTrackerConfig.patterns,...(saved.patterns||{})}};
  chatTrackerStats={...chatTrackerStats,...JSON.parse(localStorage.getItem("gtiChatTrackerStats")||"{}")};
  trackerReportQueue=JSON.parse(localStorage.getItem("gtiTrackerReportQueue")||"[]");
 }catch(e){console.warn("Tracker load failed",e);}
 resetTrackerDayIfNeeded();saveChatTrackerConfig();syncTrackerEnabledState();syncTrackerPatterns();updateChatTrackerSwitch();renderChatTrackerWidget();syncTrackerReportToKeyboard();
}
function resetTrackerDayIfNeeded(){const today=trackerToday();if(chatTrackerStats.date!==today)chatTrackerStats={date:today,answered:0,punishments:0,forms:0,seen:[]};saveChatTrackerStats();}
function saveChatTrackerConfig(){try{localStorage.setItem("gtiChatTrackerConfig",JSON.stringify(chatTrackerConfig));}catch(e){}}
function saveChatTrackerStats(){try{localStorage.setItem("gtiChatTrackerStats",JSON.stringify(chatTrackerStats));}catch(e){}}
function saveTrackerQueue(){try{localStorage.setItem("gtiTrackerReportQueue",JSON.stringify(trackerReportQueue));}catch(e){}}
function updateChatTrackerSwitch(){const toggle=document.getElementById("chatTrackerSwitch");if(toggle)toggle.classList.toggle("on",!!chatTrackerConfig.enabled);}
function syncTrackerEnabledState(){
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(native&&typeof native.setTrackerEnabled==="function")native.setTrackerEnabled({enabled:!!chatTrackerConfig.enabled}).catch(e=>console.warn("Tracker state sync failed",e));
}
function syncTrackerPatterns(){
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(native&&typeof native.saveTrackerPatterns==="function"){
  native.saveTrackerPatterns({patterns:chatTrackerConfig.patterns.report||[]}).catch(e=>console.warn("Tracker patterns sync failed",e));
 }
}
function toggleChatTracker(){chatTrackerConfig.enabled=!chatTrackerConfig.enabled;saveChatTrackerConfig();syncTrackerEnabledState();updateChatTrackerSwitch();renderChatTrackerWidget();}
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
function normalizeTrackerMatchText(value){
 return String(value||"").toLocaleLowerCase("ru").replace(/ё/g,"е").replace(/[^\p{L}\p{N}]+/gu," ").replace(/\s+/g," ").trim();
}
function syncTrackerQuickReplies(){
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(!native||typeof native.saveTrackerQuickReplies!=="function")return false;
 const quickReplies=trackerAnswerMappings.filter(x=>!x.review_required).map(x=>({
  id:String(x.id||x.category||"reply"),
  name:String(x.answer_name||x.category||"Быстрый ответ"),
  answer:String(x.answer||"")
 })).filter(x=>x.answer);
 native.saveTrackerQuickReplies({json:JSON.stringify(quickReplies)})
  .then(result=>{
   if(!result||result.saved!==true||Number(result.count)!==quickReplies.length){
    console.warn("Quick replies sync was not confirmed",result);
   }
  })
  .catch(e=>console.warn("Quick replies sync failed",e));
 return true;
}
function loadTrackerAnswerMappings(){
 const apply=data=>{
  const list=Array.isArray(data?.report_answer_mappings)?data.report_answer_mappings:[];
  trackerAnswerMappings=list.filter(x=>x&&typeof x.answer==="string"&&Array.isArray(x.triggers)&&x.triggers.length);
  syncTrackerQuickReplies();
  try{localStorage.setItem("gtiTrackerAnswerMappings",JSON.stringify(trackerAnswerMappings));}catch(e){}
  trackerReportQueue=trackerReportQueue.map(report=>{
   const match=matchTrackerReportAnswer(report.text);
   return match?{...report,answer:match.answer,answerName:match.answer_name||match.category,answerCategory:match.category,answerConfidence:match.confidence}:report;
  });
  saveTrackerQueue();syncTrackerReportToKeyboard();
 };
 try{
  const cached=JSON.parse(localStorage.getItem("gtiTrackerAnswerMappings")||"[]");
  if(Array.isArray(cached)&&cached.length){
   trackerAnswerMappings=cached;
   syncTrackerQuickReplies();
  }
 }catch(e){}
 return fetch("./templates/report-answer-mapping.json",{cache:"no-cache"})
  .then(response=>{if(!response.ok)throw new Error("HTTP "+response.status);return response.json();})
  .then(apply)
  .catch(error=>{syncTrackerQuickReplies();if(!trackerAnswerMappings.length)console.warn("Report answer mapping unavailable:",error);});
}
window.addEventListener("gtiSharedCommandsReady",syncTrackerQuickReplies);
window.addEventListener("capacitorDidLoad",syncTrackerQuickReplies);
window.addEventListener("pageshow",syncTrackerQuickReplies);
document.addEventListener("visibilitychange",()=>{
 if(document.visibilityState==="visible")syncTrackerQuickReplies();
});
function matchTrackerReportAnswer(text){
 const normalized=normalizeTrackerMatchText(text);
 if(!normalized||!trackerAnswerMappings.length)return null;
 const matches=[];
 for(const item of trackerAnswerMappings){
  if(item.review_required)continue;
  let best=0;
  for(const trigger of item.triggers){
   const phrase=normalizeTrackerMatchText(trigger);
   if(!phrase||!normalized.includes(phrase))continue;
   const words=phrase.split(" ").filter(Boolean).length;
   const score=Math.min(0.99,0.72+Math.max(0,words-1)*0.045+Math.min(phrase.length,30)*0.0015);
   if(score>best)best=score;
  }
  if(best>=0.72)matches.push({...item,confidence:best});
 }
 matches.sort((a,b)=>b.confidence-a.confidence);
 if(!matches.length)return null;
 const winner=matches[0];
 if(matches[1]&&winner.confidence-matches[1].confidence<0.08)return null;
 return winner;
}
function suggestedAnswer(text){
 const match=matchTrackerReportAnswer(text);
 if(match)return match.answer;
 const kind=classifyReport(text);
 if(kind==="help"||kind==="cheat"||kind==="abuse")return "Приветствую, уточните ваш вопрос/жалобу.";
 return "Приветствую, уточните ваш вопрос/жалобу.";
}
function parseIncomingReport(line,createdAt=Date.now()){
 const text=String(line||"").trim();
 const bracketed=text.match(/\[\s*🟢?\s*вы не ответили на репорт\s*\]\s*[:：-]\s*\[\s*([A-Za-zА-Яа-яЁё0-9_]{2,24})\s*\]\s*\[\s*(\d{1,12})\s*\]\s*[:：-]\s*\[\s*(.+?)\s*\]\s*$/i);
 const matches=[
  bracketed,
  text.match(/(?:приш(?:[её])?л[ао]?\s+)?(?:новый\s+)?репорт\s+от\s+игрока\s+([A-Za-zА-Яа-яЁё0-9_]{2,24})\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i),
  text.match(/(?:новый\s+)?репорт\s+от\s+([A-Za-zА-Яа-яЁё0-9_]{2,24})\s*\[(\d{1,12})\]\s*[:：-]\s*(.+)$/i),
  text.match(/(?:приш(?:[её])?л[ао]?\s+)?(?:новый\s+)?репорт\s+от\s+игрока\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i),
  text.match(/репорт\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i)
 ];
 let m=matches.find(Boolean), nickname="Игрок", id="", body="";
 if(m){
  if(m.length===4){nickname=m[1];id=m[2];body=m[3].trim();}
  else{id=m[1];body=m[2].trim();}
 }else{
  const rules=Array.isArray(chatTrackerConfig.patterns.report)?chatTrackerConfig.patterns.report:[];
  const lower=text.toLocaleLowerCase("ru");
  if(!rules.some(rule=>rule&&lower.includes(String(rule).toLocaleLowerCase("ru"))))return null;
  const idMatch=text.match(/(?:ID\s*[:#]?\s*|#|\[|\()?(\d{1,12})(?:\]|\))?/i);
  if(!idMatch)return null;
  id=idMatch[1];
  const before=text.slice(0,idMatch.index).replace(/репорт|игрока|от/ig," ").trim();
  const candidate=before.split(/\s+/).filter(Boolean).pop();
  if(candidate&&/^[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё0-9_]{1,23}$/.test(candidate))nickname=candidate;
  const delimiter=text.search(/[:：-]/);
  if(delimiter>=0)body=text.slice(delimiter+1).trim();
  else body=text.slice(idMatch.index+idMatch[0].length).trim();
 }
 if(!id||!body)return null;
 const answerMatch=matchTrackerReportAnswer(body);
 return {nickname,id,text:body,answer:answerMatch?answerMatch.answer:suggestedAnswer(body),answerName:answerMatch?(answerMatch.answer_name||answerMatch.category):"Уточнение",answerCategory:answerMatch?.category||"Не определено",answerConfidence:answerMatch?.confidence||0,kind:classifyReport(body),createdAt,dismissed:false};
}
function addTrackerReport(report){
 const fingerprint=v=>String(v||"").toLocaleLowerCase("ru").replace(/ё/g,"е").replace(/[^\p{L}\p{N}]+/gu," ").trim();
 const key=String(report.id)+"|"+fingerprint(report.text);
 let seen={};try{seen=JSON.parse(localStorage.getItem("gtiTrackerSeenReports")||"{}");if(!seen||typeof seen!=="object")seen={};}catch(e){seen={};}
 const now=Date.now();
 for(const [k,t] of Object.entries(seen))if(now-Number(t)>86400000)delete seen[k];
 if(seen[key]||trackerReportQueue.some(x=>String(x.id)===String(report.id)&&fingerprint(x.text)===fingerprint(report.text)))return false;
 seen[key]=now;
 const entries=Object.entries(seen).sort((a,b)=>Number(b[1])-Number(a[1])).slice(0,500);
 try{localStorage.setItem("gtiTrackerSeenReports",JSON.stringify(Object.fromEntries(entries)));}catch(e){}
 trackerReportQueue.unshift(report);trackerReportQueue=trackerReportQueue.slice(0,30);
 chatTrackerStats.answered++;saveTrackerQueue();saveChatTrackerStats();syncTrackerReportToKeyboard();renderChatTrackerWidget();
 return true;
}
function processTrackerTranscript(raw,capturedAt=Date.now()){
 resetTrackerDayIfNeeded();if(!chatTrackerConfig.enabled)return {lines:0,added:0};const source=String(raw||"");const lines=source.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);let added=0;
 const combined=source.replace(/\s+/g," ").trim();
 if(combined&&combined!==lines.join(" ")){
  const wholeReport=parseIncomingReport(combined,capturedAt);
  if(wholeReport&&addTrackerReport(wholeReport))added++;
 }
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
function parseTrackerRulesFile(raw,name){
 const ext=String(name||"").toLowerCase().split(".").pop();
 let report=[],punishment=[],acceptedForm=[];
 const add=(type,value)=>{
  const values=Array.isArray(value)?value:[value];
  for(const item of values){
   const pattern=typeof item==="string"?item:(item&&typeof item.pattern==="string"?item.pattern:"");
   if(!pattern)continue;
   const kind=typeof item==="object"?(item.type||item.category||item.kind||type):type;
   const key=String(kind||"report").toLowerCase();
   if(/punish|наказ|санкц/.test(key))punishment.push(pattern);
   else if(/form|форма|заявк/.test(key))acceptedForm.push(pattern);
   else report.push(pattern);
  }
 };
 if(ext==="json"){
  const data=JSON.parse(raw);
  if(Array.isArray(data))add("report",data);
  else if(data&&typeof data==="object"){
   const p=data.patterns&&typeof data.patterns==="object"?data.patterns:data;
   add("report",p.report||p.reports||[]);
   add("punishment",p.punishment||p.punishments||[]);
   add("acceptedForm",p.acceptedForm||p.forms||[]);
   add("report",p.rules||[]);
  }else throw new Error("Неверная структура JSON.");
 }else if(ext==="txt"){
  add("report",String(raw||"").split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith("#")));
 }else if(ext==="csv"){
  const rows=String(raw||"").split(/\r?\n/).filter(x=>x.trim()).map(x=>x.split(";").length>1?x.split(";"):x.split(","));
  if(!rows.length)throw new Error("CSV-файл пуст.");
  const header=rows[0].map(x=>x.trim().toLowerCase().replace(/^["']|["']$/g,""));
  const patternIndex=header.findIndex(x=>["pattern","шаблон","текст","value"].includes(x));
  const typeIndex=header.findIndex(x=>["type","category","тип","категория"].includes(x));
  if(patternIndex>=0){
   rows.slice(1).forEach(row=>add(typeIndex>=0?row[typeIndex]:"report",row[patternIndex]?.trim().replace(/^["']|["']$/g,"")));
  }else{
   rows.forEach(row=>add("report",row.map(x=>x.trim().replace(/^["']|["']$/g,"")).filter(Boolean).join(" ")));
  }
 }else throw new Error("Поддерживаются только JSON, TXT и CSV.");
 const clean=a=>[...new Set(a.map(x=>String(x).trim()).filter(Boolean))];
 report=clean(report);punishment=clean(punishment);acceptedForm=clean(acceptedForm);
 if(!report.length&&!punishment.length&&!acceptedForm.length)throw new Error("В файле не найдены шаблоны.");
 chatTrackerConfig.patterns.report=clean([...(chatTrackerConfig.patterns.report||[]),...report]);
 chatTrackerConfig.patterns.punishment=clean([...(chatTrackerConfig.patterns.punishment||[]),...punishment]);
 chatTrackerConfig.patterns.acceptedForm=clean([...(chatTrackerConfig.patterns.acceptedForm||[]),...acceptedForm]);
 saveChatTrackerConfig();
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(native&&typeof native.saveTrackerPatterns==="function"){
  native.saveTrackerPatterns({patterns:chatTrackerConfig.patterns.report||[]}).catch(e=>console.warn("Tracker patterns sync failed",e));
 }
 return report.length+punishment.length+acceptedForm.length;
}
async function requestTrackerNotifications(){
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(!native||typeof native.requestTrackerNotifications!=="function"){showMessage("Системные уведомления доступны только в нативной сборке приложения.");return;}
 try{const result=await native.requestTrackerNotifications();showMessage(result.authorized?"Уведомления разрешены.":"Разреши уведомления GTIphoneXTools в настройках iPhone.");}
 catch(e){showMessage("Не удалось запросить уведомления: "+(e?.message||e));}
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
 mode.innerHTML="<b>Подключение игрового чата</b><br>Живой захват использует системную трансляцию iOS через ReplayKit. Администратор запускает её вручную и разрешает передачу изображения; расширение распознаёт текст кадра через Vision OCR.";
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
  if(typeof native.setTrackerEnabled!=="function"){showMessage("Нативный модуль не умеет включать распознавание репортов. Установи обновлённую IPA.");return;}
  try{
   const enabled=await native.setTrackerEnabled({enabled:true});
   if(!enabled||enabled.saved!==true||enabled.enabled!==true)throw new Error("iOS не подтвердил включение трекера");
   chatTrackerConfig.enabled=true;
   saveChatTrackerConfig();
   updateChatTrackerSwitch();
   renderChatTrackerWidget();
   syncTrackerQuickReplies();
   await native.showBroadcastPicker();
   showMessage("Трекер репортов включён. В системном окне выбери GT Screen Tracker и нажми «Начать трансляцию».");
  }catch(e){showMessage("Не удалось включить трекер или открыть трансляцию: "+(e?.message||e));}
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


 const rulesLabel=document.createElement("label");rulesLabel.textContent="Файл шаблонов репортов (.json, .txt, .csv)";panel.appendChild(rulesLabel);
 const rulesFile=document.createElement("input");rulesFile.type="file";rulesFile.accept=".json,.txt,.csv,application/json,text/plain,text/csv";rulesFile.style.cssText="display:block;width:100%;margin:8px 0;color:white";panel.appendChild(rulesFile);
 const importRules=document.createElement("button");importRules.className="tracker-save";importRules.textContent="Загрузить шаблоны";importRules.onclick=async()=>{const file=rulesFile.files?.[0];if(!file){showMessage("Сначала выбери файл с шаблонами.");return;}try{const count=parseTrackerRulesFile(await file.text(),file.name);showMessage("Загружено шаблонов: "+count);}catch(e){showMessage("Ошибка файла: "+(e?.message||e));}};panel.appendChild(importRules);
 const notify=document.createElement("button");notify.className="tracker-save";notify.style.marginTop="8px";notify.textContent="Включить уведомления о новых репортах";notify.onclick=requestTrackerNotifications;panel.appendChild(notify);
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
 const note=document.createElement("p");note.style.cssText="font-size:11px;color:#b8c8bf;line-height:1.5;margin-top:12px";note.textContent="Клавиатура подставляет ID в /ans и /sp. Команды вставляются в поле ввода — отправить их нужно вручную. Живой захват требует запущенной трансляции ReplayKit и разрешения на уведомления для оповещений.";panel.appendChild(note);
 container.appendChild(panel);

 if(trackerBroadcastPollTimer)clearInterval(trackerBroadcastPollTimer);
 refreshTrackerBroadcastStatus();
 trackerBroadcastPollTimer=window.setInterval(()=>{
  if(document.visibilityState==="visible")refreshTrackerBroadcastStatus();
 },2000);
}
loadChatTrackerConfig();
loadTrackerAnswerMappings();
