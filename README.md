# Тропа Кавказа — Render + Neon

Отдельная версия для размещения в интернете. Исходная локальная версия не изменяется.

## Render Web Service (Free)

- Root Directory: пусто
- Build Command: `npm ci --include=dev && npm run build`
- Start Command: `npm start`
- Health Check Path: `/healthz`
- Node.js: 24 (файл `.node-version`)

Переменные окружения: `DATABASE_URL` (прямая строка Neon с sslmode=require), `SESSION_SECRET` (случайный секрет длиной не менее 32 символов), `DEMO_PASSWORD` и `ADMIN_PASSWORD` (два разных случайных пароля длиной от 16 символов и не более 72 байт), `NODE_ENV=production`. PORT задаёт Render.

На первом старте скрипт автоматически создаёт схему, четыре маршрута, восемь будущих выездов, пять демонстрационных аккаунтов и одну заявку. На следующих стартах сохраняет данные; не запускайте старые SQL-скрипты. Требуется новая пустая база Neon. Изменение паролей в переменных после первой инициализации не обновляет существующие хеши.

Аккаунты: buyer@demo.test, consultant@demo.test, operator@demo.test, accountant@demo.test — DEMO_PASSWORD; admin@demo.test — ADMIN_PASSWORD. Передавайте пароли только преподавателю приватно. Не используйте реальные персональные данные. Загруженные изображения сохраняются в PostgreSQL, исходные иллюстрации — в public/img. Следите за лимитом хранения Neon.

Не добавляйте реальные секреты в Git. Проверяйте логи Render и /healthz. Бесплатный Render может засыпать после бездействия.

## Тесты

Для сквозных тестов используйте отдельную базу с именем, оканчивающимся на `_test`, предварительно инициализированную через `node scripts/setup.js` с её DATABASE_URL и теми же DEMO_PASSWORD, ADMIN_PASSWORD. Затем задайте TEST_DATABASE_URL и SESSION_SECRET, выполните `npm test`. Не запускайте тесты на рабочей облачной базе. Проверки изображений: `node --test tests/tour-image.test.js tests/db-image.test.js`.
