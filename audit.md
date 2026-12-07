Дальше стоит развивать jtcsv не как «ещё один быстрый CSV-парсер», а как **надёжный инструмент импорта и экспорта данных для приложений: без потери значений, с понятными ошибками, предсказуемой памятью и простой интеграцией**.

Технологическое совершенство само по себе не гарантирует скачивания. Оно должно решать конкретную задачу лучше альтернатив. Сейчас наиболее сильное подтверждение спроса относится к **браузерному экспорту и проверке CSV перед импортом**: найденный внешний пользователь уже использует экспорт jtcsv, но выбрал Papa Parse для импорта из-за недостаточной диагностики.

Ниже приведён рекомендуемый порядок работ. Это план следующих итераций, а не утверждение, что перечисленные возможности уже реализованы.

**Node 26: Подтверждённая Совместимость (07.12.2026, Москва)**

CI расширен до `[18.17.0, 20, 22, 24, 26]`; старые 18/20 сохранены как проверки
обратной совместимости. На Node 22/24/26 успешны полные jobs матрицы в CI run
`47728703255` для commit `9cf655b`. В частности, Node 26.13.1 на Linux прошёл
сборку, исходники/types, companion tests, установку локальных tarball, основной
набор и coverage (92 suites / 2 366 passed / 1 existing todo), lint, browser/ESM
bundles и bounded import/load/abort. Пороги качества и размеров не ослаблялись.

Отдельно на настоящем Node 26.14.0 Windows прошли 91 suites / 2 350 tests / 1 todo
до добавления новых gate-тестов, затем все 18 новых контрактов проверки registry.
Companion: engine 59 passed / 2 opt-in skips, codemod 133, Excel 10, React 110,
Vue 88. Portable runtime проверен по официальному SHA256:
`14c768f33959dd5678c37be4d8c31784f6821dedd3b7fe49831858d6d1345623`.
Системная установка Node и глобальный PATH пользователя не менялись.

Новый `scripts/verify-registry-packages.js` устанавливает все шесть опубликованных
пакетов вне monorepo. Он закрепляет actual published versions/integrities из
`scripts/fixtures/published-packages.json`, проверяет metadata/owner/repository,
подписи registry, lockfile без links/file dependencies, exports/worker assets,
CJS/ESM/CLI/workers/Excel/codemod/React/Vue, strict external NodeNext types и
production audit. Gate выполняется на каждой ветке матрицы; Node 26 дополнительно
проверяет React 19 / minimum patched Vue. На Node 26 Windows оба профиля проходят
с audit 0; соответствующие Linux jobs также успешны. Версии fixture закреплены
независимо от будущих ещё не опубликованных workspace bumps.

После этих проверок в README и документацию сайта добавлено «Проверено на Node
22, 24 и 26». Минимум `engines.node >=18.17.0`, все package versions, lockfile,
runtime-код и опубликованные архивы остались прежними. Изменены только CI,
проверочные инструменты/fixtures/тесты и документация; новая npm-публикация
не требуется и не выполнялась. Точный immutable release по-прежнему описан ниже;
обновлённый README в Git не подменяет bytes уже опубликованного tarball.

Локальные доказательства: `artifacts/node26-ci.log`,
`artifacts/node26-companions.log`, `artifacts/node26-registry-default.log`,
`artifacts/node26-registry-alternate.log`, `artifacts/node26-import-load.log`.

**Финальный Результат Публикации (07.12.2026, Москва)**

Публикация всех шести пакетов завершена и независимо перепроверена. Этот раздел
заменяет промежуточные статусы «ожидается», «не опубликовано» и прежние пути ниже;
последующие записи сохраняют историю подготовки и первой принятой загрузки.

| Пакет | Опубликованная версия и latest |
|---|---|
| jtcsv | 6.0.0 |
| jtcsv-codemod | 0.3.0 |
| jtcsv-exceljs | 4.4.0 |
| jtcsv-excel | 4.0.0 |
| jtcsv-react | 2.0.0 |
| jtcsv-vue | 2.0.0 |

Все exact metadata и tarball доступны. Каждый скачанный архив побайтово совпал
с проверенным набором `artifacts/npm-release-6.0.0-publish-20261207`: SHA512/SHA1,
SHA256, пути, содержимое и executable modes проверены; две ECDSA-подписи registry
на каждый пакет проверены криптографически. `latest` у каждого пакета соответствует
таблице. Полный cohort подтверждён в 01:00:55 UTC (04:00 Москва); независимая
повторная сверка всех шести архивов выполнена в 01:04:57–01:04:59 UTC.

После публикации выполнены две чистые установки точных версий из публичного npm,
без file dependencies и workspace links: React18.3.1 и React19.3.1, Vue3.5.42.
В обоих случаях проходят реальные CJS/ESM calls, workers, CLI, Excel, codemod,
React/Vue integrations и external strict NodeNext types. Production audit в обоих
consumer: 0 info/low/moderate/high/critical. `release:registry` теперь проходит:
пререквизиты core6 и engine4.4 действительно опубликованы, а не только локальны.

Provenance metadata отсутствует у всех шести релизов. Registry signatures не
объявляются build provenance, локальные QA-записи не являются attestation.
Временные 404 metadata и отдельно tarball были стадиями обработки npm после
PUT202, а не поводом повторно загрузить принятую версию. Журнал продолжения
подтверждает ровно шесть состояний `verified`; полный набор завершён.

Receipt: `artifacts/npm-publication-20261207.json` (`complete: true`);
plan SHA256: `75b80a74163466d17b82860161f16ca2ae53e8b4610a8eafb84019b9a43255b7`.
Логи: `artifacts/published-exact-archives.log`,
`artifacts/published-registry-consumer-react18.log`,
`artifacts/published-registry-consumer-react19.log`.
Рабочие release/security/status документы обновлены по фактическому результату;
код, версии и опубликованные архивы после выпуска не меняются.

**Актуальная Повторная Проверка (07.12.2026, Москва)**

**Публикация: core опубликован и проверен; остальные пять пакетов ожидают выпуска.** По прямому
поручению пользователя начат выпуск шести подготовленных версий. После обновления
токена `npm whoami` подтверждает `fomenkoruslan`. Пользователь выполнил публикацию
`jtcsv@6.0.0`: npm debug log `2026-12-07T00_29_51_209Z-debug-0.log` записал
PUT 202 и exit 0; терминал сообщил об обработке пакета. Это подтверждает приём
загрузки; публичная доступность подтверждена отдельно в 00:34:33 UTC (03:34 Москва).
Сначала exact metadata, packument и `latest` возвращали 404 / без 6.0.0 / 5.0.0,
затем обновились до 6.0.0. Две ECDSA-подписи registry проверены криптографически;
remote tarball побайтово совпал с подготовленным архивом, все 107 файлов и modes
также совпадают. Настоящий `npm run verify:release` прошёл. Provenance metadata
отсутствует; registry signatures не объявляются build provenance.
Повторная загрузка core не выполняется; остальные пять пакетов исходный цикл не отправил.

Перед загрузкой удалены устаревающие фразы «ещё не опубликовано» из README core,
engine и Vue, без изменения кода или версий. Новый набор:
`artifacts/npm-release-6.0.0-publish-20261207`, plan SHA256
`75b80a74163466d17b82860161f16ca2ae53e8b4610a8eafb84019b9a43255b7`.
Точные архивы повторно прошли оба installed-framework consumer gates с audit 0.
Ранее подготовленные наборы сохранены и не подменены новым.

В локальном post-publish helper исправлена ошибка немедленной проверки после
принятой загрузки: metadata/tarball 404 и отставший `latest` ожидаются до 15 минут.
401, ошибки целостности и подписей остаются фатальными; истечение срока также
ошибка, не успешный результат. Проверки retry/fatal/deadline выполнены отдельно.
`artifacts/continue-npm-publication.ps1` сохраняет журнал принятых загрузок,
не повторяет их при возобновлении и не отправляет следующий пакет до проверки
предыдущего. Полный выпуск шести пакетов пока не объявляется завершённым.

