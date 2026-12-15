# Cozy Tavern

A self-hosted AI Dungeon Master for solo and small-party D&D 5e (SRD 5.2).
Runs as a Docker Compose stack on a home server and is reached over Tailscale.

> Status: **Phase 1e (MVP complete)**. Login, Settings, the OpenRouter client, the character creator, heroes and campaign play with the AI Dungeon Master are in place. Next: the board, tokens and full combat (phase 2).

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

### First login

Open the app. On the first visit you create the owner account. Then go to **Settings**:

1. Paste your OpenRouter key. It is checked against OpenRouter and stored encrypted with `ENCRYPTION_KEY`.
2. Check the models for each task. Prices come live from OpenRouter, and an unknown model id shows a warning.
3. Click **Run test**. You should see narration streaming in, followed by the model, the tokens used and the cost.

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
pnpm dev            # builds packages/*, then starts the server with hot reload (port 3320)
pnpm --filter @cozytavern/web dev   # UI with hot reload on :5173, proxies /api to :3320
pnpm test           # rules engine + character creator tests (Vitest)
pnpm seed:srd       # seed SRD monsters into your local database
```

## Database migrations

- Edit `apps/server/src/db/schema.ts`.
- Run `pnpm db:generate` to create a new SQL migration in `apps/server/drizzle/`.
- Migrations run automatically when the app starts. To run them manually, use `pnpm db:migrate`.

## Project layout

```
apps/web/           SvelteKit SPA (served by the Fastify server from apps/web/build)
apps/server/        Fastify API, Drizzle schema + migrations
  src/ai/           OpenRouter client, model defaults, catalog, budget
  src/game/         character creator, heroes, and play: world.ts (canon places),
                    dm-tools.ts (tools the DM calls), turn.ts (turn pipeline + memory), personas.ts
  src/db/           schema.ts, client, migrator
  src/routes/       HTTP routes
  src/scripts/      seed-srd (and later: backup, import/export)
  drizzle/          generated SQL migrations (committed)
packages/rules/     5e rules engine: dice, checks, saves, attacks, damage,
                    death saves, rests, leveling, grid distance, conditions
packages/srd/       SRD 5.2 JSON data + loader
packages/board/     board engine shared by server and web: map model per zoom level,
                    layout rasterizer + repair, vision/fog, movement, fallback layouts
