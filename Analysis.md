# Aave V4 Permissionless Interface — требования проекта

Oct 7, 2026 · @Ihor

Цель — self-hosted permissionless-интерфейс к Aave V4 для каталога [pi.cp0x.com](https://pi.cp0x.com): прямые ончейн-операции без geo-блокировок, по модели существующих интерфейсов cp0x (референс по стеку и дизайну — [morpho.cp0x.com](https://morpho.cp0x.com/portfolio)). Открытого фронтенда для V4 не существует, официальный Aave Pro закрыт — пишем с нуля.

## 1. Контекст

Aave V4 запущен в mainnet Ethereum 30.03.2026 («controlled launch» с консервативными лимитами) и к сентябрю 2026 развёрнут также на Avalanche и Base; деплойменты расширяются постепенно по решениям governance. Это полный редизайн протокола: монолитный Pool из V3 заменён архитектурой Hub & Spoke.

Ключевые факты для нашего проекта:

- **pro.aave.com (Aave Pro)** — официальный интерфейс именно для V4; app.aave.com остаётся V3-интерфейсом и лишь ссылается на Aave Pro из market switcher. Aave Pro **не open source**: репозитория нет, в отличие от [aave/interface](https://github.com/aave/interface) (V3) и устаревшего aave-ui (V1/V2).
- По заявлению разработчиков Aave Labs, весь Aave Pro построен на **публичных SDK и API** — т.е. функционально всё, что делает Pro, воспроизводимо сторонним интерфейсом.
- Официальные интерфейсы Aave блокируют пользователей по гео и по адресам (compliance-скрининг на фронтенде). Сам протокол permissionless — блокировка существует только на уровне UI/API.
- Вывод: для V4 нельзя форкнуть готовый фронтенд, как мы могли бы для V3. Интерфейс пишется с нуля, но слой данных и транзакций полностью документирован (контракты + GraphQL API), поэтому объём работы — это UI + клиентский data-layer, а не reverse engineering.

## 2. Экосистема V4: что доступно

Всё необходимое для стороннего интерфейса опубликовано. Критичная зависимость одна — хостируемый GraphQL API, и именно её мы обходим прокси.

| Компонент | Где | Лицензия | Роль для нас |
| --- | --- | --- | --- |
| Контракты V4 | [aave/aave-v4](https://github.com/aave/aave-v4) | BUSL-1.1 | Источник ABI и интерфейсов (ISpoke, IHub, position managers). BUSL ограничивает редеплой протокола, не взаимодействие с задеплоенными контрактами |
| TypeScript/React SDK (AaveKit) | [aave/aave-v4-sdk](https://github.com/aave/aave-v4-sdk): @aave/client, @aave/react | MIT | Опционально. Вся «магия» SDK живёт в хостируемом API — для ончейн-first ядра SDK не нужен, полезен для фич фазы 2 через прокси |
| GraphQL API | [api.v4.aave.com/graphql](https://api.v4.aave.com/graphql) | публичный, без ключей | Данные, которых нет ончейн (история, активность, fiat-курсы). Хостится Aave Labs → может блокироваться по гео → только через наш прокси |
| Address book | [aave-dao/aave-address-book](https://github.com/aave-dao/aave-address-book) (npm @aave-dao/aave-address-book) + статический JSON [assets.aave.com/address-book](https://assets.aave.com/address-book/releases/latest/manifest.json) | MIT | Канонические адреса: AaveV4Ethereum, AaveV4EthereumPositionManagers и т.д. Генерация нашего deployments-конфига |
| Foundry template | [aave/aave-v4-foundry-template](https://github.com/aave/aave-v4-foundry-template) | MIT | Примеры ончейн-чтения позиций; основа для хелпер-контракта (см. §4) |
| Документация | [aave.com/docs/aave-v4](https://aave.com/docs/aave-v4) (каждая страница доступна как .md) | — | Все вкладки примеров содержат вариант Solidity — прямые вызовы контрактов задокументированы наравне с API |
| V3-интерфейс | [aave/interface](https://github.com/aave/interface) | — | Не переиспользуется как код (data-layer V3-специфичен: UiPoolDataProvider, aave-utilities), но референс паттернов: tx-flow, approvals, IPFS-деплой, wallet-стек |

Деплойменты на 10.2026: **Ethereum** (хабы Core, Plus, Prime + хаб USDG; 11+ спок, в т.ч. Main, спецспоки Lido/EtherFi/Kelp/Ethena/Lombard), **Avalanche** (хаб Core: споки Main, Forex, AVAX Correlated), **Base**. Оракул — только Chainlink. Список растёт; интерфейс должен быть config-driven, а не захардкожен.

## 3. Архитектура протокола (Hub & Spoke)

Пользователь взаимодействует только со Spoke; Hub — внутренний слой ликвидности. Это главное отличие от V3, определяющее и data-layer, и UX интерфейса.

&#91;embedded content: Hub & Spoke · потоки supply и borrow идут через спок\]

Все пользовательские операции проходят через спок; хаб выдаёт спокам кредитные и дебетные линии и ведёт учёт в shares.

- **Hub** — иммутабельный контракт ликвидности и учёта per-chain. Держит hub assets (ERC-20, адресуются по `assetId`), выдаёт спокам кредитные/дебетные линии с лимитами, ведёт shares-учёт (`previewAddByShares` / `previewDrawByShares` конвертируют shares ↔ amount с учётом процентов). На одной сети несколько хабов (Ethereum: Core, Plus, Prime, USDG).
- **Spoke** — точка входа пользователя: свой набор reserves (`reserveId` → hub asset), свои риск-параметры (collateral factor, лимиты, dynamic config), свой оракул (`IAaveOracle`, Chainlink). E-mode из V3 заменён специализированными споками (Forex, Correlated и т.п.).
- **Reserve** — hub asset в рамках конкретного спока (связка `reserveId` ↔ `assetId` + hub).
- **Позиции spoke-scoped**: `UserPosition {drawnShares, premiumShares, premiumOffsetRay, suppliedShares, dynamicConfigKey}` хранится в споке per-reserve. Глобального `getUserAccountData` по всем рынкам, как в V3, нет — health factor считается внутри каждого спока. UX: дашборд = список позиций по спокам, у каждой свой HF.
- **Risk premium** — надбавка к базовой ставке заимствования, зависящая от состава коллатерала пользователя. Нужно отображать: итоговая ставка = base rate (hub) + premium (per-user).
- **Position managers** — контракты, действующие от имени пользователя после `spoke.setUserPositionManager(manager, true)` (есть подпись-авторизация). Встроенные Giver/Taker зарегистрированы на каждом споке; `NativeTokenGateway` — для операций нативным ETH/AVAX (wrap/unwrap). Адреса — в поле chain у спока и в address book (`AaveV4EthereumPositionManagers`).
- **Tokenization Spokes** — ERC-4626 обёртки supply-позиций (аналог aToken как vault). Для MVP не обязательны.

| Контракт / интерфейс | Путь в aave/aave-v4 | Что даёт интерфейсу |
| --- | --- | --- |
| ISpoke | src/spoke/interfaces/ISpoke.sol | Все reads по рынкам и позициям + write-операции пользователя |
| IHub, IHubBase | src/hub/interfaces/ | Shares→amount конвертация, hub assets, ставки, лимиты спок |
| IAaveOracle (per-spoke) | src/… (spoke-scoped) | Цены активов (USD) для сумм и HF |
| IGiverPositionManager / ITakerPositionManager | src/position-manager/interfaces/ | Делегированные операции; нужны для gateway-флоу |
| NativeTokenGateway | src/position-manager/ | Supply/withdraw/repay нативным токеном |
| Config engine / access | src/config-engine/, src/access/ | Не используется интерфейсом (governance-инструментарий) |

## 4. Стратегия данных: ончейн-first

Принцип: всё, что нужно для совершения операций и оценки риска, читается напрямую из контрактов через RPC; хостируемый API — только для косметики и истории, через наш прокси, с graceful degradation (интерфейс полностью рабочий при недоступном API).

**Читается ончейн (ядро, MVP):**

- список reserves спока, параметры резервов, caps, utilization;
- ставки supply/borrow (interest rate model хаба) → текущие APY считаются на клиенте из ончейн-ставок;
- позиции пользователя: supplies, borrows, collateral-флаги, HF, risk premium (`getUserAccountData`);
- цены — spoke-scoped `IAaveOracle` (Chainlink, USD) → суммы в USD без API;
- балансы и allowance ERC-20, баланс нативного токена.

Всё батчится через **Multicall3** (задеплоен на всех целевых сетях): один RPC-запрос на экран. Дорогие циклы (обход всех reserves × все споки) выносим в собственный **view-хелпер контракт** (аналог UiPoolDataProvider из V3, которого в V4 нет): один `eth_call` возвращает агрегат по споку. База — примеры из aave-v4-foundry-template (UserPositions). Деплой хелпера — наш, лицензионно чистый (вызывает BUSL-контракты, не копирует их). До его деплоя — Multicall3.

**Доступно только через API (не блокирует MVP):**

- исторические ряды: APY history, user summary history, цены;
- activity feed (история транзакций пользователя);
- fiat-курсы кроме USD, иконки/метаданные токенов (иконки лучше захостить локально);
- агрегированные кросс-чейн выборки и сортировки, swap-квоты.

**Выбор RPC пользователем** — обязательное требование: дефолтный список публичных RPC per-chain (несколько, с fallback-ротацией) + поле «свой RPC» с сохранением в localStorage. Публичные RPC тоже могут блокировать по гео — наш прокси выставляет и RPC-fallback endpoint (см. §7).

## 5. Функциональные требования

MVP = паритет с базовыми операциями Aave Pro без swap/истории; каждая функция работает только на ончейн-данных.

**MVP (фаза 1):**

1. Выбор сети → хаба → спока (config-driven; Ethereum, Avalanche, Base на старте).
2. Markets: таблица reserves спока — asset, supply APY, borrow APY (base + max premium), supplied/borrowed totals, caps, utilization, collateral factor, статус (frozen/paused).
3. Страница актива: параметры резерва, кривая ставок (из ончейн IR-модели), лимиты.
4. Dashboard: позиции по всем спокам выбранной сети — supplies (balance, interest, collateral-флаг), borrows (debt, rate), per-spoke HF, risk premium, borrowing power.
5. Операции: approve (+ permit, где токен поддерживает) → supply, withdraw (max), borrow, repay (max/full), collateral toggle. Нативный токен — через NativeTokenGateway (двухшаговый флоу: setUserPositionManager → операция; подпись вместо tx, где возможно).
6. Кошельки: injected (EIP-6963) + WalletConnect v2. Read-only режим по введённому адресу (watch mode).
7. Настройки RPC (см. §4), slippage/gas — стандартные настройки tx.
8. Health factor simulation: предпросмотр HF до подтверждения любой операции (считаем на клиенте из ончейн-данных — паритет с официальным UI обязателен).
9. Никаких трекеров, аналитики, geo-чеков, скрининга адресов. Дисклеймер об использовании протокола на свой риск.

**Фаза 2:**

- история позиций и APY-графики (через прокси к API, позже — собственный индексер по событиям);
- activity feed; incentives/rewards claim; GHO/sGHO (supply, savings);
- миграция позиций V3 → V4; ликвидационный монитор.

**Фаза 3 (опционально):**

- swap-фичи (collateral swap, repay with collateral) через агрегатор за прокси;
- мультичейн-агрегированный портфель; уведомления по HF.

**Вне scope:** governance, staking/Umbrella, Horizon/RWA, создание спок.

## 6. Справочник ончейн-вызовов

Точные сигнатуры и структуры — из интерфейсов в aave/aave-v4 (пиновать коммит, соответствующий mainnet-деплою); ниже — рабочая карта вызовов, подтверждённая [официальной документацией](https://aave.com/docs/aave-v4/positions/fetch) (вкладки Solidity).

**Чтение (view, батчится Multicall3):**

| Вызов | Контракт | Назначение |
| --- | --- | --- |
| `getReserveCount()` | Spoke | Число reserves для итерации |
| `getReserve(reserveId)` | Spoke | Параметры резерва: underlying, hub, assetId, конфиг |
| `getUserPosition(reserveId, user)` | Spoke | Shares-позиция: suppliedShares, drawnShares, premiumShares, dynamicConfigKey |
| `getUserAccountData(user)` | Spoke | Агрегат риска: healthFactor, riskPremium, avgCollateralFactor, totalCollateralValue, totalDebtValue |
| `isBorrowing(reserveId, user)` / `isUsingAsCollateral(reserveId, user)` | Spoke | Флаги позиции |
| `previewAddByShares(assetId, shares)` | Hub (IHubBase) | suppliedShares → amount с процентами |
| `previewDrawByShares(assetId, shares)` | Hub (IHubBase) | drawnShares → долг с процентами |
| ставки / IR-модель hub asset | Hub | Текущие rate'ы для APY (имена методов — по IHub при имплементации) |
| цены reserve | Spoke-scoped IAaveOracle | USD-цены (Chainlink) |
| кредитные линии спок | Hub | drawn/supplied по спокам — для caps и utilization |

**Запись (от пользователя):**

| Операция | Маршрут | Примечания |
| --- | --- | --- |
| Supply ERC-20 | `approve` (или permit) → метод supply спока | reserveId + amount |
| Withdraw | метод withdraw спока | max-withdraw: предварительно previewAddByShares по всем shares |
| Borrow | метод borrow спока | предпросмотр HF обязателен |
| Repay | `approve` → метод repay спока | full repay: previewDrawByShares + буфер на начисление за блок |
| Collateral toggle | setUsingAsCollateral на споке | влияет на HF — предпросмотр |
| Операции нативным токеном | NativeTokenGateway | требует `setUserPositionManager(gateway, true)` (tx или подпись) |
| Делегирование | `setUserPositionManager(manager, bool)` + `approveBorrow` на Taker | фаза 2+ |

Правила клиента: суммы — bigint (viem), RAY-математика (1e27) и округления — зеркально контрактным либам; unit-тесты сверяют наши вычисления HF/APY с ответами api.v4.aave.com на одинаковом блоке (API как эталон в CI, не в рантайме).

## 7. GraphQL API и прокси-слой

API закрывает «надстроечные» данные; весь трафик к инфраструктуре Aave Labs идёт через наш сервер, чтобы гео-блок API не отражался на пользователе.

&#91;embedded content: поток данных · ончейн напрямую, API за прокси\]

Верхний путь — единственный обязательный; нижний включается только для фич фазы 2 и молча деградирует при ошибках.

**Что известно об API:**

- Endpoint: `https://api.v4.aave.com/graphql` (V3-аналог — api.v3.aave.com). Публичный, без ключей и регистрации; есть machine-readable описание транспорта: `https://aave.com/openapi.json`.
- Схема покрывает: hubs/spokes/reserves, userPositions / userSupplies / userBorrows / userSummary(+History), activities, цены и exchange rates, историю APY, а также server-side построение транзакций (этим пользуется SDK; мы транзакции строим сами, клиентски).
- Фрагменты и типы из доков (UserPosition, Reserve, Erc20Amount и т.д.) переносимы напрямую — можно генерировать типы codegen'ом по интроспекции.

**Прокси (наш сервер, nginx/caddy):**

| Маршрут | Upstream | Политика |
| --- | --- | --- |
| `/api/aave/graphql` | api.v4.aave.com/graphql | POST passthrough; кэш коротких TTL для идентичных запросов (история, markets) |
| `/api/rpc/{chain}` | пул публичных RPC | fallback, когда у пользователя блокируются и дефолтные RPC; rate-limit per-IP |
| `/api/assets/*` | локально | иконки токенов, статические метаданные — без обращений к CDN Aave |

Требования к прокси: без логирования IP и тел запросов; CORS только на наши домены; таймауты и circuit breaker — ошибки API не должны вешать UI (фронт обязан работать при 5xx от прокси). Заголовки, идентифицирующие пользователя, не форвардятся.

Риск: Aave Labs может закрыть/ограничить публичный API или начать резать датацентровые IP — тогда фичи фазы 2 деградируют до ончейн-данных; ядро не страдает. Долгосрочный ответ — собственный индексер событий спок/хабов (ClickHouse/Postgres + Go-инжестор), он же убирает последнюю зависимость от Aave-инфраструктуры.

## 8. Структура проекта и стек

Стек — тот же класс, что у morpho.cp0x.com: статический SPA без серверного рендеринга (требование IPFS-деплоя), минимум зависимостей.

- **TypeScript + React 18 + Vite** (статический build, hash-роутинг или SPA-fallback под IPFS-гейтвеи);
- **viem + wagmi v2** — RPC, кодирование вызовов, кошельки; **@tanstack/react-query** — кэш ончейн-данных (ключи: chain / spoke / block);
- ABI — vendored из aave/aave-v4 (пин коммита), типизация abitype; адреса — codegen из JSON address book;
- без Next.js, без analytics-SDK, без внешних шрифтовых/иконочных CDN (всё в бандле).

```
aave-v4-interface/
├─ src/
│  ├─ config/
│  │  ├─ chains.ts            # сети, дефолтные RPC, explorer'ы
│  │  └─ deployments/         # сгенерировано из address book: хабы, споки, gateways per chain
│  ├─ abi/                    # ISpoke, IHub, IAaveOracle, NativeTokenGateway, Multicall3
│  ├─ protocol/               # слой протокола (чистый TS, без React)
│  │  ├─ reads/               # markets, positions, prices, rates (multicall-агрегаторы)
│  │  ├─ writes/              # построение tx: supply/withdraw/borrow/repay/collateral/gateway
│  │  ├─ math/                # RAY/shares, APY из rate, HF-симуляция
│  │  └─ types.ts
│  ├─ api/                    # опциональный клиент прокси-GraphQL (фаза 2), isolated
│  ├─ hooks/                  # react-query обёртки над protocol/
│  ├─ features/               # markets/, asset/, dashboard/, actions/ (модалки операций), settings/
│  ├─ components/             # UI-кит (дизайн задаётся отдельным промптом)
│  └─ app/                    # роутер, провайдеры (wagmi, query), error boundaries
├─ contracts/                 # (опц.) view-хелпер на Foundry + скрипты деплоя
├─ proxy/                     # конфиг nginx/caddy + docker-compose
└─ scripts/                   # codegen деплойментов из address book, сверка с governance
```

Границы модулей: `protocol/` не импортирует React и не знает про API; `api/` не используется в критических путях; `features/` зависят только от hooks. Это позволяет отдать дизайн и вёрстку ИИ-модели отдельными промптами, не трогая слой данных.

## 9. Деплой и дистрибуция

Модель — как у официального V3-интерфейса (он сам деплоится на IPFS) и остальных интерфейсов cp0x:

1. CI собирает статический бандл; артефакт воспроизводим (lock-файлы, фиксированный toolchain).
2. Публикация в IPFS: собственная нода + сторонний pinning (минимум два провайдера); CID каждого релиза публикуется в репозитории/каталоге.
3. Домен `aave.cp0x.com` (или `aave-v4.cp0x.com`) → DNSLink/гейтвей; дополнительно ENS-имя с contenthash как цензуроустойчивый вход.
4. Прокси (§7) — наш сервер, отдельный от хостинга фронта; фронт работает и без него.
5. Запись в каталоге pi.cp0x.com: домен + IPFS CID + ссылка на репозиторий.

Репозиторий — публичный (MIT), сборка из исходников воспроизводима: это и есть «permissionless»-гарантия — любой может поднять свой инстанс.

## 10. Риски и открытые вопросы

| Риск / вопрос | Оценка | Действие |
| --- | --- | --- |
| Протокол в фазе controlled rollout: добавляются хабы/споки, risk stewards меняют параметры | высокая вероятность, низкий ущерб | Config-driven деплойменты + все параметры читать live ончейн, не кэшировать в бандле |
| Shares/RAY-математика и premium: расхождение наших расчётов HF/ставок с контрактами | средний | CI-сверка с API и с eth\_call на одном блоке; переиспользовать формулы из контрактных либ |
| Отсутствие официального view-data-provider: N вызовов на экран | низкий | Multicall3 сразу; свой хелпер-контракт после MVP |
| API закроют/ограничат | средний | Фичи фазы 2 деградируют; план Б — собственный индексер событий |
| BUSL-1.1 контрактов | нет риска для UI | Мы не редеплоим протокол; наш код MIT. Хелпер-контракт пишем сами, не копируя BUSL-код |
| Товарный знак Aave | средний | Не использовать логотип/бренд как свой; нейминг вида «Aave V4 interface by cp0x», явный дисклеймер о неаффилированности |
| Точные сигнатуры write-методов спока и флоу gateway-подписей | уточнить | Снять с ISpoke/Gateway на пинованном коммите + трассировка транзакций pro.aave.com на mainnet |
| Есть ли официальный subgraph/индексер V4 | уточнить | Проверить The Graph; влияет только на фазу 2 |
| Incentives/rewards в V4 (контракты клейма) | уточнить | Докстраница liquidity/incentives + address book |

## 11. Источники

- [Aave V4 docs](https://aave.com/docs/aave-v4) — обзор Hub & Spoke; разделы [Hubs](https://aave.com/docs/aave-v4/liquidity/hubs), [Spokes](https://aave.com/docs/aave-v4/liquidity/spokes), [User Positions](https://aave.com/docs/aave-v4/positions/fetch), [Position Managers](https://aave.com/docs/aave-v4/positions/managers), [Solidity getting started](https://aave.com/docs/aave-v4/getting-started/solidity)
- [GraphQL API v4](https://api.v4.aave.com/graphql) · [OpenAPI-описание](https://aave.com/openapi.json) · [индекс документации (llms.txt)](https://aave.com/docs/llms.txt)
- Репозитории: [aave/aave-v4](https://github.com/aave/aave-v4) (BUSL) · [aave/aave-v4-sdk](https://github.com/aave/aave-v4-sdk) (MIT) · [aave-dao/aave-address-book](https://github.com/aave-dao/aave-address-book) · [aave/aave-v4-foundry-template](https://github.com/aave/aave-v4-foundry-template) · [aave/interface](https://github.com/aave/interface) (V3)
- Запуск и статус: [Aave V4 is Live on Ethereum (Aave blog, 30.03.2026)](https://aave.com/blog/aave-v4-live-ethereum) · [Aave Pro User Guide](https://aave.com/blog/aave-pro-user-guide) · [The Defiant: V4 launch](https://thedefiant.io/news/defi/aave-v4-launches-on-ethereum-mainnet) · [The Block: hub-and-spoke launch](https://www.theblock.co/post/395617/aave-v4-launches-ethereum-mainnet) · [changelog деплойментов](https://aave.com/docs/resources/changelog)
- Разбор контрактов: [Anatomy of the Aave v4 contracts (jeancvllr)](https://jeancvllr.medium.com/anatomy-of-the-aave-v4-contracts-364fa3189d04) · [Aave v4 Architecture (James Bachini)](https://jamesbachini.com/aave-v4-architecture/)