Этот раздел заменяет текущий статус и пути подготовки ниже; последующие записи
сохраняют историю. Подтверждённых незакрытых дефектов P0/P1/P2 в описанной
инженерной области не найдено. Это результат конкретных проверок, а не обещание
отсутствия неизвестных ошибок или завершения всех будущих продуктовых идей.

- Настоящие `prepublishOnly` и `verify:p1` прошли целиком на Node 24.20.0.
  Unit: 90 suites / 2 287 passed / 1 existing todo; CI и покрытие: 91 suites /
  2 350 passed / 1 existing todo, 80,00% строк семи основных entry modules.
  Companion tests: engine 59 passed / 2 opt-in skips, codemod 133, Excel 10,
  React 110, Vue 88. Strict source, types, lint, regex и budgets проходят.
- Реальные Chromium/Firefox/WebKit: 42 cases / 666 assertions; ограниченная
  нагрузка, удержание больших полей, отмена/очистка и обе framework-конфигурации
  проходят. В каждом изолированном production consumer audit 0; сетевые
  проверки не обходились.
- Исправлены небольшие недоработки документации: Node/npm floors, несуществующие
  команды CONTRIBUTING, устаревшие build/test/CI инструкции, неверный CDN path,
  ложный статус «Pages/domain ещё не настроены», недействительная ссылка TypeDoc.
  Уточнено, что `npm install jtcsv` получает опубликованную 5.0.0, а новые API 6.0
  до выпуска нужно проверять из локального tarball. Все 21 examples и VitePress
  с проверкой ссылок проходят. TypeDoc генерируется: 0 ошибок и 13 существующих
  предупреждений об именованных типах/overload @param. Они не скрыты и не являются
  доказательством runtime/typecheck ошибки.
- Docs workflow теперь зеркалирует раздельно legacy `dev/bench` и revision 2
  `dev/bench-v2`; реальный shell loop проверен на двух отдельных fixtures.
  На момент проверки optional `gh-pages` отсутствует (GitHub 404),
  поэтому наличие опубликованного интерактивного chart не заявляется.
- Новый неизменяемый набор: `artifacts/npm-release-6.0.0-20261207`, шесть архивов
  прежних версий core 6 / codemod 0.3 / engine 4.4 / Excel 4 / React 2 / Vue 2
  с обновлённым README. Точные архивы установлены и проверены с React 18 и
  React 19 / patched Vue, audit 0.
  Предыдущий набор сохранён. SHA256 нового `release-plan.json`:
  `5635aa482a4831a3438da2e102b75be411e34a88f892e1c9cb7512d94eddcbf9`.
  Fingerprints исходников и сборки неизменны; plan честно записывает dirty tree
  с base commit `e11aad6`, который сам по себе не идентифицирует изменённый README.
  Финальный README побайтово совпадает с файлом в подготовленном архиве.
- Все шесть точных версий по-прежнему возвращают registry 404; `latest` core 5.0.0.
  `release:registry` ожидаемо блокирует одновременную первую публикацию до
  доступности core 6 и engine 4.4. npm publish/tag/unpublish/version не выполнялись.
  Ownership/auth/2FA/trusted publisher остаются внешними условиями публикации.

- Сайт обновлён из commit `65d782c`; Pages run `47717803808` успешен.
  Live HTTPS-проверка семи адресов (главная, GETTING_STARTED, DEPLOY_SITE, README,
  API index, CSV API, OG PNG) подтвердила 200 и актуальные маркеры содержимого.
  Старое утверждение о ненастроенном домене отсутствует. Release run `47717803782`,
  Coverage `47717803844` и Security Scanning `47717803803` также успешны.
- CI run `47717803952` для `65d782c` успешен во всех jobs: Node 18.17/20/22/24,
  macOS, реальные браузеры, examples smoke и coverage badge. Финальный отдельный
  commit меняет только эту запись аудита; исходники, сайт и tarball не меняются.

Локальные логи: `artifacts/recheck-*.log`; новая QA-запись
`artifacts/npm-release-6.0.0-20261207-checks.json` привязана к planhash и не является
подписанным provenance attestation. Live evidence: `artifacts/recheck-live-site.json`.
Новых значимых дефектов для согласования нет.

**Актуальная Готовность К Публикации (06.12.2026)**
Публичные версии подготовлены локально: `jtcsv6.0.0`, codemod0.3.0,
engine4.4.0, Excel4.0.0, React/Vue2.0.0. Шесть проверенных архивов находятся
в `artifacts/npm-release`; `release-plan.json` содержит порядок, хеши всех файлов,
SHA512/SHA256/SHA1, buildfingerprints и честную запись dirtyworktree. Это
подготовка, НЕ публикация. Последующие разделы сохраняют историю старых5.xверсий.
Версии/changelog/внутренниеpeerdependencies/lockfile и CLI/browserconstants
согласованы; новый major выбран из-за реальных несовместимых изменений.

**Статус P0 На 06.12.2026**
Подтверждённые дефекты двух исходных P0 исправлены локально; публикация не выполнялась.
Пользователь выбрал совместимый security-backport ExcelJS. Он добавлен как
отдельный локальный пакет `jtcsv-exceljs@4.4.0`; adapter получает его
прямой exact dependency вместо vulnerable official ExcelJS peer. Полный audit
шести установленных tarball проходит с0 vulnerabilities. Независимо найденные
reader cleanup/error/order и ZIP cancellation regressions исправлены и проверены.
Абсолютное отсутствие всех возможных ошибок не обещается: статус означает
закрытие подтверждённых дефектов и прохождение описанных ниже quality gates.

| Задача P0 | Результат |
|---|---|
| Node schema batch / iterator / stream | Общая проверка после normalization/rename, до пользовательских transforms; регрессии required/null/false/0/recovery |
| Async `chunkSize` / `onProgress` | Работают на поддержанных worker-путях; остальные режимы явно отклоняются; callbacks await, прогресс монотонный |
| Encoding helper | Реальный parsing UTF-8/UTF-16LE/UTF-16BE, BOM и explicit fallback; проверка некорректной конфигурации |
| Runtime и types | Исправлены возвраты save/path/TSV/NDJSON, binding root TSV save, Excel declaration для настоящего npm-имени |
| Browser workers | Handshake, startup/task deadlines, отказ очереди при аварии, terminate/finally cleanup, bounded FIFO/TTL cache |
| CLI file outputs | Временный sibling-файл + commit rename; ошибки не обнуляют существующий результат; batch atomicity per file |
| Различия runtime | Таблица `Runtime Option Contracts` в README; известные неподдержанные режимы больше не молчаливые no-op |
| Установленные пакеты | `verify:packages`: шесть local tarball вне monorepo, integrity/no links, CJS/ESM/types/CLI/workers/React/Vue/Excel/codemod/backport |
| Excel backport | 175 upstream source files с pinned integrity/commit/license, пять явных patches+ZIP adapter, без старого dist, без Archiver/UUID/elliptic closure |
| Обязательность gate | CI, prepublishOnly и release scripts; audited gate не ослаблен и не пропускает сетевые ошибки |
| Параллельная публикация | Publish hooks не очищают и не пересобирают общий dist; verify:build сверяет хеши входов/артефактов, installed gate повторяет проверку после consumer tests |
| Изоляция проверок | Пять отдельных процессов fingerprint verification; временные файлы CLI/JSON/TSV/streams уникальны для каждого запуска |
| Schema execution safety | Caller patterns компилируются и выполняются с лимитом25ms/4096codeunits; timeout/oversize — fatal ConfigurationError с path/reason; VM не объявляется sandbox |
| Schema fail-closed | null/array/scalar не валидные записи; неожиданные getter/formatter ошибки не превращаются в успешные строки; async1000/1001 одинаковы |
| Regex gate | AST inventory18files/54literals/5dynamic, pin file/pattern/flags/count и executable guards; drift/new/unsafe/stale — ошибка, zero suppressions |
| Version/prepare lifecycle | build синхронизирует CLI/browser constants; publish только сверяет; npm9 prepare уважает ignore-scripts и не импортирует Husky при упаковке |

