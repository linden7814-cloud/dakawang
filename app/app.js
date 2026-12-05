// 打卡之王｜網頁版（第 1 週：登入、取名、主角外觀、蓋蓋毛色）
import { createClient } from './vendor/supabase.js'; // supabase-js 2.120.0，本地打包
import { initPlay, mapScreen, passport, summary, bindNav, adminScreen } from './play.js?v=17';
import { AVATAR_OPTIONS, CAT_COATS, DEFAULT_AVATAR, avatarSVG, catSVG, sceneSVG } from './art.js?v=12';

const SUPABASE_URL = 'https://whseaukapkpfrctedtkp.supabase.co';
const SUPABASE_KEY = 'sb_publishable_vM9H0WB66sDVSNHNAe36iQ_R8MjLhVP'; // 公開金鑰，權限由資料庫 RLS 控管
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'implicit' } });

// 在 LINE 內建瀏覽器打開時，改用手機預設瀏覽器（LINE 內無法加入主畫面，登入也容易斷）
if (/ Line\//.test(navigator.userAgent) && !new URLSearchParams(location.search).has('openExternalBrowser')) {
  const u = new URL(location.href); u.searchParams.set('openExternalBrowser', '1'); location.replace(u.toString());
}
const app = document.getElementById('app');
const APP_VERSION = 'v17';
// 信裡連結失敗（過期、或在別的瀏覽器開）時，提示改用驗證碼，並清掉網址上的參數
const linkErr = (() => {
  const p = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
  const bad = p.get('error_description') || h.get('error_description') || (p.has('code') ? 'stale' : '');
  if (bad) history.replaceState(null, '', location.pathname);
  return bad;
})();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const redirectTo = location.origin + location.pathname; // 不帶 openExternalBrowser 等參數

const state = { session: null, profile: null, draft: null, step: 0, busy: false,
  msg: linkErr ? { err: true, text: '信裡的連結這次沒有成功（可能過期，或是在別的 App 裡打開）。請在下面重新寄一次，改輸入信裡的 6 位數驗證碼。' } : null };

function render(html) { app.innerHTML = html; }
function on(sel, ev, fn) { app.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn)); }

const NAV = [['home', '首頁', '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'],
  ['map', '地圖', '<path d="M9 4l-6 2v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>'],
  ['passport', '護照', '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="11" r="3.2"/><path d="M9 17h6"/>']];
function nav(cur) {
  return `<nav class="tabbar" aria-label="主選單">${NAV.map(([id, label, d]) => `<button data-nav="${id}" ${id === cur ? 'aria-current="page"' : ''}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${d}</svg><span>${label}</span></button>`).join('')}</nav>`;
}

// ───────── 開場與登入 ─────────
function welcome() {
  render(`<section class="screen">
    <div class="scene" style="height:72dvh">${sceneSVG('welcome', '50% 30%')}</div>
    <div class="over pad"><div class="kicker">高雄・港都篇</div><h1 class="h1">打卡之王</h1>
      <p class="muted" style="color:#46606C;margin:4px 0 0">把你生活的城市，變成一本收集冊。</p></div>
    <div class="sheet stack">
      <h2 class="h2">一起去點亮高雄</h2>
      <p class="muted" style="margin:0">去玩、去吃、拍照打卡，每個地方都會在你的護照上留下一枚章。你的貓蓋蓋也會偷偷跑去景點，等你去把牠抓回來。</p>
      <button class="btn btn-primary" id="go">開始冒險</button>
      <button class="btn btn-ghost" id="browse">先逛逛（不用帳號）</button>
      <button class="linkbtn" id="haveAcct" style="align-self:center">已經有帳號？用 Email 登入</button>
    </div></section>`);
  on('#go', 'click', startGuest);
  on('#haveAcct', 'click', login);
  on('#browse', 'click', startBrowse);
}

// 逛逛模式：完全不登入，用示範角色看首頁、地圖、護照和蓋章；不寫入任何資料
function startBrowse() {
  state.demo = true;
  state.session = { user: { id: 'demo', is_anonymous: true } };
  state.profile = { display_name: '旅人', avatar: { ...DEFAULT_AVATAR }, cat_name: '蓋蓋', cat_coat: 'orange', xp: 0 };
  home();
}

// 訪客模式：不用 Email 直接開始，進度存在這支手機；之後可在設定綁定 Email 保留
async function startGuest() {
  const b = app.querySelector('#go'); if (b) { b.disabled = true; b.textContent = '準備中…'; }
  const { data, error } = await sb.auth.signInAnonymously();
  if (error || !data.session) { return login(); } // 後台尚未開啟訪客登入時，退回 Email 登入
  state.session = data.session; route();
}

