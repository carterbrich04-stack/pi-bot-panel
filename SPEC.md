# Pi Bot Panel

## 1. Purpose

The operator used to open a laptop and sign in to the Raspberry Pi just to check an account or change one setting. For class we built a web panel where the owner and the person who mirrors trades can see their account and manage its settings. This spec describes the panel we built around the original Pi bot.

## 2. Roles

- The owner can see every account, change bet sizes, pause or resume accounts, add people and issue access keys.
- A mirror user can see and change settings for their own account.
- A viewer can read their assigned account. They cannot change settings.
- An AI client using the MCP server gets the permissions of the person whose key it uses.

## 3. Records

Neon Postgres stores the panel’s users, accounts, settings, trade records, key hashes and history of changes. A person signs in to see records. The public health check reports whether the app and database are up. The live Pi still keeps its own logs.

## 4. The rule we enforce

Postgres rejects a new trade if its cost is above that account’s bet size, the account is paused, or its net loss has already reached its daily limit for that New York trading day. The largest allowed bet setting is $10. The largest allowed daily loss setting is $100. Each account has its own settings and losses.

## 5. Features and what counts as done

- Check status and trades. A viewer assigned to the main account can read its trades and cannot read the mirror account’s trades. The same rule applies in the panel and through MCP.
- Change a setting. The owner can change the mirror bet from $1.50 to $1.00 and back. Both changes appear in the history. A mirror user trying to change the main account gets refused.
- Enforce limits. On an active $5 account below its daily limit, a $5 trade passes and a $5.01 trade fails. At the daily loss limit, the next trade fails. One account reaching its limit leaves the other account’s settings alone.
- Pause one account. Once the panel shows that account as paused, Postgres refuses a new trade for it. A viewer cannot pause or resume any account.

## 6. Out of scope

The panel does not place orders or withdraw funds. The Pi does not yet read the panel’s settings or send it trades. A pause in the panel stops new trade records there. The operator still has to stop the live bot separately.