Повторная проверка P0 05.12.2026, Windows:
Node24.20.0 И Node18.17.0:73 suites,1 835 tests passed и1 todo на полном CI;
existing companion49passed плюс backport59passed/2opt-in skips в штатном прогоне;
дополнительно engine61/61 с officialbaseline crossload и65535ZIP64stress наNode18.
Type/strict/lint gates
проходят. Browser/ESM artifacts и 15 examples smoke проходят. Entry coverage
79,97% строк; это не гарантия всех runtime-сценариев. Параллельно запущены
coverage и настоящий prepublishOnly: unit/companion/types проходят, публикация
проходит audit0 и весь prepublishOnly до конца. Хеши dist после тестов и повторной
генерации types совпадают. Ничего не опубликовано: выполнялся только hook проверки.
Сайт документации собирается VitePress с включённой проверкой dead links.
Локально выполнены реальные Node18.17/20.19/22.14/24.20 (официальные runtime,
SHA256 проверены). Node20/22:148 focused security/worker tests и ESM smoke.
Node18/npm9: установка всех шести tarball и CJS/ESM/worker/CLI/integration/types,
packed-source provenance и production audit0 проходят с registrymetadata.
Неполный offlinecache не обошли --force/legacy-peer-deps. Системный DNS временно
не разрешал registry.npmjs.org; для повторной сетевой проверки использован
краткоживущий per-process lookup с публично подтверждённым registry адресом.
Hostname/TLS/registryURL/advisoryendpoint и fail-closed policy сохранены;
OS и npmconfig не менялись. Offline artifactgate наNode24 проходит отдельно.
Size budgets не повышены.

**История устранённого dependency-блокера:** полный installed consumer audit до
обновления codemod сообщил 11 moderate (0 high/critical), включая
[glob GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)
и [uuid GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq).
Codemod обновлён с jscodeshift0.15.2 до17.4.0: исходные21 transform tests,
реальный CLI и ESM проверены именно с новым движком в изолированном окружении.
Audit после обновления codemod оставлял8moderate (0high/critical) через ExcelJS.
Последняя upstream ExcelJS4.4.0 не исправила цепочки. Выбранный security-backport
заменил Archiver на pinned yazl3.3.1 и UUID8 на Node crypto.randomUUID; tmp0.2.7
устраняет обнаруженные advisory во временных файлах. Текущий strict consumer
audit0 проверен не в workspace, а на всех шести настоящих установленных tarball.
Последняя доступная ExcelJS 4.4.0 по-прежнему требует уязвимые ветки uuid8
и archiver/glob. Root `overrides` библиотеки не исправляют зависимости её
потребителя; небезопасное принудительное обновление транзитивных major не
используется. Теперь поставляется собственный проверенный backport вместо
upstreampeer. Длительные soak/load и реальные браузеры относятся к P1.
Ранее warning-only regex drift устранён; новый AST gate fail-closed проверяет
18 public parser/serializer/schema/worker/import файлов и embedded constant VM Script.
CLI/plugins/dependencies/generated bundles не входят в этот конкретный inventory;
это не заявление об отсутствии всех мыслимых ReDoS. Два воспроизведённых
квадратичных шаблона quote trimming/email заменены линейным кодом.

**Excel P0: Проверенные Варианты**
Публичные forks проверены по metadata, исходникам, полному closure и raw API.
Совместимого готового решения, которое можно ответственно принять автоматически,
не найдено. DevExpress4.4.11 сохраняет streaming, но6moderate;6.0 требуетNode22.21
и удаляет streaming. Hardened5.1.1 сохраняет4moderate и требует ESM Archiver
через CJS; community требуетNode22.12. MUI5.0.1 и next4.5 дают audit0, но
содержат elliptic6.6.1 в bundle вне npm graph; MUI удаляет streaming, у next
не подтверждён registry gitHead в заявленном repo. Наличие elliptic advisory
не означает доказанную эксплуатацию через Excel hashing, но audit0 само по
себе не доказательство чистой поставки. Ухудшение API/runtime без миграции
и подмена официального peer одним devDependency не принимаются.

Пользователь выбрал совместимый backport. Вместо стороннего непроверенного fork
импортирован официальный tarball4.4.0 с проверкой SHA512, commit и MIT license.
`verify:excel-backport` pin'ит inventory,175sourcefiles,5явных изменений и adapter;
installed gate сверяет источник также внутри packed engine и запрещает старые
dependency nodes. Старый browser dist не переносится. Node workbook/CSV/streaming
API, ZIP64 (включая65535entries), styles/sharedstrings/comments/images, protection,
ошибки output/media и backpressure проверены. XLSX из backport и official4.4.0
взаимно загружаются на Node18/24 в изолированном baseline без officialpeer в
production closure. При отмене ZIP освобождаются и native compressor handles.
Внешний independent `require('exceljs')` не имеет identity с новым raw engine;
для него предназначен `JtcsvExcel.ExcelJS`. Поддержаны zlib.level и common ZIP
options; прочие native-zlib controls явно отвергаются и не обещаются types.
Первая публикация нового engine/adapter, ownership и порядок dependency release
требуют отдельного поручения; сама локальная реализация не выдаётся за release.

**P1: Первый Завершённый Этап**
После успешного полного P0 prepublish начата и реализована отдельная additive
функция `inspectCsv` из universal entry `jtcsv/import` и Node root. Она проверяет
CSV до импорта: raw decoded cells, duplicate/empty headers, required effective
columns после renameMap, ширину строк, физические line/column и стабильные коды.
Ошибки синтаксиса не пытается «исправить» догадками. Storage preview/error bounded,
лимиты fields/records/rows явные; числовые identifiers по умолчанию остаются
строками и opt-in coercion не теряет leading zeros/unsafe integers.

Это НЕ File streaming и НЕ полный wizard/schema-engine. report.data содержит
только valid rows внутри preview, а не весь импорт. meta.complete/error/preview
flags позволяют отличить полный просмотр от остановки по лимитам.
Новый module не добавлен в основной browser bundle: отдельный universal artifact
около3,9KB gzip, browser main бюджет не увеличен. Встроен в actual installed CJS/
ESM/VM(noNode/noDOM)/external types consumer gates и шестнадцатый example smoke.
Независимая sourceпроверка:10000generated validcases и78125shortgrammar cases
с csv-parse без найденных несовпадений; это тестовые выборки, не proof всехCSV.

Итог P1:75suites/1886passed/1existingtodo, entrylines79,98%; focused report49,
Node18report/distribution/regex92tests, strict0+scopedlint,8browserassets,
19ESMbundles, sixinstalledtarballs+audit0 наNode18/npm9 иNode24. Настоящий
prepublishOnly снова прошёл весь audited pipeline. Большие File streams,
AbortSignal/progress, UI adapters и длительные browser load/soak остаются P1.

**P1: Инкрементальная Проверка CSV (06.12.2026)**
Добавлен `inspectCsvStream` из `jtcsv/import/stream` и Node root. File/Blob
читается через ограниченные slices без whole-file text()/arrayBuffer(); Web
ReadableStream и AsyncIterable (включая Node Readable/Buffer) обрабатываются
по одному chunk. UTF-8 декодируется инкрементально с fatal invalid/tail policy;
BOM/emoji/escaped quotes/CRLF/multiline сохраняются на всех границах чанков.
Синхронный и async API используют один incremental scanner и дают одинаковые
отчёты; raw preview/error/field/record budgets ограничивают retained data.

