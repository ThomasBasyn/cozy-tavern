<script lang="ts">
  import "../app.css";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { api, type AuthStatus } from "#lib/api.ts";
  import { session } from "#lib/session.svelte.ts";
  import Lightbox from "#lib/art/Lightbox.svelte";

  let { children } = $props();
  const PUBLIC = ["/login", "/setup"];

  async function check() {
    try {
      const s = await api<AuthStatus>("/api/auth/status");
      session.user = s.user;
      session.loaded = true;
      const path = page.url.pathname;
      if (s.setupNeeded && path !== "/setup") return goto("/setup", { replaceState: true });
      if (!s.setupNeeded && !s.user && !PUBLIC.includes(path)) return goto("/login", { replaceState: true });
      if (s.user && PUBLIC.includes(path)) return goto("/", { replaceState: true });
    } catch {
      session.loaded = true;
    }
  }

  $effect(() => {
    // re-check on every navigation
    page.url.pathname;
    check();
  });

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    session.user = null;
    goto("/login");
  }
</script>

{#if session.user}
  <header>
    <a class="brand" href="/"><span class="full">Cozy Tavern</span><span class="short" aria-hidden="true">CT</span></a>
    <nav>
      <a href="/" class="hearth" class:active={page.url.pathname === "/"}>Hearth</a>
      <a href="/campaigns" class:active={page.url.pathname.startsWith("/campaigns")}>Campaigns</a>
      <a href="/characters" class:active={page.url.pathname.startsWith("/characters") || page.url.pathname.startsWith("/heroes")}>Characters</a>
      <a href="/settings" class:active={page.url.pathname.startsWith("/settings")}>Settings</a>
      <button class="ghost" onclick={logout}>Leave</button>
    </nav>
  </header>
{/if}

<main>
  {#if session.loaded}
    {@render children()}
    <Lightbox />
  {:else}
    <p class="faint loading">Stoking the fire…</p>
  {/if}
</main>

<style>
  header {
    position: sticky; top: 0; z-index: 10;
    display: flex; justify-content: space-between; align-items: center; gap: 1rem;
    padding: calc(0.6rem + env(safe-area-inset-top)) 1.2rem 0.6rem;
    background: #16110dee; backdrop-filter: blur(6px);
    border-bottom: 1px solid var(--line);
  }
  .brand { font-family: var(--font-display); font-weight: 700; font-size: 1.15rem; color: var(--gold); text-decoration: none; letter-spacing: 0.06em; }
  nav { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; justify-content: flex-end; }
  @media (max-width: 560px) {
    header { padding-left: 0.8rem; padding-right: 0.8rem; gap: 0.5rem; }
    .brand { font-size: 0.85rem; white-space: nowrap; }
    nav { gap: 0.6rem; flex-wrap: nowrap; }
    nav a { font-size: 0.68rem; }
    nav button { padding: 0.3rem 0.5rem; font-size: 0.68rem; }
  }
  .short { display: none; }
  @media (max-width: 520px) { .hearth { display: none; } }
  @media (max-width: 430px) { .full { display: none; } .short { display: inline; } nav { gap: 0.5rem; } }
  nav a { color: var(--ink-dim); text-decoration: none; font-family: var(--font-display); font-size: 0.85rem; letter-spacing: 0.05em; }
  nav a.active, nav a:hover { color: var(--gold); }
  main { max-width: 1180px; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
  .loading { text-align: center; margin-top: 30vh; font-style: italic; }
</style>
