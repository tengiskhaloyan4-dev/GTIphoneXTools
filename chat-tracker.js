/* GTIphonexTools chat tracker: server-wide report parsing, no target player ID */
let chatTrackerConfig = {
  version: 2, enabled: false,
  widget: { size: "medium", opacity: 0.94, position: "bottom-right" },
  adminNick: "",
  patterns: {
    report: ["репорт", "жалоба", "/report"],
    punishment: ["выдал наказание", "наказание выдано", "забанил", "выдал мут", "выдал варн"],
    acceptedForm: ["форма принята", "принял форму", "принята форма"]
  },
  source: { type: "manual", connected: false }
};
let chatTrackerStats = { date: "", answered: 0, punishments: 0, forms: 0, seen: [] };

function trackerToday() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
}
function loadChatTrackerConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem("gtiChatTrackerConfig") || "{}");
    chatTrackerConfig = { ...chatTrackerConfig, ...saved, patterns: { ...chatTrackerConfig.patterns, ...(saved.patterns || {}) } };
    const stats = JSON.parse(localStorage.getItem("gtiChatTrackerStats") || "{}");
    chatTrackerStats = { ...chatTrackerStats, ...stats };
  } catch (e) { console.warn("Chat tracker data load failed", e); }
  resetTrackerDayIfNeeded();
  saveChatTrackerConfig(); updateChatTrackerSwitch(); renderChatTrackerWidget();
}
function resetTrackerDayIfNeeded() {
  const today = trackerToday();
  if (chatTrackerStats.date !== today) chatTrackerStats = { date: today, answered: 0, punishments: 0, forms: 0, seen: [] };
  saveChatTrackerStats();
}
function saveChatTrackerConfig() { try { localStorage.setItem("gtiChatTrackerConfig", JSON.stringify(chatTrackerConfig)); } catch(e) {} }
function saveChatTrackerStats() { try { localStorage.setItem("gtiChatTrackerStats", JSON.stringify(chatTrackerStats)); } catch(e) {} }
function updateChatTrackerSwitch() {
  const toggle = document.getElementById("chatTrackerSwitch");
  if (toggle) toggle.classList.toggle("on", !!chatTrackerConfig.enabled);
}
function toggleChatTracker() {
  chatTrackerConfig.enabled = !chatTrackerConfig.enabled;
  saveChatTrackerConfig(); updateChatTrackerSwitch(); renderChatTrackerWidget();
}
function escapeTrackerValue(value) {
  return String(value || "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}
function renderChatTrackerWidget() {
  const widget = document.getElementById("chatTrackerWidget");
  if (!widget) return;
  widget.classList.toggle("show", !!chatTrackerConfig.enabled);
  widget.style.width = ({small:"145px",medium:"190px",large:"230px"})[chatTrackerConfig.widget.size] || "190px";
  widget.style.opacity = String(chatTrackerConfig.widget.opacity || 0.94);
  widget.innerHTML = '<div class="tracker-head"><b>ЧАТ-ТРЕКЕР</b><span>'+(chatTrackerConfig.enabled?"● ВКЛ":"○ ВЫКЛ")+'</span></div>'+
    '<div class="tracker-widget-note">Репорты: '+chatTrackerStats.answered+'<br>Наказания: '+chatTrackerStats.punishments+'<br>Формы: '+chatTrackerStats.forms+'</div>'+
    '<div class="tracker-widget-note">'+(chatTrackerConfig.adminNick ? "Администратор: "+escapeTrackerValue(chatTrackerConfig.adminNick) : "Укажи ник администратора")+'</div>';
}
function renderChatTrackerSettings(container) {
  resetTrackerDayIfNeeded();
  const panel=document.createElement("div"); panel.className="tracker-setting-panel";
  const intro=document.createElement("p"); intro.style.cssText="font-size:12px;color:#cdebd9;line-height:1.5";
  intro.textContent="Трекер рассчитан на весь сервер: он не привязывается к одному игроку или его ID. Укажи только ник администратора, чью работу считать. Игроки и их ID будут извлекаться из строк чата автоматически.";
  panel.appendChild(intro);
  const label=document.createElement("label"); label.textContent="Ник администратора"; panel.appendChild(label);
  const admin=document.createElement("input"); admin.placeholder="Точный ник администратора"; admin.value=chatTrackerConfig.adminNick||""; panel.appendChild(admin);
  const sizeLabel=document.createElement("label"); sizeLabel.textContent="Размер индикатора"; panel.appendChild(sizeLabel);
  const size=document.createElement("select");
  [["small","Маленький"],["medium","Средний"],["large","Большой"]].forEach(([v,t])=>{const o=document.createElement("option");o.value=v;o.textContent=t;size.appendChild(o);});
  size.value=chatTrackerConfig.widget.size||"medium"; panel.appendChild(size);
  const opacityLabel=document.createElement("label");opacityLabel.textContent="Прозрачность индикатора";panel.appendChild(opacityLabel);
  const opacity=document.createElement("input");opacity.type="range";opacity.min="0.45";opacity.max="1";opacity.step="0.05";opacity.value=String(chatTrackerConfig.widget.opacity||0.94);panel.appendChild(opacity);
  const stats=document.createElement("div");stats.style.cssText="padding:12px;margin-top:14px;border:1px solid #35d98155;border-radius:12px;line-height:1.9;font-size:13px";
  stats.innerHTML="<b>Статистика за сегодня</b><br>Отвеченных репортов: <b>"+chatTrackerStats.answered+"</b><br>Выданных наказаний: <b>"+chatTrackerStats.punishments+"</b><br>Принятых форм от мл. адм.: <b>"+chatTrackerStats.forms+"</b>";
  panel.appendChild(stats);
  const inputLabel=document.createElement("label");inputLabel.textContent="Проверка/импорт сообщений чата";panel.appendChild(inputLabel);
  const transcript=document.createElement("textarea");transcript.rows=5;transcript.placeholder="Вставь сюда скопированные строки чата для распознавания…";transcript.style.cssText="width:100%;padding:12px;border-radius:10px;background:#080f0c;border:1px solid #35b97888;color:white;font:inherit";panel.appendChild(transcript);
  const parse=document.createElement("button");parse.className="tracker-save";parse.textContent="Распознать сообщения";parse.onclick=()=>{if(!chatTrackerConfig.adminNick.trim()){showMessage("Сначала укажи ник администратора.");return;}const result=processTrackerTranscript(transcript.value);saveChatTrackerStats();renderChatTrackerWidget();stats.innerHTML="<b>Статистика за сегодня</b><br>Отвеченных репортов: <b>"+chatTrackerStats.answered+"</b><br>Выданных наказаний: <b>"+chatTrackerStats.punishments+"</b><br>Принятых форм от мл. адм.: <b>"+chatTrackerStats.forms+"</b>";showMessage("Проверено строк: "+result.lines+". Новых событий: "+result.added+".");};panel.appendChild(parse);
  const save=document.createElement("button");save.className="tracker-save";save.style.marginTop="8px";save.textContent="Сохранить настройки";save.onclick=()=>{chatTrackerConfig.adminNick=admin.value.trim();chatTrackerConfig.widget.size=size.value;chatTrackerConfig.widget.opacity=Number(opacity.value);saveChatTrackerConfig();renderChatTrackerWidget();showMessage("Настройки чат-трекера сохранены.");};panel.appendChild(save);
  const note=document.createElement("p");note.style.cssText="font-size:11px;color:#b8c8bf;line-height:1.5;margin-top:12px";note.textContent="Важно: автоматическая видеотрансляция и OCR ещё не подключены. Сейчас работает обработка вставленного текста. Трекер не должен выдавать неподтверждённые цифры за автоматическую статистику.";panel.appendChild(note);
  container.appendChild(panel);
}
function processTrackerTranscript(raw) {
  resetTrackerDayIfNeeded();
  const lines=String(raw||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  let added=0;
  const nick=chatTrackerConfig.adminNick.toLocaleLowerCase();
  for(const line of lines) {
    const normalized=line.toLocaleLowerCase();
    if(!normalized.includes(nick)) continue;
    const id=line.trim();
    if(chatTrackerStats.seen.includes(id)) continue;
    let type="";
    if(chatTrackerConfig.patterns.punishment.some(k=>normalized.includes(k))) type="punishments";
    else if(chatTrackerConfig.patterns.acceptedForm.some(k=>normalized.includes(k))) type="forms";
    else if(chatTrackerConfig.patterns.report.some(k=>normalized.includes(k))) type="answered";
    if(!type) continue;
    chatTrackerStats[type]++; chatTrackerStats.seen.push(id); added++;
  }
  if(chatTrackerStats.seen.length>2000) chatTrackerStats.seen=chatTrackerStats.seen.slice(-1500);
  saveChatTrackerStats();
  return {lines:lines.length,added};
}
loadChatTrackerConfig();
