// 打卡之王｜地圖、打卡、護照（第 2 週）
// 座標與距離判斷以伺服器 do_checkin 為準；前端的距離只用來提示。
import * as L from './vendor/leaflet/leaflet.esm.js?v=10';
import { catSVG } from './art.js?v=12';

const ART_V = 12;
const artImg = (key, cls = '', alt = '') => key ? `<img class="${cls}" src="art/${key}.webp?v=${ART_V}" alt="${alt}" loading="lazy" decoding="async">` : '';

let ctx; // { sb, state, app, render, on, esc, home, nav }
export function initPlay(c) { ctx = c; }

const KH_CENTER = [22.625, 120.30];
let places = null;      // places_list 結果
let districts = null;   // districts_geo 結果
let lastFix = null;     // { lat, lng, acc, at }

// ───────── 資料 ─────────
async function loadPlaces(fix) {
  const { data, error } = await ctx.sb.rpc('places_list', fix ? { p_lat: fix.lat, p_lng: fix.lng } : {});
  if (error) throw error;
  places = data;
  return data;
}
async function loadDistricts() {
  if (districts) return districts;
  const { data, error } = await ctx.sb.rpc('districts_geo');
  if (error) throw error;
  districts = data.map((d) => ({ ...d, geo: JSON.parse(d.geojson) }));
  return districts;
}
let memories = null;   // 我的美食回憶：place_id → { url, at }
let freeMemories = []; // 自由打卡的照片：[{ key, flavor, name, url, at }]
const demoPhotos = {};  // 逛逛模式拍的照片只留在記憶體
async function loadMemories(force) {
  if (memories && !force) return memories;
  if (ctx.state.demo) { memories = { ...demoPhotos }; return memories; }
  const { data, error } = await ctx.sb.from('checkins').select('id, place_id, flavor_id, shop_name, photo_path, created_at, shared')
    .not('photo_path', 'is', null).order('created_at', { ascending: false }).limit(300);
  if (error) throw error;
  const latest = {}; const free = [];
  for (const r of data || []) { if (r.place_id) { if (!latest[r.place_id]) latest[r.place_id] = r; } else free.push(r); }
  const rows = [...Object.values(latest), ...free];
  memories = {}; freeMemories = [];
  if (rows.length) {
    const { data: signed } = await ctx.sb.storage.from('checkins').createSignedUrls(rows.map((r) => r.photo_path), 3600);
    (signed || []).forEach((x, i) => {
      const r = rows[i]; if (!x?.signedUrl) return;
      if (r.place_id) memories[r.place_id] = { id: r.id, flavor: r.flavor_id, shared: r.shared, url: x.signedUrl, at: r.created_at };
      else freeMemories.push({ key: r.id, id: r.id, flavor: r.flavor_id, shared: r.shared, name: r.shop_name, url: x.signedUrl, at: r.created_at });
    });
  }
  return memories;
}
async function setShared(m, on) {
  const { data, error } = await ctx.sb.rpc('share_photo', { p_checkin: m.id, p_shared: on });
  if (error || !data?.ok) { toast('設定沒有成功，再試一次。'); return false; }
  m.shared = on; board = null;
  toast(on ? '分享到味道牆了！' : '已從味道牆收回，只有你看得到。'); return true;
}
const SHARE_HINT = '分享後，所有玩家都看得到這張照片（只顯示暱稱和日期）。請避免拍到別人的臉。';
function photoView(name, url, when, m) {
  const el = document.createElement('div'); el.className = 'ritual'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', name + '的照片');
  el.innerHTML = `<div class="ritual-card"><img class="ritual-photo" src="${url}" alt="你在${ctx.esc(name)}拍的照片">
    <div><div class="h2" style="font-size:22px">${ctx.esc(name)}</div>${when ? `<p class="note" style="margin:2px 0 0">${new Date(when).toLocaleDateString('zh-TW')}</p>` : ''}</div>
    ${m?.id && m.flavor && !ctx.state.demo ? `<label class="share-toggle"><input type="checkbox" id="pvShare" ${m.shared ? 'checked' : ''}><span>分享到味道牆</span></label><p class="note" style="margin:0">${SHARE_HINT}</p>` : ''}
    <button class="btn btn-ghost" id="pvClose">收起來</button></div>`;
  document.body.appendChild(el); el.querySelector('#pvClose').focus();
  el.querySelector('#pvClose').addEventListener('click', () => el.remove());
  el.querySelector('#pvShare')?.addEventListener('change', async (e) => { e.target.disabled = true; if (!await setShared(m, e.target.checked)) e.target.checked = !e.target.checked; e.target.disabled = false; });
}
let board = null;      // flavor_board 結果（味道帖）
async function loadBoard(force) {
  if (board && !force) return board;
  const { data, error } = await ctx.sb.rpc('flavor_board');
  if (error) throw error;
  board = data;
  if (ctx.state.demo && places) { // 逛逛模式：蓋章只存在記憶體，用本地清單補上
    const got = new Set(places.filter((p) => p.stamped).map((p) => p.id));
    board.forEach((f) => f.shops.forEach((s) => { s.stamped = got.has(s.id); }));
  }
  return board;
}
export async function summary() {
  const list = places || await loadPlaces(lastFix);
  const stamped = list.filter((p) => p.stamped).length;
  const ds = new Set(list.map((p) => p.district_id));
  return { stamped, total: list.length, districts: ds.size, pct: list.length ? Math.round(stamped / list.length * 100) : 0 };
}

// ───────── 定位 ─────────
// 先拿快速定位，再持續等到精度 ≤ 30m 或 12 秒
function locate({ wantAcc = 30, timeout = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('unsupported'));
    let best = null; let done = false;
    const finish = (err) => { if (done) return; done = true; navigator.geolocation.clearWatch(id); clearTimeout(t); best ? resolve(best) : reject(err || new Error('timeout')); };
    const id = navigator.geolocation.watchPosition((pos) => {
      const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy), at: Date.now() };
      if (!best || fix.acc < best.acc) best = fix;
      lastFix = best;
      if (best.acc <= wantAcc) finish();
    }, (err) => finish(err), { enableHighAccuracy: true, maximumAge: 5000, timeout });
    const t = setTimeout(() => finish(), timeout);
  });
}
const gpsError = (e) => e?.code === 1 ? '需要允許定位才能打卡。到「設定 → Safari → 位置」改成「使用 App 期間」或「詢問」，再回來試一次。'
  : e?.code === 2 ? '暫時抓不到位置。走到比較空曠的地方再試試。'
  : e?.message === 'unsupported' ? '這個瀏覽器不支援定位。' : '定位逾時了，再試一次。';

function meters(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m) => m == null ? '' : m < 1000 ? `${Math.round(m)} 公尺` : `${(m / 1000).toFixed(1)} 公里`;

