
'use strict';

let previousScreen = 'home';
let selectedLevel = Number(localStorage.getItem('gtiLevel') || 0);

const data = {
  commands: {
    title: 'Обычные команды',
    text: 'Справочник обычных команд.',
    items: [
      'Список команд будет добавлен',
      'Поиск команд будет доступен после заполнения справочника'
    ]
  },
  admin: {
    title: 'Администрация',
    text: 'Инструменты и справочная информация для администрации.',
    items: [
      'Справочник админ-команд',
      'Инструкции администрации',
      'Полезная информация'
    ]
  },
  famwar: {
    title: 'Fam-War',
    text: 'Инструменты и информация для Family War.',
    items: [
      'Информация о Fam-War',
      'Правила и условия',
      'Расписание и заметки'
    ]
  },
  teleport: {
    title: 'Телепорт',
    text: 'Справочник мест и координат.',
    items: [
      'Карта телепортов будет добавлена',
      'Поиск координат будет добавлен'
    ]
  },
  keyboard: {
    title: 'T9-клавиатура',
    text: 'Отдельная клавиатура для iPhone.',
    items: [
      'Разработка клавиатуры будет отдельным этапом',
      'Для установки потребуется iOS-приложение с расширением клавиатуры'
    ]
  }
};

function navigate(id, btn) {
  document.querySelectorAll('.screen').forEach(screen => {
    screen.classList.remove('active');
  });

  const target = document.getElementById(id);
  if (!target) return;

  target.classList.add('active');

  document.querySelectorAll('.nav-btn').forEach(button => {
    button.classList.remove('active');
  });

  if (btn) {
    btn.classList.add('active');
  } else {
    const navButton = document.querySelector(
      `.nav-btn[onclick*="navigate('${id}'"]`
    );
    if (navButton) navButton.classList.add('active');
  }

  if (id !== 'detail' && id !== 'levels') {
    previousScreen = id;
  }

  window.scrollTo(0, 0);
}

function openTool(id) {
  const item = data[id];
  if (!item) return;

  previousScreen = document.querySelector('.screen.active')?.id || 'home';

  document.getElementById('detailTitle').textContent = item.title;

  const content = document.getElementById('detailContent');
  content.innerHTML = '';

  const description = document.createElement('p');
  description.style.cssText =
    'color:#c4b8ce;font-size:13px;line-height:1.5;margin-bottom:15px';
  description.textContent = item.text;
  content.appendChild(description);

  if (id === 'replies') {
    const input = document.createElement('input');
    input.placeholder = 'Напиши свой быстрый ответ...';
    input.className = 'search';
    input.id = 'replyInput';
    input.style.cssText =
      'width:100%;padding:14px;margin-bottom:12px;border-radius:12px;background:#171020;border:1px solid #a65cff;color:white;font:inherit';
    content.appendChild(input);

    const addButton = document.createElement('button');
    addButton.className = 'primary';
    addButton.textContent = '＋ Добавить ответ';

    addButton.onclick = () => {
      const value = input.value.trim();

      if (!value) {
        return showMessage('Сначала введи текст ответа.');
      }

      const list = document.getElementById('replyList');

      const row = document.createElement('div');
      row.className = 'tool-row';

      const label = document.createElement('div');
      label.className = 'tool-copy';
      label.textContent = value;

      const copyButton = document.createElement('button');
      copyButton.className = 'round-arrow';
      copyButton.textContent = '⧉';
      copyButton.onclick = () => copyText(value);

      row.append(label, copyButton);
      list.appendChild(row);
      input.value = '';
    };

    content.appendChild(addButton);

    const list = document.createElement('div');
    list.id = 'replyList';
    list.style.marginTop = '15px';
    content.appendChild(list);
  }

  item.items.forEach(text => {
    const row = document.createElement('div');
    row.className = 'tool-row';

    const copy = document.createElement('div');
    copy.className = 'tool-copy';

    const strong = document.createElement('strong');
    strong.textContent = text;

    copy.appendChild(strong);
    row.appendChild(copy);
    content.appendChild(row);
  });

  navigate('detail');
}

function goBack() {
  navigate(previousScreen);
}

function showLevels() {
  previousScreen = 'profile';

  const grid = document.getElementById('levelsGrid');
  grid.innerHTML = '';

  for (let i = 1; i <= 5; i++) {
    const element = document.createElement('button');

    element.className =
      'level' + (selectedLevel === i ? ' selected' : '');

    element.innerHTML =
      '<div class="crown">♛</div><strong>' +
      i +
      '</strong><small>Уровень</small>';

    element.onclick = () => {
      selectedLevel = i;

      document.querySelectorAll('.level').forEach((level, index) => {
        level.classList.toggle('selected', index + 1 === i);
      });
    };

    grid.appendChild(element);
  }

  navigate('levels');
}

function applyLevel() {
  if (!selectedLevel) {
    return showMessage('Сначала выберите уровень.');
  }

  localStorage.setItem('gtiLevel', selectedLevel);

  document.getElementById('levelValue').textContent =
    selectedLevel + ' уровень';

  showMessage('Уровень выбран: ' + selectedLevel);
}

function toggleSwitch(button) {
  button.classList.toggle('on');
}

function showMessage(text) {
  document.getElementById('modalText').textContent = text;
  document.getElementById('modal').classList.add('show');
}

function closeModal() {
  document.getElementById('modal').classList.remove('show');
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      showMessage('Текст скопирован.');
    }).catch(() => {
      showMessage('Не удалось скопировать текст.');
    });
  } else {
    showMessage('Копирование недоступно в этом браузере.');
  }
}

function addReminder() {
  showMessage('Напоминания будут добавлены в следующем обновлении.');
}

document.addEventListener('DOMContentLoaded', () => {
  const levelValue = document.getElementById('levelValue');

  if (selectedLevel && levelValue) {
    levelValue.textContent = selectedLevel + ' уровень';
  }
});
