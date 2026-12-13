# Cozy Tavern

A self-hosted AI Dungeon Master for solo and small-party D&D 5e (SRD 5.2).
Runs as a Docker Compose stack on a home server and is reached over Tailscale.

> Status: **Phase 1b**. The skeleton, database schema, health check, rules engine and SRD 5.2 data are in place. There is no gameplay yet.

## Core ideas

- **The database is the source of truth.** The LLM only narrates.
- **Persistent world.** A location is generated once and becomes canon. It changes only through logged `world_events`.
- **Rules engine in code.** All dice, checks, damage and conditions are handled by the engine, never by the LLM.
- **Cheap by design.** Each turn sends a compact context to OpenRouter, and every call's cost is logged.

## Stack

TypeScript everywhere · Fastify · PostgreSQL 17 + pgvector · Drizzle ORM · Docker Compose.
Coming later: SvelteKit (PWA), PixiJS board, pg-boss jobs, Kokoro TTS.

## Requirements

- Docker + Docker Compose
- Tailscale on the host (for HTTPS access via `tailscale serve`)
- Node 22 + pnpm 10, only for local development

## Setup (server)

```bash
git clone https://github.com/ThomasBasyn/cozy-tavern.git
cd cozy-tavern
cp .env.example .env
# Fill in the three secrets with random values:
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/; s/^SESSION_SECRET=.*/SESSION_SECRET=$(openssl rand -hex 32)/; s/^ENCRYPTION_KEY=.*/ENCRYPTION_KEY=$(openssl rand -hex 32)/" .env
# Keep a copy of .env in your password manager (never in git)

# Create the data folder yourself, otherwise Docker creates it as root
# and the app (uid 1000) can't write to it
mkdir -p data && sudo chown -R 1000:1000 data

docker compose up -d --build
docker compose logs -f app        # wait for "Migrations up to date."
curl http://127.0.0.1:3320/api/health

# Load the SRD 5.2 monsters into the database (safe to run again)
docker compose exec app node dist/scripts/seed-srd.js
```

### HTTPS over Tailscale

```bash
sudo tailscale serve --bg 3320
tailscale serve status            # shows https://<host>.<tailnet>.ts.net
```

The app only listens on `127.0.0.1`. It is reachable through your tailnet and nowhere else.

## Local development

```bash
pnpm install
docker compose up -d db                       # only the database
# In .env use: DATABASE_URL=postgres://cozytavern:<pw>@localhost:5432/cozytavern
# and temporarily add  ports: ["127.0.0.1:5432:5432"]  under the db service
pnpm dev            # builds packages/*, then starts the server with hot reload
pnpm test           # rules engine unit tests (Vitest)
pnpm seed:srd       # seed SRD monsters into your local database
```

## Database migrations

- Edit `apps/server/src/db/schema.ts`.
- Run `pnpm db:generate` to create a new SQL migration in `apps/server/drizzle/`.
- Migrations run automatically when the app starts. To run them manually, use `pnpm db:migrate`.

## Project layout

```
apps/server/        Fastify API, Drizzle schema + migrations
  src/db/           schema.ts, client, migrator
  src/routes/       HTTP routes
  src/scripts/      seed-srd (and later: backup, import/export)
  drizzle/          generated SQL migrations (committed)
packages/rules/     5e rules engine: dice, checks, saves, attacks, damage,
                    death saves, rests, leveling, grid distance, conditions
packages/srd/       SRD 5.2 JSON data + loader
docker/             Dockerfile(s)
data/               generated assets (gitignored)
```

## Rules engine

All dice are rolled in code using `crypto.randomInt`. The LLM never decides a roll. It follows the SRD 5.2 rules:

- A natural 20 or 1 has no special effect on ability checks or saving throws. On an attack roll, a natural 20 is a critical hit and a natural 1 is a miss.
- A critical hit doubles the damage dice, not the modifiers.
- Resistance halves damage (rounded down) and vulnerability doubles it.
- Temporary HP absorbs damage first.
- If the leftover damage is at least your maximum HP, you die instantly.
- Taking damage while at 0 HP counts as a death save failure (two on a critical hit).
- On a death save, a natural 20 brings you back with 1 HP and a natural 1 counts as two failures.
- A long rest restores all HP and all Hit Point Dice, and removes 1 level of Exhaustion.
- Each level of Exhaustion gives -2 on D20 Tests and -5 ft of speed.
- Every grid square counts as 5 ft, including diagonals.

`seededRng(seed)` makes rolls reproducible for tests and replayable scenarios.

## Roadmap

1. **MVP**: character creation, AI DM chat, rules engine, persistent locations, cost tracking (steps 1a–1e)
2. Board + tokens, combat, memory, journal
3. Portraits and scene images, voice (Kokoro)
4. Multiple campaigns, companions, campaign packs, achievements, music
5. Multiplayer

## Legal

SRD data comes from [5e-bits/5e-database](https://github.com/5e-bits/5e-database) (MIT).

This work includes material from the System Reference Document 5.2 ("SRD 5.2") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License (https://creativecommons.org/licenses/by/4.0/legalcode).

Cozy Tavern is an independent project. It is not affiliated with Wizards of the Coast or with any other AI DM service.