// ───────── 地圖頁 ─────────
let map = null;
export async function mapScreen() {
  const { render, on, esc, nav } = ctx;
  render(`<section class="screen map-screen">
    <div id="map" class="map" role="application" aria-label="高雄地圖"></div>
    <div class="over pad topbar map-top">
      <div><div class="h1" style="font-size:26px">港都地圖</div><div class="kicker" id="mapSub">載入中…</div></div>
      <button class="iconbtn" id="locate" aria-label="定位我">${ICON_LOCATE}</button>
    </div>
    <div class="sheet map-sheet" id="drawer"><div class="grab"></div><div id="drawerBody" class="stack"><p class="muted">正在讀取地點…</p></div></div>
    ${nav('map')}
  </section>`);
  bindNav();
  if (map) { map.remove(); map = null; }
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView(KH_CENTER, 13);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    maxZoom: 19, subdomains: 'abcd',
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/">CARTO</a>',
  }).addTo(map);
  map.attributionControl.setPrefix(false);

  try {
    const [list, ds] = await Promise.all([ctx.state.demo && places ? Promise.resolve(places) : loadPlaces(lastFix), loadDistricts(), loadBoard().catch(() => null), loadMemories().catch(() => null)]);
    drawDistricts(ds, list);
    drawPlaces(list);
    const s = await summary();
    const sub = app().querySelector('#mapSub'); if (sub) sub.textContent = `已收集 ${s.stamped} / ${s.total} 個地點`;
    drawer(list);
  } catch (e) {
    app().querySelector('#drawerBody').innerHTML = `<div class="msg err">讀取地點失敗：${esc(e.message)}</div>`;
  }
  on('#locate', 'click', () => findMe(true));
  if (lastFix) showMe(lastFix); else findMe(false);
}
const app = () => ctx.app;

function drawDistricts(ds, list) {
  for (const d of ds) {
    const n = list.filter((p) => p.district_id === d.id); const got = n.filter((p) => p.stamped).length;
    const lit = got > 0;
    L.geoJSON(d.geo, { style: { color: '#7A5A3E', weight: 1.2, opacity: .55, dashArray: '4 4', fillColor: lit ? '#E9C46A' : '#5E8C61', fillOpacity: lit ? .22 : .06 } })
      .bindTooltip(`${d.name}　${got}/${n.length}`, { sticky: true, className: 'dkw-tip' }).addTo(map);
  }
}
let markers = [];
function drawPlaces(list) {
  markers.forEach((m) => m.remove()); markers = [];
  for (const p of list) {
    const icon = L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17],
      html: `<div class="pin ${p.stamped ? 'got' : ''} ${p.kind}" aria-hidden="true">${p.stamped ? '印' : p.kind === 'shop' ? '食' : '景'}</div>` });
    const m = L.marker([p.lat, p.lng], { icon, title: p.name, keyboard: true }).addTo(map);
    m.on('click', () => placeCard(p));
    markers.push(m);
  }
}
let meLayer = null;
function showMe(fix) {
  if (!map) return;
  if (meLayer) meLayer.remove();
  meLayer = L.layerGroup([
    L.circle([fix.lat, fix.lng], { radius: fix.acc, color: '#3B82C4', weight: 1, fillOpacity: .08 }),
    L.circleMarker([fix.lat, fix.lng], { radius: 7, color: '#fff', weight: 3, fillColor: '#3B82C4', fillOpacity: 1 }),
  ]).addTo(map);
}
async function findMe(pan) {
  const btn = app().querySelector('#locate'); btn?.classList.add('busy');
  try {
    const fix = await locate({ wantAcc: 50, timeout: 8000 });
    showMe(fix);
    if (pan) map.setView([fix.lat, fix.lng], 16);
    const list = ctx.state.demo && places ? places.map((x) => ({ ...x, distance_m: meters(fix, x) })).sort((a, b) => a.distance_m - b.distance_m) : await loadPlaces(fix);
    if (ctx.state.demo) places = list;
    drawer(list);
  } catch (e) {
    if (pan) toast(gpsError(e));
  } finally { btn?.classList.remove('busy'); }
}