function login() {
  const m = state.msg;
  const sent = state.sentTo;
  render(`<section class="screen">
    <div class="scene" style="height:62dvh">${sceneSVG('aihe')}</div>
    <div class="over pad"><div class="kicker">打卡之王</div><h1 class="h1">登入</h1></div>
    <div class="sheet stack">
      ${sent ? `
      <h2 class="h2" style="font-size:22px">輸入信裡的驗證碼</h2>
      <p class="muted" style="margin:0">已寄到 ${esc(sent)}。在信裡找 6 位數驗證碼，填在下面；或直接點信裡的連結也可以。</p>
      <form id="codeForm" class="stack" novalidate>
        <label for="code" class="sr">驗證碼</label>
        <input id="code" class="field" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456" style="font-size:22px;letter-spacing:6px;text-align:center">
        <button class="btn btn-primary" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? '確認中…' : '登入'}</button>
      </form>
      ${m ? `<div class="msg ${m.err ? 'err' : ''}" role="status">${esc(m.text)}</div>` : ''}
      <button class="btn btn-ghost" id="again">換一個 Email／重新寄送</button>` : `
      <button class="btn btn-line" disabled aria-describedby="soon">用 LINE 登入</button>
      <button class="btn btn-google" disabled aria-describedby="soon">用 Google 登入</button>
      <p class="note" id="soon" style="margin:-4px 0 0">LINE 與 Google 登入設定中，很快開放。</p>
      <div class="divider">或用 Email</div>
      <form id="emailForm" class="stack" novalidate>
        <label for="email" class="sr">Email</label>
        <input id="email" class="field" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com" required>
        <button class="btn btn-primary" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? '寄送中…' : '寄驗證碼給我'}</button>
      </form>
      ${m ? `<div class="msg ${m.err ? 'err' : ''}" role="status">${esc(m.text)}</div>` : ''}
      <p class="note">不用設密碼：我們會寄一封有驗證碼的信。登入即表示你同意使用條款與隱私權政策（上線前公布）。<br>版本 ${APP_VERSION}</p>`}
    </div></section>`);
  on('#emailForm', 'submit', async (e) => {
    e.preventDefault();
    const email = app.querySelector('#email').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { state.msg = { err: true, text: 'Email 格式好像不太對，再檢查一下。' }; return login(); }
    state.busy = true; state.msg = null; login();
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo } });
    state.busy = false;
    if (error) { state.msg = { err: true, text: /rate|seconds/i.test(error.message) ? '寄太多次了，請過一兩分鐘再試。' : '寄送失敗：' + error.message }; return login(); }
    state.sentTo = email; state.msg = null; login();
  });
  on('#codeForm', 'submit', async (e) => {
    e.preventDefault();
    const token = app.querySelector('#code').value.replace(/\s/g, '');
    if (!/^\d{6,10}$/.test(token)) { state.msg = { err: true, text: '驗證碼是信裡的那串數字。' }; return login(); }
    state.busy = true; state.msg = null; login();
    const { data, error } = await sb.auth.verifyOtp({ email: state.sentTo, token, type: 'email' });
    state.busy = false;
    if (error) { state.msg = { err: true, text: '驗證碼不對或已過期，請重新寄送一次。' }; return login(); }
    state.session = data.session; state.sentTo = null; route();
  });
  on('#again', 'click', () => { state.sentTo = null; state.msg = null; login(); });
}

// ───────── 第一次登入：建立角色 ─────────
const STEPS = ['名字', '主角', '蓋蓋', '常去的地方'];

