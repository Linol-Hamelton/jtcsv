# Сборка JTCSV 6.0

Исходники готовят core 6.0.0 и пять companion-пакетов. Подготовка архива и
публикация в npm — отдельные операции. Порядок выпуска и совместимость описаны
в [RELEASING.md](../RELEASING.md).

## Окружение

Runtime библиотеки требует Node >=18.17.0. Для разработки и полного release
pipeline используйте Node 24/npm 11, как в release workflow. Устанавливайте
зависимости из lockfile, не заменяя сборочные инструменты вручную:

```bash
npm ci
node node_modules/playwright/cli.js install chromium firefox webkit
```

Linux также требует системных зависимостей браузеров (`install --with-deps`).

## Сборка

```bash
npm run build
npm run verify:build
npm run verify:browser
npm run verify:esm
npm run size
```

`build` синхронизирует версии CLI/browser, компилирует TypeScript, создаёт Rollup
bundles и записывает fingerprint исходников и артефактов. После изменения исходников
или manifests нужна новая сборка; `verify:build` только проверяет её актуальность.
`build:prod` включает production-режим; `build:watch` запускает watch-сборку.

Основные исходники находятся в корне (`index.ts`, `csv-to-json.ts`, `json-to-csv.ts`),
а также в `src/browser`, `src/import`, `src/workers` и `packages`. В `dist` создаются
Node CJS/ESM, browser UMD/ESM/CJS, отдельные import/stream entrypoints, worker assets,
CLI и declarations. Браузерный код не обещает ES5 или поддержку старых браузеров;
проверяемые сценарии и ограничения описаны в [BROWSER.md](BROWSER.md).

## Проверки и примеры

```bash
npm run prepublishOnly
npm run verify:p1
npm run examples:smoke
npm run docs
npm run site:build
```

Сначала завершите сборку, затем запускайте проверки. Во время проверок выпуска
не изменяйте исходники и общий `dist`. `prepublishOnly` проверяет уже собранные
файлы и все шесть установленных tarball. `verify:p1` дополнительно запускает
реальные браузеры, нагрузку и вторую framework-конфигурацию. Ошибка сети при
production audit считается ошибкой gate. Подробности — в [TESTING.md](TESTING.md).

Для локального сайта используйте `npm run site:dev`, для demo — `npm run demo:web`.
`npm run demo` запускает Node-пример, а не HTTP-сервер.

## Подготовка к npm

```bash
npm run release:prepare -- --output=artifacts/npm-release-review
npm run verify:packages -- --release-dir=artifacts/npm-release-review --audit
```

Родительская директория `artifacts` должна существовать, а выбранная output
директория — отсутствовать. Команды создают новый набор из шести архивов и
проверяют именно его; они не публикуют пакет. Не запускайте `npm version patch`
поверх уже подготовленного major и не переупаковывайте проверенный набор перед
публикацией. Набор после обновления документации — `artifacts/npm-release-6.0.0-20261207`, порядок
пакетов и SHA находятся в его `release-plan.json`.

## Использование сборки

```javascript
// Node
const { csvToJson } = require('jtcsv');

// Browser bundler: File/Blob helpers
// import { parseCsvFile } from 'jtcsv/browser';

// Universal bounded inspection
// import { inspectCsvStream } from 'jtcsv/import/stream';
```

Для CDN используйте точную опубликованную версию и настоящий путь
`https://cdn.jsdelivr.net/npm/jtcsv@VERSION/dist/jtcsv.umd.js` либо
`https://cdn.jsdelivr.net/npm/jtcsv@VERSION/dist/jtcsv.mjs`. Подготовленная 6.0.0
станет доступна там после отдельной npm-публикации. Browser workers требуют
доступного worker asset и разрешающей его CSP; см. [BROWSER_WORKERS.md](BROWSER_WORKERS.md).

При ошибке сначала проверьте Node, lockfile, вывод сборки и fingerprint.
Не очищайте npm cache принудительно и не отключайте audit/peer-проверки,
чтобы скрыть причину. Развёртывание сайта описано в [DEPLOY_SITE.md](DEPLOY_SITE.md).
