# Скептик места

Проверка точки перед арендой. Введите описание своего бизнеса, выберите район, поставьте точку и укажите масштаб. Отчёт появится после запуска расчёта.

## Запуск

Требуются Node.js 22.12+ и pnpm 11.

```powershell
Set-Location -LiteralPath 'D:/Projects/skeptik-mesta'
pnpm install --frozen-lockfile
pnpm dev
```

Откройте [интерфейс на 5173](http://127.0.0.1:5173) и [статус API на 8787](http://127.0.0.1:8787/api/health). Vite перенаправляет запросы `/api` на Fastify. Если меняете порт API, укажите адрес через `SKEPTIK_API_URL` при запуске Vite.

## Показ без интернета

```powershell
pnpm build
pnpm demo
```

Откройте [интерфейс на 4173](http://127.0.0.1:4173). Выберите тип бизнеса вручную для расчёта на сохранённых снимках. Ссылки на первоисточники открываются при наличии сети.

## GitHub Pages

Для публикации версии с расчётом в браузере соберите сайт из корня проекта.

```powershell
pnpm --filter @skeptik/web exec vite build --mode pages --base /skeptik-mesta-demo/
```

Скопируйте содержимое `apps/web/dist` в корень репозитория `vfxghostz/skeptik-mesta-demo`, сохранив `.nojekyll`. GitHub Pages публикует ветку `main`.

## Как устроен анализ

- `apps/web` отображает карту MapLibre, сетку выбранного масштаба, факторы, документы и события по годам. PDF сохраняется через диалог печати браузера.
- `packages/core` использует правила каталога и снимки для проспекта Алатау, ЭКСПО и Ботанического сада, Алтын Орды / Батыс‑2. Расчёт опирается на выбранную точку. Для результатов с недостатком данных составляется список проверок.
- `POST /api/planner/analyze` принимает `description`, `zoneId`, `point` в порядке долгота, широта, `scaleKm` и необязательный `businessTypeId`. Fastify и Vercel используют один обработчик.

Для подсказок Gemini задайте серверную переменную `GEMINI_API_KEY` по образцу `.env.example`. Gemini определяет тип бизнеса из справочника и предлагает начать с одного фактора отчёта. Код рассчитывает метрики и выбирает источники. При недоступности модели можно выбрать тип вручную.

## Источники и проверки

Картографические данные © OpenStreetMap contributors, OpenFreeMap и OpenMapTiles. Точки и дороги взяты из датированных векторных слоёв. Чтобы обновить снимки после установки зависимостей, запустите `node packages/core/scripts/import-planner-maps.mjs`. [Лицензия OSM](https://www.openstreetmap.org/copyright) · [OpenFreeMap](https://openfreemap.org/)

Вступительный градиент использует локальную копию бесплатного визуального материала Soffit 002. [Слой GetLayers](https://www.getlayers.ai/layer/soffit-002)

```powershell
pnpm typecheck
pnpm test
pnpm build
```
