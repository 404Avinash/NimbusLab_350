const $ = id => document.getElementById(id);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clock = at => new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const when = at => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const clamp = n => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
const isAdmin = () => app.user?.role === 'admin';

const PAGES = {
  overview: { label: 'Overview', icon: '◎', sub: 'Live capacity and recent activity' },
  hosts: { label: 'Hosts', icon: '▦', sub: 'Capacity and placement across the four physical hosts' },
  insights: { label: 'Insights', icon: '✦', sub: 'Heatmap, consolidation and auto-scaling groups' },
  vms: { label: 'Virtual machines', icon: '◧', sub: 'Provision, start, stop and move workloads' },
  tenants: { label: 'Tenants', icon: '◉', sub: 'Every tenant on the platform', admin: true },
  metering: { label: 'Metering', icon: '₹', sub: 'Event-based bills from running periods' },
  events: { label: 'Audit trail', icon: '≡', sub: 'Lifecycle events, newest first' }
};
const KIND_LABEL = { started: 'Started', stopped: 'Stopped', terminated: 'Terminated', migrated: 'Migrated' };
const ACTION_DONE = { start: 'started', stop: 'stopped', terminate: 'terminated', migrate: 'migrated', load: 'load set' };
const heatColour = v => `rgba(167,139,250,${(0.06 + 0.94 * v).toFixed(3)})`;

const app = {
  token: localStorage.getItem('nimbusToken'),
  user: null, mode: 'login', page: 'overview', data: null, bill: null, billTenant: null,
  vmFilter: 'all', vmSearch: '', eventFilter: 'all', timer: null, enterTimer: null,
  sampleOn: false, sampleFleet: null, sampleTimer: null
};
const SAMPLE_BLOCK = 'Sample activity is on. Turn it off to change real resources.';

/* ---------- API ---------- */
async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(app.token ? { Authorization: `Bearer ${app.token}` } : {}), ...options.headers }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed');
    error.status = response.status;
    throw error;
  }
  return data;
}

/* ---------- Motion helpers ---------- */
const meterMemory = {};
function settleMeters(root) {
  // Set the target after two frames so the browser animates from the remembered value.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    root.querySelectorAll('[data-key]').forEach(el => {
      const p = Number(el.dataset.p);
      meterMemory[el.dataset.key] = p;
      el.style.setProperty('--p', p);
    });
  }));
}
const meter = (key, pct, cls = '') =>
  `<div class="bar ${cls}"><i data-key="${key}" data-p="${clamp(pct)}" style="--p:${meterMemory[key] ?? 0}"></i></div>`;
const ring = (key, pct, value, caption, cls = '') =>
  `<figure class="ring-wrap ${cls}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="50"/><circle class="ring-fill" cx="60" cy="60" r="50" data-key="${key}" data-p="${clamp(pct)}" style="--p:${meterMemory[key] ?? 0}"/></svg><figcaption><strong>${value}</strong><span>${caption}</span></figcaption></figure>`;
const cells = (kind, total, lit) =>
  `<div class="cells ${kind}" role="img" aria-label="${lit} of ${total} in use">${Array.from({ length: total }, (_, i) => `<span class="cell${i < lit ? ' on' : ''}" style="--i:${i}"></span>`).join('')}</div>`;

function countUp(el, to, { decimals = 0, prefix = '', suffix = '' } = {}) {
  const from = Number(el.dataset.value ?? 0);
  el.dataset.value = to;
  cancelAnimationFrame(Number(el.dataset.raf || 0));
  const fmt = v => `${prefix}${v.toFixed(decimals)}${suffix}`;
  if (reduceMotion || from === to) { el.textContent = fmt(to); return; }
  const start = performance.now();
  const step = now => {
    const t = Math.min(1, (now - start) / 900);
    el.textContent = fmt(from + (to - from) * (1 - (1 - t) ** 3));
    if (t < 1) el.dataset.raf = requestAnimationFrame(step);
  };
  el.dataset.raf = requestAnimationFrame(step);
}

function toast(message, error = false) {
  const node = document.createElement('div');
  node.className = `toast${error ? ' error' : ''}`;
  node.textContent = message;
  $('toasts').append(node);
  setTimeout(() => { node.classList.add('out'); setTimeout(() => node.remove(), 300); }, 4200);
}

function ask({ title, body = '', ok = 'Confirm', danger = false, options = null }) {
  const dialog = $('modal'), select = $('modalSelect'), okButton = $('modalOk');
  $('modalTitle').textContent = title;
  $('modalBody').textContent = body;
  select.hidden = !options;
  if (options) select.innerHTML = options.map(o => `<option value="${esc(o.value)}"${o.disabled ? ' disabled' : ''}>${esc(o.label)}</option>`).join('');
  okButton.textContent = ok;
  okButton.className = danger ? 'danger-btn' : 'primary';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok' ? (options ? select.value : true) : null);
    }, { once: true });
    dialog.returnValue = '';
    dialog.showModal();
  });
}

/* ---------- Shared markup ---------- */
const tenantOptions = (tenants, selected) => tenants.map((t, i) =>
  `<option value="${t.id}" ${(selected != null ? Number(selected) === Number(t.id) : i === 0) ? 'selected' : ''}>${esc(t.name)}</option>`).join('');

