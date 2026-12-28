// Home page motion: starfield canvas, count-up metrics, scroll reveals.
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Starfield with links between nearby stars, drawn behind the hero.
(function starfield() {
  const canvas = document.getElementById('stars');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let stars = [], width = 0, height = 0, frame;
  const count = 70, linkDistance = 120;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth; height = canvas.clientHeight;
    canvas.width = width * dpr; canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * width, y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.35, vy: (Math.random() - 0.5) * 0.35,
      r: Math.random() * 1.6 + 0.4
    }));
  }

  function step() {
    ctx.clearRect(0, 0, width, height);
    for (const s of stars) {
      s.x += s.vx; s.y += s.vy;
      if (s.x < 0 || s.x > width) s.vx *= -1;
      if (s.y < 0 || s.y > height) s.vy *= -1;
    }
    for (let i = 0; i < stars.length; i++) {
      for (let j = i + 1; j < stars.length; j++) {
        const a = stars[i], b = stars[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < linkDistance) {
          ctx.strokeStyle = `rgba(110,231,255,${0.18 * (1 - d / linkDistance)})`;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }
    }
    for (const s of stars) {
      ctx.fillStyle = 'rgba(232,237,255,0.85)';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
    }
    if (!reduceMotion) frame = requestAnimationFrame(step);
  }

  resize();
  window.addEventListener('resize', resize);
  step(); // with reduced motion this draws a single still frame
})();

// Reveal elements as they scroll into view.
const revealObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add('in');
    entry.target.querySelectorAll('[data-count]').forEach(countUp);
    if (entry.target.matches('[data-count]')) countUp(entry.target);
    revealObserver.unobserve(entry.target);
  }
}, { threshold: 0.15 });
document.querySelectorAll('.reveal').forEach(el => revealObserver.observe(el));

// Count a number up from zero to its data-count target.
function countUp(el) {
  if (el.dataset.done) return;
  el.dataset.done = '1';
  const target = Number(el.dataset.count);
  if (reduceMotion || !Number.isFinite(target)) { el.textContent = target; return; }
  const start = performance.now(), duration = 1100;
  const tick = now => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(target * eased);
    if (t < 1) requestAnimationFrame(tick);
  };
  el.textContent = 0;
  requestAnimationFrame(tick);
}
