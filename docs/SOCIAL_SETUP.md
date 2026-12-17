# Social Eligibility Setup (Discord, Telegram, X)

DropLink supports three social eligibility providers using **free** APIs and **no paid services**:

| Rule type | Verification | Free requirement | Live-tested in this repo? |
| --- | --- | --- | --- |
| Discord member (+ optional role) | OAuth2 (`identify`, `guilds.members.read`) + `GET /users/@me/guilds/{guild}/member` | Discord application (client ID + secret). **No bot needed.** | Mocked API tests; needs your free app credentials for live test |
| Telegram channel/group member | Bot deep-link `/start <token>` via long polling (`getUpdates`), membership via `getChatMember` | Bot token from @BotFather; bot must be an **admin** in the creator's channel/group. **No public webhook/domain needed.** | Mocked Bot API tests; needs a bot token + test chat for live test |
| X account linked | OAuth 2.0 Authorization Code + PKCE (`users.read`) | X developer app (client ID + secret) | Mocked API tests; needs your free app credentials for live test |
| X follow `@handle` | OAuth scope `follows.read` + `GET /2/users/:id/following` | X app with API access that permits reading following lists | Mocked API tests; depends on X API tier |

When a provider's env vars are not set, its rule type is **disabled in the campaign builder** (“Not configured”) and API validation rejects it. Configured providers are self-serve; no code changes are needed.

---

## 1. Discord (OAuth2, no bot)

1. Go to <https://discord.com/developers/applications> → **New Application** (free).
2. Open **OAuth2** → copy **Client ID** and **Client Secret** (reset to generate one).
3. Under **OAuth2 → Redirects**, add: `<NEXT_PUBLIC_APP_URL>/api/social/discord/callback` (e.g. `http://localhost:3000/api/social/discord/callback` for local, or your HTTPS deployment URL).
4. Add to `.env`:

```env
DISCORD_CLIENT_ID="..."
DISCORD_CLIENT_SECRET="..."
DISCORD_REDIRECT_URI="http://localhost:3000/api/social/discord/callback"
```

**How it works**

- Claimant clicks **Connect Discord** on the claim page → Discord consent screen → callback exchanges the code for tokens, reads `GET /users/@me`, encrypts the access/refresh tokens (AES-256-GCM) and links the Discord account to the signed-in wallet.
- At eligibility check time DropLink calls `GET /users/@me/guilds/{guild.id}/member` with the user's token and checks membership (and the required role ID if the campaign sets one). Expired tokens are refreshed automatically; a revoked token returns “Reconnect Discord”.
- Creators need the **Discord Server ID** (and optionally a **Role ID**): Discord Settings → Advanced → enable **Developer Mode**, then right-click the server/role → **Copy Server ID / Copy Role ID**.
- A Discord account can only be linked to one wallet at a time (`unique(provider, providerUserId)`), preventing reuse across wallets. Re-linking a different account on the same wallet replaces the old link.

---

## 2. Telegram (bot, long polling — no public webhook needed)

