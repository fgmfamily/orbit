/* Orbit. Parts: 1 helpers, 2 sign-in, 3 data, 4 screens, 5 editing, 6 galaxy. */
(() => {
if (window.top !== window.self && !window.ORBIT_DEMO) return;   // refuse to run inside another site's frame

/* 1. helpers */
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const safeUrl = u => typeof u === 'string' && /^https:\/\/[^\s]+$/i.test(u);
let toastTimer;
const toast = m => { $('toast').textContent = m; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500); };

const demo = window.ORBIT_DEMO;
let sb, factorId, cats = [], apps = [], current = null, editing = null;

/* 2. sign-in: password, then authenticator code. Session is kept in memory only. */
const gateError = m => $('gateErr').textContent = m || '';
async function afterPassword() {
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) return gateError(error.message);
  const ready = data.totp.find(f => f.status === 'verified');
  if (ready) factorId = ready.id;
  else {
    for (const f of data.all.filter(f => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
    const r = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Orbit' });
    if (r.error) return gateError(r.error.message);
    factorId = r.data.id;
    $('qr').src = r.data.totp.qr_code; $('secret').textContent = r.data.totp.secret; $('enrol').hidden = false;
    $('gatehint').textContent = 'Scan with your authenticator app, then enter the code';
  }
  $('loginForm').hidden = true; $('mfaForm').hidden = false; $('code').focus();
}
$('loginForm').onsubmit = async e => {
  e.preventDefault(); gateError();
  if (!sb) return gateError('Setup not finished: fill in config.js');
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
  $('password').value = '';
  if (error) return gateError(error.message);
  afterPassword();
};
$('mfaForm').onsubmit = async e => {
  e.preventDefault(); gateError();
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: $('code').value.trim() });
  $('code').value = '';
  if (error) return gateError(error.message);
  if (await load()) unlock();
};
function unlock() {
  $('secret').textContent = ''; $('qr').removeAttribute('src');
  $('gate').classList.add('open');
  setTimeout(() => { $('gate').hidden = true; $('deck').hidden = false; render(); }, 800);
}
async function lock(scope) {
  if (sb) await sb.auth.signOut({ scope: scope || 'local' }).catch(() => {});
  location.reload();
}
let idle;
const bump = () => { clearTimeout(idle); if (!demo) idle = setTimeout(() => { if (!$('deck').hidden) lock(); }, 15 * 60000); };
['pointerdown', 'keydown', 'pointermove'].forEach(ev => addEventListener(ev, bump, { passive: true }));

/* 3. data */
async function load() {
  const [c, a] = await Promise.all([
    sb.from('hub_categories').select('*').order('sort'),
    sb.from('hub_apps').select('*').order('sort').order('name')
  ]);
  if (c.error || a.error) { gateError((c.error || a.error).message); return false; }
  if (!c.data.length) { gateError('No data. Is your email correct in setup.sql?'); return false; }
  cats = c.data; apps = a.data; return true;
}
async function save(table, row, id) {
  if (demo) {
    const list = table === 'hub_apps' ? apps : cats;
    if (id) Object.assign(list.find(x => x.id === id), row); else list.push({ id: String(Math.random()), ...row });
    render(); return true;
  }
  const q = id ? sb.from(table).update(row).eq('id', id) : sb.from(table).insert(row);
  const { error } = await q;
  if (error) { toast('Not saved: ' + error.message); return false; }
  if (await load()) render();
  return true;
}
const opened = a => {
  a.last_opened = new Date().toISOString();
  if (!demo) sb.from('hub_apps').update({ last_opened: a.last_opened }).eq('id', a.id).then(() => {});
  setTimeout(renderDock, 300);
};
function link(a, node) { node.href = a.url; node.target = '_blank'; node.rel = 'noopener noreferrer'; node.addEventListener('click', () => opened(a)); return node; }

