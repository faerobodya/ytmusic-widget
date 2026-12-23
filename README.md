# YouTube Music Widget for Windows

<p align="center">
  <img src="src/assets/icon.png" width="96" alt="YouTube Music Widget icon" />
</p>

<p align="center">
  Стильний напівпрозорий десктоп-віджет + повний клієнт <strong>YouTube Music Premium</strong> для Windows.<br/>
  Слухай музику у фоні під час ігор, роботи чи спілкування й керуй нею з елегантного плаваючого віджета.
</p>

<p align="center">
  <img src="docs/preview-card.png" width="380" alt="Режим картки (Рідке скло)" />
  <img src="docs/preview-vinyl.png" width="380" alt="Тема Вініл" />
</p>
<p align="center">
  <img src="docs/preview-pill.png" width="330" alt="Режим капсули для ігор" />
</p>

## Встановлення

### Варіант 1 — Готовий інсталятор (`.exe`)
1. Перейди у розділ **Releases** на GitHub.
2. Завантаж **`YouTube Music Widget Setup 1.0.0.exe`** (звичайний інсталятор з ярликами та деінсталятором) або **`YouTube Music Widget Portable 1.0.0.exe`** (без встановлення).
3. Запусти та увійди у свій акаунт Google (**YouTube Premium / YouTube Music**). Сесія зберігається локально.

> Примітка: оскільки файл `.exe` не підписано платним сертифікатом, Windows SmartScreen може показати попередження — натисни **Докладніше → Все одно виконати**.

### Варіант 2 — Запуск або збірка з вихідного коду
```bash
git clone https://github.com/faerobodya/ytmusic-widget.git
cd ytmusic-widget
npm install
npm start
```

Щоб зібрати власний інсталятор `.exe` і portable-версію:
```bash
npm run dist
```
Готові файли з’являться у папці `dist/`.

Також доступний швидкий запуск без вікна консолі: `Launch YT Music Widget.vbs`.

## Можливості
- **3 режими віджета:**
  - **Картка** — обкладинка, біжуча назва, виконавець, еквалайзер, прогрес-бар, лайк, перемішування, гучність.
  - **Капсула** — компактна панель у стилі Dynamic Island спеціально для ігор.
  - **Розширений** — вкладки **Текст пісні** (підтягує слова з YouTube Music) та **Вигляд і клавіші**.
- **4 теми оформлення:** **Рідке скло** (адаптується під кольори обкладинки), **OLED**, **Неон**, **Вініл**.
- **Режим привида (`Ctrl+Alt+G`)** — робить віджет напівпрозорим і пропускає кліки крізь нього прямо в гру.
- **Коліщатко миші** прямо по віджету плавно змінює гучність (±5%).
- **Системний трей** — при закритті вікна YouTube Music воно ховається в трей і не перериває музику.
- **Автозбереження** позиції, режиму, теми, прозорості та опції «Поверх ігор».

<p align="center">
  <img src="docs/preview-neon-settings.png" width="360" alt="Тема Неон і налаштування" />
</p>

## Глобальні гарячі клавіші
| Клавіші | Дія |
| --- | --- |
| `Ctrl + Alt + Space` | Грати / Пауза |
| `Ctrl + Alt + →` | Наступний трек |
| `Ctrl + Alt + ←` | Попередній трек |
| `Ctrl + Alt + ↑ / ↓` | Гучність +5% / −5% |
| `Ctrl + Alt + M` | Показати / Сховати віджет |
| `Ctrl + Alt + O` | Відкрити / Сховати вікно YouTube Music |
| `Ctrl + Alt + G` | Увімкнути / Вимкнути режим привида |

## Автозбірка релізів через GitHub Actions
Репозиторій містить workflow [`.github/workflows/release.yml`](.github/workflows/release.yml). Коли ти пушиш тег виду `v1.0.0`, GitHub Actions автоматично збирає інсталятор і portable `.exe` на Windows і прикріплює їх до GitHub Release:
```bash
git tag v1.0.0
git push origin v1.0.0
```

## Ліцензія
[MIT](LICENSE) — © 2026 faerobodya
