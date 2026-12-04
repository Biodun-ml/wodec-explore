/* WODEC Explorer: a static page, no server. Data lives in data/ as small JSON files fetched as needed. */
(() => {
  "use strict";
  const NSHARD = 512, NB_SHARD = 2048;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fold = (s) => (s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  // the shard of a folded key: its first two characters, one outside a-z/0-9 written as x + its code point in hex (as the export)
  const keyN = (k, n) => [...(k + "___")].slice(0, n).map((ch) => (/[a-z0-9_]/.test(ch) ? ch : "x" + ch.codePointAt(0).toString(16))).join("");
  const key3 = (k) => keyN(k, 3);
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const dist = (k) => (k < 1 ? `${Math.max(10, Math.round(k * 100) * 10)} m` : `${k < 10 ? k.toFixed(1) : Math.round(k)} km`);
  // a country-code badge (flag emoji do not show on Windows)
  const flag = (cc) => `<span class="cc">${cc && /^[A-Z]{2}$/.test(cc) ? cc : "··"}</span>`;
  const TYPE_RANK = { city: 0, town: 1, region: 2, islands: 3, island: 4, village: 5, neighbourhood: 6, hamlet: 7, place: 8 };
  const DIRS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  const dirWord = (deg) => DIRS[Math.round(deg / 45) % 8];
  const RAD = Math.PI / 180;
  const haversine = (a, b) => { const d1 = (b.la - a.la) * RAD, d2 = (b.lo - a.lo) * RAD;
    const h = Math.sin(d1 / 2) ** 2 + Math.cos(a.la * RAD) * Math.cos(b.la * RAD) * Math.sin(d2 / 2) ** 2; return 2 * 6371.0088 * Math.asin(Math.sqrt(h)); };
  const bearing = (a, b) => { const y = Math.sin((b.lo - a.lo) * RAD) * Math.cos(b.la * RAD),
    x = Math.cos(a.la * RAD) * Math.sin(b.la * RAD) - Math.sin(a.la * RAD) * Math.cos(b.la * RAD) * Math.cos((b.lo - a.lo) * RAD);
    return (Math.atan2(y, x) / RAD + 360) % 360; };
  // the point km away in a given direction (to put a nearby place on the map without loading its card)
  const project = (a, deg, km) => { const d = km / 6371.0088, t = deg * RAD, p1 = a.la * RAD, l1 = a.lo * RAD;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
    const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return { la: p2 / RAD, lo: ((l2 / RAD + 540) % 360) - 180 }; };

  // ------------------------------------------------------------ data
  const cache = new Map();
  function getJSON(path) {
    if (!cache.has(path)) cache.set(path, fetch(path).then((r) => (r.ok ? r.json() : null)).catch(() => null));
    return cache.get(path);
  }
  const card = async (id) => ((await getJSON(`data/p/${id % NSHARD}.json`)) || {})[id];
  const label = async (id) => ((await getJSON(`data/l/${id % NSHARD}.json`)) || {})[id];
  const bandsOf = async (id) => ((await getJSON(`data/n/${id % NB_SHARD}.json`)) || {})[id] || [[], [], [], []];

  // ------------------------------------------------------------ elements
  const page = $("#page"), q = $("#q"), list = $("#suggest"), box = $("#search"), result = $("#result"), note = $("#heroNote");
  let items = [], active = -1, seq = 0, pickFor = null;   // pickFor: the place waiting for a second one to compare with

  // ------------------------------------------------------------ theme
  const isDark = () => document.documentElement.dataset.theme === "dark";   // light unless the visitor picks dark
  const savedTheme = (() => { try { return localStorage.getItem("wodec-theme"); } catch { return null; } })();
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  $("#theme").addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("wodec-theme", next); } catch { /* private window */ }
    if (map) route();   // the map has its own day and night styles
  });
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  // ------------------------------------------------------------ search
  // search files are split by size (as the export): q/_split.json lists the prefixes that were split one letter further;
  // the query reads the file of its longest prefix that was not split (a split prefix's own file holds its 40 best-known
  // places, for a query that ends exactly there). Letters outside a-z/0-9 are written x + hex + "-" in file names.
  const enc = (chars) => chars.map((ch) => (/[a-z0-9]/.test(ch) ? ch : "x" + ch.codePointAt(0).toString(16) + "-")).join("");
  // Windows cannot hold con.json, aux.json, nul.json...: such file names carry a "-" (as the export)
  const RESERVED = new Set(["con", "prn", "aux", "nul", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i) => ["com" + i, "lpt" + i])]);
  const safe = (stem) => (RESERVED.has(stem) ? stem + "-" : stem);
  let splitSet = null;
  const splits = () => splitSet || (splitSet = getJSON("data/q/_split.json").then((a) => new Set(a || [])));
  async function findNames(k) {
    if (k.length < 2) return [];
    const cs = [...k], sp = await splits();
    let j = 1;
    while (j < cs.length && sp.has(enc(cs.slice(0, j)))) j++;
    const rows = await getJSON(`data/q/${safe(enc(cs.slice(0, j)))}.json`);
    if (!rows) return [];
    let lo = 0, hi = rows.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid][0] < k) lo = mid + 1; else hi = mid; }
    const seen = new Map();
    for (let i = lo; i < rows.length && seen.size < 300; i++) {
      const r = rows[i];
      if (!r[0].startsWith(k)) break;
      const prev = seen.get(r[1]);
      if (!prev || r[0].length < prev[0].length) seen.set(r[1], r);
    }
    const out = [...seen.values()].map((r) => ({ id: r[1], key: r[0], lab: r.slice(2) }));
    // the place's own name before its other names, then the better known, then the bigger
    out.forEach((o) => { if (o.lab) { const own = fold(o.lab[0]); o.score = own === k ? 0 : own.startsWith(k) ? 1 : o.key === k ? 2 : 3; } });
    return out.filter((o) => o.lab).sort((a, b) =>
      a.score - b.score || a.lab[4] - b.lab[4] || (b.lab[5] || 0) - (a.lab[5] || 0) || (TYPE_RANK[a.lab[3]] ?? 9) - (TYPE_RANK[b.lab[3]] ?? 9));
  }
  async function findCode(raw) {
    const code = raw.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,4}$|^[A-Z0-9]{8}$/.test(code)) return null;   // airport codes have 3 or 4 characters, WODEC codes 8
    const obj = await getJSON(`data/c/${safe(key3(fold(code)))}.json`);
    const id = obj && obj[code];
    return id ? { id, code, lab: await label(id) } : null;
  }
  const top1 = async (text) => { const k = fold(text); if (k.length < 2) return null; const c = await findCode(text); if (c && c.lab) return c; return (await findNames(k))[0] || null; };
  // "did you mean": the best-known names within one or two typing slips of what was typed
  function slips(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        best = Math.min(best, cur[j]);
      }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  async function didYouMean(k) {
    if (k.length < 4) return [];
    const all = (await getJSON("data/f.json")) || [], max = k.length >= 7 ? 2 : 1, hits = [];
    for (const [name, id] of all) { const d = slips(k, name, max); if (d <= max) hits.push({ id, d }); }
    const out = await Promise.all(hits.map(async (h) => ({ ...h, lab: await label(h.id) })));
    return out.filter((o) => o.lab).sort((a, b) => a.d - b.d || a.lab[4] - b.lab[4] || (b.lab[5] || 0) - (a.lab[5] || 0)).slice(0, 5);
  }

  // what people may type besides a name: "Paris to Lyon", "Paris vs Lyon", "museums near Paris"
  const THINGS = [
    ["museums", "Museums and galleries", /museum|gallery/i], ["parks", "Parks and gardens", /^(?!.*amusement).*\b(park|garden)/i], ["beaches", "Beaches", /beach/i],
    ["castles", "Castles, palaces and forts", /castle|palace|fort/i], ["churches", "Churches and cathedrals", /church|cathedral|basilica|chapel/i],
    ["temples", "Temples and shrines", /temple|shrine|pagoda/i], ["mosques", "Mosques", /mosque/i], ["mountains", "Mountains and peaks", /mountain|peak|volcano|glacier/i],
    ["lakes", "Lakes", /lake/i], ["waterfalls", "Waterfalls", /waterfall/i], ["markets", "Markets", /market/i], ["zoos", "Zoos and aquariums", /zoo|aquarium/i],
    ["monuments", "Monuments and memorials", /monument|memorial/i], ["nature", "Nature", /^Nature/i], ["culture", "Culture and history", /^Culture|historic|ruin/i],
    ["sights", "Things to see", /./],
  ];
  const THING_WORDS = { museum: "museums", gallery: "museums", galleries: "museums", park: "parks", garden: "parks", gardens: "parks", beach: "beaches", castle: "castles",
    palace: "castles", palaces: "castles", fort: "castles", forts: "castles", church: "churches", cathedral: "churches", cathedrals: "churches", temple: "temples", shrine: "temples",
    shrines: "temples", mosque: "mosques", mountain: "mountains", peak: "mountains", peaks: "mountains", hiking: "mountains", hike: "mountains", lake: "lakes",
    waterfall: "waterfalls", market: "markets", zoo: "zoos", monument: "monuments", memorial: "monuments", memorials: "monuments", outdoors: "nature", history: "culture",
    historic: "culture", heritage: "culture", sight: "sights", landmarks: "sights", landmark: "sights", attractions: "sights", "things to do": "sights", "things to see": "sights",
    "what to see": "sights", "places to visit": "sights" };
  const thingKey = (w) => { w = w.toLowerCase().trim(); return THINGS.some((t) => t[0] === w) ? w : THING_WORDS[w] || null; };
  async function understand(raw) {
    let m = raw.match(/^\s*(?:compare\s+)?(.+?)\s+(?:vs\.?|versus|or|with|against)\s+(.+?)\s*$/i);
    if (m) { const [a, b] = await Promise.all([top1(m[1]), top1(m[2])]); if (a && b && a.id !== b.id) return { kind: "pair", a, b, verb: "Compare" }; }
    m = raw.match(/^\s*(?:from\s+)?(.+?)\s+(?:to|→|->|-)\s+(.+?)\s*$/i);
    if (m) { const [a, b] = await Promise.all([top1(m[1]), top1(m[2])]); if (a && b && a.id !== b.id) return { kind: "pair", a, b, verb: "From" }; }
    m = raw.match(/^\s*(.+?)\s+(?:near|in|around|close to)\s+(.+?)\s*$/i);
    if (m && thingKey(m[1])) { const p = await top1(m[2]); if (p) return { kind: "things", thing: thingKey(m[1]), p }; }
    return null;
  }

  async function suggest() {
    const raw = q.value.trim(), k = fold(raw), my = ++seq;
    if (k.length < 2) { close(); return; }
    const out = [];
    // everything this text could be is looked up at the same time, not one after another
    const [smart, z, code, found] = await Promise.all([
      /\s/.test(raw) ? understand(raw) : null,
      /^\d{5}$/.test(raw) ? getJSON(`data/z/${raw.slice(0, 3)}.json`) : null,
      findCode(raw),
      /^\d+$/.test(raw) ? [] : findNames(k)]);
    if (my !== seq) return;
    if (smart) out.push(smart);
    if (z && z[raw]) out.push({ kind: "zip", zip: raw, n: z[raw].length });
    if (code && code.lab) out.push({ kind: "code", ...code });
    let hint = false;
    if (!/^\d+$/.test(raw)) {
      let names = found;
      if (!names.length && !out.length) { names = await didYouMean(k); hint = names.length > 0; }
      names.slice(0, 8).forEach((o) => { if (!out.some((x) => x.id === o.id)) out.push({ kind: "place", ...o, hint }); });
    }
    if (my !== seq) return;
    items = out; active = out.length ? 0 : -1;
    render(raw, hint);
  }
  function render(raw, hint) {
    if (!items.length) {
      list.innerHTML = `<li class="empty">No place found for “${esc(raw)}”</li>`;
    } else {
      list.innerHTML = (hint ? `<li class="hint" aria-hidden="true">Did you mean</li>` : "") + items.map((it, i) => {
        if (it.kind === "zip") return `<li role="option" data-i="${i}"><span class="flag"><span class="cc zipcc">ZIP</span></span><span class="s-main"><div class="s-name">ZIP code ${esc(it.zip)}</div><div class="s-sub">${it.n} place${it.n > 1 ? "s" : ""} share this ZIP code area</div></span><span class="s-tag">US ZIP</span></li>`;
        if (it.kind === "pair") return `<li role="option" data-i="${i}" class="smart"><span class="flag"><span class="cc zipcc">${it.verb === "From" ? "→" : "⇄"}</span></span><span class="s-main"><div class="s-name">${it.verb === "From" ? `From ${esc(it.a.lab[0])} to ${esc(it.b.lab[0])}` : `${esc(it.a.lab[0])} and ${esc(it.b.lab[0])} side by side`}</div><div class="s-sub">${esc([it.a.lab[2], it.b.lab[2]].join(" · "))} · distance, direct trips, time, sights</div></span><span class="s-tag">${it.verb === "From" ? "journey" : "compare"}</span></li>`;
        if (it.kind === "things") { const t = THINGS.find((x) => x[0] === it.thing); return `<li role="option" data-i="${i}" class="smart"><span class="flag"><span class="cc zipcc">★</span></span><span class="s-main"><div class="s-name">${esc(t[1])} around ${esc(it.p.lab[0])}</div><div class="s-sub">${esc([it.p.lab[1], it.p.lab[2]].filter(Boolean).join(", "))}</div></span><span class="s-tag">things to see</span></li>`; }
        const [n, s, cc, t] = it.lab;
        const sub = [s, cc].filter(Boolean).join(", ");
        const tag = it.kind === "code" ? `code ${esc(it.code)}` : esc(t);
        return `<li role="option" data-i="${i}"><span class="flag">${flag(cc)}</span><span class="s-main"><div class="s-name">${esc(n)}</div><div class="s-sub">${esc(sub)}</div></span><span class="s-tag">${tag}</span></li>`;
      }).join("");
    }
    list.hidden = false; box.setAttribute("aria-expanded", "true");
    mark();
  }
  function mark() { [...list.querySelectorAll("li[data-i]")].forEach((li) => li.setAttribute("aria-selected", +li.dataset.i === active ? "true" : "false")); }
  function close() { list.hidden = true; box.setAttribute("aria-expanded", "false"); items = []; active = -1; }
  function choose(i) {
    const it = items[i];
    if (!it) return;
    close(); q.blur();
    if (it.kind === "zip") return go(`#/zip/${it.zip}`);
    if (it.kind === "pair") return go(`#/compare/${it.a.id}/${it.b.id}`);
    if (it.kind === "things") return go(`#/place/${it.p.id}/things/${it.thing}`);
    if (pickFor && pickFor !== it.id) { const a = pickFor; endPick(); return go(`#/compare/${a}/${it.id}`); }
    endPick();
    go(`#/place/${it.id}`);
  }
  function startPick(c) {
    pickFor = c.id; q.value = ""; q.placeholder = `Compare ${c.n} with…`; note.innerHTML = `Pick a place to put beside <strong>${esc(c.n)}</strong>. <a href="#" id="cancelPick">Cancel</a>`;
    $("#cancelPick").addEventListener("click", (e) => { e.preventDefault(); endPick(); });
    window.scrollTo({ top: 0, behavior: "smooth" }); setTimeout(() => q.focus(), 250);
  }
  function endPick() { pickFor = null; q.placeholder = "Enter a location"; note.textContent = ""; }

  let timer;
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(suggest, 70); });
  q.addEventListener("focus", () => { if (q.value.trim().length >= 2) suggest(); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && items.length) { active = (active + 1) % items.length; mark(); e.preventDefault(); }
    else if (e.key === "ArrowUp" && items.length) { active = (active - 1 + items.length) % items.length; mark(); e.preventDefault(); }
    else if (e.key === "Enter") { e.preventDefault(); if (active >= 0) choose(active); else suggest().then(() => choose(0)); }
    else if (e.key === "Escape") { close(); if (pickFor) endPick(); }
  });
  list.addEventListener("mousedown", (e) => { const li = e.target.closest("li[data-i]"); if (li) { e.preventDefault(); choose(+li.dataset.i); } });
  document.addEventListener("click", (e) => { if (!box.contains(e.target)) close(); });

  // ------------------------------------------------------------ routing (shareable links, back button)
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  window.addEventListener("hashchange", route);
  async function route() {
    const h = location.hash;
    let m = h.match(/^#\/state\/([A-Z]{2})\/(.+)$/);
    if (m) { page.classList.add("has-result"); return showState(m[1], decodeURIComponent(m[2])); }
    m = h.match(/^#\/compare\/(\d+)\/(\d+)$/);
    if (m) { page.classList.add("has-result"); return showCompare(+m[1], +m[2]); }
    m = h.match(/^#\/place\/(\d+)(?:\/things\/([a-z]+))?$/);
    if (m) { page.classList.add("has-result"); return showPlace(+m[1], "", m[2] || null); }
    m = h.match(/^#\/(zip|code|country)\/([^/]+)$/);
    if (!m) { page.classList.remove("has-result"); result.hidden = true; killMap(); return; }
    page.classList.add("has-result");
    if (m[1] === "country") return showCountry(m[2]);
    if (m[1] === "zip") return showZip(decodeURIComponent(m[2]));
    const c = await findCode(decodeURIComponent(m[2]));
    if (c) {
      const own = await card(c.id);
      showPlace(c.id, own && own.w === c.code ? `<strong>${esc(c.code)}</strong> is this place's WODEC code.`
        : `<strong>${esc(c.code)}</strong> is an airport code. This is the place it serves.`);
    }
  }

  // ------------------------------------------------------------ time and sun, worked out on the page (no outside data)
  function localTime(tz, d = new Date()) {
    try { return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d); } catch { return ""; }
  }
  function offsetMin(tz, d = new Date()) {
    try {
      const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(d).find((x) => x.type === "timeZoneName").value;
      const m = p.match(/GMT([+-])(\d{2}):?(\d{2})?/); return m ? (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0)) : 0;
    } catch { return null; }
  }
  function diffWords(mins) {
    if (mins === 0) return "same time as you";
    const h = Math.abs(mins) / 60, s = Number.isInteger(h) ? `${h} h` : `${Math.floor(h)} h ${Math.abs(mins) % 60} min`;
    return `${s} ${mins > 0 ? "ahead of" : "behind"} you`;
  }
  // the sunrise equation (as used by NOAA's simpler tables): good to a minute or two
  function sun(la, lo, d = new Date()) {
    const J = d.getTime() / 86400000 + 2440587.5, n = Math.round(J - 2451545.0 + 0.0008), Js = n - lo / 360;
    const M = (357.5291 + 0.98560028 * Js) % 360, Mr = M * RAD;
    const C = 1.9148 * Math.sin(Mr) + 0.02 * Math.sin(2 * Mr) + 0.0003 * Math.sin(3 * Mr), L = ((M + C + 180 + 102.9372) % 360) * RAD;
    const Jt = 2451545 + Js + 0.0053 * Math.sin(Mr) - 0.0069 * Math.sin(2 * L), dec = Math.asin(Math.sin(L) * Math.sin(23.4397 * RAD));
    const cw = (Math.sin(-0.833 * RAD) - Math.sin(la * RAD) * Math.sin(dec)) / (Math.cos(la * RAD) * Math.cos(dec));
    if (cw > 1) return { polar: "night" };
    if (cw < -1) return { polar: "day" };
    const w = Math.acos(cw) / RAD / 360, ms = (j) => new Date((j - 2440587.5) * 86400000);
    return { rise: ms(Jt - w), set: ms(Jt + w), hours: (2 * w * 24) };
  }
  function sunLine(c) {
    const s = sun(c.la, c.lo);
    if (s.polar) return s.polar === "day" ? "The sun does not set today" : "The sun does not rise today";
    return `${localTime(c.tz, s.rise)} <small>rise</small> · ${localTime(c.tz, s.set)} <small>set</small>`;
  }
  function coords(la, lo) {
    return `${Math.abs(la).toFixed(4)}° ${la >= 0 ? "N" : "S"}, ${Math.abs(lo).toFixed(4)}° ${lo >= 0 ? "E" : "W"}`;
  }
  function codeLink(scheme, code) {
    if (scheme === "GeoNames") return `https://www.geonames.org/${encodeURIComponent(code)}`;
    if (scheme === "Wikidata") return `https://www.wikidata.org/wiki/${encodeURIComponent(code)}`;
    return null;
  }

  // ------------------------------------------------------------ points of interest (Wikidata, GeoNames): stored once, in half-degree squares
  const CAT = {
    "Culture & Heritage": ["culture", "Culture and history"], "Sights & Landmarks": ["sights", "Landmarks"], "Nature & Outdoors": ["nature", "Nature"],
    "Activities & Adventure": ["active", "Activities"], "Fun & Games": ["fun", "Fun"], "Shopping & Markets": ["shop", "Markets and shops"], "Shows": ["shows", "Shows"],
    "Wellness": ["well", "Wellness"], "Nightlife": ["night", "Nightlife"], "Food & Drink": ["food", "Food and drink"],
  };
  const catOf = (c) => CAT[c] || ["other", c];
  async function poisAround(c) {
    const types = (await getJSON("data/t/types.json")) || [];
    const big = c.t === "city" && (c.pop || 0) > 500000;
    const get = async (r) => {
      const dLa = r / 111, dLo = r / (111 * Math.max(0.15, Math.cos(c.la * RAD))), tiles = [];
      for (let y = Math.floor((c.la - dLa) * 2); y <= Math.floor((c.la + dLa) * 2); y++)
        for (let x = Math.floor((c.lo - dLo) * 2); x <= Math.floor((c.lo + dLo) * 2); x++) tiles.push(getJSON(`data/t/${y}_${x}.json`));
      const out = [];
      (await Promise.all(tiles)).forEach((t) => (t || []).forEach(([n, ti, la, lo, fame, wiki]) => {
        const p = { la, lo }, km = haversine(c, p);
        if (km > r) return;
        const [cat, ty] = types[ti] || ["", ""];
        out.push({ n, cat, ty, la, lo, fame, wiki, km, deg: bearing(c, p), score: Math.log1p(fame) * 10 + (fame ? 3 : 0) - km * (12 / r) });
      }));
      return out.sort((a, b) => b.score - a.score);
    };
    let r = big ? 15 : 10, out = await get(r);
    if (out.length < 6) { r = 25; out = await get(r); }
    return { r, pois: out };
  }

  // ------------------------------------------------------------ the map: MapLibre with OpenFreeMap's open map, 3D buildings and a globe
  let map = null;
  function killMap() { if (map) { try { map.remove(); } catch { /* gone */ } map = null; } }
  function makeMap(el, centre, zoom) {
    killMap();
    if (typeof maplibregl === "undefined") { el.innerHTML = `<p class="mapfail">The map could not load. Check the connection and reload.</p>`; return null; }
    try {
      map = new maplibregl.Map({ container: el, style: `https://tiles.openfreemap.org/styles/${isDark() ? "dark" : "liberty"}`, center: [centre.lo, centre.la],
        zoom, attributionControl: { compact: true }, cooperativeGestures: true, maxPitch: 75 });
    } catch { el.innerHTML = `<p class="mapfail">This browser cannot draw the map (WebGL is off).</p>`; return null; }
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    const bar = document.createElement("div");
    bar.className = "mapbar";
    bar.innerHTML = `<button type="button" data-v="3d" aria-pressed="false" title="Tilt the map and raise the buildings">3D</button><button type="button" data-v="globe" aria-pressed="false" title="See it on the globe">Globe</button>`;
    el.appendChild(bar);
    const m = map;
    bar.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b || !m) return;
      const on = b.getAttribute("aria-pressed") !== "true";
      bar.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", "false"));
      if (b.dataset.v === "3d") {
        m.setProjection({ type: "mercator" });
        if (on) { ensureBuildings(m); m.easeTo({ pitch: 62, bearing: -20, zoom: Math.max(m.getZoom(), 15.2), center: m.__home, duration: 1600 }); }
        else m.easeTo({ pitch: 0, bearing: 0, zoom: m.__homeZoom, center: m.__home, duration: 1000 });
      } else {
        if (on) { m.setProjection({ type: "globe" }); m.easeTo({ pitch: 0, bearing: 0, zoom: 2.2, center: m.__home, duration: 1600 }); }
        else { m.setProjection({ type: "mercator" }); m.easeTo({ zoom: m.__homeZoom, center: m.__home, duration: 1000 }); }
      }
      b.setAttribute("aria-pressed", String(on));
    });
    m.__home = [centre.lo, centre.la]; m.__homeZoom = zoom;
    return m;
  }
  // the day style has 3D buildings; the night style gets the same, drawn from the same open building heights
  function ensureBuildings(m) {
    if (m.getLayer("building-3d") || m.getLayer("wodec-3d")) return;
    const src = Object.keys(m.getStyle().sources).find((s) => s === "openmaptiles");
    if (!src) return;
    m.addLayer({ id: "wodec-3d", type: "fill-extrusion", source: src, "source-layer": "building", minzoom: 13,
      paint: { "fill-extrusion-color": isDark() ? "#2b3f4c" : "#d9cfbd", "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0], "fill-extrusion-opacity": 0.85 } });
  }
  const pinEl = (cls, text) => { const d = document.createElement("div"); d.className = `pin ${cls}`; if (text) d.innerHTML = `<span>${esc(text)}</span>`; return d; };
  function whenReady(m, fn) { if (!m) return; if (m.loaded() && m.isStyleLoaded()) fn(); else m.once("load", fn); }
  function setPoints(m, id, feats, color, radius) {
    whenReady(m, () => {
      const data = { type: "FeatureCollection", features: feats.map((f) => ({ type: "Feature", properties: f.props, geometry: { type: "Point", coordinates: [f.lo, f.la] } })) };
      if (m.getSource(id)) { m.getSource(id).setData(data); return; }
      m.addSource(id, { type: "geojson", data });
      m.addLayer({ id, type: "circle", source: id, paint: { "circle-radius": radius, "circle-color": color, "circle-stroke-color": isDark() ? "#0e1a22" : "#ffffff", "circle-stroke-width": 2 } });
      const pop = new maplibregl.Popup({ closeButton: false, offset: 10, className: "mpop" });
      m.on("mouseenter", id, (e) => { m.getCanvas().style.cursor = "pointer"; const p = e.features[0].properties; pop.setLngLat(e.features[0].geometry.coordinates).setHTML(`<strong>${esc(p.n)}</strong>${p.s ? `<br><small>${esc(p.s)}</small>` : ""}`).addTo(m); });
      m.on("mouseleave", id, () => { m.getCanvas().style.cursor = ""; pop.remove(); });
      m.on("click", id, (e) => { const p = e.features[0].properties; if (p.go) go(p.go); else if (p.i !== undefined) document.dispatchEvent(new CustomEvent("poi-pick", { detail: +p.i })); });
    });
  }

  // ------------------------------------------------------------ a place
  const WHERE_TYPE = { neighbourhood: "Neighbourhood", region: "Region", islands: "Islands", island: "Island" };
  async function showPlace(id, banner = "", thing = null) {
    const c = await card(id);
    if (!c) { result.hidden = false; result.innerHTML = `<div class="panel">We could not find that place in this demo.</div>`; return; }
    c.id = id;
    document.title = `${c.n} · WODEC Explorer`;
    const where = [c.t === "region" ? null : c.s, c.c].filter(Boolean).join(", ");
    const capBadge = c.cap === "country" ? `<span class="badge cap">capital of ${esc(c.c)}</span>` : c.cap === "state" ? `<span class="badge cap">capital of ${esc(c.s)}</span>` : "";
    const facts = [];
    if (c.pop) facts.push(["Population", fmt(c.pop)]);
    if (c.tz) {
      const off = offsetMin(c.tz), mine = -new Date().getTimezoneOffset();
      facts.push(["Local time", `<span data-clock="${esc(c.tz)}">${localTime(c.tz)}</span> <small>${off === null ? "" : esc(diffWords(off - mine))}</small>`]);
      facts.push(["Sun today", sunLine(c)]);
    }
    facts.push(["Coordinates", `<small class="co">${coords(c.la, c.lo)}</small>`]);

    const secs = [];
    if (c.air || c.go) {
      const rows = [], air = c.air || {}, g = c.go || {};
      const apChip = (iata) => `<span class="chip go mono" data-code="${esc(iata)}">${esc(iata)}</span>`;
      const row = (k, v) => rows.push(`<li><span class="k">${k}</span><span>${v}</span></li>`);
      const none = `<span class="meta">No data found</span>`;
      if (air.group) row("Airports", `${apChip(air.group[0])} <span class="meta">${esc(air.group[1])}</span>`);
      (air.serves || []).forEach(([iata, icao, name, km]) => row("Airport", `${apChip(iata)} ${esc(name)} <span class="meta">· ${km} km</span>`));
      if (g.ap && !(air.serves || []).some((s) => s[0] === g.ap[0])) row("Airport", `${apChip(g.ap[0])} ${esc(g.ap[1])} <span class="meta">· ${dist(g.ap[2])}${g.ap[3] ? ` · in ${esc(g.ap[3])}` : ""}</span>`);
      if (g.own) row(`Airport in ${esc(c.c)}`, `<span class="chip mono">${esc(g.own[0])}</span> ${esc(g.own[1])} <span class="meta">· ${dist(g.own[2])}${g.own[3] ? "" : " · no flights now"}</span>`);
      row("Train station", g.rail ? `${esc(g.rail[0])} <span class="meta">· ${dist(g.rail[1])}</span>` : none);
      row("Bus and tram stops", g.stop && g.stop[3] ? `${fmt(g.stop[3])} within a short walk` : g.stop ? `${esc(g.stop[0])} <span class="meta">· ${dist(g.stop[1])}</span>` : none);
      secs.push(`<div class="panel sec"><h3>Getting there</h3><ul class="list kv">${rows.join("")}</ul><p class="note">Distances in a straight line.</p></div>`);
    }
    if (c.zip) {
      const shown = c.zip.slice(0, 12);
      secs.push(`<div class="panel sec"><h3>ZIP codes</h3><div class="chips">${shown.map(([z, pct, main]) =>
        `<span class="chip go mono${main ? " main" : ""}" data-zip="${esc(z)}" title="${main ? "Main ZIP code · " : ""}${pct}% of ${esc(c.n)}'s land">${esc(z)}${pct < 100 ? `<small>${Math.round(pct) || "<1"}%</small>` : ""}</span>`).join("")}</div>
        ${c.zip.length > 12 ? `<p class="note">and ${c.zip.length - 12} more</p>` : ""}
        <p class="note">${c.ziptown ? "ZIP code areas covering this town or township. " : ""}The first is the main one; each figure is the share of the place's land.</p></div>`);
    } else if (c.zp) {
      secs.push(`<div class="panel sec"><h3>ZIP code</h3><div class="chips"><span class="chip go mono main" data-zip="${esc(c.zp)}">${esc(c.zp)}</span></div><p class="note">The ZIP code area this place's point lies in.</p></div>`);
    }
    if (c.alt) {
      secs.push(`<div class="panel sec"><h3>Also known as</h3><div class="chips">${c.alt.map(([n, lang, hist]) =>
        `<span class="chip">${esc(n)}${lang ? `<small>${esc(lang)}</small>` : ""}${hist ? "<small>formerly</small>" : ""}</span>`).join("")}</div></div>`);
    }
    if (c.codes) {
      secs.push(`<div class="panel sec"><h3>Same place in other systems</h3><ul class="list">${c.codes.map(([s, code]) => {
        const href = codeLink(s, code);
        return `<li><span>${esc(s)}</span>${href ? `<a class="ext mono" href="${href}" target="_blank" rel="noopener">${esc(code)} ↗</a>` : `<span class="meta mono">${esc(code)}</span>`}</li>`;
      }).join("")}</ul></div>`);
    }

    result.hidden = false;
    result.innerHTML = `
      ${banner ? `<div class="banner">${banner}</div>` : ""}
      <div class="panel ident">
        <div class="ident-top">
          <div class="kicker"><span class="badge">WODEC code</span><span class="badge">${esc(WHERE_TYPE[c.t] || c.t)}</span>${capBadge}</div>
          <div class="ident-actions"><button type="button" id="compare">Compare with…</button><button type="button" id="copy">Copy code</button><button type="button" id="share">Copy link</button></div>
        </div>
        ${anatomy(c)}
        ${c.d ? `<p class="desc">${esc(c.d)}</p>` : ""}
        ${ladder([["Continent", c.ct], ["Region", c.rg], ["Country", c.c, `#/country/${c.cc}`, c.cc], ["State", c.s, c.s ? `#/state/${c.cc}/${encodeURIComponent(c.s)}` : null],
                  ["County or district", c.co], [WHERE_TYPE[c.t] || c.t, c.n, null, null, true]])}
      </div>
      <div class="grid">
        <div class="panel">
          <h2 class="place">${esc(c.n)}</h2>
          <p class="where">${esc(where)}</p>
          <div class="facts">${facts.map(([k, v]) => `<div class="fact"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("")}</div>
        </div>
        <div class="map" id="map" role="region" aria-label="Map of ${esc(c.n)}"></div>
      </div>
      <section class="panel things" id="things" aria-label="Things to see around ${esc(c.n)}"></section>
      <section class="panel near" id="nearby" aria-label="Places around ${esc(c.n)}"></section>
      <div class="sections">${secs.join("")}</div>`;
    if (!thing) result.scrollIntoView({ behavior: "smooth", block: "start" });

    const copied = (btn, text, done) => navigator.clipboard?.writeText(text).then(() => { btn.textContent = done; btn.classList.add("done"); });
    $("#copy").addEventListener("click", (e) => copied(e.currentTarget, c.w, "Code copied"));
    $("#share").addEventListener("click", (e) => copied(e.currentTarget, location.href, "Link copied"));
    $("#compare").addEventListener("click", () => startPick(c));
    const zoom = { region: 6, islands: 7, island: 9, city: 11, town: 12 }[c.t] || 13;
    const m = makeMap($("#map"), c, zoom);
    if (m) new maplibregl.Marker({ element: pinEl("here", c.n), anchor: "bottom" }).setLngLat([c.lo, c.la]).addTo(m);
    renderThings(c, $("#things"), m, thing);
    renderNearby(c, $("#nearby"), m);
  }

  // things to see: a filter by kind, a short list in order of fame and nearness, the same points on the map
  async function renderThings(c, el, m, thing) {
    const { r, pois } = await poisAround(c);
    if (!el.isConnected) return;
    if (!pois.length) { el.innerHTML = `<h3>Things to see around ${esc(c.n)}</h3><p class="note">No landmarks within ${r} km in the open data we use (Wikidata and GeoNames).</p>`; return; }
    const cats = [...new Set(pois.map((p) => p.cat))].sort((a, b) => pois.filter((p) => p.cat === b).length - pois.filter((p) => p.cat === a).length);
    const T = thing ? THINGS.find((t) => t[0] === thing) : null;
    let filter = T && T[0] !== "sights" ? { re: T[2], name: T[1] } : null, shown = 12;
    const color = (cat) => `var(--c-${catOf(cat)[0]})`;
    const colorHex = ["match", ["get", "k"], ...Object.values(CAT).flatMap(([k]) => [k, css(`--c-${k}`) || "#888"]), css("--c-other") || "#888"];
    function pick() { return pois.filter((p) => !filter || (filter.cat ? p.cat === filter.cat : filter.re.test(`${p.cat} ${p.ty}`))); }
    function draw() {
      const ps = pick(), top = ps.slice(0, shown);
      el.innerHTML = `
        <div class="near-head"><h3>Things to see around ${esc(c.n)}</h3><span class="meta">${fmt(ps.length)} within ${r} km${filter ? ` · ${esc(filter.name)}` : ""}</span></div>
        <div class="chips filt" role="group" aria-label="Show only">
          <button type="button" class="chip go${filter ? "" : " main"}" data-cat="">All</button>
          ${filter && filter.re ? `<button type="button" class="chip go main" data-cat="__kw">${esc(filter.name)}</button>` : ""}
          ${cats.map((k) => `<button type="button" class="chip go${filter && filter.cat === k ? " main" : ""}" data-cat="${esc(k)}"><i class="dot" style="background:${color(k)}"></i>${esc(catOf(k)[1])}</button>`).join("")}
        </div>
        ${top.length ? `<ol class="poilist">${top.map((p, i) => `
          <li data-i="${i}"><button type="button"><i class="dot" style="background:${color(p.cat)}"></i>
            <span class="pmain"><span class="pname">${esc(p.n)}</span><span class="psub">${esc(p.ty)} · ${dist(p.km)} ${dirWord(p.deg)}</span></span></button>
            ${p.wiki ? `<a class="ext" href="https://en.wikipedia.org/wiki/${encodeURIComponent(p.wiki)}" target="_blank" rel="noopener" title="Read about it on Wikipedia">Wikipedia ↗</a>` : ""}</li>`).join("")}</ol>`
          : `<p class="note">None of this kind within ${r} km.</p>`}
        ${ps.length > shown ? `<button type="button" class="more" id="poimore">Show more</button>` : ""}
        <p class="note">Landmarks from Wikidata and GeoNames, best known first (how many Wikipedia languages write about them), nearer ones first among equals.</p>`;
      if (m) setPoints(m, "pois", top.map((p, i) => ({ la: p.la, lo: p.lo, props: { n: p.n, s: `${p.ty} · ${dist(p.km)}`, k: catOf(p.cat)[0], i } })), colorHex, 6);
    }
    el.addEventListener("click", (e) => {
      const f = e.target.closest("[data-cat]");
      if (f) { const v = f.dataset.cat; if (v === "__kw") return; filter = v ? { cat: v, name: catOf(v)[1] } : null; shown = 12; draw(); return; }
      if (e.target.id === "poimore") { shown += 18; draw(); return; }
      const li = e.target.closest(".poilist li > button");
      if (li) focusPoi(+li.parentElement.dataset.i);
    });
    function focusPoi(i) {
      const p = pick()[i]; if (!p) return;
      el.querySelectorAll(".poilist li").forEach((x) => x.classList.toggle("sel", +x.dataset.i === i));
      if (m) m.flyTo({ center: [p.lo, p.la], zoom: Math.max(m.getZoom(), 14.5), duration: 1200 });
    }
    document.addEventListener("poi-pick", (e) => { if (el.isConnected) { focusPoi(e.detail); el.querySelector(`.poilist li[data-i="${e.detail}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }); } });
    draw();
    if (thing) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ------------------------------------------------------------ places around: pick a distance, then a compass and a route list, in sync
  const NMODE = { rail: ["Train", "rail"], metro: ["Metro", "rail"], tram: ["Tram", "rail"], funicular: ["Funicular", "rail"], cable: ["Cable car", "rail"],
                  bus: ["Bus", "bus"], coach: ["Coach", "bus"], ferry: ["Ferry", "ferry"], other: ["Public transport", "bus"] };
  const BANDS = [[0, 10, "10 km", "within 10 km"], [10, 20, "20 km", "10 to 20 km away"], [20, 50, "50 km", "20 to 50 km away"], [50, 100, "100 km", "50 to 100 km away"]];
  const minsTxt = (m) => (m < 5 ? "under 5 min" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")} min`);
  const tripOf = (lk) => (lk ? { mode: lk[0], min: lk[1], from: lk[2], to: lk[3], label: (NMODE[lk[0]] || NMODE.other)[0], cls: (NMODE[lk[0]] || NMODE.other)[1] } : null);
  async function renderNearby(c, el, m) {
    const raw = await bandsOf(c.id);
    if (!el.isConnected) return;
    const bands = raw.map((b) => b.map(([id, n, t, km, deg, abroad, lin, lout]) => {
      const inn = tripOf(lin), out = tripOf(lout), pt = project(c, deg, km);
      return { id, n, t, km, deg, dir: dirWord(deg), abroad, inn, out, walk: km < 1.5, la: pt.la, lo: pt.lo,
               cls: km < 1.5 ? "walk" : inn ? inn.cls : out ? out.cls : "none" };
    }));
    if (!bands.some((b) => b.length)) { el.remove(); return; }
    let band = bands.findIndex((b) => b.length);
    const direct = bands.flat().filter((p) => p.out).sort((a, b) => a.out.min - b.out.min);
    function draw() {
      const ps = bands[band], [b0, b1, , words] = BANDS[band];
      el.innerHTML = `
        <div class="near-head"><h3>Places around ${esc(c.n)}</h3>
          <div class="seg-ctl" role="tablist" aria-label="How far">${BANDS.map(([, , lab, w], i) =>
            `<button type="button" role="tab" aria-selected="${i === band}" data-b="${i}" ${bands[i].length ? "" : "disabled"} title="${w}">${lab}<small>${bands[i].length}</small></button>`).join("")}</div></div>
        <div class="near-key"><span class="k rail"><i></i>Train</span><span class="k bus"><i></i>Bus</span><span class="k ferry"><i></i>Ferry</span><span class="k none"><i></i>No direct link</span></div>
        <div class="near-grid">
          <svg class="compass" viewBox="0 0 780 600" role="img" aria-label="The best-known places ${words} from ${esc(c.n)}, by direction and distance">${compass(ps, b0, b1)}</svg>
          <ul class="nlist">${ps.map((p, i) => row(p, i)).join("")}</ul>
        </div>
        <p class="note">Showing the best-known places ${words}${band ? "; nearer places are on the smaller distances" : ""}. Arrows and lines point from ${esc(c.n)} towards each place; distances in a straight line. Trips are direct (no changes), from open public timetables, which we hold for some countries only.</p>
        ${direct.length ? `<div class="direct"><h3>Direct from ${esc(c.n)}</h3><div class="chips">${direct.slice(0, 14).map((p) =>
          `<a class="chip go" href="#/place/${p.id}"><i class="dot ${p.out.cls}"></i>${esc(p.n)}<small>${p.out.label} · ${minsTxt(p.out.min)}</small></a>`).join("")}</div></div>` : ""}`;
      wire(ps);
      if (m) setPoints(m, "near", ps.map((p) => ({ la: p.la, lo: p.lo, props: { n: p.n, s: `${p.km} km ${p.dir}${p.inn ? ` · ${p.inn.label} ${minsTxt(p.inn.min)}` : ""}`, go: `#/place/${p.id}` } })), css("--rail") || "#24477d", 7);
      if (m && band > 0) whenReady(m, () => { const pts = ps.concat([{ la: c.la, lo: c.lo }]); const b = new maplibregl.LngLatBounds(); pts.forEach((p) => b.extend([p.lo, p.la])); m.fitBounds(b, { padding: 48, duration: 900, maxZoom: 12 }); });
    }
    function compass(ps, b0, b1) {
      const C = 300, CX = 390, R = 220, sc = (km) => (km / b1) * R;
      let g = "";
      if (b0) g += `<circle class="inner" cx="${CX}" cy="${C}" r="${sc(b0)}"/><text class="ringlabel" x="${CX}" y="${C - sc(b0) + 22}" text-anchor="middle">closer: see ${BANDS[BANDS.findIndex((x) => x[1] === b0)][2]}</text>`;
      [b0 ? b0 : b1 / 4, b0 ? (b0 + b1) / 2 : b1 / 2, b0 ? null : (3 * b1) / 4, b1].filter(Boolean).forEach((k) => { g += `<circle class="ring" cx="${CX}" cy="${C}" r="${sc(k)}"/><text class="ringlabel" x="${CX + 4}" y="${C + sc(k) - 5}">${Math.round(k * 10) / 10} km</text>`; });
      [["N", 0], ["E", 90], ["S", 180], ["W", 270]].forEach(([l, d]) => { const r = R + 22, a = (d - 90) * RAD;
        g += `<text class="cardinal ${l === "N" ? "n" : ""}" x="${CX + r * Math.cos(a)}" y="${C + r * Math.sin(a) + 6}" text-anchor="middle">${l}</text>`; });
      ps.forEach((p, i) => { const a = (p.deg - 90) * RAD; p.x = CX + sc(p.km) * Math.cos(a); p.y = C + sc(p.km) * Math.sin(a);
        g += `<line class="spoke ${p.cls}" data-i="${i}" x1="${CX}" y1="${C}" x2="${p.x}" y2="${p.y}"/>`; });
      const W = 196, H = 56, GAP = 10;     // labels in two columns so places in the same direction never overlap
      [["L", ps.filter((p) => p.x < CX)], ["R", ps.filter((p) => p.x >= CX)]].forEach(([side, xs]) => {
        xs.sort((a, b) => a.y - b.y); let last = -1e9;
        xs.forEach((p) => { p.ly = Math.max(p.y - H / 2, last + GAP); last = p.ly + H; });
        const over = last - 592; if (over > 0) xs.forEach((p) => (p.ly -= over));
        const under = 8 - Math.min(...xs.map((p) => p.ly)); if (under > 0) xs.forEach((p) => (p.ly += under));
        xs.forEach((p) => { p.lx = side === "L" ? 6 : 780 - 6 - W; p.side = side; });
      });
      ps.forEach((p, i) => { const ax = p.side === "L" ? p.lx + W : p.lx, ay = p.ly + H / 2, mx = p.side === "L" ? ax + 16 : ax - 16, t = p.inn || p.out;
        g += `<g class="node ${p.cls}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(p.n)}, ${p.km} km ${p.dir}${t ? ", " + t.label + " " + minsTxt(t.min) : ""}">
          <polyline class="leader" points="${p.x},${p.y} ${mx},${ay} ${ax},${ay}"/><circle class="dot" cx="${p.x}" cy="${p.y}" r="8"/>
          <rect class="pill" x="${p.lx}" y="${p.ly}" width="${W}" height="${H}" rx="12"/>
          <text x="${p.lx + 14}" y="${p.ly + 24}">${esc(p.n.length > 18 ? p.n.slice(0, 17) + "…" : p.n)}</text>
          <text class="t2" x="${p.lx + 14}" y="${p.ly + 44}">${p.walk ? "short walk" : t ? t.label + " · " + minsTxt(t.min) : "no direct link"} · ${p.km} km</text></g>`; });
      g += `<g class="centre"><circle cx="${CX}" cy="${C}" r="11"/><circle cx="${CX}" cy="${C}" r="18" class="halo"/><text x="${CX}" y="${C + 38}" text-anchor="middle">${esc(c.n)}</text></g>`;
      return g;
    }
    const arrow = (deg) => `<svg viewBox="0 0 24 24" style="transform:rotate(${deg}deg)" aria-hidden="true"><path d="M12 20V4M6 10l6-6 6 6"/></svg>`;
    const chip = (p) => { const t = p.inn || p.out; return p.walk ? `<span class="mchip walk">Short walk</span>` : t ? `<span class="mchip ${t.cls}">${t.label} · ${minsTxt(t.min)}</span>` : `<span class="mchip none">No direct bus or train</span>`; };
    const route2 = (t, a, b, lead) => `<ol class="route ${t.cls}"><li><div class="stop">${esc(t.from || a)}</div><div class="rmeta">${lead} ${esc(a)}</div></li>
          <li><div class="stop">${esc(t.to || b)}</div><div class="rmeta">Arrive in ${esc(b)} · ${t.label}, ${minsTxt(t.min)}, direct</div></li></ol>`;
    const branch = (p) => (p.walk ? `<p class="nnote">${esc(p.n)} is ${p.km} km away: close enough to walk.</p>` : "")
      + (p.inn ? `<h4>Getting here</h4>${route2(p.inn, p.n, c.n, "Leave from")}` : "")
      + (p.out ? `<h4>Going there</h4>${route2(p.out, c.n, p.n, "Leave from")}` : "")
      + (!p.walk && !p.inn && !p.out ? `<p class="nnote">The open timetables we use show no direct bus, tram, train or ferry between ${esc(p.n)} and ${esc(c.n)}.</p>` : "");
    const row = (p, i) => `
      <li class="nrow" data-i="${i}"><button type="button" aria-expanded="false">
        <span class="narrow">${arrow(p.deg)}</span>
        <span class="nmain"><span class="nname">${esc(p.n)}</span><span class="nwhere">${p.km} km ${p.dir}${p.abroad ? " · " + flag(p.abroad) : ""}</span></span>
        <span class="nright">${chip(p)}<span class="nchev" aria-hidden="true">›</span></span></button>
        <div class="nbranch">${branch(p)}<div class="nacts"><a class="nopen" href="#/place/${p.id}">Open ${esc(p.n)} →</a><a class="nopen" href="#/compare/${c.id}/${p.id}">Compare side by side →</a></div></div></li>`;
    function wire(ps) {
      const svgEl = el.querySelector(".compass");
      function pick(i, scroll) {
        svgEl.classList.add("dim");
        svgEl.querySelectorAll("[data-i]").forEach((x) => x.classList.toggle("sel", +x.dataset.i === i));
        el.querySelectorAll(".nrow").forEach((r) => { const on = +r.dataset.i === i; r.classList.toggle("open", on); r.querySelector("button").setAttribute("aria-expanded", on); });
        if (scroll) el.querySelector(`.nrow[data-i="${i}"]`).scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
      svgEl.addEventListener("click", (e) => { const n = e.target.closest("[data-i]"); if (n) pick(+n.dataset.i, true); });
      svgEl.addEventListener("keydown", (e) => { const n = e.target.closest(".node"); if (n && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(+n.dataset.i, true); } });
      el.querySelector(".nlist").addEventListener("click", (e) => { const b = e.target.closest(".nrow > button"); if (!b) return;
        const r = b.parentElement; if (r.classList.contains("open")) { r.classList.remove("open"); b.setAttribute("aria-expanded", false); svgEl.classList.remove("dim"); svgEl.querySelectorAll(".sel").forEach((x) => x.classList.remove("sel")); } else pick(+r.dataset.i, false); });
      const first = ps.findIndex((p) => p.inn || p.out);
      if (first >= 0) pick(first, false);
    }
    el.addEventListener("click", (e) => { const b = e.target.closest("[data-b]"); if (b && !b.disabled) { band = +b.dataset.b; draw(); } });
    draw();
  }

  // ------------------------------------------------------------ two places side by side (also "from A to B")
  async function showCompare(ia, ib) {
    const [a, b] = await Promise.all([card(ia), card(ib)]);
    if (!a || !b) { result.hidden = false; result.innerHTML = `<div class="panel">We could not find one of those places in this demo.</div>`; return; }
    a.id = ia; b.id = ib;
    document.title = `${a.n} and ${b.n} · WODEC Explorer`;
    const km = haversine(a, b), deg = bearing(a, b);
    const bands = await bandsOf(ia);
    const hit = bands.flat().find((x) => x[0] === ib);
    const there = hit ? tripOf(hit[7]) : null, back = hit ? tripOf(hit[6]) : null;
    const mine = -new Date().getTimezoneOffset(), oa = a.tz ? offsetMin(a.tz) : null, ob = b.tz ? offsetMin(b.tz) : null;
    const tdiff = oa !== null && ob !== null ? ob - oa : null;
    const trip = (t, x, y) => `<div class="trip ${t.cls}"><span class="mchip ${t.cls}">${t.label} · ${minsTxt(t.min)}</span> <span>from <strong>${esc(t.from || x)}</strong> in ${esc(x)} to <strong>${esc(t.to || y)}</strong> in ${esc(y)}, direct</span></div>`;
    const ap = (c) => (c.go && c.go.ap ? `<span class="chip go mono" data-code="${esc(c.go.ap[0])}">${esc(c.go.ap[0])}</span> ${esc(c.go.ap[1])} <span class="meta">· ${dist(c.go.ap[2])}</span>` : `<span class="meta">No data found</span>`);
    const [pa, pb] = await Promise.all([poisAround(a), poisAround(b)]);
    const sights = (x) => (x.pois.length ? x.pois.slice(0, 4).map((p) => esc(p.n)).join(" · ") : `<span class="meta">None in the open data</span>`);
    const rows = [
      ["WODEC code", (c) => `<span class="mono wcode">${esc(c.w.slice(0, 4))}<span>${esc(c.w.slice(4, 6))}</span><b>${esc(c.w.slice(6))}</b></span>`],
      ["Kind of place", (c) => esc(WHERE_TYPE[c.t] || c.t) + (c.cap ? ` <span class="badge cap">${c.cap === "country" ? "national capital" : "state capital"}</span>` : "")],
      ["Where", (c) => `${esc([c.s, c.c].filter(Boolean).join(", "))}`],
      ["Population", (c) => (c.pop ? fmt(c.pop) : `<span class="meta">not recorded</span>`)],
      ["Local time now", (c) => (c.tz ? `${localTime(c.tz)} <small class="meta">${esc(diffWords(offsetMin(c.tz) - mine))}</small>` : "")],
      ["Sun today", (c) => (c.tz ? sunLine(c) : "")],
      ["Nearest airport", ap],
      ["Train station", (c) => (c.go && c.go.rail ? `${esc(c.go.rail[0])} <span class="meta">· ${dist(c.go.rail[1])}</span>` : `<span class="meta">No data found</span>`)],
      ["Best-known sights", (c) => sights(c === a ? pa : pb)],
    ];
    result.hidden = false;
    result.innerHTML = `
      <div class="panel cmp-head">
        <div class="kicker"><span class="badge plain">Side by side</span></div>
        <h2 class="place">${esc(a.n)} <span class="amp">and</span> ${esc(b.n)}</h2>
        <div class="between">
          <div class="bstat"><div class="k">Apart</div><div class="v">${fmt(Math.round(km))} km</div><small>in a straight line</small></div>
          <div class="bstat"><div class="k">Direction</div><div class="v">${dirWord(deg)}</div><small>${esc(b.n)} from ${esc(a.n)}</small></div>
          <div class="bstat"><div class="k">Time difference</div><div class="v">${tdiff === null ? "—" : tdiff === 0 ? "none" : `${tdiff > 0 ? "+" : "−"}${Math.abs(tdiff) / 60} h`}</div><small>${tdiff ? `${esc(b.n)} is ${tdiff > 0 ? "ahead" : "behind"}` : "same clock"}</small></div>
        </div>
        <div class="journey"><h3>Getting from one to the other</h3>
          ${there ? trip(there, a.n, b.n) : ""}${back ? trip(back, b.n, a.n) : ""}
          ${!there && !back ? `<p class="nnote">${km <= 100 ? "The open timetables we use show no direct bus, tram, train or ferry between them." : `They are ${fmt(Math.round(km))} km apart; this demo checks direct buses and trains up to 100 km.`}${a.go && b.go && a.go.ap && b.go.ap && km > 300 && a.go.ap[0] !== b.go.ap[0] ? ` Nearest airports: <strong class="mono">${esc(a.go.ap[0])}</strong> and <strong class="mono">${esc(b.go.ap[0])}</strong>.` : ""}</p>` : ""}
        </div>
        <div class="ident-actions"><a class="btn" href="#/compare/${ib}/${ia}">Swap</a><a class="btn" href="#/place/${ia}">Open ${esc(a.n)}</a><a class="btn" href="#/place/${ib}">Open ${esc(b.n)}</a></div>
      </div>
      <div class="map tall" id="map" role="region" aria-label="Map of ${esc(a.n)} and ${esc(b.n)}"></div>
      <div class="panel cmp"><table><thead><tr><th></th><th>${flag(a.cc)} ${esc(a.n)}</th><th>${flag(b.cc)} ${esc(b.n)}</th></tr></thead>
        <tbody>${rows.map(([k, f]) => `<tr><th scope="row">${k}</th><td>${f(a)}</td><td>${f(b)}</td></tr>`).join("")}</tbody></table></div>`;
    result.scrollIntoView({ behavior: "smooth", block: "start" });
    const m = makeMap($("#map"), { la: (a.la + b.la) / 2, lo: (a.lo + b.lo) / 2 }, 6);
    if (!m) return;
    new maplibregl.Marker({ element: pinEl("here", a.n), anchor: "bottom" }).setLngLat([a.lo, a.la]).addTo(m);
    new maplibregl.Marker({ element: pinEl("there", b.n), anchor: "bottom" }).setLngLat([b.lo, b.la]).addTo(m);
    whenReady(m, () => {
      m.addSource("line", { type: "geojson", data: { type: "Feature", geometry: { type: "LineString", coordinates: [[a.lo, a.la], [b.lo, b.la]] } } });
      m.addLayer({ id: "line", type: "line", source: "line", paint: { "line-color": css("--pin") || "#c4532f", "line-width": 3, "line-dasharray": [2, 1.5] } });
      const bb = new maplibregl.LngLatBounds([a.lo, a.la], [a.lo, a.la]); bb.extend([b.lo, b.la]);
      m.fitBounds(bb, { padding: 70, duration: 0, maxZoom: 12 });
      m.__home = m.getCenter().toArray(); m.__homeZoom = m.getZoom();
    });
  }

  // where it sits: the hierarchy as a ladder, each rung one step further in; the country and state open their own views
  function ladder(levels) {
    const rows = levels.filter((l) => l[1]);
    return `<div class="ladder"><h3>Where it sits</h3><ol>${[["", "Earth"]].concat(rows).map(([kind, val, href, cc, here], i) => `
      <li class="${here ? "here" : ""}" style="--i:${i}"><span class="rung">${i ? "" : "◉"}</span>
        ${href ? `<a href="${href}">${cc ? flag(cc) + " " : ""}${esc(val)}</a>` : `<span class="nm">${esc(val)}</span>`}
        ${kind ? (() => { const said = kind.toLowerCase().split(" ").includes(String(val).toLowerCase().split(" ").pop()) && String(val).includes(" ");
          return `<span class="kind">${said ? "" : esc(kind)}${here ? `${said ? "" : " · "}you are here` : ""}</span>`; })() : ""}</li>`).join("")}</ol></div>`;
  }
  const placeRow = ([id, n, t, pop, st]) => `<li><a class="go" href="#/place/${id}">${esc(n)}</a><span class="meta">${esc(t)}${pop ? ` · ${fmt(pop)} people` : ""}${st ? ` · ${esc(st)}` : ""}</span></li>`;
  async function showCountry(cc) {
    killMap();
    const h = await getJSON(`data/h/${cc}.json`);
    if (!h) { result.hidden = false; result.innerHTML = `<div class="panel">No country ${esc(cc)} in this demo.</div>`; return; }
    document.title = `${h.n} · WODEC Explorer`;
    result.hidden = false;
    result.innerHTML = `
      <div class="panel ident">
        <div class="kicker"><span class="badge">Country</span>${h.cap ? `<span class="badge cap">capital: ${esc(h.cap[1])}</span>` : ""}</div>
        <h2 class="place">${flag(cc)} ${esc(h.n)}</h2>
        <p class="where">${fmt(h.count)} places in this demo, in ${h.states.length} states and regions. Every WODEC code here ends in <strong class="mono">${esc(cc)}</strong>.</p>
        ${ladder([["Continent", h.ct], ["Region", h.rg], ["Country", h.n, null, null, true]])}
      </div>
      <div class="sections">
        <div class="panel sec"><h3>States and regions</h3><ul class="list">${h.states.map(([st, n]) =>
          `<li><a class="go" href="#/state/${cc}/${encodeURIComponent(st)}">${esc(st)}</a><span class="meta">${fmt(n)} places</span></li>`).join("")}</ul></div>
        <div class="panel sec"><h3>Best-known places</h3><ul class="list">${h.top.map(placeRow).join("")}</ul></div>
      </div>`;
    result.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function showState(cc, st) {
    killMap();
    const h = await getJSON(`data/h/${cc}.json`);
    const row = h && h.states.find((x) => x[0] === st);
    if (!row) { result.hidden = false; result.innerHTML = `<div class="panel">No state ${esc(st)} in this demo.</div>`; return; }
    const [, n, capId, top] = row;
    document.title = `${st}, ${h.n} · WODEC Explorer`;
    result.hidden = false;
    result.innerHTML = `
      <div class="panel ident">
        <div class="kicker"><span class="badge">State or region</span></div>
        <h2 class="place">${esc(st)}</h2>
        <p class="where">${fmt(n)} places in this demo${capId ? `; its capital is <a href="#/place/${capId}">${esc((top.find((t) => t[0] === capId) || [, "open it"])[1])}</a>` : ""}.</p>
        ${ladder([["Continent", h.ct], ["Region", h.rg], ["Country", h.n, `#/country/${cc}`, cc], ["State", st, null, null, true]])}
      </div>
      <div class="sections"><div class="panel sec"><h3>Best-known places in ${esc(st)}</h3><ul class="list">${top.map((t) => placeRow([...t, ""])).join("")}</ul></div></div>`;
    result.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // the code explains itself: a brace under each part, stepping down from place to state to country
  const BRACE = `<svg class="brace" viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true"><path d="M1 1 C1 8 4 8 12 8 L42 8 C48 8 50 10 50 15 C50 10 52 8 58 8 L88 8 C96 8 99 8 99 1" vector-effect="non-scaling-stroke"/></svg>`;
  function anatomy(c) {
    const w = c.w || "";
    const parts = [
      [w.slice(0, 4), "Place", esc(c.n)],
      [w.slice(4, 6), "State", esc(c.s || "none on record")],
      [w.slice(6, 8), "Country", `${flag(c.cc)} ${esc(c.c || "")}`],
    ];
    return `<div class="anatomy" role="img" aria-label="${esc(w)}: ${esc(w.slice(0, 4))} is ${esc(c.n)}, ${esc(w.slice(4, 6))} is ${esc(c.s || "the state")}, ${esc(w.slice(6, 8))} is ${esc(c.c || "the country")}">
      ${parts.map(([letters, cap, val], i) => `
        <div class="seg seg${i + 1}">
          <div class="letters">${esc(letters)}</div>
          ${BRACE}
          <div class="stem"></div>
          <div class="tag"><span class="cap">${cap}</span><span class="val">${val}</span></div>
        </div>`).join("")}
    </div>`;
  }

  // ------------------------------------------------------------ a ZIP code area
  async function showZip(zip) {
    killMap();
    const z = await getJSON(`data/z/${zip.slice(0, 3)}.json`);
    const rows = (z && z[zip]) || [];
    document.title = `ZIP ${zip} · WODEC Explorer`;
    if (!rows.length) { result.hidden = false; result.innerHTML = `<div class="panel">No place in this demo uses ZIP code ${esc(zip)}.</div>`; return; }
    const labs = await Promise.all(rows.map(([id]) => label(id)));
    const its = rows.map(([id, share, town], i) => ({ id, share, town, lab: labs[i] })).filter((r) => r.lab);
    const places = its.filter((r) => !r.town && r.share != null), towns = its.filter((r) => r.town), points = its.filter((r) => r.share == null);
    const li = (r) => `<li><a class="go" href="#/place/${r.id}">${flag(r.lab[2])} ${esc(r.lab[0])}</a><span class="meta">${r.share == null ? "its point lies here" : `${r.share < 1 ? "<1" : Math.round(r.share)}% of the ZIP area`}${r.lab[1] ? ` · ${esc(r.lab[1])}` : ""}</span></li>`;
    result.hidden = false;
    result.innerHTML = `
      <div class="panel">
        <div class="kicker"><span class="badge">US ZIP code area</span></div>
        <h2 class="place">${esc(zip)}</h2>
        <p class="where">A ZIP code is a mail route, not a town, so several places can share one.</p>
        ${places.length ? `<div class="sec"><h3>Towns and cities sharing it</h3><ul class="list">${places.map(li).join("")}</ul></div>` : ""}
        ${towns.length ? `<div class="sec" style="margin-top:18px"><h3>Towns and townships</h3><ul class="list">${towns.map(li).join("")}</ul></div>` : ""}
        ${points.length ? `<div class="sec" style="margin-top:18px"><h3>Other places inside it</h3><ul class="list">${points.map(li).join("")}</ul></div>` : ""}
        <p class="note">From the US Census Bureau's ZIP code areas (ZCTAs), close to but not the same as the Postal Service's own ZIP codes.</p>
      </div>`;
    result.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ------------------------------------------------------------ clicks inside a result: ZIP and airport chips open what they name
  result.addEventListener("click", (e) => {
    const zip = e.target.closest("[data-zip]");
    if (zip) { go(`#/zip/${zip.dataset.zip}`); return; }
    const code = e.target.closest("[data-code]");
    if (code) { go(`#/code/${code.dataset.code}`); }
  });
  // local clocks tick
  setInterval(() => document.querySelectorAll("[data-clock]").forEach((x) => { x.textContent = localTime(x.dataset.clock); }), 20000);

  // ------------------------------------------------------------ start
  getJSON("data/meta.json").then((m) => {
    if (!m) return;
    $("#metaPlaces").textContent = fmt(m.places);
    $("#credits").innerHTML = m.credits.map((c) => `<li>${esc(c)}</li>`).join("") +
      (m.transit && m.transit.length ? `<li><details><summary>The ${m.transit.length} timetable publishers and their licences</summary><ul class="transit">${m.transit.map(([n, id, url]) =>
        `<li>${esc(n)} <small>(${esc(id)})</small>${/^https?:\/\//i.test(url) ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">licence</a>` : ""}</li>`).join("")}</ul></details></li>` : "");
  }).then(route);
})();