Память прежнего trim:false исправлена: per-character string chains заменены
плоскими4096-token blocks. Childпроцесс с heap128MiB сохраняет одновременно
sync+incremental reports по20полей256KiB и1MiB; retainedheap<80MiB. Это
регрессия против конкретного OOM, не обещание absoluteRSS ceiling: память
producerchunk/preview/headers/currentrecord и настройки лимитов по-прежнему важны.

`AbortSignal`, awaited progress и backpressure не вызывают скрытый preload.
Webreader cancel/releaseLock, iterable.return и NodeReadable.destroy закрывают
источники при лимитах/ошибках/отмене. Generic external I/O нельзя принудительно
прервать, поэтому при abort cleanup requested/observed без вечного await.
Финальный done отправляется после успешной очистки. Immediate Node abort
наблюдает destroy errors до первого iterator.next и не завершает процесс.
При timer-driven отмене immediately-ready producer уступает eventloop периодически.

Итог финальных проверок: Node24.20 И Node18.17 —78suites/1989passed/1existingtodo;
coverage основных7entrymodules79,99%lines (не покрытие всего monorepo).
154focused import/stream/distribution/memory/cleanup tests наNode18;35stream
tests также проходят jsdom. Все17example и сайтдокументации собираются;
strict0/types/scopedlint, regex18files,10browserartifacts и20ESMbundles проходят.
Шесть реальных tarball с новым publicentry проходят CJS/ESM/VM(noNode/noDOM),
NodeNext types и strictaudit0 наNode24 И Node18/npm9. Настоящий полный
prepublishOnly проходит до конца; reviewedExcel/source/build hashes не меняются.

Новых сторонних runtime dependencies в core нет. Stream universal entry6,9KB
gzip, syncreport4,6KB, existing browser20KB без изменений, бюджеты не повышены.
Результат по-прежнему boundedpreview, НЕ full dataimport и НЕ новые UI adapters.
Не менялись старые buffered browser helpers. RemainingP1: настоящие браузерные
load/soak/UX-прогоны, оптимизация по realisticfixtures и React/Vue integrations.
Версии не повышались, gitcommit и публикация не выполнялись.

**P1: Framework Flow И Настоящие Браузеры (06.12.2026)**
Добавлен `useCsvImport` в React и Vue: inspect/cancel/reset, bounded report/
preview, progress/error/status/isInspecting, external AbortSignal, awaited
callbacks и явная политика latest-operation-wins. InvalidCSV — complete с
valid:false; отмена — null без onError; source/callback failures — error,
а rejecting onError отклоняет promise. Снимок options/callbacks берётся на
каждый inspect; изменения refs/props влияют на следующий вызов. При unmount/
scope disposal текущая работа отменяется, stale updates/callbacks не публикуются.

Реальные browserflows обнаружили/проверили cleanup; независимый review нашёл
две reentrancyгонки. React abortcleanup синхронно запускал C, а outer B потом
перезаписывал active: теперь requestgeneration резервируется до старогоabort и
outerвызов уступает более новому. Vue flushsyncwatcher делалreset при очищении
progress, после чего initialization снова ставила inspecting: теперь guardпосле
каждой реактивной записи. Также отменяются pendinghostcallbacks/corepromises,
late rejections наблюдаются, именованный AbortError без abort не скрывает error.
Старый upload сохраняет returnshape, но больше не публикует obsolete results;
Vue directive читает latestbinding и удаляетlisteners; Reactdropzone Enter/Space.

Подтверждённые boundedtests: React110,Vue88 (каждыйAPI проверен по TSsource И
шиппируемому CJS); codemod21,Excel10,backport59/2opt-in skips. Strictsource и
handdeclarationsadapter проходят. Actual sixinstalled CJS/ESM/SSRconsumer также
выполняет новыеhooks, preview/cancel/reset/types; registryaudit0 для React18.3.1
и React19.3.1 отдельно. React19types19.3.3/19.3.0 проверены без skipLibCheck.

При проверке объявленного минимального Vue3.3 обнаружена HIGH SSR advisory
GHSA-g2v6-rqmx-r4w6 через @vue/server-renderer. Peer иdevfloor намеренно
подняты до Vue^3.5.42, lockfileсогласован; уязвимый профиль не объявляется
поддерживаемым ради прежней совместимости. Это breakingpeerrestriction для
следующего выпуска, который пока не выполнялся. Reactpeer18||19 сохранён.

Новый `verify:p1` обязателен в stable/betareleasescripts; CI имеет реальный
browserjob и boundedload. Playwright1.58.2 — pinned devDependency, core runtime
dependencies не появились. Три движка: Chromium145.0.7632.6,Firefox146.0.1,
WebKit26.0;42cases/666assertions,consolewarnings/errors иpageerrors=0. В каждом
проверяются nativeFile/Blob splitUTF8, boundedpreview, malformedbytes, cancel/
cleanup/progress, responsiveUI на5.76MB/60000rows, realWorker readiness/errors/
timeouts/queuecancellation и смонтированные React/Vue latestwins/reset/unmount.
Missingbrowser/asset/emptyframeworkfixture не пропускаются молча.

`verify:import:load` выполняет реальный dist под heap128MiB/expose-gc: default
32MiB/372826records/300aborts, larger128MiB/1491307records/600aborts. Два live
report20x1MiB держат примерно65MiB heap; postwarmup reclaimedheap drift около
0.34–0.50MiB, без роста listeners/timers. Измеряется sampledheap/RSS/CPU/time,
не заявляется RSS128MiB (наблюдаемый RSS больше), фиксированный throughput или
математическое отсутствие утечек. Node18defaultload также прошёл.

Финальный повторный прогон:80suites/2032passed/1existingtodo в CI/coverage,
основные7entrymodules79,99%lines; React110+Vue88. Шесть installedartifacts,
две React-major profiles, minimum patchedVue, externaltypes и productionaudit0
проходят. Настоящие prepublishOnly и verify:p1 завершаются успешно; fingerprints
до/после не меняются. Strict-проверка исходников обоих adapters включена в
test:packages, а не только в разовый локальный запуск. Все17examples и sitebuild
проходят, existingbundlebudgets не повышены.

Текущий technical P1 покрывает согласованные импорт/stream/framework/assurance
сценарии. Пользовательский feedback и UX-валидацию на customerfiles не выдумываем;
они, длительные deployment-specific soak, реальные устройства/мобильныеbrowser
и полный браузерный versionmatrix остаются явными проверками перед обещаниями
широкого рынка. После завершения проверенного технического P1 начат ограниченный
этап P2: воспроизводимый сравнительный baseline, без новых форматов и переписывания
парсера ради неподтверждённого ускорения.

**P2: Проверенный Baseline Производительности (06.12.2026)**
Предыдущая методика сравнивала compact arrays, объекты и разные правила coercion;
её ranking/проценты ускорения отозваны. Revision2 сравнивает пять object-профилей
на трёх deterministic fixtures: plain, quoted-multiline Unicode с embeddedLF/CRLF
и wide-empty16columns. У всех explicitcomma/header, no typing/no trim и одинаковый
timed scan empty-string-to-null. Полные значения каждой строки и SHA256 проверяются
до warmup и после каждого sample вне измерения времени. Отдельный процесс на
parser/fixture/size, GC до sample, timeout120s, boundedstdout, rawsamples и версии
сохраняются. Это parsing+collection+projection, не tokenizer-only benchmark.

Методика выявила реальную потерю данных: глобальная normalization Nodebatch/
iterator превращала CRLF/CR внутри quotedcell вLF. Теперь BOMstrip сохраняется,
а границы строк разбирают quote-aware tokenizers без переписывания содержимого.
Roundtrip, standard/fast/strict/iterator/async и installedconsumer регрессии проходят.
В revisedquotedfixture теперь проверены embeddedLF И CRLF, а не скрыта разница.

