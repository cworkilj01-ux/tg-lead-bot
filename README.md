# Переходник Facebook → Telegram-бот (Lead при нажатии Start)

Путь: реклама → `https://ВАШ-ДОМЕН` → **сразу бот** (без страницы) → **Start** → событие **Lead** в Meta.
При переходе сервер незаметно сохраняет fbclid, чтобы Lead связывался с рекламой.

## Переменные (Netlify → Keys and secrets)
| Переменная | Что вписать |
|---|---|
| `TELEGRAM_BOT_TOKEN` | токен бота от @BotFather |
| `META_PIXEL_ID` | ID пикселя / набора данных (без отметки Secret) |
| `META_CAPI_TOKEN` | маркер Conversions API |
| `PUBLIC_BASE_URL` | адрес сайта, например `https://pravo-tg.netlify.app` |
| `TELEGRAM_WEBHOOK_SECRET` | придумайте: латиница и цифры, 20+ символов |
| `CHANNEL_URL` | (необязательно) ссылка на канал — кнопка в приветствии |
| `MANAGER_URL` | (необязательно) ссылка на юриста, например `https://t.me/username` |
| `ADMIN_KEY` | пароль к CRM и для `/start КЛЮЧ` в боте (латиница и цифры) |
| `META_TEST_EVENT_CODE` | только на время проверки (Events Manager → Test Events) |

## Адреса
- Ссылка для рекламы: `https://ВАШ-ДОМЕН` (или `/go`) — сразу открывает бота
- Настройка (один раз и после смены токена): `/telegram/setup?secret=ВАШ_TELEGRAM_WEBHOOK_SECRET`
- Webhook: `/telegram/webhook` (проверяет секрет)

## Как обновить токены
Netlify → Keys and secrets → изменить значение → Deploys → Trigger deploy → снова открыть `/telegram/setup?secret=...`.

## CRM
- Страница: `https://ВАШ-ДОМЕН/crm.html` (вход по `ADMIN_KEY`).
- Уведомления о лидах приходят **в этого же бота**: отправьте ему `/start ВАШ_ADMIN_KEY` — бот запомнит вас как администратора.
- Сообщения клиентов приходят вам в бота. Нажмите «Ответить» на сообщении — ответ уйдёт клиенту.
- `/stats` в боте — статистика за день.
- Метки в «Параметри URL» объявления (необязательно): `g=men&ad={{ad.id}}&cmp={{campaign.name}}`
