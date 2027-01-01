/* __FETCH_RETRY_PRELUDE__ v5 (webOS TV): the TV plugin fetch service
   intermittently returns status-0 transport failures, sometimes in
   host-specific dead windows lasting tens of seconds. Wrap the global
   fetch: retry a rejection or status-0 up to 4 attempts with SHORT
   spin pauses (0.3/0.9/2s, ~3.2s span, no timers exist in the guest).
   Longer window-spanning is left to the chain-retry postlude, which
   re-runs the whole provider chain seconds later. v3's ~31s ladder
   blew the per-provider budget on long chains; v4's instant retries
   all landed inside dead windows and regressed medium chains. */
(function () {
  try {
    var cur = (typeof fetch !== "undefined") ? fetch : null;
    if (!cur || cur.__nuvioRetry) return;
    var raw = cur;
    var PAUSES = [300, 900, 2000];
    function spin(ms) { var t = Date.now(); while (Date.now() - t < ms) {} }
    var wrapped = function (url, opts) {
      var tries = 0;
      var attempt = function () {
        tries++;
        return raw(url, opts).then(function (r) {
          if (r && r.status === 0 && tries < 4) { spin(PAUSES[tries - 1]); return attempt(); }
          return r;
        }, function (e) {
          if (tries < 4) { spin(PAUSES[tries - 1]); return attempt(); }
          throw e;
        });
      };
      return attempt();
    };
    wrapped.__nuvioRetry = true;
    try { fetch = wrapped; } catch (e) {}
    if (typeof globalThis !== "undefined") { try { globalThis.fetch = wrapped; } catch (e) {} }
  } catch (e) {}
})();

/* 111477 v1.0.14 — restore probe+search (see tryAddonStreams).
   v1.0.13 no-probe change reverted: untouched first-batch ids are
   already "id busy" (measured 2027-01-01: 5/5 busy before any
   probe, still busy after 65s), so returning them unprobed put
   dead rows on top and the player errored. Probing does not create
   the busy state; it is how a playable id is found.
   v1.0.12 — Nuvio provider for a.111477.xyz (movies + TV), via the
   site's own Stremio addon.
   Chain: TMDB (title/year/imdb) -> the 111477 addon stream endpoint
   (st.111477.xyz) -> per-file workers.dev URLs -> direct file.
   Busy-link search (2026-12-14 round 2): v1.0.6 gave 8 PHM rows on
   device and every one playback-errored, while Big Bang Theory played
   minutes later — the path is fine, popular-title links are contended.
   Measured that night: some worker accounts are quota-dead (Cloudflare
   429 / error 1027, HTML body; sources refresh daily UTC), other hosts
   answer 429 "id busy" (plain text, Retry-After 60). Link ids and host
   assignment are deterministic per addon config, so the old fixed
   A11/A12 tags handed every plugin user the SAME ids for a title.
   Now each batch is minted under a fresh random tag (new ids, host
   assignment reshuffled), rows are HEAD-probed from the device, and if
   no row in a batch is playable the search continues through varied
   sorts — bounded at 4 batches (5+3+3+3 links; the addon's per-IP
   generation pool is 50, refilling 1 per 5 min, so the search stops
   as soon as a playable row is found and never mints unboundedly).
   Ordering: playable, then unprobed, then id-busy (may free in ~60s),
   then quota-dead; max 2 rows per host before filling. Rows are never
   dropped on probe failure — the player is the final judge.
   v1.0.8 (2026-12-15): inside one quality, x264 rows rank above
   x265/AV1 (Fire TV Stick decodes x264 easier; heavy-codec rows lag
   and force-exit there). Probe class and quality order unchanged.
   v1.0.9 (2026-12-18): slow-provider fast path — probe round stops
   waiting once a playable row is classified and >=6s elapsed
   (unclassified stay unprobed, order unchanged), batches 2-4 start
   only if elapsed <20s from getStreams entry, subtitle addon
   prefetched in parallel and skipped if slow, definitive-empty
   cache stops chain-retry re-minting. Token spend same or fewer.
   v1.0.10 tuning: v1.0.9 cached empty after batch 1, so a transient
   empty/busy generation answer (which the old chain-retry recovered
   from) became a hard zero. Empty/null/busy batches now CONTINUE
   the bounded 4-batch plan (5+3+3+3=14 links max, under the old
   empty-retry spend of 3x5=15); the empty cache is set only after
   the full plan is exhausted. Batch-start gate: <30s with rows in
   hand, <36s with none (was flat <20s from entry).
   Note: ::gcore=1 never applied to the default host (the addon's FAQ:
   Gcore routes custom base URLs only).
   Exact by construction: the addon resolves by IMDb id, not by title
   search; TV rows are still filtered to the exact SxxExx episode.
   Never throws; [] on any failure. */

var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) ? TMDB_API_KEY : "";
var TMDB_BASE = "https://api.themoviedb.org/3";
var IDX_BASE = "https://a.111477.xyz";
// Bounded fresh-id search plan. Each batch uses a fresh random tag:
// link ids + host assignment are deterministic per config, so a new tag
// mints uncontended ids and reshuffles which worker accounts serve the
// rows. Stop at the first batch with a probe-playable row. Worst case
// 14 generated links (per-IP pool is 50, refill 1/5min); typical case
// is the first batch only.
var SEARCH_PLAN = [
  { sort: "file-asc", limit: 5 },
  { sort: "file-desc", limit: 3 },
  { sort: "server-asc", limit: 3 },
  { sort: "server-desc", limit: 3 }
];
function randomTag() {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  var seed = Date.now();
  var tag = "";
  for (var i = 0; i < 3; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    var r = Math.floor(Math.random() * 36) + (seed % 36);
    tag += chars.charAt(r % 36);
  }
  return tag;
}
function makeAddonCfg(step) {
  var raw = IDX_BASE + "/:" + randomTag() + "::sort=" + step.sort + "::limit=" + step.limit;
  return b64urlEncodeAscii(raw);
}
var ADDON_STREAM = "https://st.111477.xyz/config/";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";