Сохранённый прогон 2026-12-06T14:29:24.509Z: Windowsx64, Node24.20.0,
Ryzen95950X,100000rows/fixture,3samples+1warmup. Версии: localjtcsv5.0.0,
Papa5.5.3,csv-parse6.2.1,fast-csv5.0.5. Медианы,ms:

| Fixture | JTCSV standard | JTCSV fastPath | Papa Parse | csv-parse | fast-csv |
|---|---:|---:|---:|---:|---:|
| plain | 183.10 | 53.54 | 87.04 | 280.59 | 442.58 |
| quoted-multiline | 244.31 | 252.63 | 134.10 | 251.40 | 541.22 |
| wide-empty | 426.78 | 118.10 | 225.92 | 429.47 | 849.21 |

Все15cases вернули одинаковые expectedresults. Whole-process peakRSS составляет
примерно284–406MiB и включает runtime, fixture, expectedobjects, warmup/validation
и retainedoutput; это НЕ parser-only allocation или streamingmemory ceiling.
FastPath полезен на plain/wide, но quotedfixture содержит escapedquotes и проходит
безопасный fallback: там нельзя обещать ускорение. Papa быстрее на данном
quotedworkload. Вывод ограничен этой машиной/версией/fixtures, не пользовательским
спросом и не универсальным ranking. Следующая оптимизация требует профилирования
quotedpath и сохранения output/diagnostic contracts, а не переключения default
в обход strict/schema/limits.

Артефакты: `benchmarks/comparison.json` (детали, hashes/buildfingerprints) и
`benchmarks/results.json` (chartformat). Они сверены с текущими distsource/output
хешами; workflow сохраняет revision2 в отдельной истории `dev/bench-v2`, не смешивая
со старыми цифрами. Performance/Comparison docs больше не публикуют выдуманные
звёзды/скачивания/coverage/скорость и unmatched gzip/minified claims.

Финальные проверки после CRLFfix:81suites/2069passed/1existingtodo,
coverage7coreentrylines80.03%; React110/Vue88 и strictpackage source checks,
17examples/site, реальные3browser42cases/666assertions, boundedload, types,
sixinstalledartifacts и audit0 проходят. Настоящие prepublishOnly И verify:p1
прошли полностью. Node18.17:70focusedbenchmark/CRLFtests и installed React19/
patchedVue consumer с audit0; mainbenchmark также умеет запускаться наNode18.
Это завершение baseline-этапа P2, а не всего будущего performancebacklog.
Версии не повышались, коммиты и npm/GitHubпубликация не выполнялись.

После возобновления в15:24Z повторно подтверждены: saved15cases и chartentries
соответствуют текущим source/artifact/dist hashes;88focused contract/CRLF/publish
tests проходят; types/strict0/corelint/strictadapters/regex/provenance проходят.
Настоящие prepublishOnly и verify:p1 повторно завершились успешно, включая
оба installedframeworkprofiles с productionaudit0. Сайт пересобран без deadlinks.
Сам baseline не перезаписывался повторной нагрузкой: сохранены исходное время,
rawsamples и условия измерения. Этот шаг завершает сверку, а не новый benchmark.

**P2: Оптимизация Quoted/Multiline (06.12.2026)**
CPUprofile подтвердил затраты standard-parser на посимвольную сборку records и
fields, затем повторное чтение этих строк tokenizer'ом. splitCsvRecords теперь
хранит record offsets и срезы; tokenizer копирует runs между синтаксическими
символами. Порядок обработки delimiter/quote/backslash и permissive legacy
поведение сохранены историческим oracle:42tests/4000seededrecords, Unicode,
нестандартные delimiters, EOF и error metadata. Ещё400batch/iteratorcases
проверяют records/physical lines на смешанных CR/LF/CRLF.

Независимый review отверг первоначальный slice-only вариант: сохранённое короткое
поле удерживало backing всего CSV. Принятая версия отделяет возвращаемые строки
field-sized flatteningcopy. Четыре дочерних GCtests удерживают только20charfield,
а unrelated2MiB payload освобождается (same/laterrecord,trimtrue/false). Точный
reviewrecheck наNode24:4.7/1.6KiB retaineddelta вместоMiB;Node18:304/368bytes.
Это измерение с GCnoise и V8implementationdetail, не языковая memoryguarantee.
Новые runtime-regressions должны сопровождать дальнейшие engineupdates.

Recordoracle также выявил прежний iteratorbug (в oldsnapshot воспроизводится):
escapedquotes/multiline шли в heuristic generator даже приuseFastPath:false,
иногда давали ложный unclosedquote или портили fields. Iterator теперь уважает
отключённый fastPath, legacydialect/normalizeQuotes и escapedquotes направляет
в общий quote-aware parser. Installedconsumer проверяет реальный iteratorentry.

`scripts/bench-parser-change.js` делает воспроизводимое paired comparison
с preserved baseline artifacts до изменений и новымbuild; оба stamp/hash
сверяются, baseline source отсутствует и не объявляется independentlyverified.
12isolatedchildren/6pairs,100000rows/fixture,5samples+warmup, fixedbaseline-first
порядок. Все полные значения и SHA256 совпадают, GC/validation вне timing.
Итоговый прогон2026-12-06T16:01:12.825Z, Node24.20/Windows/Ryzen5950X:

| Fixture / profile | До,ms | После,ms | Сокращение времени | PeakRSS до→после,MiB |
|---|---:|---:|---:|---:|
| plain / standard | 207.07 | 119.66 | 42.21% | 332.79→291.83 |
| plain / fastPath | 79.96 | 55.22 | 30.94% | 303.69→304.96 |
| quoted-multiline / standard | 255.36 | 164.35 | 35.64% | 312.91→302.44 |
| quoted-multiline / fastPath-requested | 257.70 | 177.54 | 31.11% | 319.41→302.46 |
| wide-empty / standard | 383.34 | 253.63 | 33.84% | 357.87→359.06 |
| wide-empty / fastPath | 125.25 | 124.95 | 0.24% | 363.89→363.05 |

Quotedfixture содержитescapedquotes и намеренно идёт в безопасный fallback даже
при requestedfastPath. Fastplain hotpath почти не менялся, его varyingmedians
между прогонами показывают warmup/GC/machinenoise; это не подтверждение speedup
всехрежимов. Fixedorder тоже может сохранятьdrift. RSSwholeprocess включает
fixtures/expected/runtime/validation; общего снижения памяти не обещаем (wide
пик немного вырос). Новый competitive3samplebaseline также сохранён отдельно:
Papa наquotedfixture всё ещёбыстрее; универсального superiorityclaim нет.

`benchmarks/parser-change.json` содержит samples/memory/buildhashes/limitations;
currentdistSHA d0a59d83ff42d175add5b771f115952360cd76ab98c9a0e3d8d120920df0b6be,
baselineSHA c3034121cb0a28794253f4d20b1a58de498eb62568f5ce12fc5713fc11d81ab2.
Скрипт pairedbenchmark покрыт40tests и не запускает performancework в Jest.

Финальные проверки:85suites/2159passed/1existingtodo наNode18.17 И Node24,
entrylines80.00% (семькорневыхentrymodules), React110/Vue88+strictpackages,
17examples/site, реальные3browser42cases/666assertions, memory/load/cancel и
обаinstalledframeworkprofiles проходят audit0. Настоящие prepublishOnly и
verify:p1 прошли полностью. Coremandatory dependencies не добавлены, лимиты
bundle не повышены. Независимый recheck retentionfix новыхfindings не дал.
Дополнительно по50focused oracle/memory/recordtests прошли наactualNode20.19
и22.14. Эти измерения расширяют runtimecoverage; V8storage остаётся
implementationdetail и не заменяет memoryregression на будущихruntimeupdates.
Версии не повышались, gitкоммитов/публикаций не было. Следующие P2 шаги должны
также начинаться с профилирования/realfixtures, не ослаблять проверку данных.

