<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '$lib/Icon.svelte';
  // A ⋮ button that opens a list of links or buttons. <details> also works on iOS 16.4, which has no popover attribute.
  let { label, children }: { label: string; children: Snippet } = $props();
  let details: HTMLDetailsElement;
  let summary: HTMLElement;
  // Reads the element itself, because its toggle event arrives after an Escape pressed right away.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !details.open) return;
    details.open = false;
    summary.focus();
  }
  function closeOnLeave(event: FocusEvent) {
    if (event.relatedTarget instanceof Node && !details.contains(event.relatedTarget)) details.open = false;
  }
</script>
<svelte:window onkeydown={closeOnEscape} />
<details bind:this={details} onfocusout={closeOnLeave}>
  <!-- Safari does not focus a tapped summary by itself. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <summary bind:this={summary} class="icon-button" aria-label={label} onclick={() => summary.focus()}><Icon name="more" /></summary>
  <div>{@render children()}</div>
</details>
<style>
  details { position: relative; }
  summary { cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  /* The open menu's button covers the whole page, so a tap anywhere outside the list closes it. */
  details[open] > summary::before { content: ''; position: fixed; inset: 0; z-index: 3; cursor: default; }
  div { position: absolute; right: 0; top: 100%; z-index: 4; min-width: 10rem; padding: .5rem 0; background: var(--card); border: 1px solid var(--divider); border-radius: .25rem; }
  div > :global(:is(a, button)) { display: flex; align-items: center; box-sizing: border-box; width: 100%; min-height: 48px; padding: 0 .75rem; border: 0; border-radius: 0; color: var(--text); font-size: .875rem; font-weight: 500; text-decoration: none; white-space: nowrap; }
  div > :global(:is(a, button):focus-visible) { outline-offset: -3px; }
</style>