const timelineItem = (e, i = 0) =>
  `<div class="tl-item rise" style="--d:${Math.min(i, 8) * 70}ms"><span class="dot k-${esc(e.kind)}"></span><div><strong>${esc(e.vm_name)}</strong> <span class="muted">${esc(KIND_LABEL[e.kind] || e.kind)}</span><small>${esc(when(e.at))}</small></div></div>`;

/* Hero motion graphic: requests enter the scheduler and fan out to the four hosts. Decorative only. */
function placementFlow() {
  const rows = [8, 68, 128, 188];
  const lanes = rows.map((y, i) => {
    const cy = y + 22;
    return `<path id="lane${i}" class="lane" d="M328 115 C372 115 372 ${cy} 418 ${cy}"/>`;
  }).join('');
  const packets = reduceMotion ? '' : [
    `<circle class="packet-lead" cx="128" cy="115" r="5"><animateMotion dur="1.8s" repeatCount="indefinite"><mpath href="#inbound"/></animateMotion></circle>`,
    ...rows.map((_, i) => `<circle class="${i % 2 ? 'packet-alt' : 'packet-lead'}" cx="328" cy="115" r="5"><animateMotion dur="2.6s" begin="${(i * 0.55).toFixed(2)}s" repeatCount="indefinite"><mpath href="#lane${i}"/></animateMotion></circle>`)
  ].join('');
  const hosts = rows.map((y, i) => `
      <g class="fhost">
        <rect class="fnode" x="418" y="${y}" width="134" height="44" rx="14"/>
        <text class="ftext" x="432" y="${y + 19}">Host ${i + 1}</text>
        <rect class="track" x="432" y="${y + 28}" width="106" height="6" rx="3"/>
        <rect class="load-fill" x="432" y="${y + 28}" width="106" height="6" rx="3" style="animation-delay:${(-i * 1.3).toFixed(1)}s"/>
      </g>`).join('');
  return `
    <figure class="flow" aria-label="Requests are placed on hosts by the scheduler">
      <svg viewBox="0 0 560 230" role="img" focusable="false">
        <path id="inbound" class="lane" d="M128 115 L196 115"/>
        ${lanes}
        <rect class="fnode fnode-main" x="8" y="88" width="120" height="54" rx="16"/>
        <text class="ftext fmain" x="68" y="111" text-anchor="middle">Request</text>
        <text class="fsub fmain" x="68" y="128" text-anchor="middle">create VM</text>
        <rect class="fnode" x="196" y="74" width="132" height="82" rx="18"/>
        <text class="ftext" x="262" y="106" text-anchor="middle">Placement</text>
        <text class="fsub" x="262" y="124" text-anchor="middle">Best-Fit</text>
        ${hosts}
        ${packets}
      </svg>
    </figure>`;
}

/* Allocated vCPU over time, rebuilt from lifecycle events (start adds a VM's vCPU, stop or terminate removes it). */
function usageSeries(events, vms) {
  const vcpu = new Map(vms.map(v => [Number(v.id), Number(v.vcpu)]));
  const running = new Map();
  const points = [];
  const sorted = [...events].sort((a, b) => new Date(a.at) - new Date(b.at));
  for (const e of sorted) {
    const id = Number(e.vm_id);
    if (e.kind === 'started') running.set(id, vcpu.get(id) ?? 0);
    else if (e.kind === 'stopped' || e.kind === 'terminated') running.delete(id);
    points.push({ t: new Date(e.at).getTime(), v: [...running.values()].reduce((n, x) => n + x, 0) });
  }
  return points;
}

function usageChart(events, vms, capacity) {
  const points = usageSeries(events, vms);
  if (points.length < 2 || !capacity) return '<p class="muted">The usage curve appears after the first VM starts.</p>';
  const W = 640, H = 230, padL = 46, padR = 14, padT = 14, padB = 30;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const now = Date.now(), t0 = points[0].t, span = Math.max(1, now - t0);
  const x = t => padL + ((t - t0) / span) * innerW;
  const y = v => padT + innerH - (Math.min(v, capacity) / capacity) * innerH;
  const steps = points.map(p => ({ x: x(p.t), y: y(p.v) }));
  const last = steps[steps.length - 1];
  steps.push({ x: x(now), y: last.y });
  const trace = steps.map((p, i) => i === 0 ? `M${p.x.toFixed(1)} ${p.y.toFixed(1)}` : `H${p.x.toFixed(1)} V${p.y.toFixed(1)}`).join(' ');
  const area = `${trace} V${padT + innerH} H${steps[0].x.toFixed(1)} Z`;
  const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
    const gy = y(capacity * f).toFixed(1);
    return `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${gy}" y2="${gy}"/><text class="axis" x="${padL - 8}" y="${gy}" text-anchor="end" dominant-baseline="middle">${Math.round(capacity * f)}</text>`;
  }).join('');
  const lx = last.x.toFixed(1), ly = last.y.toFixed(1);
  return `
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Allocated vCPU over time, now ${points[points.length - 1].v} of ${capacity}">
      <defs><linearGradient id="usageFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#0b4f8a" stop-opacity=".22"/><stop offset="1" stop-color="#0b4f8a" stop-opacity="0"/></linearGradient></defs>
      ${grid}
      <path class="area" d="${area}" fill="url(#usageFill)"/>
      <path class="trace" pathLength="1" d="${trace}"/>
      <circle class="now-ring" cx="${lx}" cy="${ly}" r="6"/>
      <circle class="now" cx="${lx}" cy="${ly}" r="5"/>
      <text class="axis" x="${padL}" y="${H - 8}">${esc(clock(t0))}</text>
      <text class="axis" x="${W - padR}" y="${H - 8}" text-anchor="end">now</text>
    </svg>`;
}

