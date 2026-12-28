# Сайт і API

SvelteKit 3, PostgreSQL. Вхід через core-api CapyLand, членство в ЦВК сайт веде сам.

## Змінні середовища
| Змінна | Що |
|---|---|
| `ORIGIN` (під час збірки) | Адреса сайту. Без неї форми не працюватимуть |
| `DATABASE_URL` | База від імені `capygov_app` |
| `MIGRATE_DATABASE_URL` | База від імені `capygov_owner`, лише для міграцій під час запуску |
| `CORE_API_URL`, `SSO_CLIENT_SECRET` | core-api і спільний із ним секрет (`Sso__Clients__capygov__Secret`, від 32 символів) |
| `SSO_LOGIN_URL` | Сторінка підтвердження входу: `https://capyland.net/sso/gov` |
| `AUDIT_DISCORD_WEBHOOK` | Необов'язково. Сюди йде останній хеш журналу |

Користувачів бази створюють один раз, команди є на початку `../db/001_init.sql`.

## Команди
```bash
npm test                 # тести на тимчасовому Postgres у Docker
npm run check            # типи
docker build -f web/Dockerfile --build-arg ORIGIN=https://... .   # з кореня репозиторію
```
У контейнері, кожна дія потрапляє в журнал:
```bash
npm run cli cvk-list
npm run cli cvk-add <нік>                       # гравець має бути зареєстрований на capyland.net
npm run cli cvk-remove <нік>
npm run cli plugin-key <публічний ключ>         # ключ плагін пише в лог під час запуску
npm run cli verify-audit
```