function fetchJson(url, headers) {
  return fetch(url, { headers: headers || {} }).then(function (res) {
    if (!res || !res.ok) return null;
    return res.json().catch(function () { return null; });
  }).catch(function () { return null; });
}


// TMDB title + year + imdb_id. (v1.0.9: alternative_titles append
// and the never-used alias computation dropped — smaller payload.)
function fetchTmdb(tmdbId, mediaType) {
  var url = TMDB_BASE + "/" + (mediaType === "tv" ? "tv" : "movie") + "/" + tmdbId + "?api_key=" + TMDB_KEY + "&append_to_response=external_ids";
  return fetchJson(url, { "Accept": "application/json" }).then(function (data) {
    if (!data) return { title: null, year: "", imdbId: "", aliases: [] };
    var title = data.title || data.name || null;
    var date = data.release_date || data.first_air_date || "";
    var year = date ? String(date).slice(0, 4) : "";
    var imdbId = (data.external_ids && data.external_ids.imdb_id) || "";
    return { title: title, year: year, imdbId: imdbId, aliases: [] };
  }).catch(function () { return { title: null, year: "", imdbId: "", aliases: [] }; });
}

// Path-segment encoding matching the index's own links (%28/%29/%27).

// .mkv entries of a folder listing: [{name, url, size}]. Rows carry
// data-name / data-url attributes; size is the Size cell text.

// Subfolder entries of a listing: [{name, url}] (no .mkv).

function sizeBytes(s) {
  var m = String(s || "").match(/([\d.]+)\s*(GB|MB|KB|B)/i);
  if (!m) return 0;
  var mult = { GB: 1e9, MB: 1e6, KB: 1e3, B: 1 }[(m[2] || "B").toUpperCase()] || 1;
  return parseFloat(m[1]) * mult;
}

function qualityRank(q) {
  if (q === "2160p") return 4;
  if (q === "1080p") return 3;
  if (q === "720p") return 2;
  if (q === "480p") return 1;
  return 0;
}

// Quality / source / codec / audio from a release filename.
function qualityFrom(name) {
  var s = String(name || "");
  var q = "Unknown";
  if (/2160p/i.test(s)) q = "2160p";
  else if (/1080p/i.test(s)) q = "1080p";
  else if (/720p/i.test(s)) q = "720p";
  else if (/480p/i.test(s)) q = "480p";
  var src = "";
  if (/remux/i.test(s)) src = "BluRay REMUX";
  else if (/bluray|blu-ray/i.test(s)) src = "BluRay";
  else if (/web-?dl/i.test(s)) src = "WEB-DL";
  else if (/webrip/i.test(s)) src = "WEBRip";
  else if (/hdtv/i.test(s)) src = "HDTV";
  var codec = "";
  if (/x265|hevc|h\.?265/i.test(s)) codec = "x265";
  else if (/x264|avc|h\.?264/i.test(s)) codec = "x264";
  else if (/av1/i.test(s)) codec = "AV1";
  // Audio pilot (2026-12-22): every language tag in the filename,
  // in filename order, alongside the existing codec parse below.
  var langDefs = [["Hindi", /\bhindi\b/i], ["English", /\benglish\b/i], ["Tamil", /\btamil\b/i], ["Telugu", /\btelugu\b/i], ["Malayalam", /\bmalayalam\b/i], ["Kannada", /\bkannada\b/i], ["Bengali", /\bbengali\b/i], ["Punjabi", /\bpunjabi\b/i], ["Marathi", /\bmarathi\b/i], ["Urdu", /\burdu\b/i], ["Spanish", /\bspanish\b/i], ["French", /\bfrench\b/i], ["German", /\bgerman\b/i], ["Japanese", /\bjapanese\b/i], ["Korean", /\bkorean\b/i], ["Chinese", /\bchinese\b/i], ["Arabic", /\barabic\b/i], ["Russian", /\brussian\b/i]];
  var langHits = [];
  langDefs.forEach(function (d) { var m = d[1].exec(s); if (m) langHits.push({ name: d[0], at: m.index }); });
  langHits.sort(function (a, b) { return a.at - b.at; });
  var langs = langHits.map(function (h) { return h.name; });
  if (!langs.length && /\bdual[ ._-]?audio\b/i.test(s)) langs = ["Dual Audio"];
  if (!langs.length && /\bmulti[ ._-]?audio\b/i.test(s)) langs = ["Multi Audio"];
  var audio = "";
  if (/atmos/i.test(s)) audio = "Atmos";
  else if (/truehd/i.test(s)) audio = "TrueHD";
  else if (/dts-?hd/i.test(s)) audio = "DTS-HD";
  else if (/dts/i.test(s)) audio = "DTS";
  else if (/ddp|dd\+/i.test(s)) audio = "DD+";
  else if (/eac3/i.test(s)) audio = "EAC3";
  else if (/ac3/i.test(s)) audio = "AC3";
  return { quality: q, source: src, codec: codec, audio: audio, langs: langs };
}

// Episode number match: SxxExx first (season checked), then a bare
// E-number (the folder is already the right season).
function episodeMatch(name, season, episode) {
  var m = String(name || "").match(/S(\d+)E(\d+)/i);
  if (m) return parseInt(m[1], 10) === season && parseInt(m[2], 10) === episode;
  var m2 = String(name || "").match(/(?:^|[^A-Za-z0-9])E(\d{1,2})(?:[^0-9]|$)/);
  if (m2) return parseInt(m2[1], 10) === episode;
  return false;
}

// Codec rank inside one quality (v1.0.8, 2026-12-15): the Fire TV
// Stick 3rd gen (1GB, 1080p chip) decodes x264 far easier than
// x265/HEVC or AV1 — heavy-codec rows lag and can force-exit the app
// there, while the phone plays everything. So inside the same
// quality: x264 first, then unknown, then x265, then AV1; smallest
// file still breaks ties within a codec.
function codecRank(codec) {
  if (codec === "x264") return 0;
  if (codec === "x265") return 2;
  if (codec === "AV1") return 3;
  return 1;
}

