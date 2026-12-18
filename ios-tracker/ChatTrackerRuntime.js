/* GTIphoneXTools Chat Tracker runtime. Conservative OCR parsing: uncertain frames are ignored. */
(() => {
  "use strict";
  const Core = window.ChatTrackerCore;
  if (!Core) return;
  const STORE = "gtiTrackerRuntimeV1";
  const DEFAULTS = {
    enabled:false, paused:false, sensitivity:"high", adminNick:"",
    sound:true, startedAt:0, elapsedMs:0, queue:[], daily:null, history:[],
    lastEventId:"", lastAllDoneAt:0, lastCheckAt:0, nativeStatus:"waiting", trackerSyncVersion:"", keyboardTrackerAckVersion:"",
    performanceEvents:[],
    keyboardTrackerLastReadAt:0, keyboardTrackerLastReadReportID:"", connectionIssue:false, issueAcknowledged:false, hadBroadcast:false, lastWarningAt:0
  };
  let state = load();
  state.queue=Core.createReportQueue(Array.isArray(state.queue)?state.queue:[]);
  state.history=Array.isArray(state.history)?state.history:[];
  state.performanceEvents=Array.isArray(state.performanceEvents)?state.performanceEvents:[];
  let pollBusy = false;
  let lastNativeErrorToast = "";

  function load() {
    try { return {...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE) || "{}")}; }
    catch (_) { return {...DEFAULTS}; }
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (_) {} }
  function plugin() { return window.Capacitor?.Plugins?.SharedCommands || null; }
  function dayNow() { return Core.localDayKey(Date.now()); }
  function sameReportVersion(left,right) {
    if(String(left?.id||"")!==String(right?.id||"") ||
       Core.normalizeNickname(left?.nickname)!==Core.normalizeNickname(right?.nickname)) return false;
    const a=Core.normalizeText(left?.text), b=Core.normalizeText(right?.text);
    return Boolean(a&&b&&(a===b||a.startsWith(b)||b.startsWith(a)));
  }
  function ensureDay() {
    if (!state.daily || state.daily.date !== dayNow()) {
      state.daily = Core.createDailyStats(Date.now());
      state.history = Core.upsertSevenDayHistory(state.history, state.daily, Date.now());
      save();
    }
  }
  function pendingCount() { return state.queue.filter(x => x.status === "unanswered").length; }
  function todayPendingCount() { return state.queue.filter(x => x.status === "unanswered" && Core.localDayKey((Number(x.createdAt)||0)*1000)===dayNow()).length; }
  function current() { return Core.currentUnanswered(state.queue); }
  function esc(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  function parseReport(text) { return Core.parseReportText(text); }
  function performanceHTML() {
    const ordered=[...state.performanceEvents].sort((a,b)=>
      Number(a?.timing?.appGroupCommittedAtMs||a?.createdAt||0)-
      Number(b?.timing?.appGroupCommittedAtMs||b?.createdAt||0)
    );
    const event=ordered[ordered.length-1];
    if(!event) return "";
    const metrics=Core.trackerPerformanceMetrics(event);
    const value=number=>number===null?"—":number.toFixed(1);
    return '<div class="gti-tracker-status">Последний репорт · этапы, мс: OCR интервал '+value(metrics.ocrSamplingIntervalMs)+
      ' · кадр→OCR '+value(metrics.frameToOCRMs)+
      ' · OCR '+value(metrics.ocrMs)+' · OCR→Parser '+value(metrics.ocrToParserMs)+
      ' · Parser '+value(metrics.parserMs)+' · стабилизация '+value(metrics.stabilityMs)+
      ' · Parser→Queue '+value(metrics.parserToQueueMs)+' · App Group write '+value(metrics.appGroupWriteMs)+
      ' · App Group→Keyboard '+value(metrics.appGroupToKeyboardMs)+' · Keyboard→Display '+value(metrics.keyboardDisplayMs)+
      ' · всего '+value(metrics.endToEndMs)+'</div>';
  }
  function confidenceOK(confidence) {
    // Vision confidence is not a probability of a whole report being correct.
    // The old 0.96 threshold rejected nearly every real game-chat line.
    const thresholds={normal:.45,high:.55,maximum:.70};
    return Number(confidence) >= (thresholds[state.sensitivity] || .55);
  }
  function beep() {
    if (!state.sound) return;
    try {
      const Ctx=window.AudioContext||window.webkitAudioContext;
      if (!Ctx) return;
      const ctx=new Ctx(), osc=ctx.createOscillator(), gain=ctx.createGain();
      osc.type="sine"; osc.frequency.value=880;
      gain.gain.setValueAtTime(.0001,ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(.13,ctx.currentTime+.025);
      gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.24);
      osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime+.25);
      osc.onended=()=>ctx.close();
    } catch (_) {}
  }
  function toast(message, error=false) {
    let el=document.getElementById("gtiTrackerToast");
    if(!el){el=document.createElement("div");el.id="gtiTrackerToast";document.body.appendChild(el);}
    el.textContent=message;
    el.style.cssText="position:fixed;z-index:9999;left:14px;right:14px;bottom:100px;padding:13px 15px;border-radius:14px;background:"+(error?"#481c25":"#092b32")+";border:1px solid "+(error?"#ff657b":"#00e5c4")+";color:#fff;font:600 13px -apple-system;text-align:center;box-shadow:0 0 18px #00d9ff44";
    clearTimeout(el._hide); el._hide=setTimeout(()=>el.remove(),3500);
  }
  async function clearReports() {
    if(!window.confirm("Удалить все текущие и ожидающие репорты? Счётчик отвеченных репортов останется без изменений.")) return;
    state.queue=[];
    save();
    const p=plugin();
    try {
      if(p?.clearTrackerReports) await p.clearTrackerReports();
      else {
        await p?.saveTrackerQueue?.({json:"[]"});
        await p?.saveTrackerReport?.({json:"{}"});
      }
    } catch(e) { toast("Не удалось очистить очередь репортов.",true); return; }
    state.daily.unanswered=0;
    refreshHistory();
    renderAll();
    toast("Очередь репортов очищена. Статистика ответов сохранена.");
  }
  function persistQueue() {
    save();
    const p=plugin();
    const r=current();
    if(p?.saveTrackerReport) p.saveTrackerReport({json:JSON.stringify(r||{})}).catch(()=>{});
    if(p?.saveTrackerQueue) p.saveTrackerQueue({json:JSON.stringify(state.queue)}).catch(()=>{});
  }
  function refreshHistory() {
    ensureDay();
    state.daily.unanswered=todayPendingCount();
    state.history=Core.upsertSevenDayHistory(state.history,state.daily,Date.now());
    save();
  }
  function confirmCurrentReport() {
    const report=current();
    if(!report) return false;
    const timestamp=Date.now()/1000;
    const result=Core.confirmReportAnswer(state.queue,{
      confident:true,reportId:report.id,playerNickname:report.nickname,
      timestamp:Math.max(timestamp,Number(report.createdAt)||timestamp),kind:"manual-confirmation"
    });
    if(!result.confirmed) return false;
    const responseMs=Math.max(0,(Number(result.report.answeredAt)-Number(result.report.createdAt))*1000);
    const handledHash=Core.reportHash(result.report);
    state.queue=result.queue;
    plugin()?.markTrackerReportHandled?.({fingerprint:handledHash}).catch(()=>{});
    ensureDay();
    state.daily=Core.updateDailyStats(state.daily,"answered",Date.now(),{responseMs});
    refreshHistory(); persistQueue();
    toast("Ответ отмечен. Статистика обновлена.");
    return true;
  }
  async function poll() {
    // Poll ReplayKit even when the broadcast was started from the keyboard.
    // Previously state.enabled was only set by the app's own Start button,
    // so keyboard-started broadcasts were silently ignored by the app.
    if(pollBusy) return;
    const p=plugin();
    if(!p?.getBroadcastStatus) return;
    pollBusy=true;
    try {
      const data=await p.getBroadcastStatus();
      const previousStatus=state.nativeStatus;
      const previousTrackerDelivery=[state.trackerSyncVersion,state.keyboardTrackerAckVersion,state.keyboardTrackerLastReadAt,state.keyboardTrackerLastReadReportID].join("|");
      const previousPerformance=JSON.stringify(state.performanceEvents);
      state.nativeStatus=String(data?.status||"waiting");
      state.trackerSyncVersion=String(data?.trackerSyncVersion||"");
      state.keyboardTrackerAckVersion=String(data?.keyboardTrackerAckVersion||"");
      state.keyboardTrackerLastReadAt=Number(data?.keyboardTrackerLastReadAt)||0;
      state.keyboardTrackerLastReadReportID=String(data?.keyboardTrackerLastReadReportID||"");
      state.performanceEvents=Array.isArray(data?.performanceEvents)?data.performanceEvents:[];
      const performanceChanged=previousPerformance!==JSON.stringify(state.performanceEvents);
      const nativeTrackerLive=state.nativeStatus==="broadcasting" && data?.trackerEnabled===true;
      let trackerStateChanged=false;
      if(previousTrackerDelivery!==[state.trackerSyncVersion,state.keyboardTrackerAckVersion,state.keyboardTrackerLastReadAt,state.keyboardTrackerLastReadReportID].join("|")) trackerStateChanged=true;
      if(nativeTrackerLive) {
        if(!state.enabled || state.paused) {
          state.enabled=true;
          state.paused=false;
          state.startedAt=state.startedAt||Date.now();
          state.connectionIssue=false;
          state.issueAcknowledged=false;
          trackerStateChanged=true;
        }
        state.hadBroadcast=true;
      } else if(state.nativeStatus==="broadcasting" && data?.trackerEnabled!==true && state.enabled && !state.paused) {
        // Keep the Tracker UI and timer honest if OCR is switched off
        // while the system broadcast remains active.
        if(state.startedAt) state.elapsedMs+=Date.now()-state.startedAt;
        state.startedAt=0;
        state.enabled=false;
        trackerStateChanged=true;
      }
      if(state.nativeStatus==="paused") {state.connectionIssue=false;state.issueAcknowledged=false;}
      if(previousStatus!==state.nativeStatus || trackerStateChanged || performanceChanged) { save(); renderAll(); }
      if(state.enabled&&!state.paused&&state.hadBroadcast&&["finished","stopped","error","unavailable"].includes(state.nativeStatus)&&!state.connectionIssue){state.connectionIssue=true;state.issueAcknowledged=false;renderAll();}
      if(Array.isArray(data?.queue)) {
        const nativeQueue=data.queue.filter(item=>item);
        let queueChanged=false;
        const nativeAnswered=nativeQueue.filter(item=>item.status==="answered");
        if(nativeAnswered.length) {
          const newlyAnswered=state.queue.filter(item=>item.status==="unanswered"&&nativeAnswered.some(nativeItem=>sameReportVersion(item,nativeItem)));
          for(const item of newlyAnswered) {
            const nativeItem=nativeAnswered.find(candidate=>sameReportVersion(item,candidate));
            const answeredAt=(Number(nativeItem?.answeredAt)||Date.now()/1000)*1000;
            const responseMs=Math.max(0,(answeredAt/1000-(Number(item.createdAt)||answeredAt/1000))*1000);
            state.daily=Core.updateDailyStats(state.daily,"answered",answeredAt,{responseMs});
          }
          if(newlyAnswered.length) {
            state.queue=state.queue.map(item=>nativeAnswered.some(nativeItem=>sameReportVersion(item,nativeItem))
              ? {...item,status:"answered",answeredAt:Number(nativeAnswered.find(nativeItem=>sameReportVersion(item,nativeItem))?.answeredAt)||Date.now()/1000}
              : item);
            queueChanged=true;
          }
        }
        for(const item of nativeQueue) {
          if(!item) continue;
          const matchingIndex=state.queue.findIndex(localItem=>sameReportVersion(localItem,item));
          if(matchingIndex<0) {
            state.queue=Core.createReportQueue([...state.queue,item]);
            queueChanged=true;
            if(item.status!=="answered") {
              ensureDay(); state.daily=Core.updateDailyStats(state.daily,"detected",Date.now());
            }
          } else {
            const existing=state.queue[matchingIndex];
            const merged={...existing,...item};
            if(String(existing.text||"").length>String(item.text||"").length) merged.text=existing.text;
            if(existing.status==="answered"||item.status==="answered") merged.status="answered";
            if(existing.skippedAt||item.skippedAt) merged.skippedAt=Math.max(Number(existing.skippedAt)||0,Number(item.skippedAt)||0);
            merged.createdAt=Math.min(Number(existing.createdAt)||Infinity,Number(item.createdAt)||Infinity);
            if(!Number.isFinite(merged.createdAt)) delete merged.createdAt;
            if(JSON.stringify(existing)!==JSON.stringify(merged)) {
              state.queue[matchingIndex]=merged;
              queueChanged=true;
            }
          }
        }
        if(queueChanged) {
          refreshHistory(); save(); renderAll();
        }
      }
      if(data?.status==="error") {
        const message="Ошибка Chat Tracker: "+(data.lastError||"неизвестная ошибка");
        if(message!==lastNativeErrorToast) toast(message,true);
        lastNativeErrorToast=message;
        return;
      }
      lastNativeErrorToast="";
      const events=Array.isArray(data?.events)?data.events:[];
      for(const event of events) {
        if(!event || !event.id || event.id===state.lastEventId) continue;
        state.lastEventId=event.id;
      }
      // The native extension is the single source of report detections. This prevents
      // the app from bypassing per-line OCR confidence checks with frame-average OCR.
      save();
      if(Date.now()-state.lastCheckAt>=60000) await checkConnection(false);
    } catch(e) { console.warn("Tracker poll failed",e); }
    finally { pollBusy=false; }
  }
  async function checkConnection(show=true) {
    const p=plugin();
    if(!p?.getBroadcastStatus) { if(show)toast("Нет доступа к Broadcast Extension.",true); return false; }
    try {
      const d=await p.getBroadcastStatus();
      state.nativeStatus=String(d?.status||"waiting");
      const fresh=Number(d.lastFrameAt)>0 && (Date.now()/1000-Number(d.lastFrameAt))<12;
      const ok=d.status==="broadcasting" && d.trackerEnabled===true && fresh && Number(d.frameCount)>0 && !d.lastError;
      if(state.enabled&&!state.paused&&state.hadBroadcast&&!ok&&!["waiting","paused"].includes(d.status)&&!state.connectionIssue){state.connectionIssue=true;state.issueAcknowledged=false;}
      if(ok||d.status==="paused")state.connectionIssue=false;
      state.lastCheckAt=Date.now(); save();
      if(show) toast(ok?"Подключение работает: кадры и OCR поступают.":d.status==="paused"?"Трансляция приостановлена в системном интерфейсе iOS.":"Проблема подключения: "+(d.lastError||"нет свежих кадров трансляции"),!ok&&d.status!=="paused");
      return ok;
    } catch(e) { if(show)toast("Проверка подключения не удалась.",true); return false; }
  }
  async function start() {
    const p=plugin();
    if(!p?.showBroadcastPicker || !p?.setTrackerEnabled) {toast("ReplayKit ещё не доступен в этой сборке.",true);return;}
    state.enabled=true; state.paused=false; state.connectionIssue=false; state.issueAcknowledged=false; state.hadBroadcast=false; state.startedAt=Date.now(); save();
    try {
      // Starting the Tracker must never start local video recording.
      if(p.setVideoRecordingEnabled) await p.setVideoRecordingEnabled({enabled:false});
      await p.setTrackerEnabled({enabled:true});
      if(p.requestTrackerNotifications) {
        try {
          const permission=await p.requestTrackerNotifications();
          if(permission?.authorized===false) toast("Уведомления запрещены в iPhone. Tracker продолжит работу без них.");
        } catch(_) {
          toast("Не удалось включить уведомления. Tracker продолжит работу без них.",true);
        }
      }
      await p.showBroadcastPicker();
      toast("Запусти трансляцию GT Screen Tracker в системном окне.");
    } catch(e) {state.enabled=false;save();toast("Не удалось запустить трансляцию.",true);}
    renderAll();
  }
  async function pause() {
    if(!state.paused && state.startedAt){state.elapsedMs+=Date.now()-state.startedAt;state.startedAt=0;}
    else if(state.paused){state.startedAt=Date.now();}
    state.paused=!state.paused; save();
    try { await plugin()?.setTrackerEnabled?.({enabled:state.enabled&&!state.paused}); } catch(_){}
    toast(state.paused?"Отслеживание приостановлено.":"Отслеживание продолжено.");
    renderAll();
  }
  async function stop() {
    state.enabled=false; state.paused=false; state.connectionIssue=false; state.issueAcknowledged=false; state.hadBroadcast=false; state.startedAt=0; state.elapsedMs=0; save();
    try { await plugin()?.setTrackerEnabled?.({enabled:false}); } catch(_){}
    toast("Chat Tracker остановлен."); renderAll();
  }
  async function testRecognition() {
    try {
      const d=await plugin()?.getBroadcastStatus?.();
      if(!d?.available) { toast("Модуль ReplayKit недоступен. Проверь установку приложения и расширения записи.",true); return; }
      if(d.status!=="broadcasting") {
        toast(d.status==="paused"?"Трансляция приостановлена. Возобнови запись iOS и повтори тест.":"Сначала запусти Chat Tracker и подтверди системную трансляцию GT Screen Tracker в iOS.",true);
        return;
      }
      if(!d.trackerEnabled) { toast("Трансляция активна, но распознавание Chat Tracker выключено. Включи Chat Tracker.",true); return; }
      if(Number(d.frameCount||0)<=0 || Number(d.lastFrameAt||0)<=0) {
        toast("Трансляция включена, но OCR ещё не получил кадры. Вернись в Grand Mobile и подожди пару секунд.",true);
        return;
      }
      const text=String(d.latestOCRText||"").trim();
      if(!text) { toast("Кадры поступают. Пока нет читаемого текста репорта — открой Grand Mobile → «Репорт» и дождись нового обращения."); return; }
      const confidence=Number(d.latestOCRConfidence||0);
      const parsed=parseReport(text);
      if(parsed) {
        toast("Тест пройден: найден репорт "+(parsed.nickname||"")+" ["+(parsed.id||"")+"] — текст распознан.");
      } else if(!confidenceOK(confidence)) {
        toast("Текст получен, но OCR пока неуверенный ("+Math.round(confidence*100)+"%). Увеличь масштаб, если репорт не появится.\n"+text.slice(0,240),true);
      } else {
        toast("Распознавание работает. На текущем кадре нет строки нового репорта. Когда появится обращение вида Nickname[ID] : текст, Tracker добавит его автоматически.\n"+text.slice(0,220));
      }
    } catch(error) { toast("Не удалось проверить OCR: "+(error?.message||"ошибка получения данных"),true); }
  }
  function chartHTML() {
    const h=Core.upsertSevenDayHistory(state.history,state.daily,Date.now());
    const max=Math.max(1,...h.flatMap(day=>[Number(day.detected)||0,Number(day.answered)||0,Number(day.unanswered)||0]));
    const bar=value=>value>0?Math.max(3,Math.round(value/max*52)):0;
    return h.map(day=>{
      const height=bar(Number(day.detected)||0);
      const ah=bar(Number(day.answered)||0);
      const uh=bar(Number(day.unanswered)||0);
      return '<div class="gti-tracker-day"><div class="gti-tracker-bars"><i style="height:'+height+'px"></i><b style="height:'+ah+'px"></b><em style="height:'+uh+'px"></em></div><small>'+esc(day.date.slice(5))+'</small></div>';
    }).join("");
  }
  function renderAll() {
    ensureDay();
    if(typeof window.renderChatTrackerWidget==="function") window.renderChatTrackerWidget();
    const root=document.getElementById("gtiTrackerRuntimePanel");
    if(!root) return;
    const total=state.daily?.detected||0, answered=state.daily?.answered||0;
    const elapsed=Math.max(0,Math.floor((state.elapsedMs+(state.startedAt&&state.enabled?Date.now()-state.startedAt:0))/1000));
    const timer=[Math.floor(elapsed/3600),Math.floor(elapsed%3600/60),elapsed%60].map(x=>String(x).padStart(2,"0")).join(":");
    root.innerHTML='<div class="gti-tracker-head"><b>🔵 CHAT TRACKER</b><span>'+(state.enabled?(state.paused||state.nativeStatus==="paused"?"⏸ ПАУЗА":(state.nativeStatus==="broadcasting"?"● АКТИВЕН":"◌ ОЖИДАНИЕ ТРАНСЛЯЦИИ")):"○ ОСТАНОВЛЕН")+'</span></div>'+
      '<div class="gti-tracker-status">'+(state.enabled&&!state.paused&&state.nativeStatus==="broadcasting"?"Распознавание активно":state.paused?"Отслеживание приостановлено":state.nativeStatus==="paused"?"Трансляция приостановлена в iOS":state.enabled?"Ожидание трансляции экрана":"Ожидание запуска")+' <strong>'+timer+'</strong></div>'+
      (state.trackerSyncVersion?'<div class="gti-tracker-status">'+(state.trackerSyncVersion===state.keyboardTrackerAckVersion?"✓ Клавиатура подтвердила получение репорта":"Ожидается подтверждение клавиатуры")+(state.keyboardTrackerLastReadReportID?' · ID '+esc(state.keyboardTrackerLastReadReportID):"")+'</div>':'')+
      (state.connectionIssue?'<div class="gti-tracker-error"><b>⚠️ Chat Tracker потерял трансляцию</b><span>Проверь системную трансляцию экрана. Распознавание временно не работает.</span><div class="gti-tracker-controls"><button data-action="ack">Понятно</button><button data-action="restart">Перезапустить Tracker</button></div></div>':'')+
      '<div class="gti-tracker-empty">Репорты отображаются только на клавиатуре GTIphoneXTools.</div>'+
      performanceHTML()+
      '<div class="gti-tracker-stats"><div><b>'+total+'</b><small>Обнаружено сегодня</small></div><div><b>'+answered+'</b><small>Успешно обработано</small></div><div><b>'+pendingCount()+'</b><small>Не обработано</small></div></div>'+
      '<div class="gti-tracker-chart-title">Личная статистика · 7 дней</div><div class="gti-tracker-chart">'+chartHTML()+'</div><div class="gti-tracker-chart-legend"><span>Обнаружено</span><span>Обработано</span><span>Не обработано</span></div>'+
      '<div class="gti-tracker-controls"><button data-action="start">▶ Запустить</button><button data-action="pause">'+(state.nativeStatus==="paused"&&!state.paused?"Пауза в iOS":state.paused?"Продолжить":"Пауза")+'</button><button data-action="stop">■ Остановить обработку</button></div>'+
      '<div class="gti-tracker-controls secondary"><button data-action="test">Тест распознавания</button><button data-action="check">Проверить подключение</button><button data-action="recordings">Мои записи</button><button data-action="clear">Обнулить репорты</button></div>'+
      '<small>Видео не сохраняется автоматически. Для записи нажми отдельную кнопку «Видео REC» на клавиатуре.</small>'+
      '<label>Чувствительность распознавания<select id="gtiTrackerSensitivity"><option value="normal">Обычная</option><option value="high">Высокая</option><option value="maximum">Максимальная</option></select></label>'+
      '<label>Игровой ник администратора<input id="gtiTrackerAdminNick" value="'+esc(state.adminNick)+'" placeholder="Например, Admin_Name"></label>'+
      '<label class="gti-tracker-sound"><input type="checkbox" id="gtiTrackerSound" '+(state.sound?"checked":"")+'> Звуковой сигнал при новом репорте</label>';
    renderProfileStats();
    root.querySelector("#gtiTrackerSensitivity").value=state.sensitivity;
    root.querySelectorAll("[data-action]").forEach(btn=>btn.addEventListener("click",async()=>{
      const a=btn.dataset.action;
      if(a==="start")await start();
      if(a==="ack"){state.issueAcknowledged=true;save();renderAll();}
      if(a==="restart"){state.connectionIssue=false;state.issueAcknowledged=false;state.enabled=false;save();await start();}
      if(a==="pause"){if(state.nativeStatus==="paused"&&!state.paused){toast("Возобнови трансляцию через системный интерфейс iOS.");return;}await pause();}
      if(a==="stop")await stop();
      if(a==="test")await testRecognition();
      if(a==="check")await checkConnection(true);
      if(a==="recordings"&&typeof window.openTool==="function")window.openTool("recordings");
      if(a==="clear")await clearReports();
      if(a==="confirm"&&current()){if(window.confirm("Ты действительно отправил ответ на этот репорт? Только после подтверждения он попадёт в личную статистику.")){confirmCurrentReport();renderAll();}}
      if(a==="skip"&&current()){
        state.queue=Core.skipVisibleReport(state.queue,Core.reportFingerprint(current()));
        persistQueue();renderAll();
      }
      if(a==="answer"&&current()){
        const command="/ans "+current().id;
        const p=plugin();
        try { await p?.saveTrackerReport?.({json:JSON.stringify({...current(),suggestedCommand:command})}); } catch(_){}
        toast("Репорт передан в клавиатуру. Открой вкладку «Трекер» и вставь команду вручную.");
      }
    }));
    root.querySelector("#gtiTrackerSensitivity").addEventListener("change",e=>{state.sensitivity=e.target.value;save();plugin()?.saveTrackerSensitivity?.({sensitivity:state.sensitivity}).catch(()=>{});});
    root.querySelector("#gtiTrackerAdminNick").addEventListener("change",e=>{state.adminNick=e.target.value.trim();save();});
    root.querySelector("#gtiTrackerSound").addEventListener("change",e=>{state.sound=e.target.checked;save();plugin()?.saveTrackerSoundEnabled?.({enabled:state.sound}).catch(()=>{});});
  }
  function formatDuration(ms) {
    const total=Math.max(0,Math.round(Number(ms)/1000));
    if(total<60) return total+" с";
    const minutes=Math.floor(total/60), seconds=total%60;
    if(minutes<60) return minutes+" мин "+String(seconds).padStart(2,"0")+" с";
    const hours=Math.floor(minutes/60), remaining=minutes%60;
    return hours+" ч "+String(remaining).padStart(2,"0")+" мин";
  }
  function renderProfileStats() {
    ensureDay();
    const profile=document.getElementById("profile");
    if(!profile) return;
    let card=document.getElementById("gtiTrackerProfileStats");
    if(!card) {
      card=document.createElement("section");
      card.id="gtiTrackerProfileStats";
      card.className="gti-tracker-profile-card";
      profile.appendChild(card);
    }
    const detected=Number(state.daily?.detected)||0;
    const answered=Number(state.daily?.answered)||0;
    const unanswered=todayPendingCount();
    const average=Number(state.daily?.averageResponseMs);
    const averageLabel=Number.isFinite(average)&&state.daily?.responseCount?formatDuration(average):"—";
    card.innerHTML='<div class="gti-tracker-profile-title">📊 Моя статистика за сегодня</div>'+
      '<div class="gti-tracker-profile-stats"><div><b>'+detected+'</b><small>Обнаружено</small></div><div><b>'+answered+'</b><small>Успешно обработано</small></div><div><b>'+unanswered+'</b><small>Не обработано</small></div><div><b>'+averageLabel+'</b><small>Среднее время ответа</small></div></div>'+
      '<div class="gti-tracker-profile-title">Последние 7 дней</div><div class="gti-tracker-profile-chart">'+chartHTML()+'</div>'+
      '<div class="gti-tracker-profile-legend"><span>Обнаружено</span><span>Обработано</span><span>Не обработано</span></div>';
  }
  function mount(container) {
    if(!container || container.querySelector("#gtiTrackerRuntimePanel")) return;
    const root=document.createElement("section");root.id="gtiTrackerRuntimePanel";
    container.appendChild(root); renderAll();
  }
  function install() {
    if(typeof window.renderChatTrackerSettings==="function" && !window.renderChatTrackerSettings.__runtimeWrapped) {
      const old=window.renderChatTrackerSettings;
      const wrapped=function(container){container.innerHTML="";mount(container);};
      wrapped.__runtimeWrapped=true;window.renderChatTrackerSettings=wrapped;
    }
  }
  ensureDay(); save();
  plugin()?.saveTrackerSensitivity?.({sensitivity:state.sensitivity}).catch(()=>{});
  plugin()?.saveTrackerSoundEnabled?.({enabled:state.sound}).catch(()=>{});
  install();
  renderProfileStats();
  document.addEventListener("DOMContentLoaded",()=>{install();renderProfileStats();});
  window.addEventListener("gtiSharedCommandsReady",install);
  // The keyboard extension polls the native App Group directly every 50 ms.
  // Keep the app's visual mirror deliberately secondary so it never wins the race.
  setInterval(poll,1000);
  setInterval(async()=>{if(!state.enabled||state.paused)return;const ok=await checkConnection(false);if(!ok&&state.connectionIssue&&!state.issueAcknowledged&&Date.now()-state.lastWarningAt>20000){state.lastWarningAt=Date.now();save();toast("Chat Tracker остановил распознавание. Проверь трансляцию экрана.",true);}renderAll();},60000);
  setInterval(()=>{if(state.enabled&&state.startedAt)renderAll();},1000);
  setInterval(renderProfileStats,30000);
  window.GTIChatTracker={start,pause,stop,checkConnection,testRecognition,parseReport,clearReports,refreshProfile:renderProfileStats,getCurrentReport:()=>current(),getPendingCount:()=>pendingCount(),getDailyStats:()=>({...state.daily})};
  if(typeof window.renderChatTrackerWidget==="function") window.renderChatTrackerWidget();
})();