function drawer(list) {
  const { esc } = ctx;
  const body = app().querySelector('#drawerBody'); if (!body) return;
  const near = lastFix ? list.slice(0, 6) : list.filter((p) => !p.stamped).slice(0, 6);
  body.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:baseline">
      <div class="h2" style="font-size:20px">${lastFix ? '你附近' : '還沒去過'}</div>
      ${lastFix ? `<span class="note">定位精度 ±${lastFix.acc} 公尺</span>` : `<button class="linkbtn" id="useGps">開啟定位看附近</button>`}
    </div>
    <ul class="placelist">${near.map((p) => `
      <li><button class="placerow" data-id="${p.id}">
        ${p.icon ? `<span class="thumb ${p.stamped ? 'got' : ''}">${artImg(p.icon)}</span>` : `<span class="pin small ${p.stamped ? 'got' : ''} ${p.kind}" aria-hidden="true">${p.stamped ? '印' : p.kind === 'shop' ? '食' : '景'}</span>`}
        <span style="flex:1;min-width:0"><b>${esc(p.name)}</b><span class="note">${esc(p.district_name)}${p.distance_m != null ? '・' + fmtDist(p.distance_m) : ''}</span></span>
        ${p.distance_m != null && p.distance_m <= p.radius_m + 40 ? '<span class="tag">可打卡</span>' : p.stamped ? '<span class="tag done">已收集</span>' : ''}
      </button></li>`).join('')}</ul>`;
  body.querySelectorAll('.placerow').forEach((b) => b.addEventListener('click', () => placeCard(list.find((p) => p.id === b.dataset.id))));
  body.querySelector('#useGps')?.addEventListener('click', () => findMe(true));
}

// ───────── 地點卡與打卡 ─────────
function placeCard(p) {
  const { esc } = ctx;
  if (map) map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16));
  const d = lastFix ? meters(lastFix, p) : null;
  const inRange = d != null && d <= p.radius_m + Math.min(lastFix.acc, 40);
  const body = app().querySelector('#drawerBody');
  body.innerHTML = `
    <div class="row" style="justify-content:space-between"><button class="linkbtn" id="back">← 回列表</button>${p.stamped ? '<span class="tag done">已收集</span>' : ''}</div>
    <div class="place-head">
      ${memories?.[p.id] ? `<button class="place-art mine" id="myPhoto" aria-label="看你拍的照片"><img src="${memories[p.id].url}" alt=""></button>`
        : p.icon ? `<div class="place-art ${p.kind}">${artImg(p.icon, '', '')}</div>` : ''}
      <div style="min-width:0"><div class="kicker">${esc(p.district_name)}・${p.kind === 'shop' ? '名店' : '景點'}</div><div class="h2">${esc(p.name)}</div>
        ${flavorOf(p) ? `<button class="tag flavor-tag" id="toFlavor">味道帖・${esc(flavorOf(p).name)}</button>` : ''}</div>
    </div>
    ${p.blurb ? `<p class="muted" style="margin:0">${esc(p.blurb)}</p>` : ''}
    <a class="linkbtn" href="${gmaps(p.name, p.lat, p.lng)}" target="_blank" rel="noopener" style="align-self:flex-start">在 Google 地圖看營業時間、導航 ↗</a>
    ${p.status !== '正常' ? `<div class="msg">這個地點目前標記為「${esc(p.status)}」${p.status_note ? '：' + esc(p.status_note) : ''}。現場狀況可能和資料不同。</div>` : ''}
    <p class="muted" style="margin:0">${d == null ? '開啟定位後，走到 ' + p.radius_m + ' 公尺內就能打卡。' : inRange ? '你已經在範圍內了，可以打卡！' : `距離約 ${fmtDist(d)}，走到 ${p.radius_m} 公尺內就能打卡。`}</p>
    <label class="photo-pick" for="photo"><span id="photoLabel">📷 拍一張照片（+5 經驗，可略過）</span><input id="photo" type="file" accept="image/*" capture="environment" hidden></label>
    <button class="btn btn-primary" id="doCheck">${ctx.state.demo ? '示範蓋章（逛逛模式不會存）' : p.stamped ? '再來一次（+5）' : '打卡蓋章'}</button>
    <p class="note" style="margin:0">照片只有你自己看得到，上傳前會移除拍攝位置等個人資訊。</p>
    <button class="linkbtn" id="report" style="align-self:flex-start">資訊不對？回報給我們</button>`;
  let photo = null;
  body.querySelector('#back').addEventListener('click', () => drawer(places));
  body.querySelector('#photo').addEventListener('change', (e) => {
    photo = e.target.files?.[0] || null;
    body.querySelector('#photoLabel').textContent = photo ? '📷 已選好照片（點一下可換）' : '📷 拍一張照片（+5 經驗，可略過）';
  });
  body.querySelector('#doCheck').addEventListener('click', () => checkin(p, photo));
  body.querySelector('#report').addEventListener('click', () => reportForm(p));
  body.querySelector('#toFlavor')?.addEventListener('click', () => flavorSheet(flavorOf(p).id));
  body.querySelector('#myPhoto')?.addEventListener('click', () => photoView(p.name, memories[p.id].url, memories[p.id].at, memories[p.id]));
}
const flavorOf = (p) => p.flavor_id && board ? board.find((f) => f.id === p.flavor_id) : null;

async function checkin(p, photoFile) {
  const { sb, state } = ctx;
  const btn = app().querySelector('#doCheck');
  const busy = (t) => { if (btn) { btn.disabled = true; btn.textContent = t; } };
  const reset = () => { if (btn) { btn.disabled = false; btn.textContent = p.stamped ? '再來一次（+5）' : '打卡蓋章'; } };
  const flavorWasLit = !p.flavor_id || places.some((x) => x.flavor_id === p.flavor_id && x.stamped);
  if (state.demo) { // 逛逛模式：不定位、不上傳、不寫資料庫，只示範蓋章
    const ds = places.filter((x) => x.district_id === p.district_id);
    const first = !p.stamped; p.stamped = true;
    if (board) loadBoard(true).catch(() => {});
    if (photoFile) { demoPhotos[p.id] = { url: URL.createObjectURL(photoFile), at: new Date().toISOString() }; memories = { ...demoPhotos }; }
    return stampRitual(p, { ok: true, first, photo_bonus: !!photoFile, xp: (first ? 30 : 5) + (photoFile ? 5 : 0), district_stamps: ds.filter((x) => x.stamped).length, district_total: ds.length, demo: true, newFlavor: first && !flavorWasLit },
      photoFile ? URL.createObjectURL(photoFile) : null);
  }
  try {
    busy('定位中…');
    const fix = await locate({ wantAcc: 30, timeout: 12000 });
    showMe(fix);
    const d = meters(fix, p);
    if (fix.acc > 100) { reset(); return toast(`定位不夠準（±${fix.acc} 公尺）。到比較空曠的地方再試一次。`); }
    if (d > p.radius_m + Math.min(fix.acc, 40)) { reset(); return toast(`還差一點！你離${p.name}大約 ${fmtDist(d)}，走到 ${p.radius_m} 公尺內再打卡。`); }
    let path = null;
    if (photoFile) {
      busy('處理照片…');
      const blob = await cleanPhoto(photoFile);
      path = `${state.session.user.id}/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID()}.jpg`;
      busy('上傳照片…');
      const up = await sb.storage.from('checkins').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (up.error) { path = null; toast('照片上傳失敗，先幫你打卡，照片之後再補。'); }
    }
    busy('蓋章中…');
    const { data, error } = await sb.rpc('do_checkin', { p_place: p.id, p_lat: fix.lat, p_lng: fix.lng, p_accuracy: fix.acc, p_photo: path });
    if (error) throw error;
    if (!data.ok) { reset(); return toast(REJECT[data.code]?.(data, p) || '打卡沒有成功，再試一次。'); }
    places = null; await loadPlaces(fix);
    await loadBoard(true).catch(() => {});
    if (data.photo_bonus) await loadMemories(true).catch(() => {});
    state.profile.xp = (state.profile.xp || 0) + data.xp;
    stampRitual(p, { ...data, newFlavor: data.flavor_new ?? (data.first && !flavorWasLit), newKing: data.flavor_new && data.food_king }, path ? URL.createObjectURL(photoFile) : null);
  } catch (e) {
    reset(); toast(e?.code != null && e.code <= 3 ? gpsError(e) : '打卡失敗：' + (e.message || e));
  }
}
const REJECT = {
  too_far: (r, p) => `還差一點！伺服器量到你離${p.name}約 ${r.distance} 公尺，要在 ${r.allow} 公尺內。`,
  gps_inaccurate: (r) => `定位不夠準（±${Math.round(r.accuracy)} 公尺），到空曠處再試。`,
  too_soon: () => '這裡剛剛打過卡了，6 小時後可以再來。',
  review: () => '這次移動速度有點快，打卡先送審，確認後會補上章。',
  no_place: () => '這個地點暫時無法打卡。',
  no_profile: () => '請先完成建立角色。',
  bad_location: () => '位置資料怪怪的，重新定位再試一次。',
};

// ───────── 回報地點資訊 ─────────
const REPORT_KINDS = [
  ['closed', '已經歇業了', null], ['paused', '暫停營業／整修中', null], ['hours', '營業時間不對', '正確的營業時間，例如「週二至日 07:00–13:00」'],
  ['renamed', '改名了', '現在的店名'], ['moved', '位置不對／搬家了', '新地址或怎麼找'], ['other', '其他', null],
];
function reportForm(p) {
  const { esc, state } = ctx;
  const body = app().querySelector('#drawerBody');
  if (state.demo) { toast('逛逛模式不能回報，開始真正的冒險後就可以囉。'); return; }
  body.innerHTML = `
    <div class="row" style="justify-content:space-between"><button class="linkbtn" id="back">← 回地點</button></div>
    <div><div class="kicker">回報・${esc(p.name)}</div><div class="h2" style="font-size:20px">哪裡不對呢？</div></div>
    <form id="rf" class="stack" novalidate>
      <fieldset class="kinds"><legend class="sr">回報類型</legend>${REPORT_KINDS.map(([k, label], i) => `
        <label class="kind"><input type="radio" name="kind" value="${k}" ${i === 0 ? 'checked' : ''}><span>${label}</span></label>`).join('')}</fieldset>
      <div id="propWrap" hidden><label for="prop" class="note" id="propLabel"></label><input id="prop" class="field" maxlength="120"></div>
      <label for="rnote" class="note">補充說明（可略過）：例如你什麼時候看到的、門口公告寫什麼</label>
      <textarea id="rnote" class="field" rows="3" maxlength="300"></textarea>
      <button class="btn btn-primary" type="submit">送出回報</button>
      <p class="note" style="margin:0">我們確認後就會更新資料。回報被採用會得到 20 點經驗，也許還有別的驚喜。</p>
    </form>`;
  const sync = () => {
    const k = body.querySelector('input[name=kind]:checked').value, def = REPORT_KINDS.find((x) => x[0] === k);
    body.querySelector('#propWrap').hidden = !def[2];
    body.querySelector('#propLabel').textContent = def[2] || '';
  };
  body.querySelectorAll('input[name=kind]').forEach((r) => r.addEventListener('change', sync)); sync();
  body.querySelector('#back').addEventListener('click', () => placeCard(p));
  body.querySelector('#rf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = '送出中…';
    const kind = body.querySelector('input[name=kind]:checked').value;
    const prop = body.querySelector('#propWrap').hidden ? null : body.querySelector('#prop').value;
    const { data, error } = await ctx.sb.rpc('submit_report', { p_place: p.id, p_kind: kind, p_note: body.querySelector('#rnote').value, p_proposed: prop });
    if (error || !data?.ok) {
      btn.disabled = false; btn.textContent = '送出回報';
      return toast({ already_pending: '這個地點你已經回報過，還在審核中，謝謝你！', daily_limit: '今天回報好多了，明天再繼續吧！' }[data?.code] || '回報沒有送出，再試一次。');
    }
    body.innerHTML = `<div class="stack" style="align-items:center;text-align:center;padding:8px 0">
      ${catSVG(state.profile.cat_coat, 64)}
      <div class="h2" style="font-size:20px">收到了！</div>
      <p class="muted" style="margin:0">${esc(state.profile.cat_name)}：我去幫你看看！<br>審核進度可以在「護照 → 我的回報」看到。</p>
      <button class="btn btn-ghost" id="done">回地點</button></div>`;
    body.querySelector('#done').addEventListener('click', () => placeCard(p));
  });
}

// 用 canvas 重畫一次：縮到 1600px、轉 JPEG，原檔的 EXIF（含 GPS）就不會被帶上去
async function cleanPhoto(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  const src = bmp || await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const w0 = src.width, h0 = src.height, k = Math.min(1, 1600 / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
}

// ───────── 景點明信片：第一次在有插畫的景點蓋章就送一張 ─────────
export const POSTCARDS = {
  post_river: { img: 'aihe', line: '愛河的晚風，把城市的燈都吹亮了。' },
  post_pier2: { img: 'pier2', line: '倉庫變成了畫廊，港邊的風還是一樣鹹。' },
  post_consulate: { img: 'consulate', line: '紅磚坡道上，看得見整個港口。' },
  post_xiziwan: { img: 'sizihwan', line: '西子灣的夕陽，每天都不一樣。' },
  post_lotus: { img: 'lotus', line: '從龍喉進、虎口出，據說會轉運。' },
  post_qijin: { img: 'cijin-ferry', line: '搭渡輪過去，五分鐘就是另一個世界。' },
  post_cijin_beach: { img: 'cijin-beach', line: '黑沙灘、海風，還有一整片天空。' },
};
const postcardHTML = (p, big) => {
  const c = POSTCARDS[p.art_key]; if (!c) return '';
  return `<figure class="postcard ${big ? 'big' : ''}"><img src="art/scene-${c.img}.webp?v=${ART_V}" alt="${ctx.esc(p.name)}的手繪明信片" loading="lazy">
    <figcaption><b>${ctx.esc(p.name)}</b><span>${ctx.esc(c.line)}</span></figcaption></figure>`;
};

// ───────── 蓋章儀式 ─────────
// 名稱排在章中央：6 字內一行，較長的拆兩行，字級跟著縮，不壓到外圈文字
function stampName(name) {
  const t = ctx.esc;
  const n = [...name.replace(/\s+/g, '')];
  if (n.length <= 6) { const fs = Math.min(30, Math.floor(118 / n.length)); return `<text x="100" y="${100 + fs * 0.35}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="currentColor">${t(n.join(''))}</text>`; }
  const half = Math.ceil(n.length / 2), a = n.slice(0, half).join(''), b = n.slice(half).join('');
  const fs = Math.min(24, Math.floor(108 / half));
  return `<text text-anchor="middle" font-size="${fs}" font-weight="700" fill="currentColor"><tspan x="100" y="${98 - fs * 0.15}">${t(a)}</tspan><tspan x="100" y="${98 + fs * 0.95}">${t(b)}</tspan></text>`;
}
function stampRitual(p, r, photoUrl) {
  const { esc, state } = ctx;
  const date = new Date().toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const el = document.createElement('div');
  el.className = 'ritual'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '打卡成功');
  el.innerHTML = `
    <div class="ritual-card">
      ${photoUrl ? `<img class="ritual-photo" src="${photoUrl}" alt="你拍的照片">` : ''}
      <div class="stamp ${p.kind}" aria-hidden="true">
        <svg viewBox="0 0 200 200" width="180" height="180">
          <defs><path id="arc" d="M100,100 m-74,0 a74,74 0 1,1 148,0 a74,74 0 1,1 -148,0"/></defs>
          <circle cx="100" cy="100" r="92" fill="none" stroke="currentColor" stroke-width="6"/>
          <circle cx="100" cy="100" r="80" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 4"/>
          <text font-size="17" letter-spacing="3" fill="currentColor"><textPath href="#arc" startOffset="4%">高雄・港都篇・${esc(p.district_name)}・打卡之王</textPath></text>
          ${stampName(p.name)}
          <text x="100" y="146" text-anchor="middle" font-size="13" fill="currentColor">${date}</text>
        </svg>
      </div>
      ${r.first && POSTCARDS[p.art_key] ? `<div class="pc-get"><div class="kicker" style="text-align:center">還得到一張明信片</div>${postcardHTML(p, true)}</div>` : ''}
      ${r.newFlavor && flavorOf(p) ? `<div class="flavor-lit">${artImg(flavorOf(p).art, '', '')}<div><div class="kicker">味道帖點亮一格</div><b>${esc(flavorOf(p).name)}</b>
        <span class="note">${litCount()}/12・吃遍 12 格就是美食之王</span></div></div>` : ''}
      ${r.newKing ? `<div class="flavor-lit king"><span class="crown" aria-hidden="true">王</span><div><div class="kicker">成就解鎖</div><b>美食之王</b><span class="note">12 格味道全部點亮！隱藏的第 13 格出現了。</span></div></div>` : ''}
      <div class="h2" style="text-align:center">${r.first ? '入境成功！' : '又來玩了！'}</div>
      <p class="muted" style="text-align:center;margin:0">${r.first ? `收集到「${esc(p.name)}」` : `${esc(p.name)} 再訪`}　<b style="color:var(--sunset)">+${r.xp} 經驗</b>${r.photo_bonus ? '<span class="note">（含拍照 +5）</span>' : ''}</p>
      <div class="ritual-prog"><span>${esc(p.district_name)}</span><div class="bar"><i style="width:${Math.round(r.district_stamps / Math.max(r.district_total, 1) * 100)}%"></i></div><span>${r.district_stamps}/${r.district_total}</span></div>
      <div class="row" style="gap:10px;align-items:center;justify-content:center">${catSVG(state.profile.cat_coat, 54)}<div class="bubble" style="max-width:220px">${r.first ? `${esc(state.profile.cat_name)}：哇，新的章！` : `${esc(state.profile.cat_name)}：這裡你很熟了嘛。`}</div></div>
      ${r.demo ? '<p class="note" style="text-align:center;margin:0">這是逛逛模式的示範，關掉網頁就不會留下。</p>' : ''}
      ${photoUrl && !r.demo && r.checkin_id && p.flavor_id ? `<label class="share-toggle"><input type="checkbox" id="ritualShare"><span>把這張照片分享到味道牆</span></label><p class="note" style="margin:-6px 0 0">${SHARE_HINT}</p>` : ''}
      <button class="btn btn-primary" id="ritualOk">收進護照</button>
      ${p.kind === 'shop' && r.first && !r.demo && flavorOf(p) ? `<button class="linkbtn" id="ritualVote" style="align-self:center">看看這一格的其他店</button>` : ''}
    </div>`;
  document.body.appendChild(el);
  navigator.vibrate?.(40);
  el.querySelector('#ritualOk').focus();
  el.querySelector('#ritualShare')?.addEventListener('change', async (e) => {
    e.target.disabled = true; if (!await setShared({ id: r.checkin_id }, e.target.checked)) e.target.checked = !e.target.checked; e.target.disabled = false;
    loadMemories(true).catch(() => {});
  });
  el.querySelector('#ritualOk').addEventListener('click', () => { el.remove(); state.demo ? (map && drawPlaces(places), drawer(places)) : mapScreen(); });
  el.querySelector('#ritualVote')?.addEventListener('click', () => { el.remove(); flavorSheet(p.flavor_id); });
}

