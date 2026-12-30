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

function trackerToday(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");}
function loadChatTrackerConfig(){
 try{
  const saved=JSON.parse(localStorage.getItem("gtiChatTrackerConfig")||"{}");
  chatTrackerConfig={...chatTrackerConfig,...saved,patterns:{...chatTrackerConfig.patterns,...(saved.patterns||{})}};
  chatTrackerStats={...chatTrackerStats,...JSON.parse(localStorage.getItem("gtiChatTrackerStats")||"{}")};
  trackerReportQueue=JSON.parse(localStorage.getItem("gtiTrackerReportQueue")||"[]");
 }catch(e){console.warn("Tracker load failed",e);}
 resetTrackerDayIfNeeded();saveChatTrackerConfig();updateChatTrackerSwitch();renderChatTrackerWidget();
}
function resetTrackerDayIfNeeded(){const today=trackerToday();if(chatTrackerStats.date!==today)chatTrackerStats={date:today,answered:0,punishments:0,forms:0,seen:[]};saveChatTrackerStats();}
function saveChatTrackerConfig(){try{localStorage.setItem("gtiChatTrackerConfig",JSON.stringify(chatTrackerConfig));}catch(e){}}
function saveChatTrackerStats(){try{localStorage.setItem("gtiChatTrackerStats",JSON.stringify(chatTrackerStats));}catch(e){}}
function saveTrackerQueue(){try{localStorage.setItem("gtiTrackerReportQueue",JSON.stringify(trackerReportQueue));}catch(e){}}
function formatRecordingDuration(value){const seconds=Math.max(0,Math.floor(Number(value)||0));return Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");}
function formatRecordingSize(value){const bytes=Math.max(0,Number(value)||0);return bytes>=1024*1024?(bytes/1024/1024).toFixed(1)+" МБ":Math.max(1,Math.round(bytes/1024))+" КБ";}
async function renderScreenRecordings(container){
 container.innerHTML="";
 const title=document.createElement("h3");title.textContent="🎬 Мои записи";title.style.cssText="margin:0 0 12px;color:#eaffff";container.appendChild(title);
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(!native?.getBroadcastStatus){const empty=document.createElement("p");empty.textContent="Архив записей доступен в iOS-сборке GTIphoneXTools.";container.appendChild(empty);return;}
 const status=await getTrackerBroadcastStatus();
 const recordings=Array.isArray(status.recordings)?status.recordings:[];
 if(!recordings.length){const empty=document.createElement("div");empty.className="feed-empty";empty.textContent="Записей пока нет. Нажми «Видео REC» на клавиатуре и включи системную трансляцию GT Screen Tracker.";container.appendChild(empty);return;}
 recordings.sort((a,b)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0));
 recordings.forEach(record=>{
  const card=document.createElement("div");card.className="feed-card";
  const date=document.createElement("strong");date.textContent=new Date((Number(record.createdAt)||0)*1000).toLocaleString();card.appendChild(date);
  const meta=document.createElement("p");meta.textContent="Длительность: "+formatRecordingDuration(record.duration)+" · Размер: "+formatRecordingSize(record.fileSize);card.appendChild(meta);
  const actions=document.createElement("div");actions.className="feed-actions";
  const share=document.createElement("button");share.textContent="Скачать / Поделиться";share.onclick=async()=>{try{await native.shareRecording({fileName:record.fileName});}catch(e){showMessage("Не удалось открыть видео: "+(e.message||"ошибка"));}};
  const remove=document.createElement("button");remove.textContent="Удалить";remove.onclick=async()=>{if(!confirm("Удалить эту запись?"))return;try{await native.deleteRecording({fileName:record.fileName});renderScreenRecordings(container);}catch(e){showMessage("Не удалось удалить запись: "+(e.message||"ошибка"));}};
  actions.append(share,remove);card.appendChild(actions);container.appendChild(card);
 });
}

async function getTrackerBroadcastStatus(){
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(!native||typeof native.getBroadcastStatus!=="function")return {available:false,status:"unavailable",trackerEnabled:false};
 try{return await native.getBroadcastStatus();}catch(error){console.warn("Tracker status unavailable",error);return {available:false,status:"error",trackerEnabled:false,lastError:error?.message||""};}
}
async function refreshChatTrackerRuntime(){
 const status=await getTrackerBroadcastStatus();
 if(status.startRequested && status.status!=="broadcasting" && document.visibilityState==="visible" && !window.gtiStartPickerPending){
  window.gtiStartPickerPending=true;
  const native=window.Capacitor?.Plugins?.SharedCommands;
  if(native?.showBroadcastPicker){native.showBroadcastPicker().catch(error=>console.warn("Could not present screen broadcast picker",error)).finally(()=>{window.gtiStartPickerPending=false;});}
 }
 const live=status.status==="broadcasting";
 chatTrackerConfig.enabled=!!(live&&status.trackerEnabled);
 const toggle=document.getElementById("chatTrackerSwitch");
 if(toggle)toggle.classList.toggle("on",chatTrackerConfig.enabled);
 const label=document.getElementById("trackerRuntimeStatus");
 if(label){
  const messages={broadcasting:status.trackerEnabled?"● CHAT TRACKER АКТИВЕН":"● ТРАНСЛЯЦИЯ АКТИВНА · OCR ВЫКЛЮЧЕН",paused:"Ⅱ ТРАНСЛЯЦИЯ ПРИОСТАНОВЛЕНА",stopped:"○ ВЫКЛЮЧЕНО",stale:"○ ТРАНСЛЯЦИЯ НЕАКТИВНА",starting:"◌ ЗАПУСК",stopping:"◌ ОСТАНОВКА",error:"⚠ ОШИБКА",unavailable:"Модуль недоступен"};
  label.textContent=messages[status.status]||"○ ОЖИДАНИЕ ЗАПУСКА";
  label.dataset.state=status.status||"unknown";
 }
 renderChatTrackerWidget();
 return status;
}
function updateChatTrackerSwitch(){refreshChatTrackerRuntime();}
async function toggleChatTracker(){
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(!native){showMessage("Системный модуль Chat Tracker недоступен. Установи актуальную IPA.");return;}
 const status=await getTrackerBroadcastStatus();
 try{
  if(status.status==="broadcasting"){
   const enabled=!status.trackerEnabled;
   if(enabled&&native.setVideoRecordingEnabled)await native.setVideoRecordingEnabled({enabled:false});
   await native.setTrackerEnabled({enabled});
   await refreshChatTrackerRuntime();
   showMessage(enabled?"Chat Tracker включён. Видеофайл не сохраняется.":"Распознавание Chat Tracker выключено.");
   return;
  }
  // Starting OCR must always begin with video-file saving explicitly off.
  if(native.setVideoRecordingEnabled)await native.setVideoRecordingEnabled({enabled:false});
  await native.setTrackerEnabled({enabled:true});
  await native.showBroadcastPicker();
  showMessage("Подтверди системную трансляцию GT Screen Tracker в iOS. Кадры будут использоваться только для OCR; видеофайл не сохраняется.");
 }catch(error){showMessage("Не удалось управлять Chat Tracker: "+(error?.message||"ошибка"));}
}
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
 // Reports are intentionally private to the iOS keyboard. Keep the legacy app widget hidden.
 widget.classList.remove("show");
 widget.style.display="none";
 widget.setAttribute("aria-hidden","true");
 widget.innerHTML="";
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
function parseIncomingReport(line){
 const text=String(line||"").trim();
 const m=text.match(/(?:приш[её]л[оа]?\s+)?(?:новый\s+)?репорт\s+от\s+игрока\s+([A-Za-zА-Яа-яЁё0-9_]{2,24})\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i)
  || text.match(/(?:приш[её]л[оа]?\s+)?(?:новый\s+)?репорт\s+от\s+игрока\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i)
  || text.match(/репорт\s*\(?\s*(\d{1,12})\s*\)?\s*[:：-]\s*(.+)$/i);
 if(!m)return null;
 const hasNickname=m.length===4;
 const nickname=hasNickname?m[1]:"Игрок";
 const id=hasNickname?m[2]:m[1],body=(hasNickname?m[3]:m[2]).trim();if(!body)return null;
 return {nickname,id,text:body,answer:suggestedAnswer(body),kind:classifyReport(body),createdAt:Date.now(),dismissed:false};
}
function addTrackerReport(report){
 if(trackerReportQueue.some(x=>x.id===report.id&&x.text===report.text))return false;
 trackerReportQueue.unshift(report);trackerReportQueue=trackerReportQueue.slice(0,10);
 saveTrackerQueue();saveChatTrackerStats();syncTrackerReportToKeyboard();renderChatTrackerWidget();return true;
}
function processTrackerTranscript(raw){
 resetTrackerDayIfNeeded();const lines=String(raw||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);let added=0;
 for(const line of lines){
  const report=parseIncomingReport(line);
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
async function testTrackerRecognition(){
 const status=await getTrackerBroadcastStatus();
 if(status.status!=="broadcasting"){showMessage("Тест не запущен: сначала запусти Chat Tracker и подтверди системную трансляцию GT Screen Tracker в iOS.");return;}
 if(!status.trackerEnabled){showMessage("Трансляция активна, но распознавание Chat Tracker выключено. Включи переключатель Chat Tracker.");return;}
 if(Number(status.lastVideoFrameAt||0)<=0){showMessage("Трансляция включена, но кадры ещё не поступили. Вернись в Grand Mobile и подожди пару секунд.");return;}
 const text=String(status.latestOCRText||"").trim();
 const confidence=Number(status.latestOCRConfidence||0);
 if(!text){showMessage("Кадры поступают, но текст не распознан. Открой в Grand Mobile раздел «Репорт» и покажи сообщение на экране.");return;}
 if(confidence<0.45){showMessage("Текст получен, но уверенность распознавания низкая ("+Math.round(confidence*100)+"%). Проверь чёткость текста и масштаб чата.\n\n"+text.slice(0,500));return;}
 const hasReport=/[A-Za-zА-Яа-яЁё0-9_]{2,24}\s*\[\s*\d{1,12}\s*\]\s*[:：]/.test(text);
 showMessage((hasReport?"Тест пройден: найден формат репорта.":"Тест пройден: экран и текст распознаются. Для проверки репортов открой реальное сообщение в разделе «Репорт».")+"\nУверенность: "+Math.round(confidence*100)+"%\n\n"+text.slice(0,700));
}
function renderChatTrackerSettings(container){
 const panel=document.createElement("div");panel.className="tracker-setting-panel";
 const intro=document.createElement("p");intro.style.cssText="font-size:12px;color:#cdebd9;line-height:1.5";intro.textContent="Chat Tracker получает кадры только во время подтверждённой системной трансляции GT Screen Tracker. Видео в приложении не сохраняется: кадры используются только для распознавания репортов.";panel.appendChild(intro);
 const statusBox=document.createElement("div");statusBox.id="trackerRuntimeStatus";statusBox.style.cssText="padding:12px;border:1px solid #35d98188;border-radius:12px;margin:10px 0;color:#9dffca;font-weight:800;text-align:center";statusBox.textContent="Проверяем состояние трансляции…";panel.appendChild(statusBox);
 const start=document.createElement("button");start.className="tracker-save";start.textContent="● Запустить Chat Tracker";start.onclick=()=>toggleChatTracker();panel.appendChild(start);
 const test=document.createElement("button");test.className="tracker-save";test.style.marginTop="8px";test.textContent="Проверить распознавание";test.onclick=()=>testTrackerRecognition();panel.appendChild(test);
 const note=document.createElement("p");note.style.cssText="font-size:11px;color:#b8c8bf;line-height:1.5;margin-top:12px";note.textContent="После нажатия «Запустить Chat Tracker» выбери GT Screen Tracker в системном окне iOS. Это временная трансляция для OCR, а не сохранение видео.";panel.appendChild(note);
 const stats=document.createElement("div");stats.style.cssText="padding:12px;margin-top:14px;border:1px solid #35d98155;border-radius:12px;line-height:1.9;font-size:13px";
 const updateStats=()=>{stats.innerHTML="<b>Статистика за сегодня</b><br>Выданных наказаний: <b>"+chatTrackerStats.punishments+"</b><br>Принятых форм: <b>"+chatTrackerStats.forms+"</b>";};updateStats();panel.appendChild(stats);
 const inputLabel=document.createElement("label");inputLabel.textContent="Ручная проверка текста (не заменяет проверку живого экрана)";panel.appendChild(inputLabel);
 const transcript=document.createElement("textarea");transcript.rows=4;transcript.placeholder="Ivan_Ivanov[512] : помогите";transcript.style.cssText="width:100%;padding:12px;border-radius:10px;background:#080f0c;border:1px solid #35b97888;color:white;font:inherit";panel.appendChild(transcript);
 const parse=document.createElement("button");parse.className="tracker-save";parse.textContent="Проверить формат репорта";parse.onclick=()=>{const result=processTrackerTranscript(transcript.value);updateStats();showMessage("Проверено строк: "+result.lines+". Новых репортов: "+result.added+".");};panel.appendChild(parse);
 container.appendChild(panel);refreshChatTrackerRuntime();
}
loadChatTrackerConfig();
refreshChatTrackerRuntime();
setInterval(refreshChatTrackerRuntime,2000);


// Temporary non-admin test mode: injects a clearly marked sample report into the existing keyboard bridge.
let gtiTrackerTestBackup = null;
try{const savedTestBackup=localStorage.getItem("gtiTrackerTestBackup");if(savedTestBackup)gtiTrackerTestBackup=JSON.parse(savedTestBackup);}catch(_){}
async function startChatTrackerTestMode(){
 if(gtiTrackerTestBackup){showMessage("Тестовый репорт уже активен. Сначала заверши тест.");return false;}
 const native=window.Capacitor?.Plugins?.SharedCommands;
 if(!native||typeof native.saveTrackerReport!=="function"){
  showMessage("Тест трекера доступен в установленной iOS IPA с включённым модулем SharedCommands.");return false;
 }
 const sample={nickname:"Test_Player",id:"999999",text:"ТЕСТ: помогите проверить Chat Tracker",answer:"Приветствую! Сейчас рассмотрю Ваш репорт.",kind:"help",createdAt:Date.now(),dismissed:false,isTest:true};
 try{
  await native.saveTrackerReport({json:JSON.stringify(sample)});
  gtiTrackerTestBackup=trackerReportQueue.map(item=>({...item}));
  localStorage.setItem("gtiTrackerTestBackup",JSON.stringify(gtiTrackerTestBackup));
  trackerReportQueue=[sample];saveTrackerQueue();renderChatTrackerWidget();
  showMessage("Тестовый репорт отправлен в клавиатуру. Открой вкладку «трекер» и проверь карточку и кнопки. Команды не отправляются автоматически.");
  return true;
 }catch(error){showMessage("Не удалось передать тестовый репорт в клавиатуру: "+(error?.message||"ошибка"));return false;}
}
async function stopChatTrackerTestMode(){
 if(!gtiTrackerTestBackup){showMessage("Тестовый режим сейчас не активен.");return false;}
 const native=window.Capacitor?.Plugins?.SharedCommands;
 const backup=gtiTrackerTestBackup;
 const next=backup.find(item=>!item.dismissed)||null;
 try{
  if(!native||typeof native.saveTrackerReport!=="function")throw new Error("Модуль клавиатуры недоступен");
  await native.saveTrackerReport({json:JSON.stringify(next||{})});
  trackerReportQueue=backup;gtiTrackerTestBackup=null;localStorage.removeItem("gtiTrackerTestBackup");saveTrackerQueue();renderChatTrackerWidget();
  showMessage("Тест завершён. Предыдущая очередь репортов восстановлена.");return true;
 }catch(error){showMessage("Не удалось завершить тест и восстановить очередь: "+(error?.message||"ошибка"));return false;}
}
window.startChatTrackerTestMode=startChatTrackerTestMode;
window.stopChatTrackerTestMode=stopChatTrackerTestMode;