/* 4. screens */
function render() { renderChips(); renderDock(); renderPanel(); galaxy.set(cats, apps); }
function renderChips() {
  $('chips').replaceChildren(...cats.map(c => {
    const b = el('button', 'chip' + (current === c.id ? ' on' : ''), `${c.name} · ${apps.filter(a => a.category_id === c.id).length}`);
    b.style.setProperty('--c', c.color); b.onclick = () => open(c.id); return b;
  }));
}
function renderDock() {
  const fav = apps.filter(a => a.favourite && safeUrl(a.url));
  const recent = apps.filter(a => !a.favourite && a.last_opened && safeUrl(a.url)).sort((x, y) => y.last_opened.localeCompare(x.last_opened)).slice(0, 4);
  $('dock').replaceChildren(...[...fav, ...recent].map(a => link(a, el('a', '', (a.favourite ? '★ ' : '↺ ') + a.name))));
}
function card(a, i) {
  const cat = cats.find(c => c.id === a.category_id) || {};
  const box = el('div', 'card'); box.style.setProperty('--c', cat.color || '#8b7bff'); box.style.animationDelay = Math.min(i * 45, 500) + 'ms';
  const body = safeUrl(a.url) ? link(a, el('a')) : el('button', 'empty');
  body.append(el('b', '', a.name), el('span', '', a.note || ''), el('span', '', safeUrl(a.url) ? new URL(a.url).hostname + ' ↗' : '+ Add link'));
  if (!safeUrl(a.url)) body.onclick = () => edit(a);
  const pen = el('button', 'edit', '✎'); pen.setAttribute('aria-label', 'Edit ' + a.name); pen.onclick = () => edit(a);
  box.onpointermove = e => {
    const r = box.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    box.style.setProperty('--mx', x * 100 + '%'); box.style.setProperty('--my', y * 100 + '%');
    box.style.setProperty('--rx', (0.5 - y) * 10 + 'deg'); box.style.setProperty('--ry', (x - 0.5) * 10 + 'deg');
  };
  box.onpointerleave = () => ['--rx', '--ry'].forEach(p => box.style.removeProperty(p));
  box.append(body, pen); return box;
}
function renderPanel() {
  const q = $('search').value.trim().toLowerCase();
  const cat = cats.find(c => c.id === current);
  if (!q && !cat) { $('panel').hidden = true; return; }
  const list = q ? apps.filter(a => (a.name + ' ' + (a.note || '') + ' ' + (cats.find(c => c.id === a.category_id)?.name || '')).toLowerCase().includes(q))
                 : apps.filter(a => a.category_id === cat.id);
  $('ptitle').textContent = q ? `${list.length} found` : cat.name;
  $('panel').style.setProperty('--c', q ? '#8b7bff' : cat.color);
  $('cards').replaceChildren(...(list.length ? list.map(card) : [el('p', 'muted', 'Nothing here yet. Use + Add app.')]));
  $('panel').hidden = false;
}
function open(id) { current = id; $('search').value = ''; renderChips(); renderPanel(); galaxy.focus(id); }
$('search').oninput = renderPanel;
$('search').onkeydown = e => { if (e.key === 'Enter') $('cards').querySelector('a')?.click(); };
$('pclose').onclick = $('home').onclick = () => open(null);
addEventListener('keydown', e => {
  if ($('deck').hidden || $('editor').open) return;
  if ((e.key === '/' && document.activeElement !== $('search')) || ((e.ctrlKey || e.metaKey) && e.key === 'k')) { e.preventDefault(); $('search').focus(); }
  if (e.key === 'Escape') { $('menu').hidden = true; open(null); }
});

