// Home page motion: a field of drifting leaves behind the sign-in card.
// Respects prefers-reduced-motion by drawing one still frame instead of animating.
(function leafField() {
  const canvas = document.getElementById('leafField');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const palette = ['#0b4f8a', '#2f7fb8', '#6ec5a4', '#8fc3ea', '#c9db0d'];
  let width = 0, height = 0, leaves = [], frame = 0;

  const spawn = (anywhere) => ({
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -24,
    size: 7 + Math.random() * 13,
    speed: 0.25 + Math.random() * 0.6,
    sway: Math.random() * Math.PI * 2,
    swaySpeed: 0.008 + Math.random() * 0.02,
    angle: Math.random() * Math.PI,
    spin: (Math.random() - 0.5) * 0.02,
    alpha: 0.22 + Math.random() * 0.35,
    color: palette[Math.floor(Math.random() * palette.length)]
  });

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(60, Math.round((width * height) / 28000));
    leaves = Array.from({ length: count }, () => spawn(true));
  }

  // A leaf is two curves meeting at a point, the same shape as the pattern in the UI.
  function leafPath(size) {
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.quadraticCurveTo(size * 0.9, -size * 0.4, 0, size);
    ctx.quadraticCurveTo(-size * 0.9, -size * 0.4, 0, -size);
    ctx.closePath();
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    for (const leaf of leaves) {
      leaf.y += leaf.speed;
      leaf.sway += leaf.swaySpeed;
      leaf.x += Math.sin(leaf.sway) * 0.6;
      leaf.angle += leaf.spin;
      if (leaf.y - leaf.size * 2 > height) Object.assign(leaf, spawn(false));
      ctx.save();
      ctx.translate(leaf.x, leaf.y);
      ctx.rotate(leaf.angle);
      ctx.globalAlpha = leaf.alpha;
      ctx.fillStyle = leaf.color;
      leafPath(leaf.size);
      ctx.fill();
      ctx.restore();
    }
    if (!reduce) frame = requestAnimationFrame(draw);
  }

  resize();
  draw();
  window.addEventListener('resize', resize);
  window.addEventListener('pagehide', () => cancelAnimationFrame(frame));
})();
