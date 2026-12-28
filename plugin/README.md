# capyland-elections

Плагін виборів для Purpur 26.2 (Java 25). Гравець пише `/vybory` на дільниці й голосує в діалогах.

## Збірка й тести
```bash
# з кореня репозиторію
docker run --rm -v "$PWD":/src -w /src/plugin eclipse-temurin:25-jdk ./gradlew build --no-daemon
```
Jar: `plugin/build/libs/`.

## Наскрізний тест
`e2e/run.mjs` піднімає тимчасовий сервер у Docker (без відкритих портів), а бот голосує справжніми пакетами гри.
Потрібна **порожня окрема** тека, де лежать `server.jar` (Purpur 26.2) і `plugins/<наш jar>`. Тест створює в ній світ і налаштування.
```bash
node plugin/e2e/run.mjs /шлях/до/теки 776   # 776 — протокол Minecraft 26.2
```

## Тестові вибори
Поки немає синхронізації з API, вибори завантажуються лише з файлу: `-Dcapyelections.dev=/шлях/dev.json`.
Формат: `{"config": <ElectionConfig>, "candidates": [<Candidate>]}`. Плагін попереджає про це в консолі.
