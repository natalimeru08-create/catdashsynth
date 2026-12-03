# catdash

Музыкальный веб-синтезатор с двумя голосами, 16-шаговыми секвенсорами и котиками, которые двигаются от звука.

**Открыть инструмент:** https://natalimeru08-create.github.io/catdashsynth/

**Наброски:** https://natalimeru08-create.github.io/catdashsynth/sketches.html

Нажми «Играть», затем меняй шаги, тембр, эхо и громкость. Для живой игры используй A W S E D F T G Y H U J K. Пробел — запуск и пауза, Esc — стоп. Звук включается после нажатия кнопки в браузере.

## Файлы

- `index.html` — интерфейс.
- `styles.css` → `fonts.css` — оформление и локальный Arial Narrow.
- `script.js` — генерация звука и управление.
- `assets/` — котики и лапка.
- `fonts/` — файлы шрифта.
- `sketches.html` и `sketches.css` — исследования формы.

Загружай всю папку проекта с сохранением имён и вложенных папок. Просмотр `index.html` на github.com показывает исходный код; сам инструмент открывается по ссылке GitHub Pages выше.

## Локальный запуск

Открой папку в VS Code и запусти Live Server либо `python3 -m http.server 8090`. Затем открой http://localhost:8090/ . Сборка и npm не нужны.

## Публикация

В GitHub Desktop сделай Commit и Push origin. В настройках репозитория GitHub → Pages выбери Deploy from a branch → main → / (root). Последующие коммиты в main обновляют сайт автоматически.