// ───────── 護照頁 ─────────
export async function passport() {
  const { render, esc, nav } = ctx;
  render(`<section class="screen pad stack passport">
    <div><div class="kicker">高雄・港都篇</div><h1 class="h1" style="font-size:30px">我的護照</h1></div>
    <div id="pp"><p class="muted">翻開護照中…</p></div>
    <div style="height:90px"></div>
    ${nav('passport')}
  </section>`);
  bindNav();
  try {
    const [list, ds] = await Promise.all([places ? Promise.resolve(places) : loadPlaces(lastFix), loadDistricts()]);
    await loadBoard(true);
    await loadMemories(true).catch(() => { memories = {}; });
    const s = await summary();
    const [{ data: ach }, { data: reps }] = ctx.state.demo ? [{ data: [] }, { data: [] }] : await Promise.all([
      ctx.sb.from('achievements').select('code, earned_at'),
      ctx.sb.from('place_reports').select('kind, status, created_at, places(name)').order('created_at', { ascending: false }).limit(20),
    ]);
    const has = (c) => (ach || []).some((a) => a.code === c);
    const approved = (reps || []).filter((r) => r.status === 'approved').length;
    app().querySelector('#pp').innerHTML = `
      <div class="stats" style="margin-bottom:14px"><div style="background:#F6EED8"><b>${s.stamped}</b><span>入境章</span></div><div style="background:#EEF3E6"><b>${s.pct}%</b><span>港都探索度</span></div><div style="background:#E6EEF2"><b>${ds.filter((d) => list.some((p) => p.district_id === d.id && p.stamped)).length}/${ds.length}</b><span>點亮的區</span></div></div>
      ${bigMap(ds, list)}
      ${flavorPage(has('food_king'))}
      ${memoryPage(list)}
      <article class="page">
        <header class="row" style="justify-content:space-between;align-items:baseline"><h2 class="h2" style="font-size:20px">明信片</h2>
          <span class="note">${list.filter((p) => p.stamped && POSTCARDS[p.art_key]).length}/${list.filter((p) => POSTCARDS[p.art_key]).length}</span></header>
        <div class="album">${list.filter((p) => POSTCARDS[p.art_key]).map((p) => p.stamped
          ? `<button class="pc-thumb" data-pc="${p.id}" aria-label="看${esc(p.name)}的明信片"><img src="art/scene-${POSTCARDS[p.art_key].img}.webp?v=${ART_V}" alt="" loading="lazy"><span>${esc(p.name)}</span></button>`
          : `<div class="pc-thumb empty" aria-label="尚未收集"><span class="q">？</span><span>去${esc(p.district_name)}找找</span></div>`).join('')}</div>
      </article>
      ${ds.map((d) => {
        const ps = list.filter((p) => p.district_id === d.id); const got = ps.filter((p) => p.stamped).length;
        return `<article class="page ${got ? 'lit' : ''}" id="d-${d.id}">
          <header class="row" style="justify-content:space-between;align-items:baseline"><h2 class="h2" style="font-size:20px">${esc(d.name)}</h2><span class="note">${got}/${ps.length}</span></header>
          ${d.tagline ? `<p class="note" style="margin:2px 0 10px">${esc(d.tagline)}</p>` : ''}
          ${ps.length ? `<div class="slots">${ps.map((p) => memories[p.id]
            ? `<button class="slot got photo" data-mem="${p.id}" aria-label="看你在${esc(p.name)}拍的照片"><span class="ink"><img src="${memories[p.id].url}" alt="" loading="lazy"></span><span class="nm">${esc(p.name)}</span></button>`
            : `<div class="slot ${p.stamped ? 'got' : ''}"><span class="ink">${p.stamped ? '印' : ''}</span><span class="nm">${esc(p.name)}</span></div>`).join('')}</div>` : '<p class="note">這一區的地點整理中。</p>'}
        </article>`;
      }).join('')}
      <article class="page">
        <header><h2 class="h2" style="font-size:20px">成就</h2></header>
        <div class="slots">
          <div class="slot ${has('food_king') ? 'got' : ''}"><span class="ink">${has('food_king') ? '食' : ''}</span>
            <span class="nm">美食之王${has('food_king') ? '' : `（${litCount()}/12）`}</span></div>
          <div class="slot ${has('report_king') ? 'got' : ''}"><span class="ink">${has('report_king') ? '王' : '?'}</span>
            <span class="nm">${has('report_king') ? '回報之王' : '？？？'}</span></div>
        </div>
        ${has('report_king') ? '<p class="note" style="margin:8px 0 0">你的回報讓港都地圖更準確，謝謝你！</p>' : approved ? `<p class="note" style="margin:8px 0 0">好像有什麼正在靠近…（${approved}/5）</p>` : ''}
      </article>
      ${(reps || []).length ? `<article class="page">
        <header><h2 class="h2" style="font-size:20px">我的回報</h2></header>
        <ul class="placelist">${reps.map((r) => `<li class="reprow"><span style="flex:1">${esc(r.places?.name || '')}・${esc((REPORT_KINDS.find((k) => k[0] === r.kind) || [, '其他'])[1])}</span>
          <span class="tag ${r.status === 'approved' ? 'done' : r.status === 'rejected' ? 'no' : ''}">${{ pending: '審核中', approved: '已採用 +20', rejected: '未採用' }[r.status]}</span></li>`).join('')}</ul>
      </article>` : ''}`;
    app().querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () =>
      document.getElementById('d-' + b.dataset.goto)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
    app().querySelectorAll('[data-mem]').forEach((b) => b.addEventListener('click', () => {
      const p = list.find((x) => x.id === b.dataset.mem); photoView(p.name, memories[p.id].url, memories[p.id].at, memories[p.id]);
    }));
    app().querySelectorAll('.passport [data-free]').forEach((b) => b.addEventListener('click', () => {
      const m = freeMemories.find((x) => x.key === b.dataset.free); photoView(m.name || '美食回憶', m.url, m.at, m);
    }));
    app().querySelectorAll('[data-flavor]').forEach((b) => b.addEventListener('click', () => flavorSheet(b.dataset.flavor)));
    app().querySelectorAll('[data-pc]').forEach((b) => b.addEventListener('click', () => {
      const p = list.find((x) => x.id === b.dataset.pc);
      const el = document.createElement('div'); el.className = 'ritual'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', p.name + '明信片');
      el.innerHTML = `<div class="ritual-card">${postcardHTML(p, true)}<button class="btn btn-ghost" id="pcClose">收起來</button></div>`;
      document.body.appendChild(el); el.querySelector('#pcClose').focus();
      el.querySelector('#pcClose').addEventListener('click', () => el.remove());
    }));
  } catch (e) {
    app().querySelector('#pp').innerHTML = `<div class="msg err">讀取失敗：${esc(e.message)}</div>`;
  }
}