function sortFiles(files) {
  var ranked = files.map(function (f) {
    var q = qualityFrom(f.name);
    return { f: f, q: q, rank: qualityRank(q.quality), bytes: sizeBytes(f.size) };
  });
  ranked.sort(function (a, b) {
    if (b.rank !== a.rank) return b.rank - a.rank;
    var ca = codecRank(a.q.codec), cb = codecRank(b.q.codec);
    if (ca !== cb) return ca - cb;
    return a.bytes - b.bytes;
  });
  return ranked;
}

function makeRow(file, q, d, mediaType, season, episode) {
  var audioParts = [];
  if (Array.isArray(q.langs)) q.langs.forEach(function (l) { audioParts.push(l); });
  if (q.source) audioParts.push(q.source);
  if (q.codec) audioParts.push(q.codec);
  if (q.audio) audioParts.push(q.audio);
  var label = formatStreamSize({
    title: d.title,
    year: d.year,
    quality: q.quality,
    season: mediaType === "tv" ? season : undefined,
    episode: mediaType === "tv" ? episode : undefined,
    audio: audioParts.length ? audioParts : undefined,
    size: file.size,
    server: "111477",
    url: file.url
  });
  var headers = { "Referer": IDX_BASE + "/", "User-Agent": UA };
  return {
    name: "111477",
    title: "111477",
    size: label,
    url: file.url,
    quality: q.quality,
    type: "direct",
    headers: headers,
    behaviorHints: { proxyHeaders: { request: headers } },
    _probe: (file._probe == null ? 1 : file._probe),
    _releaseTitle: file.name.replace(/\.mkv$/i, "")
  };
}

function subtitleCfg(d) {
  var cfg = {};
  try {
    var s = (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS : {};
    cfg = {
      osSubtitles: s.osSubtitles,
      subdlApiKey: s.subdlApiKey,
      subdlApiKey2: s.subdlApiKey2,
      wyzieApiKey: s.wyzieApiKey,
      wyzieApiKey2: s.wyzieApiKey2,
      year: (d && d.year) || 0
    };
  } catch (e) {}
  return cfg;
}
function attachRows(rows, d, mediaType, season, episode, subState, t0) {
  if (!rows.length) return Promise.resolve(rows);
  // Prefetched addon subtitles (v1.0.9): attach if arrived, wait
  // only while elapsed <20s, else skip (rows still return).
  if (subState) {
    if (subState.done) return Promise.resolve(osApplySubtitles(rows, subState.subs));
    if (!t0 || Date.now() - t0 < 15000) {
      return subState.promise.then(function (subs) { return osApplySubtitles(rows, subs); });
    }
    rows.forEach(function (r) { try { delete r._rel; delete r._releaseTitle; } catch (e) {} });
    return Promise.resolve(rows);
  }
  var cfg = subtitleCfg(d);
  if (cfg.osSubtitles === false) {
    rows.forEach(function (r) { try { delete r._rel; delete r._releaseTitle; } catch (e) {} });
    return Promise.resolve(rows);
  }
  return osAttachSubtitles(rows, d.imdbId || "", mediaType === "tv", mediaType === "tv" ? season : undefined, mediaType === "tv" ? episode : undefined, cfg);
}

// One addon batch: up to 5 files (limit=5) as {name, url, size}.
// The addon resolves the IMDb id to files and returns per-file
// workers.dev URLs. TV rows are filtered to the exact episode.
function fetchAddonBatch(cfg, d, mediaType, season, episode) {
  var imdb = d.imdbId.indexOf("tt") === 0 ? d.imdbId : "tt" + d.imdbId; // TMDB imdb_id already carries the "tt" prefix
  var path = mediaType === "movie"
    ? "movie/" + imdb + ".json"
    : "series/" + imdb + ":" + season + ":" + episode + ".json";
  return fetchJson(ADDON_STREAM + cfg + "/stream/" + path, { "User-Agent": UA, "Accept": "application/json" }).then(function (data) {
    // null = transport/HTTP failure (retry may help); [] = the addon
    // answered with no usable streams (definitive-empty, v1.0.9).
    if (!data) return null;
    if (!data.streams || !data.streams.length) return [];
    var files = [];
    data.streams.forEach(function (st) {
      if (!st || !st.url || !st.title) return;
      var m = String(st.title).match(/^(.+?)\s*\[[^\]]*?([\d.]+\s*(?:GB|MB|KB))\]\s*$/i);
      var name = m ? m[1] : String(st.title);
      var size = m ? m[2].trim() : "";
      if (mediaType === "tv" && !episodeMatch(name, season, episode)) return;
      files.push({ name: name, url: st.url, size: size });
    });
    return files;
  }).catch(function () { return null; });
}
// Definitive-empty cache (v1.0.10): set ONLY after the full
// 4-batch bounded search returns no files at all — a single empty
// batch is transient (pool/busy) and must not block recovery.
// Remembered 60s so the chain-retry postlude returns [] without
// re-minting the whole plan (14 links/title worst case).
var _emptyCache111477 = {};