const rack = h => `<div class="rack"><div class="rack-head"><strong>${esc(h.name)}</strong><span>${h.runningVms} running</span></div>${cells('cpu', h.virtualCores, h.usedCpu)}${cells('ram', h.ramGb, h.usedRam)}</div>`;

const hostCard = (h, i) => `
  <article class="card host-card rise" style="--d:${i * 90}ms">
    <div class="row-between">
      <div><p class="eyebrow">PHYSICAL HOST</p><h3>${esc(h.name)}</h3></div>
      <span class="tag">${h.runningVms} running</span>
    </div>
    <div class="rings">
      ${ring(`h${h.id}-cpu`, h.usedCpu / h.virtualCores, h.usedCpu, `of ${h.virtualCores} vCPU`)}
      ${ring(`h${h.id}-ram`, h.usedRam / h.ramGb, h.usedRam, `of ${h.ramGb} GB RAM`, 'ram')}
    </div>
    <div class="cell-label">vCPU slots</div>${cells('cpu', h.virtualCores, h.usedCpu)}
    <div class="cell-label">RAM slots</div>${cells('ram', h.ramGb, h.usedRam)}
    <p class="small muted">${h.physicalCores} physical cores · 1.5× overcommit · ${h.freeCpu} vCPU and ${h.freeRam} GB free</p>
  </article>`;

const actionsFor = v => {
  const button = (action, label, cls = '') => `<button class="chipbtn ${cls}" type="button" data-id="${v.id}" data-action="${action}">${label}</button>`;
  let out = '';
  if (v.status === 'Running') {
    out += button('stop', 'Stop');
    out += button('load', `Load ${v.cpu_percent ?? 0}%`);
    if (isAdmin()) out += button('migrate', 'Migrate');
  } else if (v.status === 'Stopped') {
    out += button('start', 'Start');
  }
  if (v.status !== 'Terminated') out += button('terminate', 'Terminate', 'danger');
  return out;
};
const vmRow = v => `<tr>
  <td><strong>${esc(v.name)}</strong><small>${esc(v.image)}</small></td>
  <td>${esc(v.tenant_name)}</td>
  <td>${v.vcpu} vCPU · ${v.ram_gb} GB</td>
  <td>${esc(v.host_name || '—')}</td>
  <td><span class="status ${esc(v.status)}">${esc(v.status)}</span></td>
  <td class="right actions">${actionsFor(v)}</td>
</tr>`;

