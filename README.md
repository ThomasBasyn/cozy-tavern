# Cozy Tavern

A self-hosted AI Dungeon Master for solo and small-party D&D 5e (SRD 5.2).
Runs as a Docker Compose stack on a home server and is reached over Tailscale.

> Status: **Phase 1a**. The project skeleton, database schema and health check are in place. There is no gameplay yet.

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
pnpm dev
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
  drizzle/          generated SQL migrations (committed)
docker/             Dockerfile(s)
data/               generated assets (gitignored)
```

## Roadmap

1. **MVP**: character creation, AI DM chat, rules engine, persistent locations, cost tracking (steps 1a–1e)
2. Board + tokens, combat, memory, journal
3. Portraits and scene images, voice (Kokoro)
4. Multiple campaigns, companions, campaign packs, achievements, music
5. Multiplayer

## Legal

This work includes material from the System Reference Document 5.2 ("SRD 5.2") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License (https://creativecommons.org/licenses/by/4.0/legalcode).

Cozy Tavern is an independent project. It is not affiliated with Wizards of the Coast or with any other AI DM service.