// ───────── 港都全圖：12 區手繪總覽，去過的區從灰變彩色 ─────────
const DISTRICT_ART = {
  'kh-zuoying': ['lm-dragon-tiger', 60, 9], 'kh-niaosong': ['lm-pavilion', 85, 17], 'kh-gushan': ['lm-sizihwan', 20, 18],
  'kh-sanmin': ['lm-station', 70, 25], 'kh-yancheng': ['lm-pier2', 17, 41], 'kh-qianjin': ['lm-park', 38, 36],
  'kh-xinxing': ['lm-dome', 56, 47], 'kh-fengshan': ['lm-weiwuying', 84, 43], 'kh-lingya': ['lm-tower85', 43, 56],
  'kh-cijin': ['lm-lighthouse', 21, 70], 'kh-qianzhen': ['lm-fishing-port', 52, 79], 'kh-xiaogang': ['lm-airport', 72, 89],
};
function bigMap(ds, list) {
  const { esc } = ctx;
  const lit = ds.filter((d) => list.some((p) => p.district_id === d.id && p.stamped)).length;
  return `<article class="page bigmap-page">
    <header class="row" style="justify-content:space-between;align-items:baseline"><h2 class="h2" style="font-size:20px">港都全圖</h2>
      <span class="note">點亮 ${lit}/${ds.length} 區</span></header>
    <div class="bigmap" style="background-image:url(art/map-bg.webp?v=${ART_V})">
      ${ds.map((d) => { const a = DISTRICT_ART[d.id]; if (!a) return '';
        const ps = list.filter((p) => p.district_id === d.id); const got = ps.filter((p) => p.stamped).length;
        return `<button class="bm-node ${got ? 'lit' : ''}" style="left:${a[1]}%;top:${a[2]}%" data-goto="${d.id}" aria-label="${esc(d.name)}，${got}/${ps.length}">
          ${artImg(a[0])}<span class="bm-name">${esc(d.name)}</span><span class="bm-count">${ps.length ? `${got}/${ps.length}` : '整理中'}</span></button>`; }).join('')}
    </div>
    <p class="note" style="margin:8px 0 0">在一個區蓋到第一個章，那一區就會亮起來。點一下可以翻到那一區的護照頁。</p>
  </article>`;
}