/* ---------- Pages ---------- */
const VIEWS = {
  overview: {
    html: () => `
      <section class="hero card rise">
        <div>
          <p class="eyebrow">CONTROL PLANE</p>
          <h2 class="hero-title">Watch capacity <span class="grad">move in real time.</span></h2>
          <p>Four hosts, one placement policy. Every start, stop and migration appears here within 20 seconds.</p>
          <div class="actions">
            <a class="btn primary" href="#/vms">Create a VM →</a>
            <a class="btn quiet" href="#/hosts">Inspect hosts</a>
          </div>
          ${placementFlow()}
        </div>
        <div class="field" id="field"></div>
      </section>
      <section class="stats">
        <div class="card metric rise" style="--d:80ms"><small>PHYSICAL HOSTS</small><strong id="ovHosts">0</strong><span>16 cores · 32 GB each</span></div>
        <div class="card metric rise" style="--d:160ms"><small>RUNNING VMS</small><strong id="ovVms">0</strong><span>Across all hosts</span></div>
        <div class="card metric rise" style="--d:240ms"><small>ALLOCATED VCPU</small><strong id="ovCpu">0</strong><span id="ovCpuNote">of 96 available</span></div>
        <div class="card metric rise" style="--d:320ms"><small id="ovFourthLabel">YOUR BILL</small><strong id="ovFourth">₹0.00</strong><span id="ovFourthNote">From running periods</span></div>
      </section>
      <div class="ticker" aria-label="Recent events"><div class="ticker-track" id="ticker"></div></div>
      <div class="grid-2">
        <div class="stack">
          <section class="card rise chart-card" style="--d:200ms">
            <div class="row-between"><div><p class="eyebrow">USAGE</p><h2>Allocated vCPU over time</h2></div><span class="tag" id="ovUse"></span></div>
            <div id="ovChart"></div>
          </section>
          <section class="card rise" style="--d:260ms"><p class="eyebrow">RESOURCE POOL</p><h2>Host load</h2><div id="ovHostList" class="mini-list"></div></section>
        </div>
        <section class="card rise" style="--d:320ms"><p class="eyebrow">AUDIT TRAIL</p><h2>Latest activity</h2><div id="ovEvents" class="timeline"></div></section>
      </div>`,
    fill() {
      const { hosts, vms, events, tenants } = app.data;
      const running = vms.filter(v => v.status === 'Running');
      const used = hosts.reduce((n, h) => n + h.usedCpu, 0);
      const total = hosts.reduce((n, h) => n + h.virtualCores, 0);

      countUp($('ovHosts'), hosts.length);
      countUp($('ovVms'), running.length);
      countUp($('ovCpu'), used);
      $('ovCpuNote').textContent = `of ${total} available`;
      if (isAdmin()) {
        $('ovFourthLabel').textContent = 'TENANTS';
        countUp($('ovFourth'), tenants.length);
        $('ovFourthNote').textContent = 'Registered on the platform';
      } else {
        $('ovFourthLabel').textContent = 'YOUR BILL';
        $('ovFourth').textContent = money(app.bill?.total);
        $('ovFourthNote').textContent = 'From running periods';
      }

      $('field').innerHTML = `<span class="scan"></span>${hosts.map(rack).join('')}`;

      const items = events.slice(0, 12).map(e =>
        `<span class="tick"><b class="dot k-${esc(e.kind)}"></b>${esc(e.vm_name)} · ${esc(KIND_LABEL[e.kind] || e.kind)} · ${esc(new Date(e.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }))}</span>`).join('');
      $('ticker').innerHTML = items ? items + items : '<span class="tick muted">No activity yet. Create a VM to start the feed.</span>';

      $('ovHostList').innerHTML = hosts.map(h => `
        <div class="mini-host">
          <div class="row-between"><strong>${esc(h.name)}</strong><small class="muted">${h.runningVms} running</small></div>
          ${meter(`ov-cpu-${h.id}`, h.usedCpu / h.virtualCores)}
          <small class="muted">vCPU ${h.usedCpu}/${h.virtualCores}</small>
          ${meter(`ov-ram-${h.id}`, h.usedRam / h.ramGb, 'ram')}
          <small class="muted">RAM ${h.usedRam}/${h.ramGb} GB</small>
        </div>`).join('');
      settleMeters($('ovHostList'));

      $('ovEvents').innerHTML = events.length ? events.slice(0, 6).map(timelineItem).join('') : '<p class="muted">No events yet.</p>';

      $('ovUse').textContent = `${used} of ${total} vCPU`;
      $('ovChart').innerHTML = usageChart(events, vms, total);
    }
  },

  insights: {
    html: () => `
      <section class="card toolbar rise">
        <div>
          <p class="eyebrow">BONUS · CONSOLIDATION</p>
          <h2>Pack VMs, power off empty hosts</h2>
          <p>Moves VMs from the least-loaded hosts onto hosts that already run work, then powers off the rest.</p>
        </div>
        <div id="consolidateControl"></div>
      </section>
      <section class="card rise">
        <p class="eyebrow">BONUS · UTILISATION</p>
        <h2>Heatmap, last 24 hours</h2>
        <p>Each cell is the share of a host's vCPU capacity used that hour, rebuilt from the event log.</p>
        <div id="heatmap" class="heatmap"></div>
      </section>
      <section class="card rise">
        <p class="eyebrow">BONUS · AUTO-SCALING</p>
        <h2>Scaling groups</h2>
        <div class="insight-grid">
          <form id="groupForm" class="form-stack">
            <label>Group name<input name="name" required maxlength="60" placeholder="web-tier"></label>
            <div class="pair">
              <label>vCPU per VM<input name="vcpu" type="number" min="1" step="1" value="2" required></label>
              <label>RAM per VM (GB)<input name="ramGb" type="number" min="1" step="1" value="4" required></label>
            </div>
            <div class="pair">
              <label>Scale out above avg CPU %<input name="threshold" type="number" min="1" max="100" step="1" value="70" required></label>
              <label>Max VMs<input name="maxSize" type="number" min="1" max="20" step="1" value="3" required></label>
            </div>
            <label>OS image<select name="image" id="groupImage"></select></label>
            <div id="groupTenantBox"></div>
            <button class="btn primary" type="submit">Create group →</button>
          </form>
          <div id="groups" class="group-list"></div>
        </div>
      </section>`,
    fill() {
      const { heatmap, groups, config, tenants } = app.data;
      $('consolidateControl').innerHTML = isAdmin()
        ? '<button class="btn primary" type="button" data-consolidate>Consolidate hosts</button>'
        : '<p>Only admins can consolidate hosts.</p>';
      $('heatmap').innerHTML = renderHeatmap(heatmap);
      if (!$('groupImage').options.length) $('groupImage').innerHTML = config.images.map(i => `<option>${esc(i)}</option>`).join('');
      $('groupTenantBox').innerHTML = isAdmin() ? `<label>Tenant<select name="tenantId">${tenantOptions(tenants)}</select></label>` : '';
      $('groups').innerHTML = groups.length
        ? groups.map(g => `<div class="group-card"><div><strong>${esc(g.name)}</strong><small>${g.vcpu} vCPU · ${g.ram_gb} GB per VM · scale out above ${g.threshold}% CPU</small><small>${g.running} of ${g.max_size} VMs running</small></div><button class="btn quiet" type="button" data-group-eval="${g.id}">Evaluate now</button></div>`).join('')
        : '<p>No groups yet. A group starts with one VM from its template.</p>';
    }
  },
  hosts: {
    html: () => `
      <section class="card toolbar rise">
        <div>
          <p class="eyebrow">PLACEMENT</p>
          <h2>Policy</h2>
          <p id="policyNote"></p>
        </div>
        <div id="policyControl"></div>
      </section>
      <section id="hostGrid" class="host-grid"></section>`,
    fill() {
      const { hosts, config } = app.data;
      const policy = config.placement;
      $('policyControl').innerHTML = isAdmin()
        ? `<div class="seg" role="group" aria-label="Placement policy">${[['best-fit', 'Best-Fit'], ['first-fit', 'First-Fit']]
          .map(([key, label]) => `<button type="button" data-policy="${key}" class="${key === policy ? 'selected' : ''}">${label}</button>`).join('')}</div>`
        : `<span class="tag">${policy === 'first-fit' ? 'First-Fit' : 'Best-Fit'}</span>`;
      $('policyNote').textContent = isAdmin()
        ? 'Best-Fit packs a VM onto the host it leaves the least room on. First-Fit uses the lowest host ID with room.'
        : 'Set by an administrator. New VMs and restarts follow it.';
      $('hostGrid').innerHTML = hosts.map(hostCard).join('');
      settleMeters($('hostGrid'));
    }
  },

  vms: {
    html: () => `
      <div class="vm-layout">
        <section class="card rise">
          <p class="eyebrow">ON-DEMAND SERVICE</p>
          <h2>Create a VM</h2>
          <form id="vmForm" class="form">
            <label>VM name<input name="name" required maxlength="80" placeholder="lab-server-01"></label>
            <label id="tenantSelectBox" hidden>Tenant<select name="tenantId" id="tenantSelect"></select></label>
            <div class="pair">
              <label>vCPU<input name="vcpu" type="number" min="1" step="1" value="2" required></label>
              <label>RAM (GB)<input name="ramGb" type="number" min="1" step="1" value="4" required></label>
            </div>
            <label>OS image<select name="image" id="imageSelect"></select></label>
            <button class="btn primary block" type="submit">Create VM →</button>
          </form>
          <p class="small muted" style="margin:14px 0 0">Placement follows the active policy. If no host has room, you get the reason.</p>
        </section>
        <section class="card rise" style="--d:100ms">
          <div class="row-between">
            <div><p class="eyebrow">VIRTUAL MACHINES</p><h2>Fleet</h2></div>
            <span id="vmSummary" class="muted small"></span>
          </div>
          <div class="toolbar-row">
            <div class="chips" id="vmChips"></div>
            <input id="vmSearch" type="search" placeholder="Search name, image or tenant" value="${esc(app.vmSearch)}" aria-label="Search VMs">
          </div>
          <div class="scroll">
            <table>
              <thead><tr><th>Name / image</th><th>Tenant</th><th>Size</th><th>Host</th><th>Status</th><th class="right">Actions</th></tr></thead>
              <tbody id="vmRows"></tbody>
            </table>
          </div>
        </section>
      </div>`,
    fill() {
      const { vms, config, tenants } = app.data;
      const image = $('imageSelect');
      if (!image.children.length) image.innerHTML = config.images.map(i => `<option>${esc(i)}</option>`).join('');
      $('tenantSelectBox').hidden = !isAdmin();
      if (isAdmin()) {
        const current = $('tenantSelect').value;
        $('tenantSelect').innerHTML = tenantOptions(tenants, current || null);
      }
      const running = vms.filter(v => v.status === 'Running').length;
      $('vmSummary').textContent = `${vms.length} total · ${running} running`;

      const count = s => s === 'all' ? vms.length : vms.filter(v => v.status === s).length;
      $('vmChips').innerHTML = ['all', 'Running', 'Stopped', 'Terminated'].map(s =>
        `<button type="button" class="chip ${app.vmFilter === s ? 'on' : ''}" data-chip="${s}">${s === 'all' ? 'All' : s}<b>${count(s)}</b></button>`).join('');

      const q = app.vmSearch.trim().toLowerCase();
      const rows = vms.filter(v =>
        (app.vmFilter === 'all' || v.status === app.vmFilter) &&
        (!q || `${v.name} ${v.image} ${v.tenant_name}`.toLowerCase().includes(q)));
      $('vmRows').innerHTML = rows.length
        ? rows.map(vmRow).join('')
        : `<tr><td colspan="6" class="empty">${vms.length ? 'No VMs match these filters.' : 'No VMs yet. Create one to begin.'}</td></tr>`;
    }
  },

  tenants: {
    html: () => `
      <section class="card rise">
        <div class="row-between">
          <div><p class="eyebrow">PLATFORM</p><h2>Tenants</h2></div>
          <span id="tenantSummary" class="muted small"></span>
        </div>
        <div class="scroll">
          <table>
            <thead><tr><th>Tenant</th><th>ID</th><th>VMs</th><th>Running</th><th>Running vCPU</th><th>Running RAM</th><th class="right">Billing</th></tr></thead>
            <tbody id="tenantRows"></tbody>
          </table>
        </div>
      </section>`,
    fill() {
      const { tenants, vms } = app.data;
      $('tenantSummary').textContent = `${tenants.length} tenant${tenants.length === 1 ? '' : 's'}`;
      $('tenantRows').innerHTML = tenants.length ? tenants.map(t => {
        const mine = vms.filter(v => Number(v.tenant_id) === Number(t.id));
        const running = mine.filter(v => v.status === 'Running');
        return `<tr>
          <td><strong>${esc(t.name)}</strong></td>
          <td class="muted">#${esc(t.id)}</td>
          <td>${mine.length}</td>
          <td>${running.length}</td>
          <td>${running.reduce((n, v) => n + v.vcpu, 0)} vCPU</td>
          <td>${running.reduce((n, v) => n + v.ram_gb, 0)} GB</td>
          <td class="right"><button class="chipbtn" type="button" data-bill="${esc(t.id)}">View bill</button></td>
        </tr>`;
      }).join('') : '<tr><td colspan="7" class="empty">No tenants yet.</td></tr>';
    }
  },

  metering: {
    html: () => `
      <div class="meter-top">
        <section class="card hero-money rise">
          <div class="row-between">
            <div>
              <p class="eyebrow">MEASURED SERVICE</p>
              <p id="billFor" class="muted"></p>
              <strong id="billTotal" class="big-money">₹0.00</strong>
            </div>
            <label id="billTenantBox" class="tenant-pick" hidden>Tenant<select id="billTenant"></select></label>
          </div>
          <p id="billRates" class="small muted" style="margin:14px 0 0"></p>
        </section>
        <section class="card rise" style="--d:90ms">
          <p class="eyebrow">HOW IT IS BILLED</p>
          <h2>Running periods only</h2>
          <p>Each Running interval runs from a started event to the next stopped or terminated event. Migration does not change the meter.</p>
        </section>
      </div>
      <section class="card rise" style="--d:160ms">
        <p class="eyebrow">LINE ITEMS</p>
        <h2>Per VM</h2>
        <div id="billLines"></div>
      </section>`,
    fill: () => fillMetering()
  },

  events: {
    html: () => `
      <section class="card rise">
        <div class="row-between">
          <div><p class="eyebrow">AUDIT TRAIL</p><h2>Lifecycle events</h2></div>
          <div class="chips" id="evChips"></div>
        </div>
        <div id="evList" class="timeline"></div>
      </section>`,
    fill() {
      const { events } = app.data;
      $('evChips').innerHTML = ['all', 'started', 'stopped', 'migrated', 'terminated'].map(k =>
        `<button type="button" class="chip ${app.eventFilter === k ? 'on' : ''}" data-ev="${k}">${k === 'all' ? 'All' : KIND_LABEL[k]}</button>`).join('');
      const list = events.filter(e => app.eventFilter === 'all' || e.kind === app.eventFilter);
      $('evList').innerHTML = list.length ? list.map(timelineItem).join('') : '<p class="muted">No events match this filter.</p>';
    }
  }
};

