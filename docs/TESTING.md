# Проверка JTCSV

Проверки разделены по контрактам: исходники, собранные entrypoints, установленные
npm-архивы, настоящие браузеры и нагрузка. Unit-прогон не заменяет проверку
содержимого npm-пакета.

## Подготовка

Для полного набора используйте Node 24/npm 11. Минимальный runtime библиотеки —
Node 18.17.0; CI отдельно проверяет поддерживаемые Node-версии и macOS.

Основная матрица CI: Node 22, 24 и 26. Node 18.17 и 20 сохранены как проверки
обратной совместимости; минимальная версия `engines.node` не изменена.

```bash
npm ci
node node_modules/playwright/cli.js install chromium firefox webkit
npm run build
```

Linux также требует системных зависимостей браузеров (`install --with-deps`).
Не запускайте сборку одновременно с проверками неизменяемых артефактов.

## Команды

| Команда | Что проверяет |
|---|---|
| `npm run test:unit` | Обычные Jest-контракты без отдельных benchmark/load/security-fuzz/soak/memory suites |
| `npm run test:ci` | CI-набор с security fuzzing, без отдельных benchmark/load/soak/memory suites |
| `npm test -- csv-import-stream.test.ts` | Один выбранный файл |
| `npm run test:packages` | Strict исходники adapters, Excel engine, codemod, Excel, React и Vue |
| `npm run test:types:built` | Публичные declarations из текущей сборки |
| `npm run tsc:check` | Проверка компиляции исходников |
| `npm run tsc:check-strict:count` | Strict ratchet; текущий baseline — 0 ошибок |
| `npm run lint` | Обязательный scope основных entrypoints |
| `npm run audit:regex` | Закреплённый AST inventory и safety-контракты regex |
| `npm run verify:browser` / `npm run verify:esm` | Собранные browser/ESM entrypoints |
| `npm run verify:packages -- --audit` | Шесть tarball вне monorepo, CJS/ESM/types/CLI/workers/integrations и production audit |
| `node scripts/verify-registry-packages.js` | Шесть опубликованных пакетов из публичного npm: закреплённые версии/integrity, подписи registry, lockfile без links/file dependencies, runtime/types и production audit |
| `node scripts/verify-registry-packages.js --frameworks=react19-vue35` | Та же проверка опубликованных пакетов с React 19 и минимальным patched Vue |
| `npm run verify:p1` | Fingerprints, bounded load/cancel, Chromium/Firefox/WebKit и alternate framework consumer audit |
| `npm run examples:smoke` | 21 исполняемый пример, включая четыре embeds документации |
| `npm run size` | Действующие gzip budgets без их автоматического увеличения |

`npm test` запускает весь Jest-набор, включая отдельные нагрузочные и времязависимые
проверки. `test:browser` использует jsdom и не заменяет `verify:browser:real`.

## Покрытие

```bash
npm run test:coverage:entry
```

Команда применяет strict coverage gate к семи основным entry modules. Фактические
пороги определяет `jest.config.js`; отчёты находятся в `coverage`. Другой scope
(`test:coverage`, `test:coverage:strict`) даёт другую выборку и требования.
Нельзя выдавать покрытие entrypoints за покрытие всего monorepo или менять порог,
чтобы скрыть регрессию. Последние результаты и ограничения сохраняются в
[аудите](../audit.md).

## Проверки выпуска

```bash
npm run prepublishOnly
npm run verify:p1
npm run examples:smoke
npm run docs
npm run site:build
```

`prepublishOnly` проверяет уже собранные файлы и не публикует пакет.
`verify:packages -- --release-dir=artifacts/npm-release-6.0.0-20261207 --audit` проверяет
точные staged-архивы с plan/integrity/file manifests до и после consumer-тестов.
Сетевые ошибки audit не считаются успешной offline-проверкой. Production audit
потребителя и `npm audit` всего workspace имеют разный scope.

Новые регрессии должны проверять наблюдаемое поведение: сохранение значений,
координаты ошибок, границы chunks, abort/cleanup, bounded retention, API и types.
Performance-тестам нужны одинаковые данные, проверка полного результата и
сохранённые условия запуска; см. [BENCHMARKS.md](BENCHMARKS.md).
Отдельные upstream crossload/ZIP64 stress тесты engine включаются явно.

Рабочие CI-конфигурации находятся в [`.github/workflows`](../.github/workflows),
порядок выпуска — в [RELEASING.md](../RELEASING.md). Проверки не доказывают
отсутствие неизвестных дефектов или поддержку всех устройств и версий браузеров.
