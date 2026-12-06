# Лайв-скоринг Пестово: исследование

Дата: 06.12.2026. База анализа: публичный репозиторий `xdramerx-debug/livescoring`, локальный commit `c82fc3055b98d7cdf51aa80cb523f3d0961bb71c`, package version 1.183.0. Публичный сайт: https://xdramerx-debug.github.io/livescoring/index.html. Репозиторий доступен; открытых issues и PR по результату `gh` на дату исследования не обнаружено. Отсутствие открытых карточек не доказывает отсутствие планов или дефектов.

## Комплект

- `presentation.pdf` — версия для руководства клуба.
- `presentation_golfers.pdf`, `presentation_organizers.pdf`, `presentation_investors.pdf`, `presentation_engineering.pdf`, `presentation_club_management.pdf` — пять отдельных версий по 18 страниц. В них общий проверенный каталог и разные аудиторные акценты на титуле и слайде 17; это не пять полностью различных исследований.
- `function_inventory.csv` — 55 укрупнённых возможностей. Колонка «Слайд» связывает каждую строку с каталогом в каждой версии. Статус «реализовано в коде» не означает, что функция протестирована в работающей системе. Внутри крупных модулей могут быть дополнительные настройки и частные функции, не перечисленные отдельно.
- `generate.py` — исходный код PDF и реестра. Векторный текст, встроенный DejaVu Sans; страница 960×540 pt, соотношение 16:9. Это не физический размер A4: требования A4 landscape и 16:9 взаимоисключающие, выбран 16:9.

## Наблюдения и ограничения

Получены публичные страницы index, leaderboard, setup-round, tournaments, handicap, players, player, stats, auth, admin, scorer, marker, qr-start, offline, club-bases и clubs. Данные живого сайта и база изменяются; отсутствие отображаемых раундов в извлечении не доказывает, что база пуста: инструмент извлечения не гарантирует полную браузерную загрузку и доступ к Firebase. Страницы scorer/marker без параметров сообщили о недействительном QR, player — об отсутствии профиля, qr-start — об отсутствии протокола. Текст администратора при извлечении может включать скрытую разметку — это не доказательство доступа без прав.

Проход по навигации, отправку данных, создание реального раунда, авторизацию, изменение базы, работу подключений и уведомлений не проводили. Не следует считать UI-тексты и исходный код доказательством работы каждой операции на продакшене. Продакшн-правила и фактическое состояние Cloud Functions не проверены. Скриншоты сделать не удалось: Chromium в среде не запускается без `libnss3.so`; вместо них использованы схемы и текст. Некоторые файлы локальной версии и живого сайта могут отличаться; бинарную идентичность деплоя не проверяли. Презентации не претендуют на исчерпывающий аудит каждой ветки крупной кодовой базы.

## Источники по темам

- Поле: `js/course-config.js` (пары, индексы, метражи, CR/SR), `index.html`.
- Настройка и счёт: `setup-round.html`, `js/round-setup.js`, `js/live.js`, `js/score-pad.js`, `js/score-write.js`, `scorer.html`, `marker.html`.
- HCP: `js/utils.js` (`getFieldHcp`, таблицы клуба и резервная формула), `js/handicap.js`; Stableford и итоги: `stablefordField`, `hcpStrokesOnHole`, `calcRoundStats` в `js/utils.js`. В `calcRoundStats` pickup `X`, `x`, `0`, `-` включается в сыгранные лунки и их пар, но не добавляет ударов к gross; следовательно, `toPar = gross − parPlayed` для такого случая может вводить в заблуждение. Необходима отдельная проверка бизнес-правил и экранов.
- Результаты: `leaderboard.html`, `js/leaderboard.js`, `js/date-range.js`; статистика: `stats.html`, `js/stats.js`; игроки: `players.html`, `player.html`, `js/players.js`, `js/player-page.js`.
- Турниры: `tournaments.html`, `js/tournaments.js`, `js/tournament-core.js`, `js/tn-mgr*.js`, `js/protocol.js`, `qr-start.html`.
- Доступ и управление: `auth.html`, `js/auth.js`, `admin.html`, `js/admin*.js`, `database.rules.json`, `docs/SECURITY-RULES.md`. Наличие правил в репозитории не подтверждает их деплой.
- Данные и связь: `js/firebase-config.js`, `js/pwa.js`, `sw.js`, `js/rusgolf-client.js`, `js/official-alerts.js`, `js/club-store.js`, `functions/`.
- Сборка и развёртывание: `package.json`, `vite.config.js`, `firebase.json`, `.github/workflows/pages.yml`, `deploy.yml`, `ci.yml`, `browser-check.yml`. Pages разворачивает исходное дерево; Firebase Hosting использует сборку `public/`. В workflow Firebase отдельно сказано, что правила БД им не развёртываются.
- Развитие: `README.md`, `docs/release-*.md` и обзорные документы `docs/`; отдельный CHANGELOG и LICENSE в корне не найдены. Нет оснований выдавать предлагаемые проверки за обещанный roadmap.

## Пересборка

Из корня репозитория (требуются Python, системный DejaVu Sans и доступные пакеты):

```sh
python3 -m venv .venv
.venv/bin/pip install reportlab pypdf
.venv/bin/python research_presentation/generate.py
cp research_presentation/presentation_club_management.pdf research_presentation/presentation.pdf
```

Скрипт перезаписывает PDF и CSV; при обновлении приложения нужно повторно проверить весь фактический материал и дату, а не просто запустить старый генератор.