// ───────── 我的美食回憶：打卡時拍的照片，只有自己看得到 ─────────
function memoryPage(list) {
  const { esc } = ctx;
  const fname = (id) => (board || []).find((f) => f.id === id)?.name || '';
  const mine = [...list.filter((p) => memories?.[p.id]).map((p) => ({ attr: `data-mem="${p.id}"`, name: p.name, ...memories[p.id] })),
    ...freeMemories.map((m) => ({ attr: `data-free="${m.key}"`, name: m.name || fname(m.flavor), url: m.url, at: m.at }))]
    .sort((a, b) => b.at.localeCompare(a.at));
  return `<article class="page">
    <header class="row" style="justify-content:space-between;align-items:baseline"><h2 class="h2" style="font-size:20px">我的美食回憶</h2>
      <span class="note">${mine.length} 張</span></header>
    ${mine.length ? `<div class="memories">${mine.map((m) => `<button class="mem" ${m.attr} aria-label="看你在${esc(m.name)}拍的照片">
        <img src="${m.url}" alt="" loading="lazy"><span>${esc(m.name)}</span></button>`).join('')}</div>`
      : '<p class="note" style="margin:4px 0 0">打卡時順手拍一張，這裡就會變成你的高雄相簿（每張 +5 經驗）。照片只有你自己看得到。</p>'}
  </article>`;
}

