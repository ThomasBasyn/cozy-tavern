<script lang="ts">
  import { goto } from "$app/navigation";
  import { api } from "#lib/api.ts";

  let displayName = $state("");
  let username = $state("");
  let password = $state("");
  let password2 = $state("");
  let error = $state("");
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    if (password !== password2) { error = "Passwords don't match"; return; }
    busy = true;
    try {
      await api("/api/auth/setup", { method: "POST", json: { displayName, username, password } });
      goto("/settings");
    } catch (err) {
      error = (err as Error).message;
    } finally { busy = false; }
  }
</script>

<div class="center">
  <form class="panel" onsubmit={submit}>
    <h1>Light the hearth</h1>
    <p class="muted">First visit: create the owner account for this tavern.</p>
    <label for="d">Display name</label>
    <input id="d" bind:value={displayName} placeholder="Thomas" required />
    <label for="u">Username</label>
    <input id="u" bind:value={username} autocomplete="username" autocapitalize="none" required />
    <label for="p">Password <span class="faint">(at least 10 characters)</span></label>
    <input id="p" type="password" bind:value={password} autocomplete="new-password" minlength="10" required />
    <label for="p2">Repeat password</label>
    <input id="p2" type="password" bind:value={password2} autocomplete="new-password" required />
    {#if error}<div class="msg error">{error}</div>{/if}
    <div class="row" style="margin-top: 1.2rem"><button disabled={busy}>Create account</button></div>
  </form>
</div>

<style>
  .center { display: grid; place-items: center; min-height: 70vh; }
  form { width: min(440px, 100%); }
</style>