**P2: Точное Подтверждение Релиза И Исполнимая Документация (06.12.2026)**
Новых подтверждённых P1 iterator/schema/limits/trim дефектов при boundedrecheck
не найдено (30targeted parity/contract probes). Закрыты два известные P2долга:
docs/embeds и postpublish artifactidentity. Это не расширение форматов/зависимостей.

Четыре embeds используют public `jtcsv`, `/streams`, `/plugins` и настоящий
Nodeworker fileparser (>1MiB/20000rows,2workers,unique tempfile cleanup),
проверяют output и печатаютok. Они исполняются вместе с17typedrecipes;
итого21example smoke. Docsпоказывает sourceincludes, не обещает работающий
browserworker через Nodeпсевдокод в iframe. Ссылка plugin source исправлена на.ts.

Postpublishverifier теперь получает exactmetadata с ожидаемыми package/owner/
repo, проверяет registryECDSA по publickeys и SHA512/SHA1 actualtarball, затем
сравнивает все local/remote paths+bytehash+size+executablebits. Tar/gzipmetadata
timestamps не требуют byteidenticalarchive; contentchanges ни под каким size
tolerance не скрываются. ТранспортHTTPS толькоpublicnpmregistry, bounds32MiB
compressed/64MiBinflated/10000entries; pathtraversal/duplicates/links/specialfiles/
sparse/ambiguousextensions отвергаются, архив не распаковывается в filesystem.
Remote lifecycle/install не выполняются, scratch изолирован и очищается.

Независимый review воспроизвёл две falsepassграницы: PAX/GNUpathprecedence,
globalPAXpath и nonemptylinkname наregularfile, которое npmпропускает. Сейчас
глобальныеpath/size, stackedlocalextensions и linkname на ВСЕХ acceptedtypes
отклоняются; одиночные PAX/GNU и harmlessglobaltimestamps остаются допустимыми.
97offlineverifier tests покрывают эти случаи, signatures, transportbounds,
integritytamper, mode/byte/pathdifferences и аргументы с пробелами.

Read-only liveпроверка actualpublished5.0.0 подтвердила1registryECDSAsignature,
SHA512/SHA1 и identitymetadata, затем ожидаемо отклонила81local-vs-remote
content/pathdifferences. Это правильный отказ: modifiedtree не опубликован.
`--require-provenance` означает supportedSLSAmetadata presence policy, НЕ
cryptoverifiedattestation; отсутствие Sigstoreverification не маскируется
registry подписью. Прежняя install/auditsignatures текстовая эвристика убрана.

Найден и закрыт latentreleasebug: guardузнавал толькоalpha/beta/rc, пропускал
next/dev/preview кlatest, а betacommand `--tag next` конфликтовал сChangesets
premode. Теперь любой SemVerprerelease требуетactive nextstate+matchingidentifier;
явныеstable/nextcommands сверяются доbuild, `changeset publish` сам читаетtag.
Malformedверсии, leadingzeros, stale/exitstate и mismatchedchannel отвергаются.
Реальноеpublishedmetadata/tagpolicy не менялись. Алиасы5.x не удалены: default
warning больше не говорит «удалён в5.0», будущий removalversion не назначен.

RELEASING/SECURITY переписаны с текущими sixpackage/API/Node/peerboundaries;
устаревшие публичные обещания оprovenance/SBOM, шифрованииPVR, автоматическом
unpublish/republish и неподдержанные3.x/2.x guarantees убраны. Операции version,
publish, deprecate/disttag/delete остаются отдельным consequential operatorрешением.
Никакие securitythresholds не ослаблены и coremandatorydependencies не добавлены.

Проверка этой итерации:88suites/2291passed/1existingtodo наNode24 И Node18.17,
entrylines80.00% (семькорневыхentrymodules), React110/Vue88+strictpackages,
21executableexamples/site, types/strict0/lint/regex/provenance проходят.
97verifiercontracts и prerelease/deprecation/docs наборы вместе145tests прошли
наNode18/24. Настоящие prepublishOnly/verify:p1 прошли целиком:42browsercases/
666assertions, boundedload/abort, обаinstalledframeworkprofiles и audit0sixpackages.
После сети/тестов fingerprints неизменны. Liveexactpublished5.0.0 verifier
ожидаемо завершился отказом на81differentfiles, не «успешной проверкой релиза».
Такая проверка не заменяется зелёным offlinefixture или shapecomparison.

P1/P2 в описанной проверяемой engineeringобласти не имеют известных незакрытых
дефектов по текущему backlog/review; всёбудущее «доидеала» не считается
доказанным. Остаются отдельные operatorrelease/version/ownershipdecisions,
реальный пользовательский feedback/customerfixtures с согласием, broaderdevice
coverage и deployment-specificlongsoak. Новыйengine/code не опубликован,
versions не менялись, коммитов/тегов/npm/GitHubmutations не было.

**Подготовка NPM Релиза (06.12.2026)**
По прямому поручению пользователя версии теперь изменены локально; прежние
строки «версии не повышались» выше — история соответствующих итераций, не
текущий статус. npm-публикация, gitcommit/push/tag на тот момент не выполнялись.


| Пакет | Версия | Архив |
|---|---|---|
| jtcsv | 6.0.0 | jtcsv-6.0.0.tgz |
| jtcsv-codemod | 0.3.0 | jtcsv-codemod-0.3.0.tgz |
| jtcsv-exceljs | 4.4.0 | jtcsv-exceljs-4.4.0.tgz |
| jtcsv-excel | 4.0.0 | jtcsv-excel-4.0.0.tgz |
| jtcsv-react | 2.0.0 | jtcsv-react-2.0.0.tgz |
| jtcsv-vue | 2.0.0 | jtcsv-vue-2.0.0.tgz |

Архивы в `artifacts/npm-release-6.0.0` созданы без scripts/install/networkpublish,

проверены по bytes/paths/modes+metadata+MIT/LICENSE/CHANGELOG/README. У engine
сохранены upstreamMITcopyright/inventory и reviewedbackportmanifest. Набор
записывается атомарно и не перезаписывает существующий output. Это тот же набор,
который `verify:packages --release-dir=artifacts/npm-release --audit` устанавливал
и проверял: НЕ второй перепакованный вариант. Проверки sha256/integrity/inventory/
manifest/build выполняются до и после isolatedconsumer.

ПланSHA256:2f132bcb78fc1ee542e39eb3c93b7d5ee59c50a32a84b8ce83c1055f915553b5.
Buildsource:1021a940b1406983fc4f3f63df7b6d71b7e34f77617e00a7fd046e80f4e968b1;
buildartifacts:8a05f354b7512b660745cd5391f5a2e406d4599e7e879fdf36420eedc87c6cc1.
Отдельная локальная QAзапись `artifacts/npm-release-6.0.0-checks.json` привязана к
planhash и сохраняет результаты/ограничения; это не подписанный attestation.
Проект dirty, commit505cae5 сам по себе НЕ идентифицирует эти uncommittedchanges.

Внешний registryНЕ имеет всех шести точных preparedversions (read-only E404),
но это не доказывает право публиковать имя. npmwhoami вернулENEEDAUTH; токены,
логин и npm/gitconfig не менялись. Registryownership/2FA/OIDC/provenance остаются
явными externaloperatorconditions, не техническими гарантиями локального gate.

Firstrelease order в плане:core,codemod,engine,Excel,React,Vue. Core6 и exact
engine4.4 должны быть опубликованы и проверены до dependents. Новый
`release:registry` failclosed блокирует ordinarymulti-packagepublish, пока
пререквизиты реально отсутствуют; локальная установка всехtgz не удовлетворяет
этому networkbarrier. Гонка ChangesetsPromise.all не используется для bootstrap.
Workflow переведён на Node24/npm11 (требованиеOIDC>=22.14/>=11.5.1) и actualpublish
требует ручного workflow_dispatch+publishtrue; обычныйpush не публикует.
Все7privateworkspacepeers также согласованы сcore6, публикация их запрещена.

