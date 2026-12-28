// Records the NimbusLab demo walkthrough with headless Chrome.
// Usage: BASE_URL=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... \
//        CHROME_PATH=/usr/bin/google-chrome node docs/demo/record-demo.mjs out.mp4
// Requires puppeteer-core, ffmpeg and a Chrome binary. The walkthrough follows docs/demo-video-script.md.
// Frames are JPEG screenshots taken in a loop, then assembled with ffmpeg at their real timestamps.
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = resolve(process.argv[2] || 'nimbuslab-demo.mp4');
const FRAMES = resolve(process.env.FRAME_DIR || '/tmp/nimbus-frames');
// SLOW stretches every pause so the walkthrough lasts about 2.5 minutes, the length the brief asks for.
const SLOW = Number(process.env.SLOW || 2.5);
const pause = ms => new Promise(r => setTimeout(r, ms * SLOW));
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars'],
  defaultViewport: { width: 1280, height: 720 }
});
const page = await browser.newPage();
await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
// Capture loop: one JPEG per iteration, with its time recorded for the ffmpeg concat list.
const timeline = [];
let capturing = true;
const started = Date.now();
const startCapture = () => (async () => {
  let n = 0;
  while (capturing) {
    try {
      const file = `${FRAMES}/f${String(n).padStart(5, '0')}.jpg`;
      await page.screenshot({ path: file, type: 'jpeg', quality: 85 });
      timeline.push({ file, t: (Date.now() - started) / 1000 });
      n++;
    } catch (error) { if (!timeline.length && n === 0) console.error("capture:", error.message); await pause(200); }
  }
})();
let capture = null;

const shot = async label => { await pause(1800); console.log('scene:', label); };
const clickText = async (selector, text) => {
  await page.evaluate((sel, t) => {
    const el = [...document.querySelectorAll(sel)].find(n => n.textContent.trim().includes(t));
    if (!el) throw new Error(`not found: ${t}`);
    el.click();
  }, selector, text);
};

// 1. Homepage motion: leaf field and host load bars on the sign-in view.
await page.goto(BASE, { waitUntil: 'networkidle0' });
capture = startCapture();
await shot('1 homepage');
await pause(3000);

// 2. Log in as the admin, so every page is visible.
await page.type('input[name="email"]', process.env.ADMIN_EMAIL);
await page.type('input[name="password"]', process.env.ADMIN_PASSWORD);
await page.click('#authForm button[type="submit"]');
await page.waitForSelector('#pageTitle');
await pause(2500);

// 3. Overview with the placement flow motion graphic.
await shot('2 overview');
await pause(4000);

// 4. Create a VM.
await page.goto(`${BASE}/#/vms`, { waitUntil: 'networkidle0' });
await page.waitForSelector('#vmForm');
await page.type('#vmForm input[name="name"]', 'lab-demo-vm-01');
await page.click('#vmForm input[name="vcpu"]', { clickCount: 3 });
await page.type('#vmForm input[name="vcpu"]', '4');
await page.click('#vmForm input[name="ramGb"]', { clickCount: 3 });
await page.type('#vmForm input[name="ramGb"]', '8');
await pause(800);
await page.click('#vmForm button[type="submit"]');
await pause(3000);

// 5. Hosts page: capacity and placement policy.
await page.goto(`${BASE}/#/hosts`, { waitUntil: 'networkidle0' });
await shot('5 hosts');
await pause(3500);

// 6. Live migration of a running VM.
await page.goto(`${BASE}/#/vms`, { waitUntil: 'networkidle0' });
await pause(1000);
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button[data-action="migrate"]')][0];
  if (b) b.click();
});
await pause(1200);
await page.evaluate(() => {
  const select = document.getElementById('modalSelect');
  const option = [...select.options].find(o => !o.disabled);
  if (option) select.value = option.value;
});
await pause(1500);
await page.click('#modalOk');
await pause(3000);

// 7. Insights: heatmap, consolidation, scaling group.
await page.goto(`${BASE}/#/insights`, { waitUntil: 'networkidle0' });
await shot('7 insights');
await pause(4000);
await page.evaluate(() => document.querySelector('[data-consolidate]')?.scrollIntoView({ block: 'center' }));
await pause(1500);
await page.click('[data-consolidate]');
await pause(2500);
await page.evaluate(() => document.getElementById('modalOk')?.click());
await pause(3000);
await page.evaluate(() => document.querySelector('[data-group-eval]')?.scrollIntoView({ block: 'center' }));
await pause(1500);
await page.evaluate(() => document.querySelector('[data-group-eval]')?.click());
await pause(3000);

// 8. Metering and audit trail.
await page.goto(`${BASE}/#/metering`, { waitUntil: 'networkidle0' });
await pause(3500);
await page.goto(`${BASE}/#/events`, { waitUntil: 'networkidle0' });
await pause(4000);

capturing = false;
await capture;
await browser.close();

// Assemble: each frame lasts until the next one's timestamp.
const lines = timeline.map((f, i) => {
  const next = timeline[i + 1]?.t ?? (Date.now() - started) / 1000;
  return `file '${f.file}'\nduration ${Math.max(0.05, next - f.t).toFixed(3)}`;
});
writeFileSync(`${FRAMES}/list.txt`, lines.join('\n') + `\nfile '${timeline.at(-1).file}'\n`);
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', `${FRAMES}/list.txt`,
  '-vf', 'fps=25,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
  '-movflags', '+faststart', OUT], { stdio: 'inherit' });
console.log('wrote', OUT, `${timeline.length} frames`);