docker/             Dockerfile(s)
data/               generated assets (gitignored)
```

## Character creator

The creator walks through 10 steps: Concept, Species, Class, Background, Abilities, Skills, Spells, Gear, Story & looks, and Review. A live character sheet updates next to it as you choose.

- **Everything from SRD 5.2:**
  - 9 species with 24 lineages and ancestries
  - 12 classes with subclasses
  - 4 backgrounds, plus a *custom background* (your choice of 3 abilities, 2 skills, a tool and an Origin feat)
  - origin, general and fighting-style feats, and epic boons
  - weapon masteries and eldritch invocations
  - 339 spells (wizards keep a spellbook)
  - starting gear packages and a shop
- **Ability scores** with point buy, standard array, 4d6 drop lowest (rolled on the server) or manual entry. Then the background bonus (+2/+1 or +1/+1/+1), and an ASI or a feat at every level where your class gets one.
- **Starting level 1–20.** Hit points are fixed or rolled.
- **Story & looks:** personality, ideals, bonds, flaws, mannerisms, voice, fears, goals, quirks, appearance, a trinket, the backstory and a portrait description.
- **Quick character with AI:** one sentence becomes a complete, rules-valid character that you can then edit. "Fill in what's missing" keeps your choices and completes the rest.
- **Validation:** every choice is checked on the server. A draft can be saved, and the sheet lists what is still missing. `apps/server/test` builds every class × species × level × background combination (3780 builds) and checks each one is valid.

## Templates and heroes

- **Templates** live in the creator. You can edit, copy and save them as drafts.
- **Create character** turns a finished template into a **hero**. The template stays, so you can make more heroes from it.
- A **hero** has its own page with tabs: Character sheet, Features, Skills, Spells, Equipment, Bio and Deeds.
  - Equipment packs are unpacked into their contents.
  - The Equipment tab has 12 slots and an inventory grid. Drag items onto slots with the mouse or with touch, or tap an item and use its equip buttons.
  - AC and attacks come from what the hero actually wears and holds. A two-handed weapon takes both hands.
- The rules of a hero (class, stats) are fixed and change later through play and level-ups. Name, story and looks can still be edited.
- Item icons and the portrait emblems are original SVG artwork. Painted portraits and item art come in phase 3.

## Campaigns and the AI Dungeon Master

**Creating a campaign.** Pick a free hero, describe the setting (or click an idea), and choose the content rating, the DM personality, milestones or XP, and optional house rules. A hero can only be in one campaign at a time. Whatever they gain or lose (HP, items, coins, XP) stays with the hero.

**Begin the tale.** On the first turn the DM writes a *world bible* (region, factions, threat, secrets) and generates the starting place. Both become canon.

**Playing.** You write what your hero does and the DM answers, streaming. Every turn works like this:

1. The server builds a compact context: rules, DM style, house rules and your story wishes, the canon of the current place, the hero, quests, open threads, the rolling summary and the last few turns.
2. The model can call tools. Every tool is code, not the model:
   - checks, saves and attacks with the hero's real modifiers
   - enemy attacks, damage and healing, which change the hero's HP
   - spell slots, death saves, short and long rests, raw dice
   - SRD monster lookup and tracked foes (HP and AC)
   - `enter_location`
3. The model ends with `finish_turn`, which records what changed: world events with a reason, new NPCs, attitudes and NPC memories, quests, facts, items, coins, XP, time and mood. If the model forgets `finish_turn`, a cheap model extracts the changes from the narration.
4. Everything is saved in one go: turns, rolls, world events and the hero.

**A world that stays put.**
- A place is generated once and stored. Coming back shows the same room, the same people, plus every logged change ("the table lies smashed").
- Exits link places both ways. A blocked exit (for example a barred trapdoor) stays blocked until the story opens it.
- New places are never created twice under the same name.

**Memory.**
- Every 10 DM turns a cheap model folds the story into a rolling summary.
- *End session* writes a recap to the chronicle.
- **Long-term memory:** every turn, fact, NPC memory and recap is stored as a vector (bge-small-en-v1.5, served locally by Hugging Face Text Embeddings Inference, free). Each turn the DM receives the old moments most relevant to what is happening now, so a promise from session 3 can come back in session 40. Promises, debts, secrets and recaps weigh a little more. If the memory server is down the game goes on, and missed items are indexed later.

**Levelling up.**
- Milestone campaigns: the DM marks a milestone when the hero achieves something big; XP campaigns: XP from the DM, with a progress bar in the Hero tab.
- A glowing *Level up* button appears in the play screen and on the hero page. You only pick what's new at that level (subclass, ASI or feat, spells, invocations, masteries, expertise); everything chosen before stays locked, and the server checks the rules.
- Rolled hit points are rolled on the server. `apps/server/test/level-up.test.ts` levels every class from 1 to 20.

**Out of character.** Switch the composer to OOC to ask the DM about rules, your hero or the story so far, without advancing time.

**The side panel** has four tabs:
- **Scene:** the place, people, foes and ways out. Click one to fill in an action.
- **Hero:** HP, stats, attacks, slots and pack.
- **Journal:** quests, threads, people met, places and the chronicle.
- **Table:** story wishes, house rules, DM style, content rating, end session, finish or delete. Deleting needs a typed word.

**Narrator and character voices.** Every DM message can be read aloud with ▶, or automatically after every turn (Settings → *Read the DM aloud*).
- The narrator speaks with the voice of the DM personality.
- Every NPC gets their own voice: a blend of two Kokoro voices with its own speed, picked from their gender, age and timbre.
- Spoken lines are found from the quotes in the text plus the DM's `dialogue` list, so each character speaks with their own voice.
- In the Journal you can hear an NPC's voice (🔊) or give them a different one (↻).
- Audio is generated on your own server by Kokoro (CPU, free) and cached in `data/audio`, so replaying costs nothing.

**DM personalities:** The Hearthkeeper, The Grim Chronicler, The Jester, The Cinematic Bard, The Rules Sage and The Patient Mentor. Every one is fair but strict and follows the same rules; only the storytelling style changes.

## The board

The map is always next to the story (on a phone: the **Map** button). Every place gets its own painted board once, and it stays canon.

- **Zoom levels:** room (5 ft squares) → area/street (5 ft) → town (10 ft) → region (1 mile) → world (10 miles). The ⤢ button zooms out to the bigger map; the first time, the containing place is chosen (an existing one when it fits) and drawn. Tap a building or a place with a known inside to zoom in; ⌂ goes back to where you are.
- **Vision:** you only see what is in your line of sight. Walls, buildings and pillars block it. In the dark you see only within your darkvision or a carried light, plus squares lit by hearths, lamps and torches. Squares you have seen stay on the map, dimmed (fog of war).
- **Movement:** tap a square to walk there. Squares cost 5 ft (also diagonals), difficult terrain double, and you can't pass walls or other creatures. Your speed is your budget per turn; it refills when you send your next action. The DM can move you too (`move_hero`) when the story says you walk somewhere, and knows where everyone stands.
- **Tap things:** a person (talk/attack), an exit (go through), a building (go there / look inside), a place on the region map (travel / zoom in). The action lands in your text box.
- **How it's made:** the AI describes the place in shapes (rooms, buildings, roads, rivers, props), `packages/board` turns that into squares and repairs it (everything reachable, exits on walkable squares), with a fallback generator if the AI answer is unusable. The web app paints it per pixel: grass, dirt, cobbles, planks, flagstones, water with shorelines, roofs, trees and 60+ kinds of props, all original artwork in code.

## A bigger world: villages, cities and side jobs

After the first turn of a campaign, the app sketches the region around your home in the background. This also happens once for campaigns you already have.
The sketch has 8-11 places: cities, towns, villages, and adventure sites such as ruins, caves and towers.
Each place has a rumour, and the settlements have side jobs from people who live there.
- They show up on the region map, and nearby ones get a real road out of town.
- The **Journal** lists them under **Jobs & rumours**, with who offers each job and what it pays. "Ask about it" or "Go there" puts the line in your message box.
- The DM knows them. It offers jobs naturally when you ask around, and you take one by agreeing to it.
- A place you have only heard of is fully made (people, exits, map) the first time you go there or zoom in on it. It stays true to the rumours.

The 👥 button on the map switches between everyone, only you, and nobody, so you can see the map itself. During a fight everyone is always shown.

## Life on the map

- **People move around.** Every few seconds while you look at the map, and every time you walk, the people here go about their business near where they like to be.
- **New people appear where they belong**: where the DM says they are, or by the building their description mentions (the guild doorman at the guildhall door). Otherwise they are spread around you, never in a row.
  - Your companions follow you.
  - Someone you're talking with walks along for a bit. If you walk off, the talk is over.
  - The DM can move people too (move_npc): someone comes over, heads to the bar, leaves through a door. Tokens glide along their path instead of jumping.
- **Every building has a name.** Public ones show it on the map with an icon: 🍺 tavern, ⚒ smithy, ⛪ temple, 🪙 shop, 🐎 stable and so on. Homes have a name too ("Netmaker's Cottage") but no label. Older town maps get their names once, the first time they're opened.
- **"I head to the guildhall" really walks you there.** Your hero goes to its door on the map before the DM answers. The same happens with "Go to …" on a building.
- **The DM always knows where you are.** With every message it gets your spot (what you're standing next to and how far each place is) and who is there (how far, which way, and whether they can see you). People who aren't there can't hear you.

## Walking around freely

Outside fights you can walk anywhere on the map, as far as you like. The DM stays quiet while you do.
The DM only steps in when someone hostile to you (attitude -3 or lower) can see you on the way.
"Can see" means within range, with a clear line of sight, and with enough light or darkvision.
You stop on that square and the DM tells how they react. Each person only reacts once per visit to a place.
Turn on **🤫 Sneak** to make a Stealth roll against their passive Perception.

To leave a place, walk onto an exit (the gold arrows) or onto the edge of an outdoor map.
A card then asks where you want to go: through that exit, onward in that direction, or to a place you pick on the bigger map.
On region and world maps, towns always sit on dry land, so a river town ends up on the bank.

## Fights on the board

A fight is played on the map by the rules engine (`apps/server/src/game/combat/`), the DM only narrates.

- **Starting a fight:** the DM calls `add_foes` when a fight breaks out (SRD stat blocks, people already in the scene keep their place), or you tap someone on the map and pick **Attack…** (they are caught off guard: initiative with disadvantage). Companions travelling with you fight on your side.
- **Initiative and turns:** everyone rolls initiative, the turn order is shown on top of the map. Enemies and allies play their turns in code, step by step on the map, then the DM tells the whole round in one go (one AI call per round).
- **Your turn:** action, bonus action, reaction and movement, like the real rules. The bar at the bottom has Attack, Spells, Dash, Dodge, Disengage, Hide, Help, potions (bonus action), class features (Second Wind, Rage, Action Surge, Martial Arts, Cunning Action, Divine Smite on a hit), Break free, Flee, Yield and End turn. Typing in the story box during a fight is for talking or an improvised stunt, which costs your action.
- **Attacks:** reach and range (long range gives disadvantage), line of sight, cover (+2 or +5 AC behind low walls, furniture or other creatures, none through walls), advantage and disadvantage (prone, restrained, unseen attacker, ranged with an enemy next to you, Dodge, Help, Pack Tactics), critical hits, resistances, Extra Attack, two-weapon fighting, Sneak Attack, Rage damage, Hunter's Mark and Hex.
- **Opportunity attacks:** leaving an enemy's reach provokes one (unless you Disengage), for you and for them. Yours are made for you with your best melee weapon.
- **Spells:** read from the SRD text: spell attacks (also several rays), saves with areas (sphere, cone, cube, line, emanation) shown on the map before you cast, friends caught in the area too, healing, Magic Missile, Bless, Shield of Faith, conditions like Hold Person or Sleep with repeat saves, concentration (broken by damage on a failed Con save), upcasting, one slot spell per turn. Other spells are cast (slot and action spent) and the DM tells what they do.
- **Conditions:** prone, grappled, restrained, paralyzed, frightened and the rest work as in the rules and show as icons on the tokens.
- **Enemy tactics:** archers keep their distance and look for a clear shot, brutes close in and focus on someone who is hurt, creatures with Pack Tactics gang up, hurt enemies may flee (goblins slip away with Nimble Escape), undead don't. Special attacks with a save (webs, poison) and recharge are used.
- **Endings:** you win (XP from the monsters' challenge rating in XP campaigns), flee from an exit or the map's edge, yield, or fall. With nobody left to help, your death saves are rolled out: you end up stable or dead. People who die in a fight die in the story too.
- **Log:** 📜 Log shows every roll of the fight. The rolls of each round also appear in the story.

## Portraits and scene pictures

Pictures are painted with the image model from Settings → Models (task *Images*, default FLUX.2 klein, about $0.014 per picture) through OpenRouter's Image API, in one art style that you set in Settings → Art & sound (a few presets, or your own words).

- **Your hero:** painted once from the creator (species, class, looks, clothes and the portrait description) when a campaign starts. On the hero page and in the Hero tab you can **Repaint** it or use **your own picture** (JPEG, PNG or WebP, max 8 MB).
- **People:** everyone you meet gets a portrait. It shows next to their lines in the story, in the Scene tab and on their token on the map.
- **Places:** every new place gets a wide picture, shown at the top of the Scene tab.
- **Big moments:** in the "moments" setting the DM marks a few big visual moments, and they are painted into the story. You can paint any moment yourself with 🎨 next to a DM turn. The portraits of the hero and the people in the scene are sent along as reference images, so faces stay the same.
- **Setting "Pictures painted by themselves":** off (only the 🎨 buttons), portraits, portraits + places (default), or portraits + places + moments. Everything is painted once and kept (`data/assets/img`). Each picture counts toward the monthly budget like every other AI call.
- Tap a picture to see it big.

## AI calls and costs

Every AI call goes through `apps/server/src/ai/openrouter.ts`:

- The model for each task comes from the `model_configs` table, which you edit in Settings.
- Errors 408, 429 and 5xx, and network errors, are retried up to 3 times with exponential backoff. The client respects `Retry-After`.
- If the primary model keeps failing, the fallback model takes over. Streaming responses only fall back before the first token, so you never see duplicate text.
- Every attempt is logged in `ai_calls` with its tokens and the real cost (`usage.cost` from OpenRouter).
- When the monthly cap is reached, AI calls stop. Settings shows a warning once usage passes the warn percentage.
- **Thinking** (reasoning) is set per task in Settings. It is *off* by default for the DM, state and summary tasks, because that is cheaper and faster, and *low* for world building. Some models require reasoning. For those, the request is retried once without the setting.
- The cost per campaign is shown on the campaign list and in the Table tab.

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

1. **MVP** (done): character creation, AI DM chat, rules engine, persistent locations, cost tracking (steps 1a–1e)
2. Done: level up, long-term memory, the board with fog of war and zoom levels, full fights on the board
3. Done: portraits and scene pictures, voices with Kokoro
4. Multiple campaigns, companions, campaign packs, achievements, music
5. Multiplayer

## Legal

SRD data comes from [5e-bits/5e-database](https://github.com/5e-bits/5e-database) (MIT).

This work includes material from the System Reference Document 5.2 ("SRD 5.2") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License (https://creativecommons.org/licenses/by/4.0/legalcode).

Cozy Tavern is an independent project. It is not affiliated with Wizards of the Coast or with any other AI DM service.
