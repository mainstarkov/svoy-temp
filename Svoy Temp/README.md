# Свой темп

**Версия 1.50.0 для Android, сборка 222.** Спортсмен находит тренера по виду спорта или станции метро и отправляет заявку. Тренер видит заявки, предлагает время и цену и ведёт расписание.

| Раздел | Веб-версия | Android 8.0 и новее |
| --- | --- | --- |
| Спортсмен | [Найти тренера](https://svtp.duckdns.org/) | [Скачать «Свой темп»](https://svtp.duckdns.org/app-updates/athlete-222.apk) |
| Тренер | [Открыть кабинет тренера](https://coach.svtp.duckdns.org/) | [Скачать «Тренерскую»](https://coach.svtp.duckdns.org/app-updates/coach-222.apk) |
| Администратор | [Войти в админку](https://a.a.a.svtp.duckdns.org/auth/start) | Вход через браузер |

## Как устроен проект

| Каталог | Назначение |
| --- | --- |
| [`android/`](./android/) | Общий проект на Java. Параметр `coachEdition` выбирает приложение, его идентификатор, ресурсы и доступные действия. |
| [`aspart-house/`](./aspart-house/) | Сайт, кабинет администратора, стили, обучение, мини-игры и общая схема метро. |
| [`coach-web/`](./coach-web/), [`auth-web/`](./auth-web/) | Вход для тренеров и готовый веб-интерфейс авторизации. |
| [`server/`](./server/) | API на Go. Точка входа в `main.go`, маршруты в `routes.go`, профили в `profile.go`, занятия в `bookings.go`, переписка в `chat*.go`, работа с SQLite в `database.go`. |
| [`server/auth/`](./server/auth/) | Отдельный сервис на Go для входа, второго фактора, аккаунтов и сессий. |
| [`server/cmd/`](./server/cmd/) | Сервисы на Go для ограничения запросов, работы с картой 2ГИС и оповещения об обновлениях Android. |
| [`map/`](./map/), [`public/`](./public/) | Карта, видеоподсказки Рико и справочник имён. |
| [`ops/phone/`](./ops/phone/) | Служебная проверка доступности отправителя SMS.RU на Python 3. |

Веб-файлы соответствуют сайту на момент подготовки версии 1.50.0. Исходники Go включают изменения недельной активности и авторизации, которые на момент публикации ещё не были развёрнуты на сервере.

## Проверка и запуск

Понадобится Go 1.26.11. Выполните команды из папки `Svoy Temp`.

```sh
(cd server && go test ./... && go vet ./...)
(cd server/auth && go test ./... && go vet ./...)
(cd ops/phone && python3 -B -m unittest)
mkdir -p var
```

Запустите каждый процесс в отдельном терминале из папки `Svoy Temp`. Используйте пустой каталог `var` для локальных данных.

**Авторизация**

```sh
ROOT="$PWD"
cd server/auth
PORT=4173 AUTH_STATIC_DIR="$ROOT/auth-web" ACCOUNT_STORE="$ROOT/var/accounts.json" go run .
```

**Сайт и API**

```sh
ROOT="$PWD"
cd server
PORT=4182 SVOY_SITE_DIR="$ROOT/aspart-house" LINE_ORIGIN=http://127.0.0.1:4173 ASPART_DB="$ROOT/var/site.db" SVOY_CHAT_FILES_DIR="$ROOT/var/chat" go run .
```

**Кабинет тренера**

```sh
ROOT="$PWD"
cd server
PORT=4183 SVOY_COACH_DIR="$ROOT/coach-web" SVOY_API_ORIGIN=http://127.0.0.1:4182 go run . coach-gateway
```

Откройте [сайт](http://127.0.0.1:4182/) или [кабинет тренера](http://127.0.0.1:4183/). Для полной установки настройте HTTPS, раздачу `/map/` из каталога `map/` и `/app-updates/` из отдельного каталога выпусков. Пути `/map/dgis/` обслуживает `server/cmd/tiles` на порту 19482 с собственным ключом в `/opt/svoy-temp/2gis.key`. Почта, СМС и отправка уведомлений требуют отдельных настроек провайдеров.

## Сборка Android

Откройте `android/` в Android Studio с Android SDK 35 и JDK 17 или совместимой JBR. Сохраните соседний каталог `aspart-house/`. При сборке Gradle забирает из него схему метро.

```sh
cd android
./gradlew :app:assembleDebug
cp app/build/outputs/apk/debug/app-debug.apk ../athlete.apk
./gradlew -PcoachEdition=true :app:assembleDebug
cp app/build/outputs/apk/debug/app-debug.apk ../coach.apk
```

Для уведомлений Firebase добавьте собственный `android/app/google-services.json` для обоих идентификаторов пакета. Без этого файла приложения собираются с отключённой регистрацией в Firebase. Для обновления уже установленной сборки нужна та же подпись. Ключи, настройки провайдеров, базы пользователей и сообщения в репозиторий не входят.