1. Open [@BotFather](https://t.me/BotFather) in Telegram → `/newbot` → choose a name and username. Copy the **bot token** (free).
2. Add to `.env`:

```env
TELEGRAM_BOT_TOKEN="123456:ABC..."
```

3. Restart the server (or open any Telegram-related endpoint). DropLink starts a background **long-poll worker** (`getUpdates`, `allowed_updates=["message","my_chat_member"]`) using `https://api.telegram.org`. No public webhook or public domain is required.
4. **Creator setup:** add the DropLink bot as an **administrator** in the channel/group you want to gate, then in the create-campaign form choose **Telegram member** and either:
   - pick from **Detected chats** (chats where the bot was added/promoted while the worker is running; the bot receives `my_chat_member` updates), or
   - paste a public `@channelusername` or numeric ID (`-100…`).
   On save DropLink calls `getChat` + `getChatMember` for the bot itself and rejects chats where the bot is not an administrator.
5. **Claimant linking:** on the claim page, **Connect Telegram** creates a one-time 10-minute deep-link token and opens `https://t.me/<bot>?start=<token>` in a new tab. The user presses **Start**; the long-poll worker receives `/start <token>`, consumes the token atomically, links `from.id`/username to the wallet, and replies in Telegram. The claim page polls the link status and re-checks eligibility automatically.
6. **Membership check:** `getChatMember(chat_id, telegram_user_id)` — accepted statuses are `creator`, `administrator`, `member`, or `restricted` with `is_member=true`. `left`/`kicked` → ineligible. If the bot lost admin rights, the requirement reports “unavailable” (never silently passes).

**Operational notes**

- Run a single app instance with the long-poll worker. For multi-instance deployments you'd move the worker to one instance or switch to `setWebhook` (not implemented).
- The bot stores the poll cursor in `TelegramBotState`; expired link tokens are cleaned up opportunistically.
- Privacy: DropLink only reads the user id, username and display name sent with `/start`; no phone number, contacts or message history is requested.
- Chat discovery (`my_chat_member`) is best-effort; manual `@username` / numeric ID entry always works.

---

## 3. X / Twitter (OAuth 2.0 + PKCE)

1. Create a project/app in the [X developer portal](https://developer.x.com) (free tier).
2. Enable **OAuth 2.0** under User authentication settings:
   - Type of App: Web App / Confidential client
   - Callback URL: `<NEXT_PUBLIC_APP_URL>/api/social/x/callback`
   - Scopes: `users.read` (plus `offline.access`; add `follows.read` if you want the follow rule)
3. Add to `.env`:

```env
X_CLIENT_ID="..."
X_CLIENT_SECRET="..."
X_REDIRECT_URI="http://localhost:3000/api/social/x/callback"
# Only set true if your X API app tier allows GET /2/users/:id/following
X_ENABLE_FOLLOW_CHECK="false"
```

**Rule types**

- **X account** (`X_ACCOUNT`) — available whenever X OAuth is configured. Claimants connect X (identity linking); no extra API read is needed at claim time.
- **X follow** (`X_FOLLOW`) — only selectable when `X_ENABLE_FOLLOW_CHECK=true`; requires the `follows.read` scope (requested automatically when enabled). DropLink resolves the target handle to a user id, then checks the claimant's following list (paginated, up to 5 pages of 1000). **X's free API tier may reject following-list reads (403) or rate-limit (429)**; DropLink surfaces a clear “unavailable” state and never marks the requirement eligible in that case. If your app lacks access, leave `X_ENABLE_FOLLOW_CHECK=false` and use the account-linking rule instead.
- Access/refresh tokens are encrypted at rest; refresh tokens are rotated and saved. Revoked tokens prompt “Reconnect X”.

---

## Security properties (all providers)

- Linking always requires the signed-in wallet session. OAuth state / Telegram token is one-time, expires after 10 minutes, is bound to the wallet address, and redirect targets are restricted to relative in-app paths.
- Tokens never reach the browser and are encrypted with AES-256-GCM using a key derived from `AUTH_SECRET` (rotate-able only by forcing reconnects).
- One provider identity → one wallet (`unique(provider, providerUserId)`); one wallet → one account per provider.
- Eligibility is re-evaluated server-side on every claim attempt; forged frontend fields are ignored.
- Provider outages return `unavailable` (HTTP 503 on claim) and do not allow claims, release no slot prematurely, and do not create payment records.

---

## Testing live

After adding credentials and restarting the server:

1. **Discord:** create a test campaign with a Discord requirement using your server ID (and optionally a role). A non-member wallet should be blocked; join the server with a test account, connect Discord on the claim page, and the requirement should turn eligible.
2. **Telegram:** create a private test channel/group, add your bot as administrator, create a campaign requiring that chat, press **Connect Telegram**, press Start in the bot, and confirm the requirement passes; a Telegram account that hasn't joined should be blocked.
3. **X:** create a campaign requiring an X account, connect X, and claim. If testing follow verification, set `X_ENABLE_FOLLOW_CHECK=true` only when your X app can read following lists.

All provider HTTP flows are covered by automated mocked tests (`tests/integration/social.test.ts`) including token exchange/refresh, state replay, wrong-wallet attempt, identity conflict, role/membership failures, rate limits, 403 API-tier denial, Telegram `/start` replay/expiry and bot-admin checks.
