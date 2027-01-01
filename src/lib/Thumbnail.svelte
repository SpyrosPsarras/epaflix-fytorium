<script lang="ts">
  // With a name, a missing photo shows its first letter. --radius, --ratio and --initial change the shape and the letter's size.
  let { src, alt, placeholder, size = '10rem', name, loading }: { src: string | null; alt: string; placeholder: string; size?: string; name?: string; loading?: 'lazy' } = $props();
  let failed = $state(false);
  $effect(() => { src; failed = false; });
</script>
{#if src && !failed}
  <img {loading} {src} {alt} width="160" height="160" style:width={size} onerror={() => failed = true} />
{:else}
  <div class="placeholder" class:initial={name} style:width={size} role="img" aria-label={placeholder}>{name ? Array.from(name)[0].toUpperCase() : placeholder}</div>
{/if}
<style>
  img, .placeholder { width: 10rem; height: auto; aspect-ratio: var(--ratio, 1); max-width: 100%; border-radius: var(--radius, .5rem); }
  img { display: block; object-fit: cover; background: var(--placeholder); }
  .placeholder { display: flex; align-items: center; justify-content: center; background: var(--placeholder); color: var(--muted); text-align: center; }
  .initial { background: var(--selected); color: var(--on-selected); font-size: var(--initial, 1.5rem); }
</style>