// HEAD-probe each file URL from this device and classify:
//   0 playable (2xx)
//   1 unprobed (network error — unknown, keep near the top)
//   2 id busy (429 plain text — concurrency lock, may free in ~60s)
//   3 dead (429 HTML = worker account quota exhausted till UTC reset,
//     or any other error status)
// Rows are kept whatever the probe says — a busy id frees up, and a
// probe failure must never empty the list.
function probeFiles(files) {
  // v1.0.14: probe only the top-3 stick-safe candidates per batch
  // (1080/720 x264 small first, >10GB/2160 last); the rest stay
  // unprobed (class 1). Fewer HEADs, and the search moves to the
  // next batch sooner — full-batch probing across 4 busy batches
  // blew the phone 60s kill in rawsim. Early-abandon thresholds
  // tightened the same way (playable: 2 settled or 3s; all-busy:
  // 2 classified and 5s).
  var start = Date.now();
  var ranked = files.map(function (f, i) {
    var q = qualityFrom(f.name);
    var bytes = sizeBytes(f.size);
    var tier = 7;
    if (bytes > 10e9 && qualityRank(q.quality) >= 2) tier = 8;
    else if (q.quality === "2160p") tier = 8;
    else if (q.quality === "1080p") tier = q.codec === "x264" ? 0 : (q.codec ? 4 : 2);
    else if (q.quality === "720p") tier = q.codec === "x264" ? 1 : (q.codec ? 5 : 3);
    else if (qualityRank(q.quality) > 0) tier = 6;
    return { f: f, i: i, tier: tier, bytes: bytes };
  }).sort(function (a, b) { return a.tier - b.tier || a.bytes - b.bytes || a.i - b.i; });
  var targets = ranked.slice(0, 3).map(function (r) { return r.f; });
  return new Promise(function (resolve) {
    var settled = 0, playable = false, classified = 0, done = false;
    function finish() { if (!done) { done = true; resolve(files); } }
    if (!targets.length) return finish();
    function check() {
      if (settled === targets.length) return finish();
      var el = Date.now() - start;
      if (playable && (settled >= 2 || el >= 3000)) return finish();
      if (!playable && classified >= 2 && el >= 5000) finish();
    }
    targets.forEach(function (f) {
      fetch(f.url, { method: "HEAD", headers: { "Referer": IDX_BASE + "/", "User-Agent": UA } }).then(function (r) {
        if (r && r.status >= 200 && r.status < 300) { f._probe = 0; playable = true; }
        else {
          var ct = "";
          try { if (r && r.headers && r.headers.get) ct = String(r.headers.get("content-type") || ""); } catch (e) {}
          f._probe = (r && r.status === 429 && ct.indexOf("text/plain") !== -1) ? 2 : 3;
          classified++;
        }
        settled++; check();
      }).catch(function () { f._probe = 1; settled++; check(); });
    });
  });
}

function filesToRows(files, d, mediaType, season, episode, cap) {
  var ranked = sortFiles(files);
  // Playable rows first (highest quality among them), then unprobed,
  // then busy — a busy 2160p row must not sit above a playable 1080p.
  // Probe class stays primary; inside one quality x264 ranks above
  // x265/AV1 (stick-friendly, v1.0.8), then smallest file first.
  ranked.sort(function (a, b) {
    var pa = a.f._probe == null ? 1 : a.f._probe;
    var pb = b.f._probe == null ? 1 : b.f._probe;
    if (pa !== pb) return pa - pb;
    if (b.rank !== a.rank) return b.rank - a.rank;
    var ca = codecRank(a.q.codec), cb = codecRank(b.q.codec);
    if (ca !== cb) return ca - cb;
    return a.bytes - b.bytes;
  });
  if (cap && ranked.length > cap) {
    // Host diversity: at most 2 rows per worker host in the first
    // pass, so the visible rows span accounts; fill any remainder
    // from the rest in ranked order.
    var picked = [], rest = [], perHost = {};
    ranked.forEach(function (r) {
      var host = String(r.f.url).split("/")[2] || "";
      perHost[host] = (perHost[host] || 0) + 1;
      if (perHost[host] <= 2 && picked.length < cap) picked.push(r);
      else rest.push(r);
    });
    ranked = picked.concat(rest).slice(0, cap);
  }
  return ranked.map(function (r) { return makeRow(r.f, r.q, d, mediaType, season, episode); });
}

function tryAddonStreams(d, mediaType, season, episode, t0, subState) {
  if (!d.imdbId) return Promise.resolve([]);
  t0 = t0 || Date.now();
  var all = [];
  var seenUrl = {};
  function finish() {
    if (!all.length) return Promise.resolve([]);
    // Same file minted in several batches: keep its best-probed id.
    var byName = {};
    var deduped = [];
    all.forEach(function (f) {
      var prev = byName[f.name];
      if (!prev) { byName[f.name] = f; deduped.push(f); return; }
      var pf = f._probe == null ? 1 : f._probe;
      var pp = prev._probe == null ? 1 : prev._probe;
      if (pf < pp) { deduped[deduped.indexOf(prev)] = f; byName[f.name] = f; }
    });
    var rows = filesToRows(deduped, d, mediaType, season, episode, 8);
    if (!rows.length) return Promise.resolve([]);
    return attachRows(rows, d, mediaType, season, episode, subState, t0);
  }
  function step(i) {
    if (i >= SEARCH_PLAN.length) {
      // Full bounded plan exhausted with no files: only now is the
      // empty definitive enough to cache against chain-retry.
      if (!all.length) _emptyCache111477[d.imdbId + ":" + (season || "") + ":" + (episode || "")] = Date.now();
      return finish();
    }
    // Time-box the search (v1.0.10): with rows in hand, start the
    // next batch only if elapsed <30s (protect the return); with
    // NO rows yet, <36s — an empty/busy first batch must get its
    // bounded continuation instead of returning zero.
    if (i > 0 && Date.now() - t0 >= (all.length ? 22000 : 36000)) return finish();
    return fetchAddonBatch(makeAddonCfg(SEARCH_PLAN[i]), d, mediaType, season, episode).then(function (files) {
      // Transport failure or empty batch ("Slow down" / pool busy /
      // not carried): transient until proven otherwise — continue
      // the bounded plan under a fresh tag/sort. Total mint stays
      // <=14 links, below the old chain-retry empty spend (15).
      if (files === null || !files.length) return step(i + 1);
      var fresh = files.filter(function (f) { return !seenUrl[f.url]; });
      fresh.forEach(function (f) { seenUrl[f.url] = true; });
      if (!fresh.length) return step(i + 1);
      // v1.0.14 (2027-01-01): probe + bounded search restored.
      // v1.0.13 returned the first batch untouched and the user
      // still got playback errors; measured same day, a fresh
      // untouched batch was 5/5 "id busy" 429 before any probe and
      // still busy 65s later — busy is pre-existing contention on
      // the id, not probe damage. So: HEAD-classify the batch
      // (probeFiles early-abandons once a playable row is found),
      // stop at the first batch with a playable row, otherwise
      // mint the next bounded batch (5+3+3+3 max). Playable rows
      // sort first via probe class; busy/dead rows are kept below.
      return probeFiles(fresh).then(function (probed) {
        all = all.concat(probed);
        var anyPlayable = probed.some(function (f) { return f._probe === 0; });
        if (anyPlayable) return finish();
        return step(i + 1);
      });
    }).catch(function () { return step(i + 1); });
  }
  return step(0).catch(function () { return []; });
}


