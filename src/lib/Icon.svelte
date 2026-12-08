<script lang="ts">
  const marks = {
    play: '<path d="M8 5.3v13.4a1 1 0 0 0 1.5.86l11-6.7a1 1 0 0 0 0-1.72l-11-6.7A1 1 0 0 0 8 5.3z" />',
    more: '<circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />',
    close: '<path d="M18 6 6 18M6 6l12 12" />',
  };
  let { name, class: cls = '' }: { name: keyof typeof marks; class?: string } = $props();
</script>

<svg class={[name !== 'close' && 'solid', cls]} viewBox="0 0 24 24" aria-hidden="true">{@html marks[name]}</svg>
