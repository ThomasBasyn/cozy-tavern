<script lang="ts">
  import { goto } from "$app/navigation";
  import { api } from "#lib/api.ts";

  let username = $state("");
  let password = $state("");
  let error = $state("");
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true; error = "";
    try {
      await api("/api/auth/login", { method: "POST", json: { username, password } });
      goto("/");
    } catch (err) {
      error = (err as Error).message;
    } finally { busy = false; }
  }
</script>

<div class="center">
  <form class="panel" onsubmit={submit}>
    <h1>Cozy Tavern</h1>
    <p class="muted"><em>Speak your name, traveler.</em></p>
    <label for="u">Username</label>
    <input id="u" bind:value={username} autocomplete="username" autocapitalize="none" required />
    <label for="p">Password</label>
    <input id="p" type="password" bind:value={password} autocomplete="current-password" required />
    {#if error}<div class="msg error">{error}</div>{/if}
    <div class="row" style="margin-top: 1.2rem"><button disabled={busy}>Enter</button></div>
  </form>
</div>

<style>
  .center { display: grid; place-items: center; min-height: 70vh; }
  form { width: min(420px, 100%); }
</style>