function fillMetering() {
  const b = app.bill;
  $('billTenantBox').hidden = !isAdmin();
  if (isAdmin()) $('billTenant').innerHTML = tenantOptions(app.data.tenants, app.billTenant);
  if (!b) {
    $('billFor').textContent = '';
    $('billTotal').textContent = money(0);
    $('billRates').textContent = '';
    $('billLines').innerHTML = '<p class="muted">Create a tenant to view a bill.</p>';
    return;
  }
  $('billFor').textContent = b.tenant.name;
  countUp($('billTotal'), b.total, { decimals: 2, prefix: '₹' });
  $('billRates').textContent = `₹${b.cpuRatePerHour} per vCPU-hour + ₹${Number(b.ramRatePerHour).toFixed(2)} per GB-hour · ${b.currency}`;
  const max = Math.max(1, ...b.lines.map(l => l.amount));
  $('billLines').innerHTML = b.lines.length
    ? b.lines.map(l => `
        <div class="line-item">
          <div class="row-between">
            <div><strong>${esc(l.name)}</strong><small class="muted"> · VM ${esc(l.vmId)} · ${l.runningHours} running hours</small></div>
            <strong>${money(l.amount)}</strong>
          </div>
          ${meter(`bill-${l.vmId}`, l.amount / max, 'money')}
        </div>`).join('')
    : '<p class="muted">No usage yet.</p>';
  settleMeters($('billLines'));
}