При releaseподготовке исправлена ещё одна подтверждённая недоработка codemod:
Papa unsupportedoptions/callbacks/dynamicobject/resultenvelope/headerdefaults
не преобразуются с потерей семантики. Поддержаны только safe static subset,
headertrue+immediate.data; прочиефайлы сохраняются целиком+одинTODO. csvtojson
fromString теперь csvToJsonAsync, а не syncarray.then; fromFile→readCsvAsJson,
Promise.then/catch/finally сохраняются. Unsupportedstream/events/optionsvars/
truecoercion/headerless/aliases/shadows — wholefileskip, не silentdrop.
Generatedкод исполнялся на actualAPI; codemod133tests проходят Node18 и24.

Убраны ложные fastest/1Mratio/coverage и gzipclaims из packedREADME; описаны
realAPI/границы/миграция6.0. Исправлен escaped/обёрнутый MITтекст вcore/React/
Vue/codemodLICENSE (без изменения лицензии/copyright), добавлены engine иcodemod
releasechangelog. Новых coremandatoryruntimeDependencies нет; optionaltinyglobby
какраньше. Правилаaudit/provenance/signatures не ослаблялись.

Проверки candidate6.0:91suites/2350passed/1existingtodo наNode18.17 И Node24,
entrylines80.00% (не wholemonorepo), engine59pass/2optin skips, codemod133,
Excel10,React110,Vue88. Настоящие prepublishOnly/verify:p1 прошли целиком,
42realbrowsercases/666assertions, boundedload/abort,21examples/site, types,
strict0/lint/regex/sourceprovenance проходят. Exactstagedtarballconsumer/audit0
прошли Node24React18 и Node18/npm9React19+Vue3.5.42, strictNodeNextexternaltypes.
Некорректный прямой Jestconfigпуть дляcodemod сначала не запустился; повторный
workspaceзапуск наNode18 с реальной packageconfiguration прошёл133/133.
Независимый stagingreview hash/path/cycle/manualpublish замечаний не выявил.

Готовность: исходники и публикационные artifacts подготовлены и проверены;
публикация ещё требует отдельного разрешения, npmaccess и последовательного
bootstrapcore/engine. Не запускались npm publish/unpublish/disttag/deprecate,
changesetversion или GitHubrelease/PRcreation. Документация обновлена и
задеплоена на `https://jtcsv.online` коммитом `398e90d` (Pages run успешен);
проверены главная, `/api/`, checked-import, reference и OG image. Это публикация
сайта, но не npm-пакетов: `jtcsv@6.0.0` остаётся404 в registry.


**1. Приоритеты**
| Очерёдность | Направление | Польза пользователю | Основание |
|---|---|---|---|
| P0 | Завершить исправление существующих контрактов API | Опции действительно работают, данные не теряются | Подтверждённые дефекты аудита |
| P0 | Сделать проверку установленных npm-пакетов обязательной | Работает установленный пакет, а не только исходники | Найденные проблемы types и worker-поставки |
| P1 | Развить диагностику импорта CSV | Можно объяснить пользователю, почему файл не принимается | Прямая обратная связь внешнего потребителя |
| P1 | Настоящая потоковая обработка больших файлов | Нет зависания интерфейса и непредсказуемого расхода памяти | Техническая необходимость; масштаб спроса ещё проверить |
| P1 | Упростить типовые интеграции | Рабочий импорт/экспорт за несколько минут | Проверяемая продуктовая гипотеза |
| P2 | Оптимизировать производительность по реальным нагрузкам | Быстрее именно полезные сценарии | Требует воспроизводимых измерений |
| P2 | Развивать React/Vue/Excel/codemod вокруг этих сценариев | Меньше прикладного кода и проще миграция | Проверять отдельно для каждого пакета |

Новые форматы, новые framework-пакеты и переписывание парсера пока имеют меньшую ожидаемую отдачу.

**2. Сначала Закрыть Контракты**
Перед добавлением следующего крупного функционала необходимо устранить известные случаи, когда публичный API обещает больше, чем делает.

Конкретные задачи:

- Исправить игнорируемую `schema` в Node batch parsing и проверить одинаковую валидацию в batch, iterator и stream.
- Реализовать либо явно ограничить `onProgress` и `chunkSize` в async API. Не оставлять принимаемые, но неработающие опции.
- Исправить encoding helper, который сейчас содержит заглушку.
- Согласовать оставшиеся return types с runtime.
- Определить и документировать различия Node/browser defaults, особенно нормализацию кавычек, coercion и обработку неправильной ширины строк.
- Завершить аудит browser worker: ошибки запуска, аварийное завершение, таймауты, очистка очереди и ограничение cache.
- Сделать файловый CLI безопаснее: запись во временный файл с заменой результата только после успешной конвертации.
- Сформировать единую таблицу поддерживаемых опций для каждого runtime-пути.

**Критерий готовности:** каждая публичная опция либо выполняет задокументированное действие, либо явно отвергается как неподдерживаемая. Молчаливое игнорирование недопустимо.

При этом не нужно сразу заменять все реализации одним новым движком. Сначала следует закрепить контракт тестами, затем постепенно объединять действительно общие части.

**3. Главная Функция**
Самое перспективное функциональное развитие: **проверяемый импорт пользовательских CSV**.

Сейчас `strict: true` закрывает часть проблемы, но для полноценного импорта в приложение нужен следующий уровень.

| Возможность | Что она решает |
|---|---|
| Результат с `data`, `errors`, `meta` | Приложение получает не только исключение, но и отчёт |
| Обязательные колонки | Проверка, что загружен нужный тип файла |
| Явное сопоставление колонок | «Артикул» можно сопоставить с `sku` |
| Сохранение исходных строк и заголовков | Повторяющиеся названия не уничтожают данные до проверки |
| Ограниченный сбор ошибок | Пользователь видит несколько проблем за один проход |
| Preview первых записей | Можно проверить файл до полного импорта |
| Преобразования по колонкам | Типизация без опасного глобального угадывания |
| Стабильные коды ошибок | UI и локализация не зависят от текста сообщения |

Особенно важно **не преобразовывать автоматически** артикулы с ведущими нулями, большие идентификаторы, неоднозначные даты и локализованные числа. Здесь предсказуемость полезнее «умного» поведения.

Нужны явные режимы обработки:

- Остановиться при первой ошибке.
- Пропускать записи с ошибками валидации и возвращать отчёт.
- Собрать ограниченное число диагностик.

Восстановление после синтаксически повреждённых кавычек должно быть отдельной политикой. Нельзя обещать безопасный `skip`, когда границы следующей записи уже неизвестны.

**Ограничения обязательны:** `maxErrors`, предел размера поля/записи, ограничение диагностического контекста. Иначе malformed CSV может исчерпать память уже через механизм отчётов.

Эту возможность сначала стоит проверить на нескольких реальных интеграциях. Один найденный потребитель подтверждает проблему, но ещё не подтверждает массовый спрос на полноценный import wizard.

**4. Большие Файлы**
Следующий технический приоритет: настоящий incremental parsing вместо полного чтения файла под названием «stream».

Нужно обеспечить:

- Инкрементальное декодирование `Blob.stream()` / Web Streams.
- Состояние tokenizer между чанками, включая UTF-8, кавычки и multiline-поля.
- Backpressure во всей цепочке.
- `AbortSignal` для отмены чтения, parsing и worker-задач.
- Реальный progress без предварительного полного чтения файла.
- Ограниченные очереди, cache и накопление результатов.
- Отдельный выбор между получением массива и обработкой записей по мере поступления.
- Потоковый экспорт из `AsyncIterable`, например из базы данных.

**Критерий готовности:** при последовательной обработке записей память зависит преимущественно от настроенного буфера и размера текущей записи, а не от полного объёма файла.

