/* My Line Map. Parts: 1 helpers, 2 sign-in, 3 data, 4 map, 5 editing. */
(() => {
if (window.top !== window.self && !window.ORBIT_DEMO) return;   // refuse to run inside another site's frame

/* 1. helpers */
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const safeUrl = u => typeof u === 'string' && /^https:\/\/[^\s]+$/i.test(u);
let toastTimer;
const toast = m => { $('toast').textContent = m; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500); };

const demo = window.ORBIT_DEMO;
let sb, factorId, cats = [], apps = [], editing = null, editMode = false, only = null, trains = [], first = true;

/* 2. sign-in: password, then authenticator code. Session is kept in memory only. */
const gateError = m => $('gateErr').textContent = m || '';
async function afterPassword() {
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) return gateError(error.message);
  const ready = data.totp.find(f => f.status === 'verified');
  if (ready) factorId = ready.id;
  else {
    for (const f of data.all.filter(f => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
    const r = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'LineMap' });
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

/* 4. the map */
const NS = 'http://www.w3.org/2000/svg';
const mk = (t, a, p, x) => { const n = document.createElementNS(NS, t); for (const k in a) n.setAttribute(k, a[k]); if (x != null) n.textContent = x; p && p.append(n); return n; };
const codes = { 'Business Line': 'BIZ', 'Adam Line': 'ADM', 'Ammar Line': 'AMR', 'Family Line': 'FAM', 'Ventures Line': 'LAB', 'Kuliah Line': 'KUL' };
const code = c => codes[c.name] || c.name.replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase();
const stopsOf = c => apps.filter(a => a.category_id === c.id).sort((x, y) => x.sort - y.sort || x.name.localeCompare(y.name));
let typer;
function board(msg, right) {
  clearInterval(typer); let i = 0; $('now').textContent = ''; $('side').textContent = right || '';
  typer = setInterval(() => { $('now').textContent = msg.slice(0, ++i); if (i >= msg.length) clearInterval(typer); }, 18);
}
const idleBoard = () => board('Welcome aboard. Pick a station.', apps.filter(a => safeUrl(a.url)).length + ' stations open');
function ride(a) {
  if (editMode || !safeUrl(a.url)) return edit(a);
  window.open(a.url, '_blank', 'noopener,noreferrer'); opened(a);
}
function wrap(n) {
  if (n.length <= 13) return [n];
  const w = n.split(' '); let top = '';
  while (w.length > 1 && (top + ' ' + w[0]).trim().length <= Math.ceil(n.length / 2) + 2) top = (top + ' ' + w.shift()).trim();
  const out = top ? [top, w.join(' ')] : [n];
  return out.map(s => s.length > 18 ? s.slice(0, 17) + '…' : s);
}
function drawMap() {
  const map = $('map'); map.replaceChildren(); trains = [];
  const PER = 11, X0 = 300, GAP = 104, ROW = 100;
  let top = 80;
  const rows = cats.map(c => { const s = stopsOf(c), n = Math.max(1, Math.ceil(s.length / PER)), y = top; top += (n - 1) * ROW + 118; return { c, s, n, y }; });
  const height = top - 40, HY = (80 + height - 40) / 2;
  map.setAttribute('viewBox', `20 0 1420 ${height}`);
  rows.forEach(({ c, s, n, y }, li) => {
    const g = mk('g', { class: 'line' }, map); g.dataset.id = c.id;
    const off = (li - (cats.length - 1) / 2) * 13, bend = Math.abs(y - HY - off);
    const at = i => { const row = Math.floor(i / PER), col = i % PER; return { x: X0 + GAP * (row % 2 ? PER - 1 - col : col), y: y + row * ROW }; };
    let d = `M90 ${HY + off} H${Math.max(100, 270 - bend)} L270 ${y}`;
    for (let r = 0; r < n; r++) {
      const last = r === n - 1, count = last ? s.length - r * PER : PER, endX = at(r * PER + Math.max(count, 1) - 1).x;
      if (last) d += ` H${endX + (r % 2 ? -16 : 16)}`;
      else { const edge = r % 2 ? X0 - 24 : X0 + GAP * (PER - 1) + 24; d += ` H${edge} V${y + (r + 1) * ROW}`; }
    }
    const track = mk('path', { d, stroke: c.color, class: 'track', pathLength: 1 }, g);
    track.style.animationDelay = li * 0.15 + 's';
    const title = mk('text', { x: 285, y: y - 50, fill: c.color, class: 'title' }, g, c.name.toUpperCase());
    title.onclick = () => editMode && editLine(c);
    s.forEach((a, i) => {
      const p = at(i), st = mk('g', { class: 'st' + (safeUrl(a.url) ? '' : ' none'), tabindex: 0, role: 'link', 'aria-label': a.name }, g);
      st.dataset.app = a.id;
      mk('rect', { x: p.x - 26, y: p.y - 22, width: 52, height: 44, fill: 'transparent' }, st);
      mk('circle', { cx: p.x, cy: p.y, r: 10 }, st);
      const lines = wrap(a.name), up = i % 2, t = mk('text', {}, st);
      lines.forEach((w, k) => mk('tspan', { x: p.x, y: up ? p.y - 18 - (lines.length - 1 - k) * 14 : p.y + 29 + k * 14 }, t, w));
      st.onmouseenter = st.onfocus = () => board((editMode ? 'Edit: ' : 'Next stop: ') + a.name, `${code(c)}${i + 1} · ${c.name}`);
      st.onclick = () => ride(a);
      st.onkeydown = e => { if (e.key === 'Enter') ride(a); };
    });
    const train = mk('rect', { width: 26, height: 12, rx: 6, fill: '#16181d', class: 'train' }, g);
    trains.push({ train, track, len: track.getTotalLength(), v: 60 + (li % 6) * 9, o: li * 170 });
  });
  const h = cats.length * 13 + 38;
  mk('rect', { x: 62, y: HY - h / 2, width: 56, height: h, rx: 28, fill: '#fff', stroke: '#16181d', 'stroke-width': 5 }, map);
  mk('text', { x: 90, y: HY + h / 2 + 26, 'text-anchor': 'middle', 'font-weight': 800, 'font-size': 15 }, map, 'HOME');
  if (first) { first = false; map.classList.add('intro'); setTimeout(() => map.classList.remove('intro'), 3200); }
}
function drawStrips() {
  $('strips').replaceChildren(...cats.map(c => {
    const sec = el('section'); sec.dataset.id = c.id; sec.style.setProperty('--c', c.color);
    const h = el('h2', '', c.name); h.onclick = () => editMode && editLine(c); sec.append(h);
    stopsOf(c).forEach(a => {
      const b = el('button', 'stop' + (safeUrl(a.url) ? '' : ' none'), safeUrl(a.url) ? a.name : a.name + ' (add link)');
      b.dataset.app = a.id; b.onclick = () => ride(a); sec.append(b);
    });
    return sec;
  }));
}
function filter() {
  const q = $('search').value.trim().toLowerCase(); let n = 0;
  apps.forEach(a => {
    const line = cats.find(c => c.id === a.category_id)?.name || '';
    const hit = !q || `${a.name} ${a.note || ''} ${line}`.toLowerCase().includes(q); n += hit;
    document.querySelectorAll(`[data-app="${a.id}"]`).forEach(x => { x.classList.toggle('dim', !hit); x.classList.toggle('hit', !!q && hit); });
  });
  document.querySelectorAll('.line, #strips section').forEach(x => x.classList.toggle('dim', !!only && x.dataset.id !== only));
  if (q) board(`${n} station${n === 1 ? '' : 's'} found`, 'Enter to ride'); else idleBoard();
}
function drawKeys() {
  $('keys').replaceChildren(...cats.map(c => {
    const b = el('button', only && only !== c.id ? 'off' : '', `${code(c)}  ${c.name}`); b.style.background = c.color;
    b.onclick = () => { only = only === c.id ? null : c.id; drawKeys(); filter(); }; return b;
  }));
}
function renderDock() {
  const fav = apps.filter(a => a.favourite && safeUrl(a.url));
  const recent = apps.filter(a => !a.favourite && a.last_opened && safeUrl(a.url)).sort((x, y) => y.last_opened.localeCompare(x.last_opened)).slice(0, 3);
  $('dock').replaceChildren(...[...fav, ...recent].map(a => link(a, el('a', '', (a.favourite ? '★ ' : '↺ ') + a.name))));
}
function render() { drawKeys(); renderDock(); drawMap(); drawStrips(); filter(); }
function run(t) {
  trains.forEach(o => {
    const c = (t / 1000 * o.v + o.o) % (2 * o.len), p = o.track.getPointAtLength(c > o.len ? 2 * o.len - c : c);
    o.train.setAttribute('x', p.x - 13); o.train.setAttribute('y', p.y - 6);
  });
  requestAnimationFrame(run);
}
requestAnimationFrame(run);
async function editLine(c) {
  const name = prompt('Rename this line. To remove an empty line, clear the box and press OK.', c.name);
  if (name === null) return;
  if (name.trim()) return save('hub_categories', { name: name.trim().slice(0, 40) }, c.id);
  if (stopsOf(c).length) return toast('Move or delete its stations first');
  if (demo) cats = cats.filter(x => x.id !== c.id);
  else { const { error } = await sb.from('hub_categories').delete().eq('id', c.id); if (error) return toast(error.message); await load(); }
  if (only === c.id) only = null;
  render();
}
$('editBtn').onclick = () => {
  editMode = !editMode; document.body.classList.toggle('editing', editMode); $('editBtn').setAttribute('aria-pressed', editMode);
  board(editMode ? 'Edit mode: pick a station or line name' : 'Edit mode off');
};
$('search').oninput = filter;
$('search').onkeydown = e => {
  if (e.key !== 'Enter' || !$('search').value.trim()) return;
  const a = apps.find(a => safeUrl(a.url) && document.querySelector(`[data-app="${a.id}"].hit`)); if (a) ride(a);
};
addEventListener('keydown', e => {
  if ($('deck').hidden || $('editor').open) return;
  if ((e.key === '/' && document.activeElement !== $('search')) || ((e.ctrlKey || e.metaKey) && e.key === 'k')) { e.preventDefault(); $('search').focus(); }
  if (e.key === 'Escape') { $('menu').hidden = true; $('search').value = ''; only = null; drawKeys(); filter(); }
});

/* 5. editing and backups */
function edit(a) {
  editing = a;
  $('etitle').textContent = a ? 'Edit app' : 'Add app';
  $('fName').value = a?.name || ''; $('fUrl').value = a?.url || ''; $('fNote').value = a?.note || ''; $('fFav').checked = !!a?.favourite;
  $('fCat').replaceChildren(...cats.map(c => { const o = el('option', '', c.name); o.value = c.id; return o; }));
  $('fCat').value = a?.category_id || only || cats[0].id;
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
  if (!confirm(`Remove "${editing.name}" from your map? The app itself is not deleted.`)) return;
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
    const name = prompt('Name of the new line'); if (!name?.trim()) return;
    const colours = ['#9b5d33', '#d6336c', '#5c940d', '#364fc7', '#b08900', '#495057'];
    save('hub_categories', { name: name.trim().slice(0, 40), color: colours[cats.length % colours.length], sort: cats.length + 1 });
  }
  if (act === 'export') {
    const a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ cats, apps }, null, 2)], { type: 'application/json' }));
    a.download = 'linemap-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); URL.revokeObjectURL(a.href);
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

/* start */
if (demo) { cats = demo.cats; apps = demo.apps; $('gate').hidden = true; $('deck').hidden = false; render(); }
else {
  const c = window.ORBIT_CONFIG || {};
  if (!window.supabase) gateError('Could not load the sign-in library. Check your internet.');
  else if (!safeUrl(c.url) || !c.key || c.key.startsWith('PASTE')) gateError('Setup not finished: fill in config.js');
  else sb = window.supabase.createClient(c.url, c.key, { auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false } });
}
})();
