// Plays the ready-made recordings in public/samples/. Any <button class="hear" data-voice="FILE" data-name="NAME"> works.
const ar = document.documentElement.lang === 'ar';
const play = (v) => (ar ? `استمع إلى ${v}` : `Hear ${v}`);
const stop = (v) => (ar ? `أوقف ${v}` : `Stop ${v}`);
const sample = new Audio();
let current = null;

export function stopSample() {
  sample.pause();
  if (current) {
    current.classList.remove('on');
    current.setAttribute('aria-label', play(current.dataset.name));
  }
  current = null;
}
sample.addEventListener('ended', stopSample);
for (const b of document.querySelectorAll('.hear')) {
  b.setAttribute('aria-label', play(b.dataset.name));
  b.addEventListener('click', () => {
    const again = current === b;
    stopSample();
    if (again) return;
    document.dispatchEvent(new Event('sample'));
    current = b;
    b.classList.add('on');
    b.setAttribute('aria-label', stop(b.dataset.name));
    sample.src = new URL(`samples/${b.dataset.voice}.mp3`, import.meta.url);
    sample.play().catch((err) => { if (err.name !== 'AbortError' && current === b) stopSample(); });
  });
}
