# JTCSV — План развития

**Версия документа**: 4.1
**Обновлён**: 7 декабря 2026
**Опубликованные версии** (npm, 7 декабря 2026): core6.0.0, codemod0.3.0,
engine4.4.0, Excel4.0.0, React/Vue2.0.0. Exact archives и latest проверены;
два registry-only consumer profiles проходят с production audit 0.

## Актуальные Приоритеты

Этот раздел заменяет приоритеты, даты и утверждения о готовности ниже.
Предыдущий план сохранён как история, а не как проверенный статус продукта.
Подготовлен major6.0.0: исправления публичных типов, отказ от ранее игнорируемых
опций и изменения companion dependencies требуют явной миграции, а не скрытого
patchрелиза. Никакой package не публикуется без отдельного поручения.

### Проверенные Сигналы Спроса

- npm downloads: сентябрь 1 346, октябрь 2 854, ноябрь 4 225. Последняя полная
  неделя, 23–29 ноября: 736 против 1 211 за 16–22 ноября (−39,2%). Это
  краткосрочное падение после роста, а не доказанная потеря рынка. Скачивания
  включают CI, автоматизацию и повторные установки, не только пользователей.
- В GitHub code search найден один подтверждённый внешний потребитель:
  [open-minesweeper](https://github.com/eee555/open-minesweeper/blob/a8c9092a3e27ab52fb0ff584d850272ce7e5b816/front_end/src/components/widgets/DataExporter.vue).
  Его Vue-приложение использует `jtcsv/browser` для CSV-экспорта.
- В [описании импорта того же проекта](https://github.com/eee555/open-minesweeper/blob/a8c9092a3e27ab52fb0ff584d850272ce7e5b816/front_end/src/views/UserView/README.md)
  прямо объяснён выбор Papa Parse: повторяющиеся заголовки перезаписываются,
  лишние поля теряются, недостающие не дают структурированной ошибки.
  Это подтверждённый сценарий, но не репрезентативный опрос рынка.
- GitHub Issues пуст; большинство PR посвящены обновлению зависимостей.
  deps.dev сообщает 0 npm dependents: это не учитывает приватные приложения
  и не опровергает найденного потребителя. Покрытие публичного поиска ограничено.

Источники метрик, проверены 05.12.2026:
[npm registry](https://registry.npmjs.org/jtcsv/latest),
[npm downloads API](https://api.npmjs.org/downloads/range/2026-01-20:2026-12-04/jtcsv),
[GitHub](https://github.com/Linol-Hamelton/jtcsv),
[deps.dev](https://deps.dev/_/s/npm/p/jtcsv/v/5.0.0/dependents).

### Порядок Работ

| Приоритет | Работа | Критерий готовности |
|---|---|---|
| P0 | Не терять данные в Node streams и workers | Побайтовый UTF-8, BOM, CRLF/CR, отсутствие финального LF, неоднородные объекты и глобальные лимиты покрыты регрессиями |
| P0 | Устранить обход CSV injection protection в browser stream writer | Защита применяется до CSV quoting; формулы с запятыми, кавычками и переводами строк проверены |
| P0 | Исправить CLI streaming и npm dependency tree | Один CSV-парсер, корректный JSON output, лимиты работают, consumer production audit не содержит известной уязвимой glob-цепочки |
| P1 | Строгий импорт без молчаливой потери полей | Opt-in `strict: true`: duplicate effective headers, лишние и недостающие поля дают ParsingError; старые defaults сохранены |
| P1 | Доверять опубликованному API | Async API и актуальные опции присутствуют в .d.ts; browser worker asset включён в пакет и проверяется release gate |
| P1 | Согласовать контракт между runtime-путями | Parity tests включают CLI, настоящие workers и browser streams, не только batch API |
| P1 | Исправить фактически игнорируемую batch schema-validation | Невалидная строка отвергается одинаково в Node batch/iterator/stream; required columns проверяются явно; validator не подменяется молчаливым no-op |
| P1 | Диагностика импорта для UI | Первый этап реализован: `inspectCsv`/`jtcsv/import`, bounded preview/errors, raw cells, required effective columns и diagnostics; дальнейшие UI/File-streaming отдельные этапы |
| P1 | Настоящая потоковая проверка File/CSV | Реализован `inspectCsvStream`: File/Blob/Web/AsyncIterable, инкрементальный UTF-8/scanner, cancellation/backpressure, bounded preview; дальнейшие browser load/soak отдельный этап |
| P2 | Достоверные релизы и onboarding | Installed-tarball smoke, type tests, рабочие examples; npm version соответствует GitHub Release; provenance проверяется по attestations |

Не начинать новые framework wrappers, новые форматы или переписывание parser
ради скорости до стабилизации этих сценариев. Не удалять legacy aliases
без отдельной политики миграции. Не обновлять все devDependencies на major
автоматически: сначала runtime compatibility и воспроизводимый CI.

### Оставшийся Технический Долг

- Legacy aliases сохранены; политика уже исправлена: удаление возможно только
  после объявления миграции в будущем major. Старый план ниже — история.
- Legacy browser File helpers полностью буферизуют файл; schema там явно
  отвергается. Для bounded incremental проверки уже реализован отдельный
  `inspectCsvStream`: это preview/report, а не полный массив импортируемых строк.
- Node schema batch/iterator/stream, async progress/chunks, encoding helper,
  ошибочные return types и browser worker lifecycle/cache исправлены в P0.
  Неподдержанные известные режимы явно отвергаются, см. таблицу README.
- Dependency-блокер Excel закрыт локальным security-backport `jtcsv-exceljs`:
  official source175files с pinned integrity/license, пять reviewed patches,
  ZIP adapter на yazl3.3.1, crypto.randomUUID, patched tmp0.2.7. Шесть реальных
  installed tarball проходят strict production audit0 без overrides/исключений.
  Новый engine опубликован как4.4.0; его последующее сопровождение и release ownership
  теперь явная ответственность проекта. Детали совместимости — `RELEASING.md`.
- Browser export normalization по умолчанию отличается от Node; менять это
  только с явно протестированной совместимостью.
- Четыре старых embeds исправлены и включены в21example smoke set; опубликованный
  docsсайт включает те же проверяемые sourceblocks. Остальные непроверенные
  исторические marketing snippets не являются частью runtimeконтракта.
- `verify-release` теперь postpublish точная проверка packedcontents/modes,
  integrity и npmregistry ECDSAsignatures, а не shapecheck. Обязательный
  `verify:packages` отдельно устанавливает реальные шесть tarball и проверяет
  runtime/types/CLI/integrations без workspace links.
- Core lint gate проходит, но расширенный lint для CLI и служебных scripts
  выявляет накопленные ошибки стиля и типов. Monorepo audit также содержит
  уязвимости dev/private workspace-зависимостей; consumer audit опубликованного
  core нужно измерять отдельно, не скрывать первое результатом второго.
- Маркетинговое «half the bytes» сравнивало gzip jtcsv с minified Papa Parse.
  Не использовать это утверждение. Registry signatures не являются provenance.

Повторная проверка 07.12.2026: `prepublishOnly` и `verify:p1` проходят, включая
оба installed-framework profiles с production audit 0. Новых значимых дефектов
в проверенной P0–P2 области не обнаружено. Исправляются оставшиеся несогласованные
build/test/deploy инструкции и зеркало `/dev/bench-v2`; обновлённые release-архивы
и live deployment фиксируются в актуальном разделе `audit.md`. Работа с реальными
customer fixtures, более широким device matrix и длительным production soak
остаётся сбором внешних доказательств, а не незаметно закрытым тестами пунктом.

### Измерение Результата

Сравнивать полные 4-недельные окна, отдельно от дня релиза. Следить за
подтверждёнными интеграциями, успешным импортом/экспортом реальных fixtures,
числом дефектов потери данных, consumer-install/type smoke и временем решения
ошибок. Не обещать рост скачиваний как следствие одного технического релиза.

### Проверка До Закрытия P0

Локально, Node 24.20.0 / Windows, 05.12.2026:

- `npm run build`, `npm run test:ci -- --runInBand`: 58 suites,
  1 212 passed, 1 существующий todo.
- `npm run test:packages`: codemod 21, Excel 10, React 10, Vue 8 тестов прошли.
- `npm run test:types`, source typecheck и strict ratchet: 0 strict errors.
- `npm run test:coverage:entry`: 79,43% lines для семи root entry modules;
  это не покрытие всего monorepo и не гарантия всех browser-путей.
- Browser artifact gate проверяет 6 assets, реальный worker без SAB и
  formula-safe streaming. ESM gate проверяет 18 bundles и file/worker smoke.
- Чистый tarball установлен во внешний consumer sandbox: CJS/ESM exports,
  CLI, UTF-8 streams, strict imports, browser worker и TypeScript fixture
  проверены. Consumer core-only `npm audit --omit=dev`: 0 vulnerabilities;
  это НЕ полный audit companion/peer dependency closure, см. P0 ниже.
- Bundle budgets проходят: browser ESM 18,3 KB gzip, CSV subpath с shared
  chunks 19,2 KB gzip. Benchmark superiority заново не измерялась.

Изменения локальные, версия не повышалась, публикация в npm/GitHub не
выполнялась. Длительные load/soak/performance, реальные браузеры и полный
расширенный lint не сертифицированы этим прогоном.

### Закрытие P0

Подтверждённые P0 исправлены в локальном коде; результаты и ограничения
зафиксированы в `audit.md`. Финальный CI/coverage:73 suites /1 835passed /1todo,
entry lines79,97%; types/strict0/core lint,15examples и sitebuild проходят.
Полный CI выполнен на реальных Node18.17 и24.20; focused security/worker и ESM
проверки — на20.19/22.14. Engine suite61tests (с baseline и ZIP64stress) проходит
наNode18; штатный test:packages включает59enginepassed/2opt-in skips +49existing.
Все6installed artifacts, CJS/ESM/CLI/workers/React/Vue/Excel+rawstream/types,
packed source provenance и strict production audit проходят наNode18/npm9.
DNS системного resolver временно не разрешал registry.npmjs.org: для успешной
сетевой перепроверки использовался краткоживущий per-process DNS lookup с
публично подтверждённым адресом, прежним HTTPS hostname/TLS и auditendpoint.
Настройки ОС, registryURL и auditpolicy не изменялись. Офлайн artifacts gate
также проходит независимо от DNS; audit никогда не заменяется cached result.
Исправлена найденная независимым review гонка publish-hooks: нет повторной
очистки/сборки общего dist, verify:build проверяет хеши исходников и артефактов.
Installed gate проверяет неизменность сборки до и после consumer tests.
Параллельные прогоны используют изолированные временные файлы. Новый regexgate
AST-based/failclosed, callerpatterns с25msdeadline/4096codeunits не блокируют
процесс. Schema null/array/fail-open и async1001workers заглушка исправлены.
Node artifacts компактизированы с ограниченными safe local simplifications,
без unsafe transforms/mangling; size budgets не повышены.
Gate размера теперь учитывает minified imports, re-exports и sibling chunks:
full Node34,0KB, browser20,0KB, CSV22,0KB, JSON14,9KB gzip (с transitive imports).
Публикации/коммиты не выполнялись, старые packageversions пока не повышены.
Первый release нового engine и adapter требует отдельного поручения и проверки
порядка dependency publication; локальный tarball не равен опубликованному пакету.

### Первый Этап P1

После прохождения P0 audited prepublish реализован `inspectCsv`: shared
Node/browser-safe API из `jtcsv/import`, также exported rootNode; типы,
официальный пример, VMбезNode/DOM, installedCJS/ESM/NodeNext checks.
Сохраняет raw cells/leadingzeroIDs, проверяет canonical requiredcolumns и header
collisions, собирает bounded diagnostics, не пытается resync после brokenquote.
Чётко отделены полныйscan и retainedpreview: `data` НЕ весь набор импортируемых
строк; complete/truncation flags обязательны. Новая standaloneстоимость3,9KB
gzip, текущие budgets других entrypoints не повышались.
75suites/1886passed/1todo;49sourceinspector tests,92focusedNode18tests,
types/strict0/scopedlint, шестнадцатый example,8browserassets/19ESMbundles,
6installedartifacts и audit0 проходят. Настоящий prepublishOnly повторно прошёл.
Остальное P1: incrementalFile/WebStreams/cancel/backpressure, UIadapter recipes,
realbrowser+load/soak и дальнейшее userfeedback. Этот этап не выдаётся за весь P1.

### Второй Этап P1 (06.12.2026)

`inspectCsvStream` из `jtcsv/import/stream` и Node root выполняет настоящую
incremental inspection: File/Blob slices default64KiB, WebReadableStream и
AsyncIterable/NodeReadable, UTF-8decoder с fatal malformedbytes, общий scanner
со syncAPI. Никаких обязательных npmdependencies/DOM/Nodeimports у universalentry.
Awaited progress, AbortSignal, cleanup/releaseLock/return, timer yields и source
backpressure проверены, ошибки callback/producer/cleanup не теряются и не
объявляются terminalsuccess. Старые bufferedhelpers не переименованы в streaming.

Исправлен воспроизведённый memoryamplification trim:false: flatblocks вместо
percharacter ropes. Heap128MiB childtests с двумя одновременно сохранёнными
report20x1MiB проходят Node18/24; absoluteheap/RSS ceiling не заявляется.
Независимый review обнаружил immediateNodeabort unhandleddestroyerror и done
до cleanup — оба исправлены с process/errorordering regressions.

Финал:78suites/1989passed/1todo наNode18.17 И24.20,154focusedimporttests,
entrylines79,99%,17examples,site,strict0/types/lint,10browserassets/20ESMbundles.
Шестьinstalledtarball+audit0 проходят наNode18/npm9 И Node24; настоящий
prepublishOnly проходит. Standalone stream6,9KB/sync4,6KB gzip, browsermain20KB
не вырос; все existingbudgets прежние. API возвращает boundedpreview, не весь
importeddata; memory зависит также от producerchunk и настроек quotas.
RemainingP1: realbrowser/load/soak, UIadapterflows и userfeedback/realisticfixtures.

### Третий Этап P1 (06.12.2026)

Закрыты текущие технические UI/import иbrowser/load задачи. React/Vue получили
headlessuseCsvImport с File/streampreview/errors/progress/cancel/reset/latestwins
и scope/unmountcleanup. React110tests/Vue88tests проверяют TS И actualCJS;
исправлены pendingcallbackcancel, staleupload, directivebinding/keyboard,
Reactabortreentry и Vuesyncwatcherreset reentrancy. Runtime19React и minimum
patchedVue3.5.42 подтверждены externalinstalledtypes/runtime/audit0 отдельно
от React18workspace. Vue3.3не поддерживается после обнаруженной HIGH SSRadvisory;
peerfloor^3.5.42 — явная breakingrestriction, не тихое auditисключение.

Actual Chromium145/Firefox146/WebKit26 прошли42cases/666assertions безconsole/
pageerrors. Проверяются realFile/UTF8/quoting, limits, timerabort, UIresponsiveness,
nativeWorkers и mountedReact/Vueflows. Browserfixture memorybundle не меняетdist.
DevtoolPlaywrightpinned1.58.2 совместимNode18; обязательныхcoredeps не добавлено.
Loadgate128MiBinput/1491307records/600aborts под heap128MiB проходит;
два20x1MiBreports удерживают~65MiBheap, postwarmupdrift<1MiB, ресурсы очищаются.
Это boundedregression, не бесконечныйsoak и не RSSceiling/throughputclaim.

CI иexplicitrelease включают verify:p1 (fingerprints/load/3browsers/alternate
frameworksaudit/fingerprints). Prepublish сохраняет независимый unit/types/
installedauditgate без автоматической загрузкиbrowserбинарников.
Финальные corechecks:80suites/2032passed/1todo, entrylines79,99%;110React+
88Vue, strictpackages включён в обязательный test:packages. Два peerprofiles
runtime/types/audit0,17examples/site, реальные3browser/loadgates проходят.
Оставшиеся реальные ограничения не объявляются выполненными: userfeedback,
customerfixtures, physical/mobiledevicecoverage, deployment-specificlongsoak.
Технический P1 завершён в проверенной области; ограничения userfeedback/physical
devices не выдаются за проверенные сценарии. После этого начат только bounded
P2-baseline, без расширения форматов или speculative parserrewrite.
Ничего не опубликовано, версии не повышены.

### Первый Этап P2: Сопоставимые Измерения

Competitivebenchmark revision2 исправляет unmatched compact/coercing сравнения:
plain/quotedUnicode-multiline/wide-empty fixtures, одинаковые objectrows и
timedempty-to-null projection, noautotyping/no trim. Каждый результат проверяется
полностью и SHA256; свежий child на parser/fixture/size, rawsamples, GC, versions,
buildhashes и whole-process peakRSS. Quick10k и измеренный100k/3iterations проходят.
33tests проверяют contracts/failures; workflow history теперь dev/bench-v2.

Baseline100k наNode24/Windows/Ryzen5950X показал пользу fastPath наplain/wide,
но неquotedmultiline; Papaбыстрее наquotedfixture. Не объявлять общий ranking:
rawmetadata и таблица есть в audit.md, подробности в benchmarks/comparison.json.
Memorypeak включает fixture/expected/result/runtime, не только parserallocation.

Найденный benchmark'ом реальный дефект исправлен перед измерением: batch/iterator
больше не заменяют quotedCRLF/CR наLF. Добавлены roundtrip/strict/fast/async/
installedconsumer регрессии, revisedfixture проверяет embeddedLF И CRLF.

После исправления:81suites/2069passed/1todo, entrylines80.03%,React110/Vue88,
strict0/types/lint,17examples/site,42browsercases/666assertions,load и audit0
проходят. Настоящие prepublishOnly/verify:p1 прошли полностью; confirmedP0/P1
регрессий не найдено. Следующий P2: профилирование quotedpath на representative
fixtures с неизменностью результатов/diagnostics; не менять defaults ради числа.

### Второй Этап P2: Profile-Driven Parser Optimization

Подтверждённое узкое место standardquotedpath устранено небольшими изменениями:
records sliceпоoffsets, fields copieruns, без новой обязательной зависимости.
Исторический tokenizeroracle42tests/4000seedcases и record/lineoracle400cases
сохраняют dialect/trim/quote/escape/errorcontracts. Independentreview нашёл
retainedinput backingbug первоначальнойверсии; field-sized detachment+4GCchild
tests исправляют его наNode18/24. Небезопасный «быстрый» вариант не принят.
Также исправлен старый iteratorheuristicbug наescapedquotes/multiline и
useFastPath:false, verified source+actual installedentry.

Pairedrunner scripts/bench-parser-change.js с40contracttests сравнивает два
verifiedartifactна100krows/5samples; baseline source отсутствует и не объявляется
проверенным. Quotedstandard255.36→164.35ms(35.64%), requestedfastfallback
257.70→177.54ms(31.11%); plainstandard207.07→119.66, widestandard383.34→253.63.
Fastplain/wide различия не приписываются этомуhotpath бездополнительныхданных;
wideRSSслегка вырос. Все outputhashesполностьюравны. Подробнее audit.md и
generatedbenchmarks/parser-change.json, новыеbefore/afterhashes сохранены.

Финал:85suites/2159passed/1todo наNode18+24,entrylines80.00%,strict0/lint/types,
React110/Vue88,17examples/site,3realbrowsers/load,audit0sixinstalledpackages.
PrepublishOnly/verify:p1 проходят полностью; подтверждённых P0/P1регрессий нет.
Memory/record/tokenizer50focusedtests также прошли наactualNode20.19 И22.14.
Абсолютной идеальности и universalperformanceleadership не заявляем.
Коммиты, версии и публикации не выполнялись.

### Третий Этап P2: Release Identity И Рабочий Onboarding

Четыре docs/embeds теперь выполняются через настоящие publicentries: basic,
Nodepipeline, asyncplugins, worker_threadsfileparse с фактическимthreshold и
cleanup. Всего21smoke example. Встроенный Nodeworkerпример больше не выдаётся
за browserWorker iframe; VitePress показывает реальные sourceblocks.

Postpublishverifier вместо approximatefilecount/size проверяет exactversion,
owner/repo, publicregistryTLS, registryECDSAsignatures, SHA512/SHA1 integrity и
содержимое каждого packedfile (path/size/SHA256/execbits). Архивограничения
32MiBcompressed/64MiBinflated/10000entries, unsafe/duplicate/link/sparseentries
отклоняются без extract/install/scripts. Независимый review нашёл ложные совпадения
на PAX/GNU precedence/globalpath и regularfilelinkname; они исправлены97tests.
Provenancemetadata явно отдельно, не выдаётся за Sigstore/SLSAcryptoverification.
Live5.0.0 подпись/хеши подтверждены, локальный unreleasedtarball честно НЕ совпал.

Prereleaseguard понимаетnext/dev/preview/beta/rc и любые SemVeridentifiers,
stable/betacommands проверяют соответствие канала до сборки. Убран конфликтующий
`changeset publish --tag next` при активном premode. Алиасы5.x сохранены,
несуществующее обещание удаления в4/5major убрано. RELEASE/SECURITY docs больше
не заявляют неподтверждённую provenance, нулевой wholeinstallclosure или
ложную sanitizeполитику при CSVimport. Registry/version/tag mutations не выполнялись.

Текущие проверенные P1/P2 engineeringзадачи закрыты; бесконечная «идеальность»
не заявляется. Отдельно остаются operatorrelease/versiondecisions, реальная
обратная связь/приватныеfixtures с согласием, exhaustiveengine/devicecoverage,
hourslongdeploymentsoak и дальнейшие оптимизации только по новым измерениям.
Финальные checks этогоэтапа:88suites/2291passed/1todo наNode18+24,
entrylines80.00%,97verifiercontracts,21examples/site,strict0/lint/types,
42realbrowsercases/666assertions,boundedload иsixinstalledaudit0 проходят.
Настоящие prepublishOnly/verify:p1 завершаютсяуспешно. Livepostpublish5.0.0
signature/integrity verified, contents intentionallymismatchunreleasedtree:
это корректныйfailclosedотказ, не новыйpublishedrelease.

## Исторический План (Май 2026)

Числа, дедлайны и чекбоксы ниже не являются актуальным baseline.

---

## Реалистичная цель

Стать **топ-5 modern alternative к papaparse / csv-parse / fast-csv** через
дифференциацию (tree-shakable subpaths, browser-first, zero-deps,
provenance-signed публикации, CSV injection prevention by default), а не
через абсолютные downloads.

Прежняя версия документа называла 500 K – 1 M weekly downloads и
$2–5 M valuation за 6 месяцев. Реальные данные на момент актуализации:
14 weekly, 0 GitHub stars, репо живо 4 месяца. Те цифры были
аспирационными — теперь они убраны, чтобы документ можно было читать
как план, а не как пожелание.

---

## Текущие метрики (источник: npm registry + GitHub API + локальные прогоны)

| Метрика | Базовая (январь 2026) | Сейчас | Цель v4.0 (Q3 2026) | Цель T+12 мес |
|---|---:|---:|---:|---:|
| Тесты | 108 | **684** | 700+ | — (стабильность) |
| TypeScript strict errors | 188 (untracked) | **65 (ratchet)** | 0 | 0 |
| Bundle gz, `jtcsv/csv` | n/a | **18 KB** | ≤20 KB | ≤15 KB |
| Tarball gz | 703 KB | **359 KB** | ≤300 KB | ≤250 KB |
| Subpath exports | 0 | **9** | 9 | 9 |
| Worker thread TODOs | 7 | **0** | 0 | 0 |
| `--provenance` signed publish | нет | **готов** | в каждом релизе | в каждом релизе |
| OpenSSF Scorecard | n/a | workflow есть | ≥7.0 | ≥8.0 |
| Bench vs papaparse (1M rows) | unknown | **2.1× быстрее** | удерживать | удерживать |
| weekly downloads | 14 | 14 | **500–2 000** | 5 000–30 000 |
| GitHub stars | 0 | 0 | **50–200** | 500–1 500 |
| dependents (npm) | 0 | 0 | **1–3** | 10–20 |

---

# 🔴 БЛОК 1: ДОКУМЕНТАЦИЯ & ОНБОРДИНГ (НЕДЕЛЯ 1-4) ✅ ЗАВЕРШЕНО

## 1.1 ИНТЕРАКТИВНОЕ МЕСТО ДЛЯ ЭКСПЕРИМЕНТОВ ✅

### ✅ Выполнено
- [x] **Interactive Playground в StackBlitz** (README)
  - [x] CSV input textarea
  - [x] JSON output live preview
  - [x] Options configurable (delimiter, headers, encoding, etc)
  - [x] Copy code button (готовый код для копирования)
  - [x] "Try these examples" (5 common use cases)
  - [x] Ссылка в hero секции: "TRY LIVE" button
  
- [x] **Embedded CodePen/StackBlitz** в каждом разделе документации
  - [x] Basic usage пример (interactive)
  - [x] Streaming пример (interactive)
  - [x] Web Worker пример (interactive)
  - [x] Plugin system пример (interactive)

### 📋 Чек-лист
- [x] Создать базовый Playground (StackBlitz)
- [x] Добавить 5 preset примеров (CSV samples)
- [x] Настроить live preview for JSON output
- [x] Добавить copy-to-clipboard functionality
- [x] Встроить в README hero section
- [x] Добавить "Share this code" feature (URL export)
- [ ] ⏳ Тестировать на 3 браузерах (Chrome, Firefox, Safari)

**Статус**: ✅ ВЫПОЛНЕНО (95%)

---

## 1.2 БЫСТРЫЙ СТАРТ (5-МИНУТНЫЙ ГАЙД) ✅

### ✅ Выполнено
- [x] **"Getting Started" гайд** (5 минут максимум)
- [x] **Interactive Decision Tree** (что использовать?)
  - [x] Flowchart: "I need to..." → "Use this function"
  - [x] CSV → JSON? → `csvToJson()`
  - [x] JSON → CSV? → `jsonToCsv()`
  - [x] BIG FILE? → Use `streaming` option
  - [x] BROWSER? → Use `parseCsvFile()` / `parseCsvFileStream()`
  - [x] Диаграмма (mermaid или SVG)

- [x] **API Canonicalization Guide**
  - [x] "These functions do the same thing" (с примерами)
  - [x] Deprecated vs Canonical
  - [x] Migration path для legacy code

### 📋 Чек-лист
- [x] Написать "5 Minute Quick Start"
- [x] Создать Decision Tree (mermaid diagram)
- [x] Создать 5 copy-paste примеров:
  - [x] Basic CSV to JSON
  - [x] JSON to CSV
  - [x] File upload (Browser)
  - [x] Large file (Node.js)
  - [x] Custom delimiters (TSV)
- [x] Написать API Canonicalization guide
- [x] Добавить все в docs/GETTING_STARTED.md
- [x] Убедиться что примеры работают (run each example)

**Статус**: ✅ ВЫПОЛНЕНО (100%)

---

## 1.3 РЕЦЕПТЫ & РЕШЕНИЕ ПРОБЛЕМ (TOP 10) ✅

### ✅ Выполнено
- [x] **Recipes документация** (10 common scenarios)
- [x] Recipe #1: Upload CSV, Parse, Display in Table
- [x] Recipe #2: CSV Validation & Error Detection
- [x] Recipe #3: Transform CSV (Rename, Filter, Map)
- [x] Recipe #4: Convert Between Formats (CSV/TSV/NDJSON)
- [x] Recipe #5: Performance Optimization (Large Files)
- [x] Recipe #6: Type Coercion & Custom Parsing
- [x] Recipe #7: Handle Special Characters & Encoding
- [x] Recipe #8: Integration with Form Libraries
- [x] Recipe #9: Database Import/Export
- [x] Recipe #10: CLI & Automation

### 📋 Чек-лист
- [x] Написать 10 recipes (каждый 300-500 слов)
- [x] Включить полные working examples для каждого
- [x] Добавить в docs/recipes/
- [x] Создать docs/recipes/index.md с quick links
- [x] Добавить cross-links между recipes
- [ ] ⏳ Тестировать каждый пример (copy-paste должен работать)

**Статус**: ✅ ВЫПОЛНЕНО (90%)

---

## 1.4 ГАЙДЫ ПО ИНТЕГРАЦИИ С ФРЕЙМВОРКАМИ ✅

### ✅ Выполнено
- [x] **Express/Fastify CSV Upload Handler**
  - [x] File upload endpoint
  - [x] Multipart parsing
  - [x] Error handling
  - [x] Streaming response
  - [x] Complete working code

- [x] **React CSV Uploader Component**
  - [x] File input with drag-drop
  - [x] React Hook Form integration
  - [x] Error display
  - [x] Progress indicator
  - [x] Results preview

- [x] **Next.js App Router Integration**
  - [x] API route for upload
  - [x] Server components example
  - [x] Client components example
  - [x] File validation
  - [x] Database integration

- [x] **React Hook Form Integration**
  - [x] CSV import as field
  - [x] Validation hooks
  - [x] Error handling
  - [x] Multi-file support

- [x] **Drizzle/Prisma Integration**
  - [x] CSV to database import
  - [x] Schema matching

- [x] **GraphQL Integration**
  - [x] CSV upload mutation
  - [x] GraphQL schema design
  - [x] Error handling

### 📋 Чек-лист
- [x] Создать docs/integrations/ папку
- [x] Написать 6 framework guides:
  - [x] Express
  - [x] Fastify
  - [x] React (Hook Form)
  - [x] Next.js (App Router)
  - [x] Drizzle ORM
  - [x] GraphQL
- [x] Каждый guide имеет:
  - [x] Problem statement
  - [x] Complete working code
  - [x] Common pitfalls
  - [x] Testing example
- [ ] ⏳ Тестировать каждый (copy-paste ready)

**Статус**: ✅ ВЫПОЛНЕНО (90%)

---

## 1.5 TROUBLESHOOTING & DEBUGGING ГАЙД ✅

### ✅ Выполнено
- [x] **Common Errors Guide** (20+ scenarios)
- [x] **Debugging Strategies**
- [x] **Performance Troubleshooting**

### 📋 Чек-лист
- [x] Создать docs/troubleshooting.md
- [x] Включить 20+ common error scenarios
- [x] Для каждого: problem → solution → example
- [x] Добавить debugging tips
- [x] Добавить performance optimization guide
- [x] Создать troubleshooting flowchart (decision tree)

**Статус**: ✅ ВЫПОЛНЕНО (100%)

---

# 🟡 БЛОК 2: ОЧИСТКА API (НЕДЕЛЯ 5-8) ⏳ В ПРОЦЕССЕ

## 2.1 ФУНКЦИЯ КАНОНИЗАЦИЯ

### ❌ Текущее состояние
```typescript
// Какую использовать? 🤯
csvToJson() vs csv2json() vs convertCsvToJson()
JsonToCsvSync() vs jsonToCsv() vs json2csv()
csvToJsonStream() vs csvToJsonIterator() vs csvToJsonAsync()
```

### ✅ Что нужно сделать
- [ ] **Определить 5 canonical функций**
  1. `csvToJson()` - основная для CSV→JSON ✅
  2. `jsonToCsv()` - основная для JSON→CSV ✅
  3. `csvToJsonStream()` - для больших файлов ✅
  4. `createSchema()` - для custom parsing
  5. `validate()` - для validation

- [ ] **Deprecate все aliases**
  - [ ] csv2json → deprecated (redirect to csvToJson)
  - [ ] convertCsvToJson → deprecated
  - [ ] JsonToCsvSync → deprecated
  - [ ] Все остальные варианты → deprecated

- [ ] **Написать Migration Guide**

### 📋 Чек-лист
- [ ] Выбрать 5 canonical функций
- [ ] Deprecated указать в JSDoc/TypeScript
- [ ] Добавить deprecation warnings (console warning)
- [ ] Написать migration guide
- [ ] Обновить примеры (использовать canonical только)
- [ ] Обновить документацию
- [ ] Добавить в changelog
- [ ] Версия: bump minor (3.1.0 → 3.2.0)

**Статус**: ⏳ НЕ НАЧАТО

---

## 2.2 СТАНДАРТИЗАЦИЯ OPTIONS

### ❌ Текущее состояние
```typescript
jsonToCsv(data, { delimiter: ',', includeHeaders: true })
csvToJson(csv, { parseNumbers: true, fastPathMode: 'compact' })
csvToJsonStream(stream, { encoding: 'utf-8' })

// Нет единого паттерна!
```

### ✅ Что нужно сделать
- [ ] **Common Options Interface**
- [ ] **Standardize all functions**

### 📋 Чек-лист
- [ ] Спроектировать unified options interface
- [ ] Обновить все функции
- [ ] Проверить backward compatibility
- [ ] Обновить TypeScript типы
- [ ] Добавить примеры для каждой option
- [ ] Документировать в API Reference

**Статус**: ⏳ НЕ НАЧАТО

---

## 2.3 ДОКУМЕНТИРОВАНИЕ КАЖДОЙ ФУНКЦИИ

### ✅ Что нужно сделать
Для каждой функции:
- [ ] What it does
- [ ] When to use / When NOT to use
- [ ] Complete parameters documentation
- [ ] 3-5 practical examples
- [ ] Edge cases with solutions
- [ ] Performance characteristics
- [ ] Common pitfalls

**Статус**: ⏳ ЧАСТИЧНО (JSDoc есть, нужно расширить)

---

# 🟢 БЛОК 3: МАРКЕТИНГ & ПОЗИЦИОНИРОВАНИЕ (НЕДЕЛЯ 9-12)

## 3.1 DEV.TO СТАТЬИ (3 статьи)

### ❌ Текущее состояние
- [ ] 0 статей от авторов
- [ ] 0 PR в крупных источниках

### 📋 Чек-лист
- [ ] Написать "Why JTCSV" статью (1500 слов)
- [ ] Написать comparison статью (2000 слов)
- [ ] Написать deep-dive статью (2500 слов)
- [ ] Добавить live examples/CodePen
- [ ] Publish на dev.to
- [ ] Cross-post в других местах
- [ ] Поделиться в Twitter, Reddit, HN
- [ ] Отметить в GitHub discussions

**Статус**: ⏳ НЕ НАЧАТО

---

## 3.2 БЕНЧМАРКИ ПУБЛИКАЦИЯ

### ✅ Частично выполнено
- [x] Бенчмарки есть в BENCHMARK-RESULTS.md
- [x] Performance документация есть

### 📋 Чек-лист
- [ ] Создать benchmark suite (GitHub Actions)
- [ ] Benchmark vs 3+ competitors
- [ ] Файлы разных размеров (1MB, 10MB, 100MB)
- [ ] Measure: time + memory
- [ ] GitHub Actions для автоматизации
- [ ] Документировать результаты
- [ ] Добавить в docs/benchmarks.md
- [ ] Включить в README

**Статус**: ⏳ ЧАСТИЧНО (30%)

---

## 3.3 СРАВНЕНИЕ МАТРИЦА

### 📋 Чек-лист
- [ ] Создать docs/comparison.md
- [ ] Включить 4 competitors (Papa Parse, csv-parser, csvtojson, papaparse)
- [ ] Таблица: 15+ features
- [ ] Performance comparison (3 file sizes)
- [ ] Honest assessment (не скрывать слабые стороны)
- [ ] Link from README
- [ ] Link from marketing materials

**Статус**: ⏳ НЕ НАЧАТО

---

## 3.4 СОЦИАЛЬНАЯ КАМПАНИЯ

### 📋 Чек-лист
- [ ] Написать 8 Twitter threads
- [ ] Подготовить 4 Reddit posts
- [ ] Подготовить HackerNews post
- [ ] Подготовить LinkedIn content (3-5 posts)
- [ ] Scheduled posting (не все сразу!)
- [ ] Engagement strategy (ответить на комментарии)
- [ ] Трекировать metrics (upvotes, comments, referrals)

**Статус**: ⏳ НЕ НАЧАТО

---

# 🟢 БЛОК 4: ЭКОСИСТЕМА (НЕДЕЛЯ 13-24)

## 4.1 ОФИЦИАЛЬНЫЕ ИНТЕГРАЦИИ

### ✅ Частично выполнено
- [x] packages/jtcsv-excel/ - Excel интеграция
- [x] packages/jtcsv-tui/ - TUI интерфейс

### 📋 Чек-лист
- [ ] @jtcsv/react-hook-form
- [ ] @jtcsv/express
- [ ] @jtcsv/next
- [ ] @jtcsv/prisma
- [ ] @jtcsv/drizzle

**Статус**: ⏳ ЧАСТИЧНО (20%)

---

## 4.2 PLUGIN MARKETPLACE

### ✅ Частично выполнено
- [x] Plugin system существует
- [x] docs/PLUGINS.md
- [x] docs/PLUGIN_AUTHORING.md
- [x] docs/PLUGIN_REGISTRY.md

### 📋 Чек-лист
- [ ] Документировать existing plugin system
- [ ] Создать 5 example plugins (with code)
- [ ] Plugin development guide (улучшить)
- [ ] Plugin registry на сайте
- [ ] Community plugin showcase
- [ ] Add to README

**Статус**: ⏳ ЧАСТИЧНО (40%)

---

## 4.3 COMMUNITY CONTENT

### 📋 Чек-лист
- [ ] Создать YouTube канал / серию видео
- [ ] Создать jtcsv-examples репо
- [ ] 5-10 example projects (with code)
- [ ] Community showcase страница
- [ ] Monthly feature system
- [ ] Community engagement plan

**Статус**: ⏳ НЕ НАЧАТО

---

# 🔴 БЛОК 5: КРИТИЧЕСКИЕ ИСПРАВЛЕНИЯ (НЕДЕЛЯ 1-4)

## 5.1 ОБРАБОТКА ОШИБОК ✅

### ✅ Выполнено
- [x] Structured Error Types
  - [x] JtcsvError (базовый)
  - [x] ValidationError
  - [x] SecurityError
  - [x] FileSystemError
  - [x] ParsingError
  - [x] LimitError
  - [x] ConfigurationError
- [x] Actionable Error Messages
- [x] Error Handling Options

**Статус**: ✅ ВЫПОЛНЕНО (100%)

---

## 5.2 PERFORMANCE DEFAULTS ✅

### ✅ Выполнено
- [x] File Size Detection
- [x] maxRecords/maxRows лимит
- [x] Performance warnings
- [x] Fast-path оптимизация

**Статус**: ✅ ВЫПОЛНЕНО (100%)

---

## 5.3 TYPE SAFETY IMPROVEMENTS ✅

### ✅ Выполнено
- [x] Generic Type Parameters
- [x] TypeScript Definitions (index.d.ts)
- [x] Strict TypeScript support

**Статус**: ✅ ВЫПОЛНЕНО (100%)

---

# 🟢 БЛОК 6: ОПЕРАЦИОННАЯ ЗРЕЛОСТЬ (НЕДЕЛЬ 25-26)

## 6.1 GITHUB ECOSYSTEM

### 📋 Чек-лист
- [ ] Enable discussions
- [ ] Create issue templates (4 templates)
- [ ] Write CONTRIBUTING.md
- [ ] Write CODE_OF_CONDUCT.md
- [ ] Setup community management process
- [ ] Monthly community updates

**Статус**: ⏳ НЕ НАЧАТО

---

## 6.2 WEBSITE & BRANDING

### 📋 Чек-лист
- [ ] Design website
- [ ] Implement website (Next.js recommended)
- [ ] Deploy to GitHub Pages or Vercel
- [ ] Design logo
- [ ] Create branding guide
- [ ] Setup analytics (Google Analytics)
- [ ] Submit to search engines

**Статус**: ⏳ НЕ НАЧАТО

---

## 6.3 METRICS & MONITORING

### 📋 Чек-лист
- [ ] Setup analytics (npm, GitHub, website)
- [ ] Create KPI dashboard
- [ ] Track key metrics weekly
- [ ] Monthly review process
- [ ] Quarterly strategy review
- [ ] Public updates (transparency)

**Статус**: ⏳ НЕ НАЧАТО

---

# 📋 MASTER CHECKLIST (СВОДНЫЙ)

## ФАЗА 1: ДОКУМЕНТАЦИЯ (Неделя 1-4) ✅ 95%
- [x] 1.1 Интерактивный Playground (5-7 часов)
- [x] 1.2 Quick Start гайд (6-8 часов)
- [x] 1.3 10 Recipes (12-16 часов)
- [x] 1.4 Framework integration (16-20 часов)
- [x] 1.5 Troubleshooting guide (8-10 часов)
- **Статус**: ✅ ЗАВЕРШЕНО

## ФАЗА 2: ОЧИСТКА API (Неделя 5-8) ⏳ 10%
- [ ] 2.1 Function canonicalization (4-6 часов)
- [ ] 2.2 Options standardization (6-8 часов)
- [ ] 2.3 Function documentation (10-12 часов)
- **Статус**: ⏳ В ПРОЦЕССЕ

## ФАЗА 3: МАРКЕТИНГ (Неделя 9-12) ⏳ 10%
- [ ] 3.1 Dev.to статьи (12-16 часов)
- [ ] 3.2 Benchmarks (8-10 часов)
- [ ] 3.3 Comparison matrix (6-8 часов)
- [ ] 3.4 Social campaigns (10-12 часов)
- **Статус**: ⏳ НЕ НАЧАТО

## ФАЗА 4: ЭКОСИСТЕМА (Неделя 13-24) ⏳ 20%
- [x] jtcsv-excel package
- [x] jtcsv-tui package
- [ ] 4.1 Official integrations (16-20 часов)
- [ ] 4.2 Plugin marketplace (8-10 часов)
- [ ] 4.3 Community content (20-24 часов)
- **Статус**: ⏳ ЧАСТИЧНО

## ФАЗА 5: КРИТИЧЕСКИЕ ИСПРАВЛЕНИЯ ✅ 100%
- [x] 5.1 Error handling (8-10 часов)
- [x] 5.2 Performance defaults (4-6 часов)
- [x] 5.3 Type safety (6-8 часов)
- **Статус**: ✅ ЗАВЕРШЕНО

## ФАЗА 6: ОПЕРАЦИОННАЯ ЗРЕЛОСТЬ ⏳ 0%
- [ ] 6.1 GitHub ecosystem (4-6 часов)
- [ ] 6.2 Website & branding (16-20 часов)
- [ ] 6.3 Metrics & monitoring (4-6 часов)
- **Статус**: ⏳ НЕ НАЧАТО

---

# 🎯 ОБЩИЙ ПРОГРЕСС

| Фаза | Статус | Прогресс |
|------|--------|----------|
| Фаза 1: Документация | ✅ Завершено | 95% |
| Фаза 2: Очистка API | ⏳ В процессе | 10% |
| Фаза 3: Маркетинг | ⏳ Не начато | 10% |
| Фаза 4: Экосистема | ⏳ Частично | 20% |
| Фаза 5: Критические исправления | ✅ Завершено | 100% |
| Фаза 6: Операционная зрелость | ⏳ Не начато | 0% |

**Общий прогресс**: ~40%

---

# 🚀 СЛЕДУЮЩИЕ ШАГИ (Приоритеты)

## Немедленные действия (Эта неделя)
1. [ ] Начать Фазу 2.1 - Function canonicalization
2. [ ] Добавить deprecation warnings для aliases
3. [ ] Создать migration guide

## Короткосрочные (2-4 недели)
1. [ ] Завершить Фазу 2 - Очистка API
2. [ ] Начать Фазу 3 - Маркетинг
3. [ ] Опубликовать benchmarks

## Среднесрочные (1-3 месяца)
1. [ ] Завершить Фазу 3 - Маркетинг
2. [ ] Продолжить Фазу 4 - Экосистема
3. [ ] Начать Фазу 6 - Website

---

**Последнее обновление**: 25 февраля 2026  
**Следующий обзор**: После завершения Фазы 2 (Март 2026)