// ───────── 味道帖：我們出題，玩家自己選店。代表店只是起點 ─────────
const isLit = (f) => f.lit || f.shops.some((s) => s.stamped);
const litCount = () => (board || []).filter((f) => !f.hidden && isLit(f)).length;
const gmaps = (name, lat, lng) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + (lat ? ` ${lat},${lng}` : ' 高雄'))}`;
function flavorPage(king) {
  const { esc } = ctx;
  const cells = (board || []).filter((f) => !f.hidden || king);
  return `<article class="page flavor-page">
    <header class="row" style="justify-content:space-between;align-items:baseline"><h2 class="h2" style="font-size:20px">味道帖</h2>
      <span class="note">${litCount()}/12</span></header>
    <p class="note" style="margin:2px 0 10px">每一格是一道題目。在哪家吃都可以，拍照打卡就點亮。</p>
    <div class="flavor-grid">${cells.map((f) => { const lit = isLit(f);
      return `<button class="fcell ${lit ? 'lit' : ''} ${f.hidden ? 'secret' : ''}" data-flavor="${f.id}" aria-label="${esc(f.name)}${lit ? '，已點亮' : ''}">
        ${artImg(f.art)}<span>${esc(f.name)}</span></button>`; }).join('')}
      ${king ? '' : '<div class="fcell locked" aria-label="隱藏格"><span class="q">？</span><span>吃完 12 格才出現</span></div>'}
    </div>
  </article>`;
}
async function flavorSheet(id) {
  const { esc, state } = ctx;
  try { await loadBoard(); } catch (e) { return toast('讀取味道帖失敗：' + e.message); }
  const f = board.find((x) => x.id === id); if (!f) return;
  const el = document.createElement('div'); el.className = 'ritual'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', f.name);
  const mine = freeMemories.filter((m) => m.flavor === f.id);
  el.innerHTML = `<div class="ritual-card flavor-sheet">
    <div class="flavor-hero">${artImg(f.art)}${isLit(f) ? '<span class="lit-badge">已點亮</span>' : ''}</div>
    <div><div class="kicker">味道帖</div><div class="h2">${esc(f.name)}</div><p class="note" style="margin:2px 0 0">${esc(f.blurb || '')}</p></div>
    ${state.demo ? '<p class="msg" style="margin:0">逛逛模式不能打卡。登入後，吃到這個味道拍張照就能點亮。</p>'
      : `<button class="btn btn-primary" id="freeCheck">📷 我正在吃！拍照點亮這一格</button>`}
    ${mine.length ? `<div class="memories small">${mine.slice(0, 6).map((m) => `<button class="mem" data-free="${m.key}"><img src="${m.url}" alt=""><span>${esc(m.name || f.name)}</span></button>`).join('')}</div>` : ''}
    <div id="wall"><div class="kicker">味道牆</div><p class="note" style="margin:4px 0 0">讀取大家的照片…</p></div>
    <div><div class="kicker">不知道去哪吃？從這幾家開始</div>
      <ul class="placelist">${f.shops.map((s) => `<li class="vote-row ${s.stamped ? 'got' : ''}">
        ${memories?.[s.id] ? `<img class="mark photo" src="${memories[s.id].url}" alt="">` : `<span class="mark" aria-hidden="true">${s.stamped ? '印' : ''}</span>`}
        <span style="flex:1;min-width:0"><b>${esc(s.name)}</b><span class="note">${esc(s.district)}${s.blurb ? '・' + esc(s.blurb) : ''}</span></span>
        <a class="tag maplink" href="${gmaps(s.name, s.lat, s.lng)}" target="_blank" rel="noopener">地圖</a>
      </li>`).join('')}</ul></div>
    ${f.community?.length ? `<div><div class="kicker">玩家推薦</div><ul class="placelist">${f.community.map((c) => `<li class="vote-row">
        <span class="mark" aria-hidden="true">♥</span><span style="flex:1;min-width:0"><b>${esc(c.name)}</b><span class="note">${c.players} 位玩家在這裡點亮</span></span>
        <a class="tag maplink" href="${gmaps(c.name)}" target="_blank" rel="noopener">地圖</a></li>`).join('')}</ul></div>`
      : '<p class="note" style="margin:0">打卡時寫上店名，有兩位以上玩家寫同一家，就會出現在「玩家推薦」。</p>'}
    <button class="btn btn-ghost" id="fsClose">關上</button></div>`;
  document.body.appendChild(el); el.querySelector('#fsClose').focus();
  el.querySelector('#fsClose').addEventListener('click', () => el.remove());
  el.querySelector('#freeCheck')?.addEventListener('click', () => { el.remove(); freeCheckForm(f); });
  el.querySelectorAll('[data-free]').forEach((b) => b.addEventListener('click', () => { const m = freeMemories.find((x) => x.key === b.dataset.free); photoView(m.name || f.name, m.url, m.at, m); }));
  drawWall(el.querySelector('#wall'), f).catch(() => { el.querySelector('#wall').innerHTML = '<div class="kicker">味道牆</div><p class="note">照片讀取失敗。</p>'; });
}
const REPORT_REASONS = [['not_food', '跟這個味道無關'], ['indecent', '不雅或令人不舒服'], ['face', '拍到我或別人的臉'], ['other', '其他']];
async function drawWall(box, f) {
  const { esc, sb, state } = ctx;
  const { data, error } = await sb.rpc('flavor_wall', { p_flavor: f.id, p_limit: 30 });
  if (error) throw error;
  const items = data || [];
  if (!items.length) { box.innerHTML = '<div class="kicker">味道牆</div><p class="note" style="margin:4px 0 0">還沒有人分享。打卡時勾「分享到味道牆」，你就是第一張！</p>'; return; }
  const { data: signed } = await sb.storage.from('checkins').createSignedUrls(items.map((w) => w.path), 3600);
  items.forEach((w, i) => { w.url = signed?.[i]?.signedUrl; });
  const shown = items.filter((w) => w.url);
  box.innerHTML = `<div class="kicker">味道牆・${shown.length} 張</div>
    <div class="wall">${shown.map((w) => `<figure class="wall-card" data-w="${w.id}">
      <img src="${w.url}" alt="${esc(w.who)}分享的${esc(f.name)}" loading="lazy">
      <figcaption><span class="who">${esc(w.who)}${w.shop ? '・' + esc(w.shop) : ''}</span><span class="note">${w.day}</span></figcaption>
      <div class="wall-acts">
        <button class="like ${w.liked ? 'on' : ''}" data-like="${w.id}" ${w.mine ? 'disabled title="自己的照片"' : ''} aria-pressed="${w.liked}" aria-label="喜歡">${w.liked ? '♥' : '♡'} <b>${w.likes}</b></button>
        ${w.mine ? '<span class="note">你的照片</span>' : `<button class="more" data-report="${w.id}" aria-label="檢舉這張照片">檢舉</button>`}
      </div></figure>`).join('')}</div>`;
  box.querySelectorAll('[data-like]').forEach((b) => b.addEventListener('click', async () => {
    if (state.demo || !state.session) return toast('登入後就能按喜歡。');
    const w = shown.find((x) => x.id === b.dataset.like); const want = !w.liked;
    b.disabled = true;
    const { data: r, error: e } = await sb.rpc('like_photo', { p_checkin: w.id, p_like: want });
    b.disabled = false;
    if (e || !r?.ok) return toast('沒有成功，再試一次。');
    w.liked = want; w.likes = r.likes;
    b.classList.toggle('on', want); b.setAttribute('aria-pressed', want); b.innerHTML = `${want ? '♥' : '♡'} <b>${w.likes}</b>`;
  }));
  box.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', () => {
    if (state.demo || !state.session) return toast('登入後才能檢舉。');
    const d = document.createElement('div'); d.className = 'ritual'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', '檢舉照片');
    d.innerHTML = `<div class="ritual-card"><div class="h2" style="font-size:22px">這張照片怎麼了？</div>
      <div class="kinds">${REPORT_REASONS.map(([k, t]) => `<button class="tag kind" data-r="${k}">${t}</button>`).join('')}</div>
      <p class="note" style="margin:0">被 3 位玩家檢舉的照片會先自動隱藏，再由我們確認。</p>
      <button class="btn btn-ghost" id="rpClose">取消</button></div>`;
    document.body.appendChild(d);
    d.querySelector('#rpClose').addEventListener('click', () => d.remove());
    d.querySelectorAll('[data-r]').forEach((k) => k.addEventListener('click', async () => {
      const { data: r } = await sb.rpc('report_photo', { p_checkin: b.dataset.report, p_reason: k.dataset.r });
      d.remove(); toast(r?.ok ? '收到了，謝謝你幫忙維護味道牆。' : '檢舉沒有送出，再試一次。');
      if (r?.ok) b.closest('.wall-card').classList.add('reported');
    }));
  }));
}

// 自由打卡：任何一家店都行，照片必拍（照片就是你的紀錄）
function freeCheckForm(f) {
  const { esc, sb, state } = ctx;
  const el = document.createElement('div'); el.className = 'ritual'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '自由打卡：' + f.name);
  el.innerHTML = `<div class="ritual-card">
    <div><div class="kicker">自由打卡</div><div class="h2">${esc(f.name)}</div></div>
    <label class="photo-pick" for="fcPhoto"><span id="fcLabel">📷 拍一張你吃的${esc(f.name)}（必拍）</span><input id="fcPhoto" type="file" accept="image/*" capture="environment" hidden></label>
    <label class="field"><span class="note">店名（選填，最多 20 字）</span><input id="fcShop" maxlength="20" placeholder="例如：巷口那家燒肉飯" autocomplete="off"></label>
    <label class="share-toggle"><input type="checkbox" id="fcShare"><span>分享到味道牆</span></label>
    <p class="note" style="margin:-6px 0 0">${SHARE_HINT}</p>
    <button class="btn btn-primary" id="fcGo" disabled>點亮這一格</button>
    <p class="note" style="margin:0">會記錄打卡位置（只用來確認在高雄，不會公開）。沒勾分享的話，照片只有你自己看得到；店名會匿名累積成「玩家推薦」。</p>
    <button class="btn btn-ghost" id="fcCancel">先不要</button></div>`;
  document.body.appendChild(el);
  let photo = null;
  const go = el.querySelector('#fcGo');
  el.querySelector('#fcCancel').addEventListener('click', () => el.remove());
  el.querySelector('#fcPhoto').addEventListener('change', (e) => {
    photo = e.target.files?.[0] || null; go.disabled = !photo;
    el.querySelector('#fcLabel').textContent = photo ? '📷 照片好了（點一下可換）' : `📷 拍一張你吃的${f.name}（必拍）`;
  });
  go.addEventListener('click', async () => {
    const busy = (t) => { go.disabled = true; go.textContent = t; };
    const reset = () => { go.disabled = !photo; go.textContent = '點亮這一格'; };
    try {
      busy('定位中…');
      const fix = await locate({ wantAcc: 50, timeout: 10000 });
      busy('上傳照片…');
      const blob = await cleanPhoto(photo);
      const path = `${state.session.user.id}/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID()}.jpg`;
      const up = await sb.storage.from('checkins').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (up.error) { reset(); return toast('照片上傳失敗，再試一次。'); }
      busy('點亮中…');
      const { data, error } = await sb.rpc('flavor_checkin', { p_flavor: f.id, p_shop: el.querySelector('#fcShop').value, p_lat: fix.lat, p_lng: fix.lng, p_accuracy: fix.acc, p_photo: path });
      if (error) throw error;
      if (!data.ok) { reset(); return toast(FREE_REJECT[data.code] || '打卡沒有成功，再試一次。'); }
      const share = el.querySelector('#fcShare').checked;
      el.remove();
      if (share && data.checkin_id) await ctx.sb.rpc('share_photo', { p_checkin: data.checkin_id, p_shared: true }).catch(() => {});
      state.profile.xp = (state.profile.xp || 0) + data.xp;
      await Promise.all([loadBoard(true), loadMemories(true)]).catch(() => {});
      freeRitual(f, data, URL.createObjectURL(photo));
    } catch (e) { reset(); toast(e?.code != null && e.code <= 3 ? gpsError(e) : '打卡失敗：' + (e.message || e)); }
  });
}
const FREE_REJECT = {
  need_photo: '要拍一張照片才能點亮喔。', not_in_kaohsiung: '目前只開放高雄，回到高雄再來打卡吧！',
  gps_inaccurate: '定位不夠準，到空曠一點的地方再試。', too_soon: '這一格 3 小時內打過卡了，晚點再來。',
  daily_limit: '今天的自由打卡次數用完了（每天 10 次），明天再來！', locked: '這一格還沒解鎖。',
};
function freeRitual(f, r, photoUrl) {
  const { esc, state } = ctx;
  const el = document.createElement('div'); el.className = 'ritual'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '打卡成功');
  el.innerHTML = `<div class="ritual-card">
    <img class="ritual-photo" src="${photoUrl}" alt="你拍的照片">
    ${r.flavor_new ? `<div class="flavor-lit">${artImg(f.art)}<div><div class="kicker">味道帖點亮一格</div><b>${esc(f.name)}</b>
      <span class="note">${litCount()}/12・吃遍 12 格就是美食之王</span></div></div>` : ''}
    ${r.flavor_new && r.food_king ? `<div class="flavor-lit king"><span class="crown" aria-hidden="true">王</span><div><div class="kicker">成就解鎖</div><b>美食之王</b><span class="note">12 格味道全部點亮！隱藏的第 13 格出現了。</span></div></div>` : ''}
    <div class="h2" style="text-align:center">${r.flavor_new ? '點亮了！' : '又吃了一碗！'}</div>
    <p class="muted" style="text-align:center;margin:0">收進美食回憶　<b style="color:var(--sunset)">+${r.xp} 經驗</b></p>
    <div class="row" style="gap:10px;align-items:center;justify-content:center">${catSVG(state.profile.cat_coat, 54)}<div class="bubble" style="max-width:220px">${esc(state.profile.cat_name)}：${r.flavor_new ? '這一格亮起來了！' : '好吃的東西吃幾次都不嫌多。'}</div></div>
    <button class="btn btn-primary" id="frOk">好</button></div>`;
  document.body.appendChild(el); navigator.vibrate?.(40); el.querySelector('#frOk').focus();
  el.querySelector('#frOk').addEventListener('click', () => { el.remove(); if (document.querySelector('.passport')) passport(); });
}

// ───────── 管理審核（只有管理員看得到） ─────────
const REPORT_TEXT = { not_food: '無關', indecent: '不雅', face: '拍到臉', other: '其他' };
export async function adminScreen() {
  const { render, esc, sb } = ctx;
  render(`<section class="screen pad stack admin">
    <div class="row" style="justify-content:space-between"><h1 class="h2">管理審核</h1><button class="iconbtn" id="adClose" aria-label="關閉">✕</button></div>
    <div id="ad"><p class="muted">讀取中…</p></div>
  </section>`);
  ctx.app.querySelector('#adClose').addEventListener('click', () => ctx.home());
  const box = ctx.app.querySelector('#ad');
  const { data, error } = await sb.rpc('admin_queue');
  if (error || !data?.ok) { box.innerHTML = `<div class="msg err">${error ? esc(error.message) : '這個帳號沒有管理權限。'}</div>`; return; }
  const kindText = (k) => (REPORT_KINDS.find((x) => x[0] === k) || [, k])[1];
  let urls = {};
  if (data.photos.length) {
    const { data: signed } = await sb.storage.from('checkins').createSignedUrls(data.photos.map((p) => p.path), 3600);
    data.photos.forEach((p, i) => { urls[p.id] = signed?.[i]?.signedUrl; });
  }
  box.innerHTML = `
    <article class="page"><header class="row" style="justify-content:space-between;align-items:baseline"><h2 class="h2" style="font-size:20px">地點回報</h2><span class="note">${data.reports.length} 件</span></header>
      ${data.reports.length ? data.reports.map((r) => `<div class="ad-item" data-rep="${r.id}">
        <div><b>${esc(r.place)}</b>・${esc(kindText(r.kind))}${r.same > 1 ? `<span class="tag">同一地點 ${r.same} 件</span>` : ''}</div>
        ${r.proposed ? `<div class="note">建議改成：<b>${esc(r.proposed)}</b>${r.kind === 'hours' && r.hours ? `（目前：${esc(r.hours)}）` : ''}</div>` : ''}
        ${r.note ? `<div class="note">說明：${esc(r.note)}</div>` : ''}
        <div class="note">${esc(r.who)}・${new Date(r.at).toLocaleString('zh-TW')}</div>
        <div class="row" style="gap:8px"><button class="btn btn-primary sm" data-ok="${r.id}">採用並更新</button><button class="btn btn-ghost sm" data-no="${r.id}">不採用</button></div>
      </div>`).join('') : '<p class="note">沒有待處理的回報。</p>'}
    </article>
    <article class="page"><header class="row" style="justify-content:space-between;align-items:baseline"><h2 class="h2" style="font-size:20px">被檢舉的照片</h2><span class="note">${data.photos.length} 張</span></header>
      ${data.photos.length ? `<div class="wall">${data.photos.map((p) => `<figure class="wall-card" data-ph="${p.id}">
        ${urls[p.id] ? `<img src="${urls[p.id]}" alt="">` : '<div class="note">（照片讀不到）</div>'}
        <figcaption><span class="who">${esc(p.label || '')}</span><span class="note">${esc(p.who)}・${p.reports} 人檢舉：${(p.reasons || []).map((x) => REPORT_TEXT[x] || x).join('、')}${p.hidden ? '・已自動隱藏' : ''}</span></figcaption>
        <div class="row" style="gap:6px"><button class="btn btn-ghost sm" data-restore="${p.id}">恢復</button><button class="btn btn-primary sm" data-remove="${p.id}">拿掉</button></div>
      </figure>`).join('')}</div>` : '<p class="note">沒有被檢舉的照片。</p>'}
    </article>
    <p class="note">「拿掉」只會從味道牆移除，照片仍留在主人自己的美食回憶裡。</p>`;
  const done = (el, text) => { el.innerHTML = `<p class="note">${text}</p>`; };
  box.querySelectorAll('[data-ok],[data-no]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.ok || b.dataset.no, ok = !!b.dataset.ok;
    b.disabled = true;
    const { data: r, error: e } = await sb.rpc('admin_review_report', { p_report: id, p_approve: ok, p_note: null });
    if (e || !r?.ok) { b.disabled = false; return toast('沒有成功：' + (e?.message || r?.code)); }
    done(b.closest('.ad-item'), ok ? `已採用，地點已更新，回報者 +20 經驗${r.report_king_unlocked ? '，解鎖「回報之王」！' : ''}` : '已標記不採用。');
  }));
  box.querySelectorAll('[data-restore],[data-remove]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.restore || b.dataset.remove, action = b.dataset.restore ? 'restore' : 'remove';
    b.disabled = true;
    const { data: r, error: e } = await sb.rpc('admin_photo', { p_checkin: id, p_action: action });
    if (e || !r?.ok) { b.disabled = false; return toast('沒有成功：' + (e?.message || r?.code)); }
    done(b.closest('.wall-card'), action === 'restore' ? '已恢復到味道牆。' : '已從味道牆拿掉。');
  }));
}

// ───────── 共用 ─────────
export function bindNav() {
  ctx.app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.nav;
    if (t !== 'map' && map) { map.remove(); map = null; }
    t === 'home' ? ctx.home() : t === 'map' ? mapScreen() : passport();
  }));
}
export function toast(text) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 5200);
}
const ICON_LOCATE = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#7A5A3E" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