function onboarding() {
  const d = state.draft;
  const bar = `<div class="steps" aria-label="第 ${state.step + 1} 步，共 ${STEPS.length} 步">${STEPS.map((_, i) => `<span class="${i <= state.step ? 'on' : ''}"></span>`).join('')}</div>`;
  let body = '';
  if (state.step === 0) {
    body = `<h2 class="h2">旅人，你叫什麼名字？</h2>
      <p class="muted">會顯示在你的護照、排行榜和分享卡上，之後可以改。</p>
      <label for="name" class="sr">名字</label>
      <input id="name" class="field" maxlength="20" autocomplete="nickname" value="${esc(d.display_name)}" placeholder="例如：阿明">`;
  } else if (state.step === 1) {
    const group = (key, label) => `<div class="opt-label">${label}</div><div class="chips" role="group" aria-label="${label}">${AVATAR_OPTIONS[key].map((o) =>
      `<button class="chip" data-k="${key}" data-v="${o.id}" aria-pressed="${d.avatar[key] === o.id}">${o.color ? `<span class="dot" style="background:${o.color}"></span>` : ''}${o.label}</button>`).join('')}</div>`;
    body = `<h2 class="h2">捏一下你的樣子</h2>
      <div class="preview">${avatarSVG(d.avatar, 150)}</div>
      ${group('skin', '膚色')}${group('hair', '髮型')}${group('hat', '帽子')}${group('pack', '背包')}`;
  } else if (state.step === 2) {
    body = `<h2 class="h2">這是你的貓</h2>
      <p class="muted">牠會陪你冒險，也會偷偷跑去景點等你去抓。選一個毛色，再取個名字吧。</p>
      <div class="cats" role="group" aria-label="毛色">${CAT_COATS.map((c) =>
        `<button class="cat" data-coat="${c.id}" aria-pressed="${d.cat_coat === c.id}">${catSVG(c.id, 84)}<span style="font-size:14px">${c.label}</span></button>`).join('')}</div>
      <label for="catname" class="opt-label" style="display:block">牠的名字</label>
      <input id="catname" class="field" maxlength="12" value="${esc(d.cat_name)}">`;
  } else {
    body = `<h2 class="h2">你平常在哪附近活動？</h2>
      <p class="muted">蓋蓋只會跑去你常活動範圍 3～5 公里內的景點。我們只記到約 500 公尺的範圍，不會記你的確切位置，也不會公開。</p>
      ${d.home_area ? `<div class="msg" role="status">已記下大概的範圍 ✓</div>` : ''}
      <button class="btn btn-ghost" id="locate">用目前位置當常活動範圍</button>
      <p class="note">也可以先跳過，之後在設定裡再填。</p>`;
  }
  const m = state.msg;
  render(`<section class="screen"><div class="pad" style="flex:1;display:flex;flex-direction:column;gap:10px;padding-bottom:120px">
      ${bar}${body}${m ? `<div class="msg ${m.err ? 'err' : ''}" role="status">${esc(m.text)}</div>` : ''}</div>
    <div class="sheet row" style="position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:100%;max-width:480px">
      ${state.step > 0 ? '<button class="btn btn-ghost" id="back" style="flex:1">上一步</button>' : ''}
      <button class="btn btn-primary" id="next" style="flex:2" ${state.busy ? 'disabled' : ''}>${state.step === STEPS.length - 1 ? (state.busy ? '建立中…' : (d.home_area ? '完成，出發！' : '先跳過，出發！')) : '下一步'}</button>
    </div></section>`);

  on('#name', 'input', (e) => { d.display_name = e.target.value; });
  on('#catname', 'input', (e) => { d.cat_name = e.target.value; });
  on('.chip', 'click', (e) => { const b = e.currentTarget; d.avatar[b.dataset.k] = b.dataset.v; onboarding(); });
  on('.cat', 'click', (e) => { d.cat_coat = e.currentTarget.dataset.coat; onboarding(); });
  on('#back', 'click', () => { state.step--; state.msg = null; onboarding(); });
  on('#locate', 'click', () => {
    if (!navigator.geolocation) { state.msg = { err: true, text: '這個瀏覽器拿不到位置，先跳過也可以。' }; return onboarding(); }
    navigator.geolocation.getCurrentPosition((p) => {
      const r = (v) => Math.round(v / 0.005) * 0.005; // 約 500 公尺網格
      d.home_area = `SRID=4326;POINT(${r(p.coords.longitude).toFixed(3)} ${r(p.coords.latitude).toFixed(3)})`;
      state.msg = null; onboarding();
    }, () => { state.msg = { err: true, text: '沒有拿到位置權限，先跳過也可以。' }; onboarding(); }, { enableHighAccuracy: false, timeout: 10000 });
  });
  on('#next', 'click', async () => {
    state.msg = null;
    if (state.step === 0 && !d.display_name.trim()) { state.msg = { err: true, text: '先取個名字吧。' }; return onboarding(); }
    if (state.step === 2 && !d.cat_name.trim()) { state.msg = { err: true, text: '幫你的貓取個名字吧。' }; return onboarding(); }
    if (state.step < STEPS.length - 1) { state.step++; return onboarding(); }
    state.busy = true; onboarding();
    const row = { id: state.session.user.id, display_name: d.display_name.trim(), avatar: d.avatar, cat_name: d.cat_name.trim(), cat_coat: d.cat_coat };
    if (d.home_area) row.home_area = d.home_area;
    const { data, error } = await sb.from('profiles').insert(row).select('id, display_name, avatar, cat_name, cat_coat, xp').single();
    state.busy = false;
    if (error) { state.msg = { err: true, text: '建立失敗：' + error.message }; return onboarding(); }
    state.profile = data; home();
  });
}

