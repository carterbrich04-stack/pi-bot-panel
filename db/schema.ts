// Database schema for the control panel, as a list of single statements.
// It runs on every cold start (lib/db.ts) and in the tests, so every
// statement must be safe to run again.

export const SCHEMA_VERSION = 2;

export const SCHEMA: string[] = [
  `create table if not exists schema_meta (
     id int primary key default 1 check (id = 1),
     version int not null
   )`,

  `create table if not exists accounts (
     id text primary key check (id ~ '^[a-z0-9_-]{2,32}$'),
     name text not null,
     created_at timestamptz not null default now()
   )`,

  // Roles: owner sees and controls every account; mirror controls only
  // its own account; viewer can only read its own account.
  `create table if not exists users (
     id serial primary key,
     email text not null unique,
     name text not null,
     role text not null check (role in ('owner', 'mirror', 'viewer')),
     account_id text not null references accounts(id),
     password_hash text not null,
     created_at timestamptz not null default now()
   )`,

  // A removed person is disabled, not deleted, so the audit log keeps their name.
  `alter table users add column if not exists disabled_at timestamptz`,

  // Hard caps live here too, so no path (panel, MCP, SQL console) can set
  // a bet above $10 or a daily loss limit above $100.
  `create table if not exists settings (
     account_id text primary key references accounts(id),
     bet_usd numeric(8,2) not null check (bet_usd > 0 and bet_usd <= 10),
     max_price numeric(4,3) not null check (max_price > 0 and max_price < 1),
     daily_loss_limit_usd numeric(8,2) not null
       check (daily_loss_limit_usd > 0 and daily_loss_limit_usd <= 100),
     paused boolean not null default false,
     updated_by int references users(id),
     updated_at timestamptz not null default now()
   )`,

  `create table if not exists trades (
     id bigserial primary key,
     account_id text not null references accounts(id),
     round_slug text,
     side text not null check (side in ('UP', 'DOWN')),
     strength text,
     opened_at timestamptz not null default now(),
     entry_price numeric(5,4) not null check (entry_price > 0 and entry_price < 1),
     cost_usd numeric(8,2) not null check (cost_usd > 0),
     exit_price numeric(5,4) check (exit_price >= 0 and exit_price <= 1),
     closed_at timestamptz,
     exit_reason text,
     pnl_usd numeric(8,2),
     source text not null default 'bot' check (source in ('bot', 'demo', 'manual'))
   )`,

  `create index if not exists trades_account_opened on trades (account_id, opened_at desc)`,

  // MCP keys. Only a SHA-256 hash is stored; the key itself is shown once.
  `create table if not exists api_keys (
     id serial primary key,
     user_id int not null references users(id) on delete cascade,
     label text not null,
     key_hash text not null unique,
     key_prefix text not null,
     created_at timestamptz not null default now(),
     last_used_at timestamptz,
     revoked_at timestamptz
   )`,

  `create table if not exists audit_log (
     id bigserial primary key,
     at timestamptz not null default now(),
     user_id int references users(id),
     via text not null check (via in ('web', 'mcp', 'system')),
     action text not null,
     account_id text,
     detail jsonb
   )`,

  // THE RULE (SPEC section 4): no account risks more than its own bet size
  // per trade, and no new trade once that day's realized loss reaches the
  // account's daily limit. A paused account takes no trades at all.
  // "Day" is the bot's trading day in New York time.
  `create or replace function enforce_trade_rule() returns trigger
   language plpgsql as $$
   declare
     s settings%rowtype;
     lost numeric;
   begin
     select * into s from settings where account_id = new.account_id;
     if not found then
       raise exception 'RULE: account % has no settings, so it cannot trade', new.account_id
         using errcode = 'check_violation';
     end if;
     if s.paused then
       raise exception 'RULE: account % is paused', new.account_id
         using errcode = 'check_violation';
     end if;
     if new.cost_usd > s.bet_usd then
       raise exception 'RULE: a $% trade is above the $% bet size for account %',
         new.cost_usd, s.bet_usd, new.account_id
         using errcode = 'check_violation';
     end if;
     select coalesce(-sum(pnl_usd), 0) into lost
       from trades
      where account_id = new.account_id
        and pnl_usd is not null
        and (opened_at at time zone 'America/New_York')::date
          = (new.opened_at at time zone 'America/New_York')::date;
     if lost >= s.daily_loss_limit_usd then
       raise exception 'RULE: account % has lost $% today, at or over its $% daily limit',
         new.account_id, lost, s.daily_loss_limit_usd
         using errcode = 'check_violation';
     end if;
     return new;
   end $$`,

  `drop trigger if exists trades_enforce_rule on trades`,
  `create trigger trades_enforce_rule before insert on trades
     for each row execute function enforce_trade_rule()`,

  // A trade's size, account and time can't be changed after the fact,
  // which would otherwise be a way around the rule.
  `create or replace function freeze_trade_terms() returns trigger
   language plpgsql as $$
   begin
     if new.account_id is distinct from old.account_id
        or new.cost_usd is distinct from old.cost_usd
        or new.opened_at is distinct from old.opened_at then
       raise exception 'RULE: a trade''s account, size and open time cannot be edited'
         using errcode = 'check_violation';
     end if;
     return new;
   end $$`,

  `drop trigger if exists trades_freeze_terms on trades`,
  `create trigger trades_freeze_terms before update on trades
     for each row execute function freeze_trade_terms()`,

  `insert into schema_meta (id, version) values (1, ${SCHEMA_VERSION})
     on conflict (id) do update set version = excluded.version`,
];