/* 5. editing and backups */
function edit(a) {
  editing = a;
  $('etitle').textContent = a ? 'Edit app' : 'Add app';
  $('fName').value = a?.name || ''; $('fUrl').value = a?.url || ''; $('fNote').value = a?.note || ''; $('fFav').checked = !!a?.favourite;
  $('fCat').replaceChildren(...cats.map(c => { const o = el('option', '', c.name); o.value = c.id; return o; }));
  $('fCat').value = a?.category_id || current || cats[0].id;
  $('fDelete').hidden = !a;
  $('editor').showModal();
}
$('addBtn').onclick = () => edit(null);
$('fCancel').onclick = () => $('editor').close();
$('editForm').onsubmit = async e => {
  e.preventDefault();
  const url = $('fUrl').value.trim();
  if (url && !safeUrl(url)) return alert('The link must start with https://');
  const ok = await save('hub_apps', { name: $('fName').value.trim(), url: url || null, note: $('fNote').value.trim(), category_id: $('fCat').value, favourite: $('fFav').checked }, editing?.id);
  if (ok) { $('editor').close(); toast('Saved'); }
};
$('fDelete').onclick = async () => {
  if (!confirm(`Remove "${editing.name}" from Orbit? The app itself is not deleted.`)) return;
  if (demo) apps = apps.filter(x => x.id !== editing.id);
  else {
    const { error } = await sb.from('hub_apps').delete().eq('id', editing.id);
    if (error) return toast(error.message);
    await load();
  }
  $('editor').close(); render();
};
$('menuBtn').onclick = () => $('menu').hidden = !$('menu').hidden;
$('menu').onclick = async e => {
  const act = e.target.dataset.act; if (!act) return;
  $('menu').hidden = true;
  if (act === 'out') lock();
  if (act === 'all' && confirm('Sign out on every device?')) lock('global');
  if (act === 'cat') {
    const name = prompt('Name of the new category'); if (!name?.trim()) return;
    const colours = ['#ff7a59', '#37d6a0', '#ffd166', '#5fa8ff', '#e879f9', '#22d3ee'];
    save('hub_categories', { name: name.trim().slice(0, 40), color: colours[cats.length % colours.length], sort: cats.length + 1 });
  }
  if (act === 'export') {
    const a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ cats, apps }, null, 2)], { type: 'application/json' }));
    a.download = 'orbit-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); URL.revokeObjectURL(a.href);
  }
  if (act === 'import') $('file').click();
};
$('file').onchange = async () => {
  try {
    const d = JSON.parse(await $('file').files[0].text());
    if (!confirm('Add back everything in this backup? Matching items are overwritten.')) return;
    if (demo) return toast('Restore is off in preview');
    const r1 = await sb.from('hub_categories').upsert(d.cats); if (r1.error) throw r1.error;
    const r2 = await sb.from('hub_apps').upsert(d.apps); if (r2.error) throw r2.error;
    await load(); render(); toast('Backup restored');
  } catch (err) { toast('Could not restore: ' + err.message); }
  finally { $('file').value = ''; }
};