// TV: straight to /tvs/<Title>/Season N (or Specials for season 0) ->
// episode files. Skips the show-folder fetch: one less request per title
// against the site’s 10 req/10s burst budget. A 404 season folder means
// “not this title”, same as before.

// __STREAM_LABEL_FORMATTER__ v4 (size): user-spec body — heading is the provider name (in `name`), body is the essential info.
// Body lines: 🎬 Title [(Year)] | 📂 Season N • 🎞️ Episode N (series only) | 💎 Quality | ⏱️ Runtime | 🔊 Audio | 💾 File size | 🗄️ Server | 💬 Subtitles.
// Only lines with data are shown. Pure string work, no timers, no TextEncoder, no fetch. Never throws.
function formatStreamSize(o) {
  try {
    o = o || {};
    function str(v) { return (v === undefined || v === null) ? "" : String(v).trim(); }
    function langName(v) {
      var k = str(v).toLowerCase();
      var map = { en: "English", eng: "English", english: "English", hi: "Hindi", hin: "Hindi", hindi: "Hindi",
        es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", ru: "Russian",
        ar: "Arabic", bn: "Bengali", zh: "Chinese", ja: "Japanese", ko: "Korean", ta: "Tamil", te: "Telugu",
        ml: "Malayalam", mr: "Marathi", pa: "Punjabi", ur: "Urdu", id: "Indonesian", ms: "Malay",
        vi: "Vietnamese", th: "Thai", tl: "Filipino", nl: "Dutch", sv: "Swedish", da: "Danish",
        fi: "Finnish", no: "Norwegian", pl: "Polish", tr: "Turkish", uk: "Ukrainian", cs: "Czech",
        el: "Greek", he: "Hebrew", ro: "Romanian", hu: "Hungarian" };
      if (map[k]) return map[k];
      return str(v);
    }
    var lines = [];
    var title = str(o.title);
    if (title) {
      var t = "🎬 " + title;
      var year = str(o.year);
      if (year) t += " (" + year + ")";
      lines.push(t);
    }
    if (o.season !== undefined && o.season !== null && String(o.season) !== "" &&
        o.episode !== undefined && o.episode !== null && String(o.episode) !== "")
      lines.push("📂 Season " + o.season + " • 🎞️ Episode " + o.episode);
    var q = str(o.quality);
    if (q && q.toLowerCase() !== "unknown") lines.push("💎 " + q);
    var rt = o.runtime;
    var rtMin = 0;
    if (typeof rt === "number" && rt > 0) rtMin = Math.round(rt);
    else if (typeof rt === "string" && /^\d+$/.test(rt.trim())) rtMin = parseInt(rt.trim(), 10);
    if (rtMin > 0) {
      var rh = Math.floor(rtMin / 60), rm = rtMin % 60;
      lines.push("⏱️ " + (rh > 0 ? rh + "h " + (rm < 10 ? "0" : "") + rm + "m" : rm + "m"));
    }
    var audio = o.audio;
    if (Array.isArray(audio)) audio = audio.filter(function (a) { return str(a); }).join(" / ");
    audio = str(audio);
    if (audio && audio.toLowerCase() !== "unknown") lines.push("🔊 " + audio);
    var size = str(o.size);
    if (size) lines.push("💾 " + size);
    var server = str(o.server);
    if (!server && str(o.url)) {
      var h = str(o.url).split("/")[2] || "";
      server = h.replace(/^www\./, "");
    }
    if (server) lines.push("🗄️ " + server);
    var subs = o.subtitles;
    var langs = [];
    if (Array.isArray(subs)) {
      for (var i = 0; i < subs.length; i++) {
        var lg = (subs[i] && typeof subs[i] === "object") ? (subs[i].language || subs[i].name) : subs[i];
        lg = langName(lg);
        if (lg && langs.indexOf(lg) === -1) langs.push(lg);
      }
    } else if (typeof subs === "string" && str(subs)) { langs = [langName(subs)]; }
    if (langs.length) {
      var shown = langs.slice(0, 3).join(", ");
      if (langs.length > 3) shown += " +" + (langs.length - 3) + " more";
      lines.push("💬 " + shown);
    }
    return lines.join("\n");
  } catch (e) { return ""; }
}


