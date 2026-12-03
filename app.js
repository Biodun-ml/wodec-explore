/* WODEC Explorer: a static page, no server. Data lives in data/ as small JSON files fetched as needed. */
(() => {
  "use strict";
  const NSHARD = 512;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fold = (s) => (s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  // the shard of a folded key: its first two characters, one outside a-z/0-9 written as x + its code point in hex (as the export)
  const key2 = (k) => [...(k + "__")].slice(0, 2).map((ch) => (/[a-z0-9_]/.test(ch) ? ch : "x" + ch.codePointAt(0).toString(16))).join("");
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const dist = (k) => (k < 1 ? `${Math.max(10, Math.round(k * 100) * 10)} m` : `${k < 10 ? k.toFixed(1) : Math.round(k)} km`);
  let transit = [];   // timetable publishers [name, feed id, licence link], from meta.json; cards name theirs by number
  // a country-code badge (flag emoji do not show on Windows)
  const flag = (cc) => `<span class="cc">${cc && /^[A-Z]{2}$/.test(cc) ? cc : "··"}</span>`;
  const TYPE_RANK = { city: 0, town: 1, region: 2, islands: 3, island: 4, village: 5, neighbourhood: 6, hamlet: 7, place: 8 };

  // ------------------------------------------------------------ data
  const cache = new Map();
  function getJSON(path) {
    if (!cache.has(path)) {
      cache.set(path, fetch(path).then((r) => (r.ok ? r.json() : null)).catch(() => null));
    }
    return cache.get(path);
  }
  const card = async (id) => ((await getJSON(`data/p/${id % NSHARD}.json`)) || {})[id];
  const label = async (id) => ((await getJSON(`data/l/${id % NSHARD}.json`)) || {})[id];

  // ------------------------------------------------------------ elements
  const page = $("#page"), q = $("#q"), list = $("#suggest"), box = $("#search"), result = $("#result"), note = $("#heroNote");
  let items = [], active = -1, seq = 0, map = null;

  // ------------------------------------------------------------ theme
  const savedTheme = (() => { try { return localStorage.getItem("wodec-theme"); } catch { return null; } })();
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  $("#theme").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("wodec-theme", next); } catch { /* private window */ }
  });

  // ------------------------------------------------------------ search
  async function findNames(k) {
    const rows = await getJSON(`data/s/${key2(k)}.json`);
    if (!rows) return [];
    let lo = 0, hi = rows.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid][0] < k) lo = mid + 1; else hi = mid; }
    const seen = new Map();
    for (let i = lo; i < rows.length && rows[i][0].startsWith(k) && seen.size < 300; i++) {
      const [key, id] = rows[i];
      const prev = seen.get(id);
      if (!prev || key.length < prev.length) seen.set(id, key);
    }
    const out = await Promise.all([...seen].map(async ([id, key]) => ({ id, key, lab: await label(id) })));
    // the place's own name before its other names, then the better known, then the bigger
    out.forEach((o) => { if (o.lab) { const own = fold(o.lab[0]); o.score = own === k ? 0 : own.startsWith(k) ? 1 : o.key === k ? 2 : 3; } });
    return out.filter((o) => o.lab).sort((a, b) =>
      a.score - b.score || a.lab[4] - b.lab[4] || (b.lab[5] || 0) - (a.lab[5] || 0) || (TYPE_RANK[a.lab[3]] ?? 9) - (TYPE_RANK[b.lab[3]] ?? 9));
  }
  async function findCode(raw) {
    const code = raw.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,8}$/.test(code)) return null;
    const obj = await getJSON(`data/k/${key2(fold(code))}.json`);
    const id = obj && obj[code];
    return id ? { id, code, lab: await label(id) } : null;
  }

  async function suggest() {
    const raw = q.value.trim(), k = fold(raw), my = ++seq;
    if (k.length < 2) { close(); return; }
    const out = [];
    if (/^\d{5}$/.test(raw)) {
      const z = await getJSON(`data/z/${raw.slice(0, 3)}.json`);
      if (z && z[raw]) out.push({ kind: "zip", zip: raw, n: z[raw].length });
    }
    const code = await findCode(raw);
    if (code && code.lab) out.push({ kind: "code", ...code });
    if (!/^\d+$/.test(raw)) (await findNames(k)).slice(0, 8).forEach((o) => { if (!out.some((x) => x.id === o.id)) out.push({ kind: "place", ...o }); });
    if (my !== seq) return;
    items = out; active = out.length ? 0 : -1;
    render(raw);
  }
  function render(raw) {
    if (!items.length) {
      list.innerHTML = `<li class="empty">No place found for “${esc(raw)}”</li>`;
    } else {
      list.innerHTML = items.map((it, i) => {
        if (it.kind === "zip") return `<li role="option" data-i="${i}"><span class="flag"><span class="cc zipcc">ZIP</span></span><span class="s-main"><div class="s-name">ZIP code ${esc(it.zip)}</div><div class="s-sub">${it.n} place${it.n > 1 ? "s" : ""} share this ZIP code area</div></span><span class="s-tag">US ZIP</span></li>`;
        const [n, s, cc, t] = it.lab;
        const sub = [s, cc].filter(Boolean).join(", ");
        const tag = it.kind === "code" ? `code ${esc(it.code)}` : esc(t);
        return `<li role="option" data-i="${i}"><span class="flag">${flag(cc)}</span><span class="s-main"><div class="s-name">${esc(n)}</div><div class="s-sub">${esc(sub)}</div></span><span class="s-tag">${tag}</span></li>`;
      }).join("");
    }
    list.hidden = false; box.setAttribute("aria-expanded", "true");
    mark();
  }
  function mark() { [...list.children].forEach((li, i) => li.setAttribute("aria-selected", i === active ? "true" : "false")); }
  function close() { list.hidden = true; box.setAttribute("aria-expanded", "false"); items = []; active = -1; }
  function choose(i) {
    const it = items[i];
    if (!it) return;
    close(); q.blur();
    if (it.kind === "zip") go(`#/zip/${it.zip}`); else go(`#/place/${it.id}`);
  }

  let timer;
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(suggest, 110); });
  q.addEventListener("focus", () => { if (q.value.trim().length >= 2) suggest(); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && items.length) { active = (active + 1) % items.length; mark(); e.preventDefault(); }
    else if (e.key === "ArrowUp" && items.length) { active = (active - 1 + items.length) % items.length; mark(); e.preventDefault(); }
    else if (e.key === "Enter") { e.preventDefault(); if (active >= 0) choose(active); else suggest().then(() => choose(0)); }
    else if (e.key === "Escape") close();
  });
  list.addEventListener("mousedown", (e) => { const li = e.target.closest("li[data-i]"); if (li) { e.preventDefault(); choose(+li.dataset.i); } });
  document.addEventListener("click", (e) => { if (!box.contains(e.target)) close(); });

  // ------------------------------------------------------------ routing (shareable links, back button)
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  window.addEventListener("hashchange", route);
  async function route() {
    const m = location.hash.match(/^#\/(place|zip|code)\/([^/]+)$/);
    if (!m) { page.classList.remove("has-result"); result.hidden = true; return; }
    page.classList.add("has-result");
    if (m[1] === "place") return showPlace(+m[2]);
    if (m[1] === "zip") return showZip(decodeURIComponent(m[2]));
    const c = await findCode(decodeURIComponent(m[2]));
    if (c) {
      const own = await card(c.id);
      showPlace(c.id, own && own.w === c.code ? `<strong>${esc(c.code)}</strong> is this place's WODEC code.`
        : `<strong>${esc(c.code)}</strong> is an airport code. This is the place it serves.`);
    }
  }

  // ------------------------------------------------------------ a place
  const WHERE_TYPE = { neighbourhood: "Neighbourhood", region: "Region", islands: "Islands", island: "Island" };
  function localTime(tz) {
    try { return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date()); } catch { return ""; }
  }
  function coords(la, lo) {
    return `${Math.abs(la).toFixed(4)}° ${la >= 0 ? "N" : "S"}, ${Math.abs(lo).toFixed(4)}° ${lo >= 0 ? "E" : "W"}`;
  }
  function codeLink(scheme, code) {
    if (scheme === "GeoNames") return `https://www.geonames.org/${encodeURIComponent(code)}`;
    if (scheme === "Wikidata") return `https://www.wikidata.org/wiki/${encodeURIComponent(code)}`;
    return null;
  }

  async function showPlace(id, banner = "") {
    const c = await card(id);
    if (!c) { result.hidden = false; result.innerHTML = `<div class="panel">We could not find that place in this demo.</div>`; return; }
    document.title = `${c.n} · WODEC Explorer`;
    const where = [c.t === "region" ? null : c.s, c.c].filter(Boolean).join(", ");
    const capBadge = c.cap === "country" ? `<span class="badge cap">capital of ${esc(c.c)}</span>` : c.cap === "state" ? `<span class="badge cap">capital of ${esc(c.s)}</span>` : "";
    const facts = [];
    if (c.pop) facts.push(["Population", fmt(c.pop)]);
    if (c.tz) facts.push(["Local time", `${localTime(c.tz)} <small>${esc(c.tz.replace(/_/g, " "))}</small>`]);
    facts.push(["Coordinates", `<small style="font-size:15px;color:inherit">${coords(c.la, c.lo)}</small>`]);
    const w = esc(c.w);

    const secs = [];
    if (c.zip) {
      const shown = c.zip.slice(0, 12);
      secs.push(`<div class="panel sec"><h3>ZIP codes</h3><div class="chips">${shown.map(([z, pct, main]) =>
        `<span class="chip go mono${main ? " main" : ""}" data-zip="${esc(z)}" title="${main ? "Main ZIP code · " : ""}${pct}% of ${esc(c.n)}'s land">${esc(z)}${pct < 100 ? `<small>${Math.round(pct) || "<1"}%</small>` : ""}</span>`).join("")}</div>
        ${c.zip.length > 12 ? `<p class="note">and ${c.zip.length - 12} more</p>` : ""}
        <p class="note">${c.ziptown ? "ZIP code areas covering this town or township. " : ""}The first is the main one; each figure is the share of the place's land.</p></div>`);
    } else if (c.zp) {
      secs.push(`<div class="panel sec"><h3>ZIP code</h3><div class="chips"><span class="chip go mono main" data-zip="${esc(c.zp)}">${esc(c.zp)}</span></div><p class="note">The ZIP code area this place's point lies in.</p></div>`);
    }
    if (c.air || c.go) {
      const rows = [], air = c.air || {}, g = c.go || {};
      const apChip = (iata) => `<span class="chip go mono" data-code="${esc(iata)}">${esc(iata)}</span>`;
      if (air.group) rows.push(`<li><span>${apChip(air.group[0])} all ${esc(c.n)} airports</span><span class="meta">${esc(air.group[1])}</span></li>`);
      (air.serves || []).forEach(([iata, icao, name, km]) => rows.push(`<li><span>${apChip(iata)} ${esc(name)}</span><span class="meta">${km} km</span></li>`));
      if (g.ap && !(air.serves || []).some((s) => s[0] === g.ap[0])) rows.push(`<li><span>${apChip(g.ap[0])} ${esc(g.ap[1])}${g.ap[3] ? ` <small class="sub">in ${esc(g.ap[3])}</small>` : ""}</span><span class="meta">nearest with flights · ${dist(g.ap[2])}</span></li>`);
      if (g.own) rows.push(`<li><span><span class="chip mono">${esc(g.own[0])}</span> ${esc(g.own[1])}</span><span class="meta">nearest in ${esc(c.c)}${g.own[3] ? "" : ", no scheduled flights"} · ${dist(g.own[2])}</span></li>`);
      if (g.rail) rows.push(`<li><span>${esc(g.rail[0])}<small class="sub">nearest train or metro station</small></span><span class="meta">${dist(g.rail[1])}</span></li>`);
      if (g.stop) {
        const [nm, km, fi, n1] = g.stop, pub = (transit[fi] || [])[0];
        rows.push(`<li><span>${n1 ? `${fmt(n1)} bus, tram or train stop${n1 > 1 ? "s" : ""} within 1 km` : esc(nm)}<small class="sub">${n1 ? `nearest: ${esc(nm)}` : "nearest bus, tram or train stop"}${pub ? ` · timetable from ${esc(pub)}` : ""}</small></span><span class="meta">${dist(km)}</span></li>`);
      }
      if (rows.length) secs.push(`<div class="panel sec"><h3>Getting there</h3><ul class="list">${rows.join("")}</ul>
        <p class="note">Straight-line distances from the place's point. Stations from GeoNames, which does not list every station. ${g.stop ? "" : "No bus, tram or train stops here in the open timetables we use; we hold those for some countries only. "}Sources under “Sources and credits” below.</p></div>`);
    }
    if (c.alt) {
      secs.push(`<div class="panel sec"><h3>Also known as</h3><div class="chips">${c.alt.map(([n, lang, hist]) =>
        `<span class="chip">${esc(n)}${lang ? `<small>${esc(lang)}</small>` : ""}${hist ? "<small>formerly</small>" : ""}</span>`).join("")}</div></div>`);
    }
    if (c.nb) {
      secs.push(`<div class="panel sec"><h3>Nearby</h3><ul class="list">${c.nb.map(([nid, n, t, km]) =>
        `<li><a class="go" data-id="${nid}" href="#/place/${nid}">${esc(n)}</a><span class="meta">${esc(t)} · ${km} km</span></li>`).join("")}</ul></div>`);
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
          <div class="ident-actions"><button type="button" id="copy">Copy code</button><button type="button" id="share">Copy link</button></div>
        </div>
        ${anatomy(c)}
        ${c.d ? `<p class="desc">${esc(c.d)}</p>` : ""}
      </div>
      <div class="grid">
        <div class="panel">
          <h2 class="place">${esc(c.n)}</h2>
          <p class="where">${esc(where)}</p>
          <div class="facts">${facts.map(([k, v]) => `<div class="fact"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("")}</div>
        </div>
        <div class="map" id="map" role="img" aria-label="Map of ${esc(c.n)}"></div>
      </div>
      <div class="sections">${secs.join("")}</div>`;
    result.scrollIntoView({ behavior: "smooth", block: "start" });

    const copied = (btn, text, done) => navigator.clipboard?.writeText(text).then(() => { btn.textContent = done; btn.classList.add("done"); });
    $("#copy").addEventListener("click", (e) => copied(e.currentTarget, c.w, "Code copied"));
    $("#share").addEventListener("click", (e) => copied(e.currentTarget, location.href, "Link copied"));
    drawMap(c);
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

  function drawMap(c) {
    if (typeof L === "undefined") return;
    if (map) { map.remove(); map = null; }
    map = L.map("map", { zoomControl: true, scrollWheelZoom: false, attributionControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map);
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#0f766e";
    L.circleMarker([c.la, c.lo], { radius: 9, color: "#fff", weight: 3, fillColor: accent, fillOpacity: 1 }).addTo(map)
      .bindTooltip(c.n, { permanent: true, direction: "top", offset: [0, -10], className: "pin-label" });
    (c.nb || []).forEach(async ([nid, n]) => {
      const o = await card(nid);
      if (!o || !map) return;
      L.circleMarker([o.la, o.lo], { radius: 6, color: "#fff", weight: 2, fillColor: "#64748b", fillOpacity: .9 }).addTo(map)
        .bindTooltip(n, { direction: "top" }).on("click", () => go(`#/place/${nid}`));
    });
    const zoom = { country: 6, region: 6, islands: 7, island: 9, city: 10, town: 11 }[c.t] || 12;
    map.setView([c.la, c.lo], c.t === "region" ? 6 : zoom);
    // the card slides in: measure the map again once it has its final size, or tiles stay grey
    const m = map;
    [120, 400].forEach((ms) => setTimeout(() => { if (map === m) m.invalidateSize(); }, ms));
  }

  // ------------------------------------------------------------ a ZIP code area
  async function showZip(zip) {
    const z = await getJSON(`data/z/${zip.slice(0, 3)}.json`);
    const rows = (z && z[zip]) || [];
    document.title = `ZIP ${zip} · WODEC Explorer`;
    if (!rows.length) { result.hidden = false; result.innerHTML = `<div class="panel">No place in this demo uses ZIP code ${esc(zip)}.</div>`; return; }
    const labs = await Promise.all(rows.map(([id]) => label(id)));
    const items = rows.map(([id, share, town], i) => ({ id, share, town, lab: labs[i] })).filter((r) => r.lab);
    const places = items.filter((r) => !r.town && r.share != null), towns = items.filter((r) => r.town), points = items.filter((r) => r.share == null);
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

  // ------------------------------------------------------------ start
  getJSON("data/meta.json").then((m) => {
    if (!m) return;
    $("#metaPlaces").textContent = fmt(m.places);
    $("#credits").innerHTML = m.credits.map((c) => `<li>${esc(c)}</li>`).join("") +
      (m.transit && m.transit.length ? `<li><details><summary>The ${m.transit.length} timetable publishers and their licences</summary><ul class="transit">${m.transit.map(([n, id, url]) =>
        `<li>${esc(n)} <small>(${esc(id)})</small>${/^https?:\/\//i.test(url) ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">licence</a>` : ""}</li>`).join("")}</ul></details></li>` : "");
    transit = m.transit || [];
  }).then(route);
})();