/* 6. galaxy: a small 3D scene drawn on the canvas */
const galaxy = (() => {
  const cv = $('sky'), g = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W, H, planets = [], focusId = null, hover = null, t = 0, spin = 0, drag = null, moved = 0;
  const cam = { x: 0, y: 0, z: 1 }, mouse = { x: 0, y: 0 };
  const stars = Array.from({ length: innerWidth < 700 ? 260 : 620 }, () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, d: Math.random(), p: Math.random() * 6 }));
  const size = () => { const r = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * r; cv.height = H * r; g.setTransform(r, 0, 0, r, 0, 0); };
  addEventListener('resize', size); size();
  const glow = (x, y, r, color, a) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, color); gr.addColorStop(1, 'transparent'); g.globalAlpha = a; g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.globalAlpha = 1; };

  function frame() {
    if (!still) t += 0.004;
    g.fillStyle = '#05060f'; g.fillRect(0, 0, W, H);
    glow(W * 0.2, H * 0.25, W * 0.5, '#3b1d8f', 0.22); glow(W * 0.85, H * 0.8, W * 0.5, '#06566e', 0.22);
    for (const s of stars) {
      const x = ((s.x + 1) / 2 * W + mouse.x * s.d * 30 + t * s.d * 40) % W, y = (s.y + 1) / 2 * H + mouse.y * s.d * 30;
      g.globalAlpha = 0.25 + 0.6 * s.d * (0.6 + 0.4 * Math.sin(t * 8 + s.p)); g.fillStyle = '#dfe6ff'; g.fillRect(x, y, s.d * 1.8, s.d * 1.8);
    }
    g.globalAlpha = 1;
    if (planets.length) {
      const small = W < 700, R = Math.min(W * 0.43, H * 0.62), tilt = small ? 0.9 : 0.46, cy = H * (small ? 0.5 : 0.54);
      for (const p of planets) {
        const a = p.a + spin + t * p.speed, depth = Math.sin(a) * p.r;
        p.s = 1 + depth * 0.28; p.wx = Math.cos(a) * p.r * R * (small ? 0.88 : 1); p.wy = depth * R * tilt;
      }
      const f = planets.find(p => p.id === focusId);
      const tz = f ? (small ? 1.35 : 1.75) : 1;
      cam.x += ((f ? f.wx + (small ? 0 : W * 0.14) : 0) - cam.x) * 0.06;
      cam.y += ((f ? f.wy + (small ? H * 0.17 / tz : 0) : 0) - cam.y) * 0.06;
      cam.z += (tz - cam.z) * 0.06;
      const px = x => W / 2 + (x - cam.x) * cam.z + mouse.x * 14, py = y => cy + (y - cam.y) * cam.z + mouse.y * 10;
      g.strokeStyle = 'rgba(160,170,255,.13)'; g.lineWidth = 1;
      for (const p of planets) { g.beginPath(); g.ellipse(px(0), py(0), p.r * R * cam.z * (small ? 0.88 : 1), p.r * R * tilt * cam.z, 0, 0, 7); g.stroke(); }
      const sun = () => { const x = px(0), y = py(0), k = cam.z * (1 + Math.sin(t * 9) * 0.04); glow(x, y, 120 * k, '#8b7bff', 0.55); glow(x, y, 46 * k, '#ffffff', 0.9); };
      let drawnSun = false;
      for (const p of [...planets].sort((a, b) => a.wy - b.wy)) {
        if (!drawnSun && p.wy > 0) { sun(); drawnSun = true; }
        const x = px(p.wx), y = py(p.wy), rad = (small ? 13 : 19) * p.s * cam.z * (hover === p || p.id === focusId ? 1.25 : 1);
        p.x = x; p.y = y; p.rad = rad;
        glow(x, y, rad * 3, p.color, hover === p ? 0.7 : 0.4);
        const gr = g.createRadialGradient(x - rad * 0.4, y - rad * 0.4, rad * 0.1, x, y, rad);
        gr.addColorStop(0, '#fff'); gr.addColorStop(0.28, p.color); gr.addColorStop(1, '#0b0c1e');
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill();
        for (let i = 0; i < p.moons; i++) {
          const m = t * 3 + i * 6.283 / p.moons;
          g.fillStyle = p.color; g.beginPath(); g.arc(x + Math.cos(m) * rad * 1.8, y + Math.sin(m) * rad * 0.65, 2.1 * cam.z, 0, 7); g.fill();
        }
        g.textAlign = 'center'; g.fillStyle = '#eef1ff'; g.font = `500 ${Math.round((small ? 11 : 13) * Math.max(0.9, p.s))}px "Segoe UI",system-ui,sans-serif`;
        g.fillText(p.name, x, y + rad + 18);
      }
      if (!drawnSun) sun();
    }
    requestAnimationFrame(frame);
  }
  const hit = e => planets.find(p => Math.hypot(e.clientX - p.x, e.clientY - p.y) < Math.max(p.rad * 1.6, 26));
  cv.onpointerdown = e => { drag = e.clientX; moved = 0; };
  cv.onpointermove = e => {
    mouse.x = e.clientX / W - 0.5; mouse.y = e.clientY / H - 0.5;
    if (drag !== null) { const d = e.clientX - drag; spin += d * 0.004; moved += Math.abs(d); drag = e.clientX; }
    hover = hit(e); cv.style.cursor = hover ? 'pointer' : 'grab';
  };
  cv.onpointerup = e => { drag = null; if (moved < 6 && !$('deck').hidden) { const p = hit(e); open(p ? p.id : null); } };
  cv.onpointercancel = () => drag = null;
  frame();
  return {
    set(c, a) {
      planets = c.map((x, i) => ({ id: x.id, name: x.name, color: x.color, moons: Math.min(a.filter(q => q.category_id === x.id).length, 9),
        r: [0.46, 0.73, 1][i % 3], a: i * 2.399, speed: [0.22, 0.15, 0.1][i % 3], x: 0, y: 0, rad: 0, s: 1 }));
    },
    focus(id) { focusId = id; }
  };
})();

/* start */
if (demo) { cats = demo.cats; apps = demo.apps; $('gate').hidden = true; $('deck').hidden = false; render(); }
else {
  const c = window.ORBIT_CONFIG || {};
  if (!window.supabase) gateError('Could not load the sign-in library. Check your internet.');
  else if (!safeUrl(c.url) || !c.key || c.key.startsWith('PASTE')) gateError('Setup not finished: fill in config.js');
  else sb = window.supabase.createClient(c.url, c.key, { auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false } });
}
})();
