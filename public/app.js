const $ = id => document.getElementById(id);
let token = localStorage.getItem('nimbusToken');
let user = null, mode = 'login', cached = {};
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type':'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function notice(message, error = false) { const el = $('notice'); el.textContent = message; el.className = `notice${error?' error':''}`; el.hidden = false; setTimeout(() => el.hidden = true, 5000); }
function authView() { $('auth').hidden = !!user; $('app').hidden = !user; $('identity').innerHTML = user ? `${escapeHtml(user.email)} <button class="quiet" id="logout">Log out</button>` : ''; if (user) $('logout').onclick = () => { localStorage.removeItem('nimbusToken'); token = null; user = null; authView(); }; }
function setMode(next) { mode = next; $('tenantField').hidden = mode !== 'register'; $('loginTab').classList.toggle('selected',mode==='login'); $('registerTab').classList.toggle('selected',mode==='register'); $('authError').textContent=''; }
$('loginTab').onclick = () => setMode('login'); $('registerTab').onclick = () => setMode('register');
$('authForm').onsubmit = async e => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); try { const data = await api(mode === 'login' ? '/api/login' : '/api/register',{ method:'POST',body:JSON.stringify(v) }); token = data.token; localStorage.setItem('nimbusToken',token); user = data.user; authView(); await refresh(); } catch(error) { $('authError').textContent = error.message; } };
function optionList(tenants, selected) { return tenants.map(t => `<option value="${t.id}" ${Number(selected)===Number(t.id)?'selected':''}>${escapeHtml(t.name)}</option>`).join(''); }
// Colour scale for heatmap cells: dark when idle, bright violet when the host is full.
const heatColour = v => `rgba(167,139,250,${(0.06 + 0.94 * v).toFixed(3)})`;
function renderHeatmap(map) {
  if (!map.rows.length) { $('heatmap').innerHTML = 'No hosts yet.'; return; }
  const label = i => new Date(map.hours[i]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const peak = Math.max(0, ...map.rows.flatMap(r => r.cells));
  $('heatSummary').textContent = `Peak ${Math.round(peak * 100)}% · last ${map.hours.length} h`;
  $('heatmap').innerHTML = `<table style="min-width:0"><thead><tr><th>HOST</th>${map.hours.map((_, i) => `<th style="font-size:.6rem">${i % 3 === 0 ? label(i) : ''}</th>`).join('')}</tr></thead><tbody>${map.rows.map(r => `<tr><td><strong>${escapeHtml(r.name)}</strong></td>${r.cells.map((v, i) => `<td title="${escapeHtml(r.name)} · ${label(i)} · ${Math.round(v * 100)}%" style="background:${heatColour(v)};min-width:22px;height:26px;padding:0;border:1px solid #070b1a"></td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function renderGroups(groups) {
  $('groups').innerHTML = groups.length ? groups.map(g => `<div class="host"><div class="hostTop"><strong>${escapeHtml(g.name)}</strong><span class="tag">${g.running}/${g.max_size} RUNNING</span></div><div class="hostDetail"><span>${g.vcpu} vCPU · ${g.ram_gb} GB per VM</span><span>scale out above ${g.threshold}% CPU</span></div><div style="margin-top:.6rem"><button class="smallBtn" data-group="${g.id}">Evaluate now</button></div></div>`).join('') : '<p>No groups yet. A group starts with one VM from its template.</p>';
}
async function refresh() {
  if (!user) return;
  try {
    const [hosts,vms,events,config,tenants,heatmap,groups] = await Promise.all([api('/api/hosts'),api('/api/vms'),api('/api/events'),api('/api/config'),user.role==='admin'?api('/api/tenants'):Promise.resolve([]),api('/api/heatmap?hours=24'),api('/api/groups')]);
    cached={hosts,vms,events,config,tenants};
    $('hostCount').textContent=hosts.length; $('vmCount').textContent=vms.filter(v=>v.status==='Running').length; $('cpuCount').textContent=hosts.reduce((n,h)=>n+h.usedCpu,0);
    $('imageSelect').innerHTML=config.images.map(i=>`<option>${escapeHtml(i)}</option>`).join('');
    $('groupImage').innerHTML=config.images.map(i=>`<option>${escapeHtml(i)}</option>`).join('');
    $('policyBox').hidden=user.role!=='admin'; $('policy').value=config.placement;
    $('consolidateBox').hidden=user.role!=='admin';
    $('tenantSelectBox').hidden=user.role!=='admin'; $('billTenantBox').hidden=user.role!=='admin'; $('groupTenantBox').hidden=user.role!=='admin';
    if(user.role==='admin'){ const current=$('billTenant').value; $('tenantSelect').innerHTML=optionList(tenants); $('groupTenant').innerHTML=optionList(tenants); $('billTenant').innerHTML=optionList(tenants,current); }
    $('hosts').innerHTML=hosts.map(h=>`<div class="host"><div class="hostTop"><strong>${escapeHtml(h.name)}</strong><span class="tag">${h.poweredOff?'POWERED OFF':`${h.runningVms} RUNNING`}</span></div><div class="hostDetail"><span>vCPU · ${h.usedCpu}/${h.virtualCores}</span><span>${h.freeCpu} free</span></div><div class="bar"><i style="width:${100*h.usedCpu/h.virtualCores}%"></i></div><div class="hostDetail"><span>RAM · ${h.usedRam}/${h.ramGb} GB</span><span>${h.freeRam} GB free</span></div><div class="bar ram"><i style="width:${100*h.usedRam/h.ramGb}%"></i></div><div class="hostDetail"><span>${h.physicalCores} physical cores · 1.5× overcommit</span></div></div>`).join('');
    $('vmSummary').textContent=`${vms.length} total`;
    $('vms').innerHTML=vms.length?vms.map(v=>`<tr><td><strong>${escapeHtml(v.name)}</strong><small>${escapeHtml(v.image)}${v.group_id?' · group '+v.group_id:''}</small></td><td>${escapeHtml(v.tenant_name)}</td><td>${v.vcpu} vCPU · ${v.ram_gb} GB</td><td>${escapeHtml(v.host_name)}</td><td><span class="status ${v.status}">${v.status}</span>${v.status==='Running'?`<small>CPU ${v.cpu_percent}%</small>`:''}</td><td>${v.status==='Running'?`<button class="smallBtn" data-id="${v.id}" data-action="stop">Stop</button><button class="smallBtn" data-id="${v.id}" data-action="load">Set load</button>${user.role==='admin'?`<button class="smallBtn" data-id="${v.id}" data-action="migrate">Migrate</button>`:''}`:v.status==='Stopped'?`<button class="smallBtn" data-id="${v.id}" data-action="start">Start</button>`:''}${v.status!=='Terminated'?`<button class="smallBtn danger" data-id="${v.id}" data-action="terminate">Terminate</button>`:''}</td></tr>`).join(''):'<tr><td colspan="6">No VMs yet. Create one to begin.</td></tr>';
    $('events').innerHTML=events.length?events.slice(0,8).map(e=>`<div class="event"><div><strong>${escapeHtml(e.vm_name)}</strong> ${escapeHtml(e.kind)}</div><small>${new Date(e.at).toLocaleString()}</small></div>`).join(''):'No events yet.';
    renderHeatmap(heatmap);
    renderGroups(groups);
    await loadBill();
  } catch(error) { notice(error.message,true); if(error.message==='Please log in'){token=null;user=null;localStorage.removeItem('nimbusToken');authView();} }
}
async function loadBill() { const id=user.role==='admin'?$('billTenant').value:user.tenant_id; if(!id){$('bill').innerHTML='Create a tenant to view a bill.';$('billTotal').textContent='₹0.00';return;} const b=await api(`/api/tenants/${id}/bill`); $('billTotal').textContent=`₹${b.total.toFixed(2)}`; $('bill').innerHTML=`<p>₹${b.cpuRatePerHour}/vCPU-hour + ₹${b.ramRatePerHour.toFixed(2)}/GB-hour</p>${b.lines.map(l=>`<div class="line"><div><strong>${escapeHtml(l.name)}</strong><br><span>${l.runningHours} running hours</span></div><strong>₹${l.amount.toFixed(2)}</strong></div>`).join('')||'<p>No usage yet.</p>'}<div class="billTotal"><span>Total</span><span>₹${b.total.toFixed(2)}</span></div>`; }
$('vmForm').onsubmit=async e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.target));try{await api('/api/vms',{method:'POST',body:JSON.stringify(v)});e.target.reset();notice('VM created and started');await refresh();}catch(error){notice(error.message,true);}};
$('vms').onclick=async e=>{const b=e.target.closest('button[data-action]');if(!b)return;let body={action:b.dataset.action};if(body.action==='migrate'){const target=prompt('Target host ID (1–4)');if(target===null)return;body.targetHostId=Number(target);}if(body.action==='load'){const pct=prompt('CPU load for this VM, 0 to 100 %');if(pct===null)return;body.cpuPercent=Number(pct);}if(body.action==='terminate'&&!confirm('Terminate this VM? This cannot be undone.'))return;try{await api(`/api/vms/${b.dataset.id}`,{method:'PATCH',body:JSON.stringify(body)});notice(`VM ${body.action} complete`);await refresh();}catch(error){notice(error.message,true);}};
$('policy').onchange=async e=>{try{await api('/api/settings/placement',{method:'PATCH',body:JSON.stringify({policy:e.target.value})});notice(`Placement set to ${e.target.value}`);await refresh();}catch(error){notice(error.message,true);}};
$('consolidate').onclick=async()=>{try{const preview=await api('/api/consolidate',{method:'POST',body:JSON.stringify({dryRun:true})});if(!preview.moves.length&&!preview.poweredOffHostIds.length){notice('Nothing to consolidate');return;}if(!confirm(`Move ${preview.moves.length} VM(s) and power off ${preview.poweredOffHostIds.length} empty host(s)? Estimated saving: ${preview.savedWatts} W.`))return;const done=await api('/api/consolidate',{method:'POST',body:JSON.stringify({})});notice(`Moved ${done.moves.length} VM(s). ${done.poweredOffHostIds.length} host(s) powered off, saving ${done.savedWatts} W.`);await refresh();}catch(error){notice(error.message,true);}};
$('groupForm').onsubmit=async e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.target));try{await api('/api/groups',{method:'POST',body:JSON.stringify(v)});e.target.reset();notice('Group created with its first VM');await refresh();}catch(error){notice(error.message,true);}};
$('groups').onclick=async e=>{const b=e.target.closest('button[data-group]');if(!b)return;try{const r=await api(`/api/groups/${b.dataset.group}/evaluate`,{method:'POST'});notice(r.decision.action==='scale-out'?`Scaled out: added ${r.vm.name}`:`No scale-out: ${r.decision.reason}`);await refresh();}catch(error){notice(error.message,true);}};
$('billTenant').onchange=()=>loadBill().catch(e=>notice(e.message,true)); $('refresh').onclick=refresh;
async function boot(){if(token){try{user=await api('/api/me');}catch{token=null;localStorage.removeItem('nimbusToken');}}authView();if(user)await refresh();}boot();