Workers следует включать не ради наличия галочки. Передача данных и запуск worker могут быть дороже обработки небольшого файла. Нужны измеренные пороги и документированное поведение fallback.

**5. Развитие Пакетов**
Каждый пакет должен уменьшать конкретные затраты пользователя, а не просто увеличивать экосистему.

| Пакет | Что развивать дальше |
|---|---|
| `jtcsv` | Корректность, диагностика, streams, типы, предсказуемые ограничения |
| `jtcsv-react` | Upload → preview → validation report → import; progress, cancel, защита от устаревших результатов |
| `jtcsv-vue` | Тот же сценарий через composables, с корректной очисткой ресурсов и отменой |
| `jtcsv-excel` | Сохранение идентификаторов, дат и чисел; явные правила преобразования CSV↔XLSX; большие файлы и безопасность зависимостей |
| `jtcsv-codemod` | Безопасная частичная миграция с отчётом о неподдерживаемых сценариях |
| Серверные адаптеры | Только при подтверждённых интеграциях и понятной пользе поверх нескольких вызовов core API |

React/Vue лучше оставить **тонкими headless-адаптерами**. Им не нужен собственный parser и большой обязательный UI-kit. Можно предоставить рабочие примеры интерфейса без навязывания дизайна приложения.

Для всех публичных пакетов нужны проверки именно содержимого tarball: entry points, declarations, peerDependencies и минимальная реальная интеграция. Тесты исходников через workspace-ссылки этого не заменяют.

**6. Стабильность И Скорость**
Рекомендую создать постоянный набор реальных fixtures: Excel, Google Sheets, локализованные CSV, multiline, длинные поля, неправильные заголовки, большие идентификаторы и повреждённые файлы. Пользовательские данные включать только после разрешения и обезличивания.

Далее нужны четыре группы проверок:

1. **Контрактные:** одинаковые options дают согласованный результат в Node, browser, streams, CLI и настоящих workers.
2. **Property-based и fuzz:** round-trip, разбиение входа по разным границам чанков, отсутствие зависаний и потери данных.
3. **Интеграционные:** установленные пакеты, реальные браузеры, bundlers, SSR и заявленные версии Node.
4. **Нагрузочные:** throughput, peak RSS/heap, время первой записи, отзывчивость UI, отмена и повторная обработка.

Для производительности измерять нужно не только строки в секунду:

| Метрика | Почему важна |
|---|---|
| MB/s и records/s | Скорость зависит от ширины и сложности записей |
| Peak memory | Быстрый parser может быть непригоден из-за памяти |
| Time to first record | Важен для preview и pipelines |
| Задержки главного потока | Важны для браузерного UX |
| Стоимость запуска worker | Определяет полезность параллелизма |
| Время отмены и освобождения ресурсов | Показывает управляемость решения |

Сравнения с конкурентами должны использовать одинаковые возможности и настройки. Нельзя сравнивать строгую валидацию с parsing без проверок или gzip с minified bytes.

Текущее покрытие 79,43% строк основных entry points является baseline, но не целью продукта. Важнее закрыть опасные ветви обработки ошибок, EOF, отмены, resource cleanup и ограничений, чем искусственно получить 100%.

**7. Релизы И Удобство**
Подготовленные локальные исправления ещё не опубликованы. Следующий шаг: превратить разовую проверку из предыдущей итерации в воспроизводимый release pipeline.

Перед каждым выпуском:

- Чистая установка зависимостей и сборка.
- Проверка core и всех изменённых companion packages.
- Установка tarball в изолированные consumer-проекты.
- Проверка CJS/ESM, types, browser worker asset и CLI.
- Проверка production dependency tree отдельно от monorepo audit.
- Проверка актуальности examples и snippets.
- Changeset, changelog и согласованные npm/GitHub Releases.
- Проверка фактических provenance attestations после публикации.

Проверки совместимости должны охватывать заявленный минимум Node и актуальные поддерживаемые версии. Поддержку устаревших runtime нужно прекращать по явной политике, а не случайным обновлением зависимости.

Для удобства использования важнее всего три полностью работающих рецепта:

1. Импорт CSV с preview и диагностикой.
2. Безопасный экспорт таблицы для spreadsheet-приложения.
3. Конвертация большого файла или потока без загрузки целиком в память.

У каждого рецепта нужны минимальный пример, ожидаемый результат, обработка ошибки и ограничения. Это лучше десятков непроверенных snippets.

**8. Порядок На 90 Дней**
Сроки ориентировочные. Переход к следующему этапу должен зависеть от критериев готовности.

| Этап | Результат |
|---|---|
| Недели 1–2 | Закрыты неработающие контракты, автоматизирован installed-package gate, подготовлен совместимый 5.x-релиз |
| Недели 3–5 | Диагностика импорта, required columns, preview и ограниченный сбор ошибок; проверка на реальных fixtures |
| Недели 6–8 | Browser incremental streaming, cancellation, bounded memory, нагрузочные проверки |
| Недели 9–12 | Доработка React/Vue вокруг проверенного сценария, безопасная миграция, оптимизация измеренных bottlenecks |

Следует ограничить параллельную работу: один основной сценарий продукта и один поток инфраструктурного улучшения. Иначе появятся новые API быстрее, чем их удастся стабилизировать.

**Как Измерять Рост**
Скачивания следует смотреть по полным четырёхнедельным окнам, отдельно отмечая релизы и автоматические установки.

Более полезные сопутствующие показатели:

- Количество подтверждённых внешних интеграций.
- Переход существующих пользователей на новый релиз.
- Сценарии, ради которых выбрали jtcsv вместо альтернативы.
- Время до первого успешного импорта/экспорта.
- Число дефектов потери данных и регрессий после релиза.
- Воспроизводимые результаты производительности.
- Доля обращений, закрытых исправлением core, а не workaround.

Обратную связь стоит собирать через issues, короткие интервью и добровольное тестирование, **без скрытой телеметрии и передачи содержимого CSV**.

Итоговая стратегия: **сначала доверие к существующему API, затем лучший проверяемый импорт, после этого большие файлы и удобные адаптеры**. Именно такая последовательность связывает техническое качество с реальной причиной выбрать и продолжать использовать пакет, вместо увеличения числа функций без подтверждённой востребованности.

**Финальный Статус Сайта И CI (06.12.2026)**

- Сайт `https://jtcsv.online` обновлён из `398e90d`: главная, `/api/`, `/api/csv.html`
  и `/og-image.png` отвечают 200; Pages run `47713200796` успешен. Проверено, что
  устаревшие `18 KB`/`Zero runtime`/`Sigstore-signed` claims отсутствуют.
- Первый push-triggered Release run упал до публикации из-за Playwright на
  Ubuntu26.04. Runner закреплён на Ubuntu24.04, тяжёлые browser-проверки оставлены
  только для ручного publish-run (`dca9f48`). Последующий Release run
  `47714505312` успешен; npm публикация не запускалась.
- WebKit CI выявил два дефекта самих release-проверок, не продукта: gate скрывал
  failed-case диагностику, а React-fixture зависел от одного macrotask. Диагностика
  сохраняется (`c38a2c8`), React-состояние ожидается polling-ом (`26e39c7`).
- macOS выявил несовместимость тестов с `/var` → `/private/var` symlink. Временные
  пути трёх release-тестов канонизируются; Release/staged consumer contracts
  проходят (`26e39c7`).
- Итоговый CI run `47714505342` для `26e39c7` успешен во всех jobs: Node18.17/20/22/24,
  macOS, coverage, examples, real Chromium/Firefox/WebKit (42 cases/666 assertions)
  и installed-package checks. `jtcsv@6.0.0` по-прежнему отсутствует в registry.
- Подготовленные шесть tarball не затронуты CI/test-only изменениями: build
  fingerprint и staged plan остаются проверенными. npm publish/unpublish/tag,
  changeset version и Git tag/release не выполнялись.