// Secret gist holding the user's tokens (same file the showbox/gramcinema
// tokens live in). SCRAPER_SETTINGS always wins; the gist is only read when
// a key is missing from settings. The keys are never in the repo.
var TOKEN_FILE_URL = 'https://gist.githubusercontent.com/rareanimeaddon-blip/6fc363ac74cb8921d61c07a2c6bb59d6/raw/gistfile1.txt';
var _fileTokens = null;
var _fileTokensPromise = null;
function loadTokenFile() {
  if (_fileTokens) return Promise.resolve(_fileTokens);
  if (_fileTokensPromise) return _fileTokensPromise;
  if (!TOKEN_FILE_URL) { _fileTokens = {}; return Promise.resolve(_fileTokens); }
  try {
    _fileTokensPromise = fetch(TOKEN_FILE_URL).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) { _fileTokens = j || {}; return _fileTokens; }).catch(function () { _fileTokens = {}; return _fileTokens; });
  } catch (e) { _fileTokens = {}; return Promise.resolve(_fileTokens); }
  return _fileTokensPromise;
}
function _setting(cfg, key) {
  try {
    if (cfg && cfg[key]) return String(cfg[key]).trim();
  } catch (e) {}
  return '';
}
function getSubdlKeys(cfg) {
  var k1 = _setting(cfg, 'subdlApiKey');
  var k2 = _setting(cfg, 'subdlApiKey2');
  if (k1 && k2) return Promise.resolve([k1, k2]);
  return loadTokenFile().then(function (t) {
    if (!k1) { try { if (t && t.subdlApiKey) k1 = String(t.subdlApiKey).trim(); } catch (e) {} }
    if (!k2) { try { if (t && t.subdlApiKey2) k2 = String(t.subdlApiKey2).trim(); } catch (e) {} }
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  }).catch(function () {
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  });
}
function getWyzieKeys(cfg) {
  var k1 = _setting(cfg, 'wyzieApiKey');
  var k2 = _setting(cfg, 'wyzieApiKey2');
  if (k1 && k2) return Promise.resolve([k1, k2]);
  return loadTokenFile().then(function (t) {
    if (!k1) { try { if (t && t.wyzieApiKey) k1 = String(t.wyzieApiKey).trim(); } catch (e) {} }
    if (!k2) { try { if (t && t.wyzieApiKey2) k2 = String(t.wyzieApiKey2).trim(); } catch (e) {} }
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  }).catch(function () {
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  });
}
// ---- Subtitle addon (Infinite Streams Subtitles, Cloudflare Worker) ----
// The provider asks the addon for this title's subtitles instead of
// calling SubDL/Wyzie/mirror directly. The addon returns its ranked list
// (Sunsync pre-synced first, then SubDL, Wyzie, mirror); the provider
// picks the best match per row with the existing token scorer, so each
// stream carries the subtitle that fits its own release. The addon needs
// the user's keys in the URL config to return SubDL/Wyzie results —
// without them it returns Sunsync + mirror only. Pure-JS base64url
// (no Buffer/btoa in the TV guest); keys are ASCII so one char = one byte.
var ADDON_BASE = 'https://infinite-subtitles.teghvirsingh-work.workers.dev';
function b64urlEncodeAscii(str) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '';
  for (var i = 0; i < str.length; i += 3) {
    var c1 = str.charCodeAt(i) & 255;
    var c2 = (i + 1 < str.length) ? str.charCodeAt(i + 1) & 255 : NaN;
    var c3 = (i + 2 < str.length) ? str.charCodeAt(i + 2) & 255 : NaN;
    var n = (c1 << 16) | ((isNaN(c2) ? 0 : c2) << 8) | (isNaN(c3) ? 0 : c3);
    out += chars[(n >>> 18) & 63] + chars[(n >>> 12) & 63] + (isNaN(c2) ? '=' : chars[(n >>> 6) & 63]) + (isNaN(c3) ? '=' : chars[n & 63]);
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function addonConfigStr(sdKeys, wzKeys) {
  var o = {};
  if (sdKeys && sdKeys[0]) o.s = sdKeys[0];
  if (sdKeys && sdKeys[1] && sdKeys[1] !== sdKeys[0]) o.s2 = sdKeys[1];
  if (wzKeys && wzKeys[0]) o.w = wzKeys[0];
  if (wzKeys && wzKeys[1] && wzKeys[1] !== wzKeys[0]) o.w2 = wzKeys[1];
  var has = o.s || o.s2 || o.w || o.w2;
  if (!has) return '';
  return b64urlEncodeAscii(JSON.stringify(o));
}
// One addon call per title; returns the addon's ranked English subtitles
// as {id, url, release} for the per-row matcher. [] on any failure.
function addonSubs(imdbId, isSeries, season, episode, cfg) {
  return Promise.all([getSubdlKeys(cfg), getWyzieKeys(cfg)]).then(function (ks) {
    var cfgStr = addonConfigStr(ks[0], ks[1]);
    var path = isSeries
      ? '/subtitles/series/' + imdbId + ':' + season + ':' + episode + '.json'
      : '/subtitles/movie/' + imdbId + '.json';
    var url = ADDON_BASE + (cfgStr ? '/' + cfgStr : '') + path;
    return fetch(url).then(function (r) {
      if (!r.ok) return [];
      return r.json();
    }).then(function (j) {
      var list = (j && j.subtitles) || [];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var it = list[i] || {};
        var lang = String(it.lang || '').toLowerCase();
        if (lang !== 'en' && lang !== 'eng') continue;
        var u2 = it.url || '';
        if (u2.indexOf('https://') !== 0) continue;
        var rel = it.movieReleaseName || it.subtitleFileName || '';
        if (!rel) continue;
        out.push({ id: it.id, url: u2, release: rel });
      }
      return out;
    }).catch(function () { return []; });
  }).catch(function () { return []; });
}
function osTokens(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (t) { return t.length > 0; });
}
function osGroup(name) {
  var s = String(name || '');
  // Last parenthesised chunk that is NOT just a year (e.g. "(2026)") — the
  // year is not a release group, and treating it as one makes every
  // same-year release "match" (+4). Skip pure years / pure numbers.
  var groups = s.match(/\(([^)]+)\)/g) || [];
  for (var gi = groups.length - 1; gi >= 0; gi--) {
    var g = groups[gi].replace(/[()]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s*4khdhub\s*$/, '').trim();
    if (!g) continue;
    if (/^\d{4}$/.test(g) || /^\d+$/.test(g)) continue;
    return g;
  }
  var m = s.match(/[-.]([A-Za-z][A-Za-z0-9]{1,})\s*$/);
  if (m) return m[1].toLowerCase();
  return '';
}
function osReleaseFeatures(name) {
  var toks = osTokens(name);
  var set = {};
  for (var i = 0; i < toks.length; i++) set[toks[i]] = true;
  var squashed = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  var source = '';
  if (squashed.indexOf('bluray') !== -1) source = 'bluray';
  else if (squashed.indexOf('webdl') !== -1) source = 'webdl';
  else if (squashed.indexOf('webrip') !== -1) source = 'webrip';
  else if (squashed.indexOf('hdtv') !== -1) source = 'hdtv';
  else if (squashed.indexOf('dvdrip') !== -1) source = 'dvdrip';
  else if (set['ts'] || set['telesync'] || set['cam']) source = 'ts';
  return {
    group: osGroup(name),
    source: source,
    res: set['2160p'] ? '2160p' : set['1080p'] ? '1080p' : set['720p'] ? '720p' : set['480p'] ? '480p' : '',
    codec: (set['x265'] || set['hevc'] || squashed.indexOf('h265') !== -1) ? 'hevc' : (set['x264'] || set['avc'] || squashed.indexOf('h264') !== -1) ? 'avc' : '',
    imax: !!set['imax'],
    remux: !!set['remux']
  };
}
function osScore(fileF, subF) {
  var s = 0;
  if (fileF.group && subF.group && fileF.group === subF.group) s += 4;
  else if (fileF.group && subF.group) {
    var fg = fileF.group.split(' '), sg = subF.group.split(' ');
    for (var i = 0; i < fg.length; i++) { if (sg.indexOf(fg[i]) !== -1) { s += 2; break; } }
  }
  if (fileF.source && fileF.source === subF.source) s += 2;
  if (fileF.res && fileF.res === subF.res) s += 1;
  if (fileF.codec && fileF.codec === subF.codec) s += 1;
  if (fileF.imax && subF.imax) s += 1;
  if (fileF.remux && subF.remux) s += 1;
  return s;
}
function osBestMatch(releaseTitle, subs) {
  if (!releaseTitle || !subs || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0, bestF = null;
  for (var k = 0; k < subs.length; k++) {
    var sf = osReleaseFeatures(subs[k].release);
    var sc = osScore(ff, sf);
    if (sc > bestScore) { bestScore = sc; best = subs[k]; bestF = sf; }
  }
  if (!best) return null;
  if (bestScore >= 4) return best;
  // CAM/TELESYNC releases carry no group and are often re-encoded, so
  // source+res is the whole signal: a same-resolution TS subtitle for a
  // TS file is the right class (the codec is only the re-encode, not
  // the timing). Accept that at 3; anything else still needs 4.
  if (bestScore === 3 && ff.source === 'ts' && bestF && bestF.source === 'ts' && ff.res && ff.res === bestF.res) return best;
  return null;
}
// Best subtitle by release fit, with no threshold — returns {sub, score}.
// Used as the fallback when osBestMatch finds nothing: the highest-scoring
// subtitle for this row's release (same resolution class at least) is
// far better than the addon's top-ranked one, which is ranked by source
// quality, not by how well it fits this row. A BluRay-synced subtitle on
// a CAM row scores 0 here and is never picked.
function osBestAny(releaseTitle, subs) {
  if (!releaseTitle || !subs || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sf = osReleaseFeatures(subs[k].release);
    var sc = osScore(ff, sf);
    if (sc > bestScore) { bestScore = sc; best = subs[k]; }
  }
  if (!best) return null;
  return { sub: best, score: bestScore };
}
// Apply already-fetched addon subtitles to rows (v1.0.9 split of
// osAttachSubtitles so the fetch can run in parallel with resolving).
// Scoring/selection unchanged.
function osApplySubtitles(rows, adSubs) {
  adSubs = adSubs || [];
  var cleanup = function () {
    for (var c = 0; c < rows.length; c++) { try { delete rows[c]._rel; delete rows[c]._releaseTitle; } catch (e) {} }
    return rows;
  };
  for (var i = 0; i < rows.length; i++) {
    var rel = rows[i]._releaseTitle || '';
    if (!rel && rows[i].url) {
      try { rel = decodeURIComponent(String(rows[i].url).split('/').pop() || '').replace(/.[^.]+$/, ''); } catch (e) {}
    }
    rows[i]._rel = rel;
  }
  for (var j = 0; j < rows.length; j++) {
    var hit = osBestMatch(rows[j]._rel, adSubs);
    if (!hit) {
      var any = osBestAny(rows[j]._rel, adSubs);
      if (any && any.score >= 1) hit = any.sub;
    }
    if (!hit && adSubs.length) {
      // No release fit at all (e.g. a 480p row when the addon only has
      // 1080p subtitles). The addon only returns subtitles for THIS
      // title, so the top-ranked non-Sunsync one is the right movie —
      // attach it, unless the row is a CAM/TS, where no proper-release
      // subtitle can match the recording's timing.
      var rl = (rows[j]._rel || '').toLowerCase();
      if (rl.indexOf('cam') === -1 && rl.indexOf('ts') === -1) {
        for (var k = 0; k < adSubs.length; k++) {
          var cand = adSubs[k];
          var cid = String(cand.id || '').toLowerCase();
          var crel = String(cand.release || '').toLowerCase();
          if (cid.indexOf('sunsync') === -1 && crel.indexOf('sunsync') === -1) { hit = cand; break; }
        }
      }
    }
    if (hit) rows[j].subtitles = [{ id: String(hit.id), url: hit.url, lang: 'en' }];
  }
  return cleanup();
}
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg) {
  // Subtitles come ONLY from the Infinite Subtitles addon. One addon call
  // per title; the best subtitle for each row’s own release is attached
  // automatically. No direct SubDL/Wyzie/mirror calls from this provider.
  try {
    if (cfg && cfg.osSubtitles === false) return Promise.resolve(rows);
    if (!imdbId || !rows || !rows.length) return Promise.resolve(rows);
    return addonSubs(imdbId, isSeries, season, episode, cfg).then(function (adSubs) {
      return osApplySubtitles(rows, adSubs);
    }).catch(function () { return osApplySubtitles(rows, []); });
  } catch (e) { return Promise.resolve(rows); }
}
// Quality rank (v1.0.5, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function p111477QualityRank(q) {
  var s = String(q || "").toLowerCase();
  if (/4k|2160|uhd/.test(s)) return 2160;
  var m = s.match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/hd/.test(s)) return 720;
  if (/sd/.test(s)) return 480;
  return 0;
}
// Fire Stick compat (2026-12-24): TV app keeps provider return order,
// phone re-sorts by quality prefix (highest first, unchanged). So return
// stick-playable rows first: 1080p/720p x264, then unknown-codec, then
// HEVC/AV1, 2160p/Original last; smaller file first inside a tier.
// First stick-safe row gets a visible pick label.
function p111477StickTier(r) {
  var q = p111477QualityRank(r && r.quality);
  var t = String((r && r.quality) || "") + " " + String((r && r.size) || "") + " " + String((r && r.title) || "") + " " + String((r && r.name) || "");
  var heavy = /hevc|x265|h\.?265|av1|10\s*-?bit/i.test(t);
  var light = /x264|h\.?264|\bavc\b/i.test(t);
  var __szm = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*GB/i); if (__szm && parseFloat(__szm[1]) > 10 && q >= 720) return 8;
  if (q >= 2160) return heavy ? 9 : 8;
  if (q >= 1080) return light ? 0 : heavy ? 4 : 2;
  if (q >= 720) return light ? 1 : heavy ? 5 : 3;
  if (q > 0) return 6;
  return 7;
}
function p111477StickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function p111477SortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    // Probe class stays primary: a busy/dead stick-safe row must not
    // sit above a playable row. Inside one class, stick tier wins.
    var pa = a.r._probe == null ? 1 : a.r._probe;
    var pb = b.r._probe == null ? 1 : b.r._probe;
    if (pa !== pb) return pa - pb;
    var d = p111477StickTier(a.r) - p111477StickTier(b.r);
    if (d !== 0) return d;
    d = p111477StickSize(a.r) - p111477StickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { var __pr = __sorted[__k]._probe == null ? 1 : __sorted[__k]._probe; if (__pr <= 1 && p111477StickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  __sorted.forEach(function (r) { try { delete r._probe; } catch (e) {} });
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function p111477PrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = p111477QualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, season, episode) {
  try {
    tmdbId = String(tmdbId);
    mediaType = mediaType === "tv" ? "tv" : "movie";
    if (season !== null && season !== undefined && season !== "") season = Number(season);
    else season = null;
    if (episode !== null && episode !== undefined && episode !== "") episode = Number(episode);
    else episode = null;
    if (isNaN(season)) season = null;
    if (isNaN(episode)) episode = null;
    if (mediaType === "tv" && (season === null || episode === null)) return Promise.resolve([]);
    var t0 = Date.now();
    // Token-file prefetch in parallel with TMDB (v1.0.9): the same
    // single cached gist fetch, just no longer a sequential tail.
    var cfg0 = subtitleCfg(null);
    if (cfg0.osSubtitles !== false) { try { loadTokenFile(); } catch (e) {} }

    return fetchTmdb(tmdbId, mediaType).then(function (d) {
      if (!d || !d.title || !d.imdbId) return [];
      // Definitive-empty cache: return [] without minting (v1.0.9).
      var emptyKey = d.imdbId + ":" + (season || "") + ":" + (episode || "");
      if (_emptyCache111477[emptyKey] && Date.now() - _emptyCache111477[emptyKey] < 60000) return [];
      // Subtitle addon starts now (imdb known) and runs parallel
      // with the batch loop; one addon call per title, as before.
      var cfg = subtitleCfg(d);
      var subState = null;
      if (cfg.osSubtitles !== false) {
        subState = { done: false, subs: null, promise: null };
        subState.promise = addonSubs(d.imdbId, mediaType === "tv", mediaType === "tv" ? season : undefined, mediaType === "tv" ? episode : undefined, cfg)
          .then(function (subs) { subState.done = true; subState.subs = subs || []; return subState.subs; })
          .catch(function () { subState.done = true; subState.subs = []; return []; });
      }
      return tryAddonStreams(d, mediaType, season, episode, t0, subState);
    }).catch(function () { return []; }).then(p111477SortByQuality).then(p111477PrefixQuality);
  } catch (e) {
    return Promise.resolve([]);
  }
}

var api = { getStreams: getStreams };
if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof global !== "undefined") { try { global.getStreams = getStreams; } catch (e) {} }
if (typeof self !== "undefined") { try { self.getStreams = getStreams; } catch (e) {} }