// ───────── 首頁 ─────────
const LINES = (cat) => [`今天風很舒服，要不要去旗津走走？`, `${cat}在等你出門喔。`, `我聞到黑輪的味道了，三民那邊吧？`, `旗山跟美濃還在雲裡，好想去看看。`];
let lineIdx = 0;

async function home() {
  const p = state.profile;
  const lines = LINES(p.cat_name);
  render(`<section class="screen">
    <div class="scene" style="height:calc(100dvh - 360px)">${sceneSVG('sizihwan', '40% 50%')}
      <div class="stage">
        <div class="bob"><img src="art/hero-kid.webp?v=7" alt="" class="kid"></div>
        <div class="bob" style="animation-delay:.4s">${catSVG(p.cat_coat, 62)}</div>
        <button class="bubble" id="talk">${esc(lines[lineIdx % lines.length])}</button>
      </div>
    </div>
    <div class="over pad topbar">
      <div><div class="h1" style="font-size:30px">打卡之王</div><div class="kicker">高雄・港都篇</div></div>
      <button class="iconbtn" id="settings" aria-label="設定"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#7A5A3E" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/></svg></button>
    </div>
    <div class="sheet stack">
      ${state.demo ? `<button class="demo-banner" id="leaveDemo">逛逛模式・不會保存進度　<b>開始真正的冒險 ›</b></button>` : ''}
      <div><div class="muted" style="font-size:13px">早安，${esc(p.display_name)}</div><div class="h2">港都探索度 <span id="pct">…</span></div></div>
      <button class="card-link" id="goMap" style="text-align:left;width:100%"><div>${catSVG(p.cat_coat, 46)}</div><div style="flex:1"><div style="font-size:12px;color:var(--sunset);font-weight:700">${esc(p.cat_name)}在等你出門</div><div class="t" style="font-size:16px;font-weight:700">打開地圖，找附近能打卡的地方</div></div><span aria-hidden="true" style="font-size:20px;color:var(--earth)">›</span></button>
      <div class="stats"><div style="background:#EEF3E6"><b id="nStamps">…</b><span>入境章</span></div><div style="background:#F6EED8"><b id="nPlaces">…</b><span>可收集地點</span></div><div style="background:#E6EEF2"><b id="nDistricts">…</b><span>開放行政區</span></div></div>
    </div>
    ${nav('home')}</section>`);
  on('#talk', 'click', () => { lineIdx++; app.querySelector('#talk').textContent = lines[lineIdx % lines.length]; });
  on('#settings', 'click', settings);
  on('#goMap', 'click', mapScreen);
  on('#leaveDemo', 'click', () => { state.demo = false; state.session = null; state.profile = null; welcome(); });
  bindNav();
  if (state.session.user.id === 'preview' && !window.__previewData) return;
  // 逛逛模式也讀真實的地點清單（公開資料）
  try {
    const sm = await summary();
    const set = (id, v) => { const el = app.querySelector(id); if (el) el.textContent = v; };
    set('#nStamps', sm.stamped); set('#nPlaces', sm.total); set('#nDistricts', sm.districts); set('#pct', sm.pct + '%');
  } catch { /* 離線時保留「…」 */ }
}

