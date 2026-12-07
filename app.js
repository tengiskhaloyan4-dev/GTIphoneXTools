
let previousScreen = "home";
let selectedLevel = Number(localStorage.getItem("gtiLevel") || 0);

const data = {
  commands: {
    title: "Обычные команды",
    text: "Справочник обычных команд.",
    items: ["Список команд будет добавлен"]
  },
  admin: {
    title: "Администрация",
    text: "Информация для сотрудников.",
    items: ["Админ-команды", "Инструкции администрации"]
  },
  famwar: {
    title: "Fam-War",
    text: "Информация о Family War.",
    items: ["Правила Fam-War", "Расписание"]
  },
  teleport: {
    title: "Телепорт",
    text: "Справочник мест и координат.",
    items: ["Карта телепортов будет добавлена"]
  },
  keyboard: {
    title: "T9-клавиатура",
    text: "Отдельный модуль клавиатуры для iPhone.",
    items: ["Разработка iOS-клавиатуры"]
  }
};

function navigate(id, button) {
  document.querySelectorAll(".screen").forEach(screen => {
    screen.classList.remove("active");
  });

  const page = document.getElementById(id);
  if (!page) return;

  page.classList.add("active");

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.classList.remove("active");
  });

  if (button) button.classList.add("active");

  if (id !== "detail" && id !== "levels") {
    previousScreen = id;
  }

  window.scrollTo(0, 0);
}

function openTool(id) {
  const item = data[id];
  if (!item) return;

  previousScreen = document.querySelector(".screen.active").id;

  document.getElementById("detailTitle").textContent = item.title;

  const content = document.getElementById("detailContent");
  content.replaceChildren();

  const description = document.createElement("p");
  description.className = "description";
  description.textContent = item.text;
  content.appendChild(description);

  item.items.forEach(text => {
    const row = document.createElement("div");
    row.className = "tool-row";

    const copy = document.createElement("div");
    copy.className = "tool-copy";

    const title = document.createElement("strong");
    title.textContent = text;

    copy.appendChild(title);
    row.appendChild(copy);
    content.appendChild(row);
  });

  navigate("detail");
}

function goBack() {
  navigate(previousScreen);
}

function toggleSwitch(button) {
  button.classList.toggle("on");
}

function showMessage(text) {
  document.getElementById("modalText").textContent = text;
  document.getElementById("modal").classList.add("show");
}

function closeModal() {
  document.getElementById("modal").classList.remove("show");
}

function copyText(text) {
  if (!navigator.clipboard) {
    showMessage("Копирование недоступно.");
    return;
  }

  navigator.clipboard.writeText(text)
    .then(() => showMessage("Текст скопирован."));
}

function addReminder() {
  const input = document.getElementById("reminderText");
  const list = document.getElementById("reminderList");

  if (!input || !list || !input.value.trim()) return;

  const item = document.createElement("div");
  item.className = "tool-row";
  item.textContent = input.value.trim();

  list.appendChild(item);
  input.value = "";
}
