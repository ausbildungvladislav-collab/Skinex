# SKINEX

SKINEX is a virtual skin-token exchange. Credits and tokens stay inside this app; there are no deposits, withdrawals, real money, or game-inventory connections. Amounts are stored as integer virtual credits. Orders are matched by the server inside SQLite transactions.

## Requirements

- Node.js 20 or newer
- npm

## Local setup

1. Install Node.js from nodejs.org and verify with node -v and npm -v.
2. Open a terminal in this project folder and run npm install.
3. Copy backend/.env.example to .env in the project root. Set a long random JWT_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD. Set DATABASE_PATH=./backend/data/skinex.sqlite.
4. Run npm start (or npm run dev for watch mode). On Windows, double-click `start-skinex.cmd` to start the backend and open the site.
5. Open http://localhost:3000. Do not open index.html directly: the browser needs the Express server for `/api` requests, otherwise registration/login shows a network error. Use the configured admin email and password to sign in; the server creates or provisions that admin account at startup. Other registrations receive the configured starting virtual credits.

## API and trading check

- Health: GET /api/health
- Register: POST /api/auth/register with JSON username, email and password.
- Email login: POST /api/auth/login with email and password; send the returned token as Authorization: Bearer TOKEN. On each visit the frontend reloads the account from SQLite; while open it refreshes `/api/me`, the profile, and portfolio every 4 seconds. Socket.IO pushes trade and market changes immediately, with polling as a fallback if the socket disconnects. The token is the only account value kept in browser storage.
- Create a token with POST /api/assets using multipart fields name, ticker, description, price, supply and optional image. Creator receives all initial tokens.
- Place a limit order with POST /api/orders, JSON ticker, side, quantity and price (price and quantity are integers).
- Inspect /api/markets/TICKER/orderbook, /trades, /candles, GET /api/orders/mine and GET /api/portfolio. Cancel an open order with DELETE /api/orders/ID.

## GitHub

1. Create a new empty repository on GitHub.
2. In this directory run git init, git add ., git commit -m "Build SKINEX virtual exchange", git branch -M main, git remote add origin https://github.com/YOUR_NAME/YOUR_REPO.git and git push -u origin main.
3. Keep .env, SQLite files and uploaded files out of Git (the provided .gitignore does this).

## Render Free deployment

1. Push the repository to GitHub and create a Render Web Service from that repository (or use the included render.yaml Blueprint).
2. The service uses npm install, npm start and /api/health. Add ADMIN_EMAIL and a strong ADMIN_PASSWORD in Render environment settings. Render generates JWT_SECRET from the Blueprint.
3. Deploy, open the assigned URL, check /api/health, register a normal user, create a token, then try a sell order followed by a crossing buy order.

SQLite persistence warning: Render Free does not provide a persistent disk for this service. The included Render config points SQLite at /tmp/skinex.sqlite, which can be erased on restart or deploy. Do not treat this as durable production storage. Before a restart, run npm run backup -- ./backups in an environment that can access the database; download and keep the resulting SQLite file somewhere durable. To restore locally, stop the app, put the backup at DATABASE_PATH, then start again. On Render Free, a backup made in the instance is also ephemeral, so copy it out before restart. For durable hosting, move to a persistent paid disk or a managed database and adapt SQLite-specific storage accordingly.

## Backup, restore and tests

- Create a consistent online backup: npm run backup -- ./backups. The app reads DATABASE_PATH from the root .env file and writes a timestamped SQLite file to ./backups.
- Restore without overwriting an existing database: npm run restore -- ./backups/skinex-BACKUP.sqlite ./backend/data/skinex-restored.sqlite. The command checks SQLite integrity, writes a new file, and refuses to replace an existing destination. Update DATABASE_PATH in .env to the restored file before starting the server.
- Keep an off-host copy of backups. On Render Free, both the database and backup directory inside the service are ephemeral; export the backup file out of the instance before a restart or deploy.
- Trading integration tests: npm test. They use a temporary isolated database.

## Admin panel

The Admin navigation appears only for an account whose role was assigned by the server's `ADMIN_EMAIL` configuration. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before starting the server; the server creates or provisions that admin account. The frontend cannot grant itself admin rights.

The panel reads `/api/admin/dashboard` for market totals and 24H/7D/30D/ALL series, and includes searchable user and token tables, user portfolios/operation history, order and trade filters, token moderation, fee/registration settings, and system/audit logs. Suspending a player blocks further authenticated actions, disconnects their sockets, cancels their open orders and returns reserves. Hiding a token cancels its open orders and returns reserves; completed trades and user financial history remain stored. Every administrator moderation/settings action is written to SQLite `admin_audit` and shown in the Audit log. There are no admin endpoints to edit or erase executed trades or user balances.

The admin dashboard tracks persisted last-seen activity and market capitalization snapshots. Socket.IO notifies signed-in administrator sessions when users, tokens, orders or trades change.

## Create Skin Studio

Sign in, choose Create skin, fill in a 2-60 character name, a unique 2-8 character uppercase ticker, initial integer price, and supply (up to 100,000,000), then optionally choose a PNG, JPEG, or WebP image up to 2 MB. The preview updates as fields change. Publish sends multipart data to the authenticated POST /api/assets endpoint. The server verifies the image signature, validates every field, creates the asset and credits the entire initial supply to its creator in one SQLite transaction. Duplicate tickers are rejected.
## Notes

The chart is based on stored executions and hourly OHLCV rows. No trades means no price movement. The exchange supports limit and market orders with partial matching and cancellation. See PROJECT_PROGRESS.md for unfinished features and verification status.

## Telegram Mini App

1. Create a Telegram bot with `@BotFather`, then configure its Mini App to open the deployed SKINEX URL. Telegram Mini Apps require a public HTTPS URL.
2. Set `TELEGRAM_BOT_TOKEN` in the root `.env` for local backend configuration and in the Render service environment. The bot token is server-only; never put it in frontend code or commit it to GitHub.
3. Open SKINEX from the bot's Mini App button. The app submits Telegram's `initData` to `POST /api/auth/telegram`; the server verifies its HMAC signature and rejects data older than 24 hours before creating or loading the Telegram account.
4. Without a configured bot token, email/password registration and login continue to work; Telegram login returns a configuration error.

## Telegram database backups

Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and optionally `BACKUP_INTERVAL_HOURS` (defaults to 24) in the server `.env` and Render environment. The bot must be an administrator of the channel with permission to post messages. The server sends an SQLite online backup shortly after startup and then on the configured interval. Administrators can also send one from Settings, and `npm run backup -- ./backups` saves a local copy and sends it to Telegram when both Telegram variables are configured. Backups over Telegram's current 50 MB document limit fail with a visible error; keep another backup destination for larger databases. Rotate the bot token before production if it has been pasted into a chat, and keep it only in server environment settings, never GitHub or frontend files.