function settings() {
  if (state.demo) { state.demo = false; state.session = null; state.profile = null; return welcome(); }
  const p = state.profile;
  render(`<section class="screen pad stack">
    <div class="row" style="justify-content:space-between"><h1 class="h2">設定</h1><button class="iconbtn" id="close" aria-label="關閉">✕</button></div>
    <div class="row">${avatarSVG(p.avatar, 72)}${catSVG(p.cat_coat, 60)}<div><div class="t" style="font-size:20px;font-weight:700">${esc(p.display_name)}</div><div class="muted">和${esc(p.cat_name)}一起冒險中</div></div></div>
    ${state.session.user.is_anonymous ? `
    <div class="card-link" style="flex-direction:column;align-items:stretch;gap:8px">
      <div class="t" style="font-size:16px;font-weight:700">你現在是訪客</div>
      <p class="note" style="margin:0">進度只存在這支手機的這個瀏覽器。綁定 Email 後，換手機或之後上架的 App 都能用同一個帳號接著玩。</p>
      <form id="bindForm" class="stack" novalidate><input id="bindEmail" class="field" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com" aria-label="Email"><button class="btn btn-primary" type="submit">綁定 Email</button></form>
      <div id="bindMsg" role="status"></div>
    </div>` : `<p class="note">登入帳號：${esc(state.session.user.email || '')}</p>`}
    <button class="btn btn-ghost" id="adminBtn" hidden>管理審核</button>
    <button class="btn btn-ghost" id="logout">登出</button>
    <p class="note">綁定 LINE／Google、刪除帳號與修改外觀，會在後續版本加入。</p>
  </section>`);
  on('#close', 'click', home);
  on('#adminBtn', 'click', adminScreen);
  if (!state.session.user.is_anonymous) sb.rpc('is_admin').then(({ data }) => { const b = app.querySelector('#adminBtn'); if (b && data === true) b.hidden = false; });
  on('#bindForm', 'submit', async (e) => {
    e.preventDefault();
    const email = app.querySelector('#bindEmail').value.trim(), out = app.querySelector('#bindMsg');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { out.innerHTML = '<div class="msg err">Email 格式好像不太對。</div>'; return; }
    const { error } = await sb.auth.updateUser({ email }, { emailRedirectTo: redirectTo });
    out.innerHTML = error ? `<div class="msg err">綁定失敗：${esc(error.message)}</div>` : '<div class="msg">已寄出確認信，到信箱點連結就完成綁定，進度會保留。</div>';
  });
  on('#logout', 'click', async () => {
    if (state.session.user.is_anonymous && !confirmGuestLogout()) return; await sb.auth.signOut(); state.session = null; state.profile = null; welcome(); });
}

// 訪客登出等於丟掉進度，先在畫面上提醒（不用 confirm 對話框）
let guestLogoutArmed = false;
function confirmGuestLogout() {
  if (guestLogoutArmed) return true;
  guestLogoutArmed = true;
  const b = app.querySelector('#logout'); if (b) b.textContent = '訪客登出後進度會消失，確定的話再按一次';
  return false;
}

// ───────── 啟動 ─────────
initPlay({ sb, state, app, render, on, esc, nav, home: () => home() });
async function route() {
  if (!state.session) return welcome();
  const { data, error } = await sb.from('profiles').select('id, display_name, avatar, cat_name, cat_coat, xp').eq('id', state.session.user.id).maybeSingle();
  if (error) { render(`<section class="screen pad"><div class="msg err">讀取資料失敗：${esc(error.message)}</div></section>`); return; }
  if (data) { state.profile = data; return home(); }
  state.draft = { display_name: '', avatar: { ...DEFAULT_AVATAR }, cat_name: '蓋蓋', cat_coat: 'orange', home_area: null };
  state.step = 0; onboarding();
}

sb.auth.onAuthStateChange((event, session) => {
  if (state.demo && !session) return;
  const changed = (state.session?.user?.id) !== (session?.user?.id);
  state.session = session;
  if (changed && event !== 'INITIAL_SESSION') route();
});
// 純畫面預覽（不連資料庫寫入）：#preview-onboarding、#preview-home
const preview = location.hash.replace('#preview-', '');
if (['onboarding', 'home', 'map', 'passport', 'admin'].includes(preview)) {
  try { window.__previewData = await fetch('preview-data.json').then((r) => r.ok ? r.json() : null); } catch {}
  if (window.__previewData) {
    sb.rpc = async (fn) => ({ data: window.__previewData[fn], error: null });
    const empty = { select() { return this; }, order() { return this; }, limit() { return this; }, not() { return this; },
      then(r) { return Promise.resolve({ data: window.__previewData[this.t] || [], error: null }).then(r); } };
    sb.from = (t) => Object.assign(Object.create(empty), { t });
    sb.storage.from = () => ({ createSignedUrls: async (ps) => ({ data: ps.map((p) => ({ signedUrl: p })) }) });
  }
  state.session = { user: { id: 'preview', email: 'preview@example.com' } };
  state.draft = { display_name: '阿明', avatar: { ...DEFAULT_AVATAR }, cat_name: '蓋蓋', cat_coat: 'orange', home_area: null };
  state.profile = { display_name: '阿明', avatar: { ...DEFAULT_AVATAR }, cat_name: '蓋蓋', cat_coat: 'calico', xp: 0 };
  state.step = Number(new URLSearchParams(location.search).get('step') || 0);
  preview === 'home' ? home() : preview === 'admin' ? adminScreen() : preview === 'map' ? mapScreen() : preview === 'passport' ? passport() : onboarding();
  throw new Error('preview mode');
}
const { data: { session } } = await sb.auth.getSession();
state.session = session;
route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