/* ---------- Router and rendering ---------- */
function currentPage() {
  const name = location.hash.replace(/^#\/?/, '') || 'overview';
  return PAGES[name] && !(PAGES[name].admin && !isAdmin()) ? name : 'overview';
}

function renderNav() {
  $('nav').innerHTML = Object.entries(PAGES)
    .filter(([, p]) => !p.admin || isAdmin())
    .map(([key, p], i) => `<a href="#/${key}" style="--i:${i}" class="${key === app.page ? 'active' : ''}"${key === app.page ? ' aria-current="page"' : ''}><span class="ico">${p.icon}</span>${p.label}</a>`)
    .join('');
}

function mountPage() {
  app.page = currentPage();
  const def = PAGES[app.page];
  document.title = `${def.label} · NimbusLab`;
  $('pageTitle').textContent = def.label;
  $('pageSub').textContent = def.sub;
  renderNav();
  const page = $('page');
  page.innerHTML = VIEWS[app.page].html();
  page.classList.add('entering');
  clearTimeout(app.enterTimer);
  app.enterTimer = setTimeout(() => page.classList.remove('entering'), 1600);
  window.scrollTo(0, 0);
  if (app.data) fillPage();
}

function fillPage() {
  if (!app.data) return;
  try { VIEWS[app.page].fill(); } catch (error) { console.error(error); }
}

async function loadBill() {
  if (isAdmin()) {
    const { tenants } = app.data;
    if (!tenants.length) { app.bill = null; return; }
    if (!tenants.some(t => Number(t.id) === Number(app.billTenant))) app.billTenant = tenants[0].id;
  }
  const id = isAdmin() ? app.billTenant : app.user.tenant_id;
  app.bill = id ? await api(`/api/tenants/${id}/bill`) : null;
}

async function refresh({ silent = false } = {}) {
  if (!app.user) return;
  $('live').classList.add('busy');
  try {
    const [hosts, vms, events, config, tenants, heatmap, groups] = await Promise.all([
      api('/api/hosts'), api('/api/vms'), api('/api/events'), api('/api/config'),
      isAdmin() ? api('/api/tenants') : Promise.resolve([]),
      api('/api/heatmap?hours=24'), api('/api/groups')
    ]);
    app.data = { hosts, vms, events, config, tenants, heatmap, groups };
    if (app.sampleOn && app.sampleFleet) Object.assign(app.data, app.sampleFleet.snapshot());
    await loadBill();
    fillPage();
  } catch (error) {
    if (error.status === 401) return signOut(true);
    if (!silent) toast(error.message, true);
  } finally {
    $('live').classList.remove('busy');
  }
}

/* ---------- Sample activity ---------- */
function setSample(on) {
  app.sampleOn = on;
  localStorage.setItem('nimbusSample', on ? 'on' : 'off');
  $('sampleToggle').textContent = `Sample activity: ${on ? 'on' : 'off'}`;
  $('sampleToggle').setAttribute('aria-pressed', String(on));
  $('sampleBar').hidden = !on;
  clearInterval(app.sampleTimer);
  app.sampleTimer = null;
  if (on) {
    if (!app.sampleFleet) app.sampleFleet = window.NimbusSample.create({ seed: 7 });
    app.sampleTimer = setInterval(() => {
      if (document.hidden || !app.sampleFleet) return;
      Object.assign(app.data ?? {}, app.sampleFleet.tick());
      fillPage();
    }, 3500);
    if (app.data) { Object.assign(app.data, app.sampleFleet.snapshot()); fillPage(); }
  } else if (app.user) {
    refresh({ silent: true });
  }
}

/* ---------- Session ---------- */
function showAuth() {
  $('appView').hidden = true;
  $('authView').hidden = false;
  const view = $('authView');
  view.classList.add('entering');
  clearTimeout(app.enterTimer);
  app.enterTimer = setTimeout(() => view.classList.remove('entering'), 1600);
}

function showApp() {
  $('authView').hidden = true;
  $('appView').hidden = false;
  $('whoami').innerHTML = `<strong>${esc(app.user.email)}</strong><small>${isAdmin() ? 'Administrator' : 'Tenant user'}</small>`;
  mountPage();
  refresh();
  clearInterval(app.timer);
  app.timer = setInterval(() => { if (!document.hidden) refresh({ silent: true }); }, 20000);
}

function signOut(expired = false) {
  localStorage.removeItem('nimbusToken');
  app.token = null; app.user = null; app.data = null; app.bill = null;
  clearInterval(app.timer);
  showAuth();
  if (expired) toast('Your session expired. Please log in again.', true);
}

async function setPolicy(policy) {
  if (policy === app.data.config.placement) return;
  try {
    await api('/api/settings/placement', { method: 'PATCH', body: JSON.stringify({ policy }) });
    toast(`Placement set to ${policy === 'first-fit' ? 'First-Fit' : 'Best-Fit'}`);
    await refresh();
  } catch (error) { toast(error.message, true); }
}

async function vmAction(id, action) {
  const vm = app.data.vms.find(v => String(v.id) === String(id));
  const name = vm?.name ?? 'this VM';
  const body = { action };
  if (action === 'terminate') {
    const ok = await ask({ title: `Terminate ${name}?`, body: 'A terminated VM cannot be started again. Billing for it stops at this moment.', ok: 'Terminate', danger: true });
    if (!ok) return;
  }
  if (action === 'load') {
    const pct = window.prompt(`CPU load for ${name}, 0 to 100 %`, String(vm?.cpu_percent ?? 0));
    if (pct === null) return;
    body.cpuPercent = Number(pct);
  }
  if (action === 'migrate') {
    const options = app.data.hosts.map(h => ({
      value: h.id,
      label: `${h.name} · ${h.freeCpu} vCPU and ${h.freeRam} GB free${h.id === vm?.host_id ? ' (current)' : ''}`,
      disabled: h.id === vm?.host_id
    }));
    const target = await ask({ title: `Migrate ${name}`, body: 'Pick a host with enough free vCPU and RAM. Billing is not affected.', ok: 'Migrate', options });
    if (!target) return;
    body.targetHostId = Number(target);
  }
  try {
    await api(`/api/vms/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    toast(`VM ${ACTION_DONE[action]}`);
    await refresh();
  } catch (error) { toast(error.message, true); }
}

/* ---------- Events ---------- */
function setMode(next) {
  app.mode = next;
  $('tenantField').hidden = next !== 'register';
  $('loginTab').classList.toggle('selected', next === 'login');
  $('registerTab').classList.toggle('selected', next === 'register');
  $('authError').textContent = '';
}
$('loginTab').onclick = () => setMode('login');
$('registerTab').onclick = () => setMode('register');

$('authForm').onsubmit = async e => {
  e.preventDefault();
  const values = Object.fromEntries(new FormData(e.target));
  $('authError').textContent = '';
  try {
    const data = await api(app.mode === 'login' ? '/api/login' : '/api/register', { method: 'POST', body: JSON.stringify(values) });
    app.token = data.token;
    localStorage.setItem('nimbusToken', app.token);
    app.user = data.user;
    showApp();
  } catch (error) { $('authError').textContent = error.message; }
};

$('sampleToggle').onclick = () => setSample(!app.sampleOn);
$('sampleOff').onclick = () => setSample(false);
$('logout').onclick = () => signOut();
$('refresh').onclick = () => refresh();
window.addEventListener('hashchange', () => { if (app.user) mountPage(); });

// One set of delegated listeners serves every page, including ones re-mounted on navigation.
const main = $('page');
// While sample activity is on, the page only reads: filters, bill links and navigation still work.
main.addEventListener('click', e => {
  if (!app.sampleOn || !e.target.closest('button')) return;
  if (e.target.closest('[data-chip],[data-ev],[data-bill]')) return;
  e.preventDefault(); e.stopImmediatePropagation();
  toast(SAMPLE_BLOCK, true);
}, true);
main.addEventListener('submit', e => {
  if (!app.sampleOn) return;
  e.preventDefault(); e.stopImmediatePropagation();
  toast(SAMPLE_BLOCK, true);
}, true);
main.addEventListener('click', e => {
  const policy = e.target.closest('[data-policy]');
  if (policy) return setPolicy(policy.dataset.policy);
  const chip = e.target.closest('[data-chip]');
  if (chip) { app.vmFilter = chip.dataset.chip; return fillPage(); }
  const evChip = e.target.closest('[data-ev]');
  if (evChip) { app.eventFilter = evChip.dataset.ev; return fillPage(); }
  const bill = e.target.closest('[data-bill]');
  if (bill) { app.billTenant = Number(bill.dataset.bill); location.hash = '#/metering'; return; }
  const action = e.target.closest('[data-action]');
  if (action) return vmAction(action.dataset.id, action.dataset.action);
});
main.addEventListener('submit', async e => {
  if (e.target.id !== 'vmForm') return;
  e.preventDefault();
  const values = Object.fromEntries(new FormData(e.target));
  try {
    await api('/api/vms', { method: 'POST', body: JSON.stringify(values) });
    e.target.reset();
    toast('VM created and started');
    await refresh();
  } catch (error) { toast(error.message, true); }
});
main.addEventListener('input', e => {
  if (e.target.id !== 'vmSearch') return;
  app.vmSearch = e.target.value;
  fillPage();
});
main.addEventListener('change', async e => {
  if (e.target.id !== 'billTenant') return;
  app.billTenant = Number(e.target.value);
  try { await loadBill(); fillPage(); } catch (error) { toast(error.message, true); }
});

/* ---------- Bonus: heatmap, consolidation, scaling groups ---------- */
function renderHeatmap(map) {
  if (!map || !map.rows.length) return '<p>No hosts yet.</p>';
  const label = i => new Date(map.hours[i]).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  const header = map.hours.map((_, i) => `<th>${i % 3 === 0 ? label(i) : ''}</th>`).join('');
  const body = map.rows.map(r => `<tr><th class="heat-host">${esc(r.name)}</th>${r.cells.map((v, i) => `<td class="heat-cell" style="background:${heatColour(clamp(v))}" title="${esc(r.name)} · ${label(i)} · ${Math.round(v * 100)}%"></td>`).join('')}</tr>`).join('');
  return `<div class="heat-scroll"><table class="heat-table"><thead><tr><th></th>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
}
async function consolidateHosts() {
  try {
    const preview = await api('/api/consolidate', { method: 'POST', body: JSON.stringify({ dryRun: true }) });
    if (!preview.moves.length && !preview.poweredOffHostIds.length) return toast('Nothing to consolidate');
    const ok = await ask({ title: 'Consolidate hosts?', body: `Move ${preview.moves.length} VM(s) and power off ${preview.poweredOffHostIds.length} empty host(s). Estimated saving: ${preview.savedWatts} W.`, ok: 'Consolidate' });
    if (!ok) return;
    const done = await api('/api/consolidate', { method: 'POST', body: JSON.stringify({}) });
    toast(`Moved ${done.moves.length} VM(s); ${done.poweredOffHostIds.length} host(s) powered off`);
    await refresh();
  } catch (error) { toast(error.message, true); }
}
main.addEventListener('click', async e => {
  if (e.target.closest('[data-consolidate]')) return consolidateHosts();
  const evaluate = e.target.closest('[data-group-eval]');
  if (!evaluate) return;
  try {
    const result = await api(`/api/groups/${evaluate.dataset.groupEval}/evaluate`, { method: 'POST' });
    if (result.decision.action === 'scale-out') toast(`Scaled out: added ${result.vm.name}`);
    else toast(`No scale-out: ${result.decision.reason}`, true);
    await refresh();
  } catch (error) { toast(error.message, true); }
});
main.addEventListener('submit', async e => {
  if (e.target.id !== 'groupForm') return;
  e.preventDefault();
  const values = Object.fromEntries(new FormData(e.target));
  try {
    await api('/api/groups', { method: 'POST', body: JSON.stringify(values) });
    e.target.reset();
    toast('Group created with its first VM');
    await refresh();
  } catch (error) { toast(error.message, true); }
});

async function boot() {
  app.sampleOn = localStorage.getItem('nimbusSample') === 'on';
  setSample(app.sampleOn);
  if (app.token) {
    try { app.user = await api('/api/me'); }
    catch { app.token = null; localStorage.removeItem('nimbusToken'); }
  }
  if (app.user) showApp(); else showAuth();
}
boot();