/* __CHAIN_RETRY_POSTLUDE__ v2: in a full TV search, providers die when
   the fetch service drops a hop or sits in a dead window. If a chain
   comes back empty, re-run it - the re-run is naturally spaced by the
   first attempt's own duration, which spans the short windows. Up to
   3 attempts, gated on total elapsed (<20s for #2, <38s for #3) so a
   slow provider never overruns the app budget. */
(function () {
  try {
    var g = (typeof globalThis !== "undefined") ? globalThis : null;
    var orig = null;
    if (typeof module !== "undefined" && module.exports && typeof module.exports.getStreams === "function") orig = module.exports.getStreams;
    else if (g && typeof g.getStreams === "function") orig = g.getStreams;
    if (!orig || orig.__chainRetry) return;
    var wrapped = function () {
      var args = arguments;
      var t0 = Date.now();
      var tries = 0;
      var run = function () {
        tries++;
        return Promise.resolve().then(function () { return orig.apply(null, args); }).then(function (res) {
          var el = Date.now() - t0;
          if (Array.isArray(res) && res.length === 0 && ((tries === 1 && el < 20000) || (tries === 2 && el < 38000))) return run();
          return res;
        }, function () {
          var el = Date.now() - t0;
          if ((tries === 1 && el < 20000) || (tries === 2 && el < 38000)) return run();
          return [];
        });
      };
      return run();
    };
    wrapped.__chainRetry = true;
    if (typeof module !== "undefined" && module.exports) module.exports.getStreams = wrapped;
    if (g) { try { g.getStreams = wrapped; } catch (e) {} }
  } catch (e) {}
})();
