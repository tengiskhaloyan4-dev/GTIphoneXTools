/* GTIphonexTools chat tracker configuration and status widget */
let chatTrackerConfig = {
  version: 1,
  enabled: false,
  widget: { size: "medium", opacity: 0.94, position: "bottom-right" },
  tracking: { playerName: "", playerId: "", reportKeywords: ["репорт", "жалоба", "/report"] },
  quickRepliesIntegration: true,
  source: { type: "manual", connected: false }
};

async function loadChatTrackerConfig() {
  try {
    const saved = localStorage.getItem("gtiChatTrackerConfig");
    if (saved) {
      chatTrackerConfig = { ...chatTrackerConfig, ...JSON.parse(saved) };
    } else {
      const response = await fetch("./chat-tracker.json");
      if (response.ok) chatTrackerConfig = { ...chatTrackerConfig, ...(await response.json()) };
    }
  } catch (error) {
    console.warn("Chat tracker config could not be loaded", error);
  }
  saveChatTrackerConfig();
  updateChatTrackerSwitch();
  renderChatTrackerWidget();
}

function saveChatTrackerConfig() {
  try { localStorage.setItem("gtiChatTrackerConfig", JSON.stringify(chatTrackerConfig)); } catch (error) {}
}

function updateChatTrackerSwitch() {
  const toggle = document.getElementById("chatTrackerSwitch");
  if (toggle) toggle.classList.toggle("on", !!chatTrackerConfig.enabled);
}

function toggleChatTracker() {
  chatTrackerConfig.enabled = !chatTrackerConfig.enabled;
  saveChatTrackerConfig();
  updateChatTrackerSwitch();
  renderChatTrackerWidget();
}

function renderChatTrackerWidget() {
  const widget = document.getElementById("chatTrackerWidget");
  if (!widget) return;
  widget.classList.toggle("show", !!chatTrackerConfig.enabled);
  const configured = !!(chatTrackerConfig.tracking.playerName.trim() && chatTrackerConfig.tracking.playerId.trim());
  const sizes = { small: "145px", medium: "170px", large: "205px" };
  widget.style.width = sizes[chatTrackerConfig.widget.size] || sizes.medium;
  widget.innerHTML =
    '<div class="tracker-head"><b>ЧАТ-ТРЕКЕР</b><span>' + (chatTrackerConfig.enabled ? "● ВКЛ" : "○ ВЫКЛ") + '</span></div>' +
    '<div class="tracker-statuses">' +
      '<div class="tracker-status ok ' + (configured ? "active" : "") + '"><div class="square">✓</div>Настроен</div>' +
      '<div class="tracker-status bad ' + (!configured ? "active" : "") + '"><div class="square">×</div>Не настроен</div>' +
    '</div>' +
    '<div class="tracker-widget-note">' +
      (configured ? "Игрок: " + escapeTrackerValue(chatTrackerConfig.tracking.playerName) + " · ID: " + escapeTrackerValue(chatTrackerConfig.tracking.playerId) : "Укажи игрока и ID в настройках") +
      "<br>Источник игрового чата пока не подключён." +
    "</div>";
}

function escapeTrackerValue(value) {
  return String(value || "").replace(/[&<>"']/g, function (char) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
  });
}

function renderChatTrackerSettings(container) {
  const panel = document.createElement("div");
  panel.className = "tracker-setting-panel";
  const intro = document.createElement("p");
  intro.style.cssText = "font-size:12px;color:#cdebd9;line-height:1.5";
  intro.textContent = "Укажи игрока и ID, связанные с репортами. Настройки будут сохранены на устройстве.";
  panel.appendChild(intro);

  function addField(labelText, placeholder, value, inputMode) {
    const label = document.createElement("label");
    label.textContent = labelText;
    panel.appendChild(label);
    const input = document.createElement("input");
    input.placeholder = placeholder;
    input.value = value || "";
    if (inputMode) input.inputMode = inputMode;
    panel.appendChild(input);
    return input;
  }

  const player = addField("Игрок", "Ник игрока", chatTrackerConfig.tracking.playerName);
  const playerId = addField("ID игрока", "Например: 12345", chatTrackerConfig.tracking.playerId, "numeric");

  const sizeLabel = document.createElement("label");
  sizeLabel.textContent = "Размер плавающего индикатора";
  panel.appendChild(sizeLabel);
  const size = document.createElement("select");
  [["small", "Маленький"], ["medium", "Средний"], ["large", "Большой"]].forEach(function (item) {
    const option = document.createElement("option");
    option.value = item[0];
    option.textContent = item[1];
    size.appendChild(option);
  });
  size.value = chatTrackerConfig.widget.size || "medium";
  panel.appendChild(size);

  const save = document.createElement("button");
  save.className = "tracker-save";
  save.textContent = "Сохранить настройки";
  save.onclick = function () {
    chatTrackerConfig.tracking.playerName = player.value.trim();
    chatTrackerConfig.tracking.playerId = playerId.value.trim();
    chatTrackerConfig.widget.size = size.value;
    saveChatTrackerConfig();
    renderChatTrackerWidget();
    showMessage("Настройки чат-трекера сохранены.");
  };
  panel.appendChild(save);

  const note = document.createElement("p");
  note.style.cssText = "font-size:11px;color:#b8c8bf;line-height:1.5;margin-top:12px";
  note.textContent = "Важно: сейчас реализованы файл настроек и индикатор внутри GTIphonexTools. Для чтения игрового чата Grand Mobile в реальном времени нужен отдельный источник сообщений. JSON-файл сам по себе не может читать чат другой игры или показывать виджет поверх неё.";
  panel.appendChild(note);
  container.appendChild(panel);
}

document.addEventListener("DOMContentLoaded", loadChatTrackerConfig);
loadChatTrackerConfig();
