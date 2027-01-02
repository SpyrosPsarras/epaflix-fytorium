<script lang="ts">
  import Icon from '$lib/Icon.svelte';
  import type { TaskActions } from '$lib/task-actions.svelte';
  let { actions }: { actions: TaskActions } = $props();
  const receipt = $derived(actions.receipt);
  $effect(() => {
    // A failure stays until it is closed or the next action replaces it.
    if (!receipt || receipt.failed) return;
    const timer = setTimeout(actions.dismiss, 10_000);
    return () => clearTimeout(timer);
  });
</script>
{#snippet bar()}
  <div class="bar">
    <p>{receipt?.text}</p>
    {#if receipt?.undo}<button class="undo" disabled={actions.working} onclick={actions.undoReceipt}>Undo</button>{/if}
    <button class="icon-button" aria-label="Close" onclick={actions.dismiss}><Icon name="close" /></button>
  </div>
{/snippet}
<div class="place">
  <div role="status">{#if receipt && !receipt.failed}{@render bar()}{/if}</div>
  {#if receipt?.failed}<div role="alert">{@render bar()}</div>{/if}
</div>
<style>
  /* Scrolling a row into view keeps it clear of the tab bar and a receipt of two lines. */
  :global(html) { scroll-padding-bottom: calc(80px + 5.5rem + env(safe-area-inset-bottom)); }
  .place { position: fixed; inset: auto 0 calc(80px + .5rem + env(safe-area-inset-bottom)); z-index: 3; width: min(100% - 1.5rem, 40rem); margin: auto; }
  .bar { display: flex; align-items: center; min-height: 48px; padding: .25rem .25rem .25rem 1rem; border-radius: .25rem; background: var(--receipt); color: var(--on-receipt); font-size: .875rem; line-height: 1.4; }
  p { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; }
  [role=status] p { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .undo { border: 0; padding: 0 .75rem; color: var(--receipt-action); font-size: .875rem; }
  button:focus-visible { outline-color: var(--receipt-action); outline-offset: -3px; }
</style>
