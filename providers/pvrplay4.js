// PVRPlay (pvrplay.site / app) v1.0.0 (2026-12-28): re-added at user
// order with APK. Web watch page is an embed iframe (not used); the
// native app API is real direct files: config workers -> base
// (pvrplay.live), GET /api/app-sources?tmdb_id=&media_type=[&season=
// &episode=] NDJSON {source:{url mp4,quality,label,tracks,headers}}.
// TMDB-keyed exact, bogus -> done/found:false. CDN sign IP-bound:
// sandbox probe 426 (egress rotates), device fetch+play same IP.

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



var FALLBACK_BASE = "https://pvrplay.live";
var CONFIG_HOSTS = ["https://pvrplay-config.4ah7v08.workers.dev/",
  "https://pvrplay-config.6luheu3.workers.dev/",
  "https://pvrplay-config.9k5vkrz.workers.dev/"];
var UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 StreammoviesApp/10";

function headersFor(referer) {
  return { "User-Agent": UA, "Accept": "application/json, text/plain, */*",
    "Referer": referer, "Accept-Language": "en-US,en;q=0.9" };
}
async function httpText(url, referer) {
  var res = await fetch(url, { method: "GET", headers: headersFor(referer) });
  var text = await res.text();
  return { status: res.status, text: text };
}

async function resolveBase() {
  for (var i = 0; i < CONFIG_HOSTS.length; i++) {
    try {
      var r = await httpText(CONFIG_HOSTS[i], FALLBACK_BASE + "/");
      var j = JSON.parse(r.text);
      if (j && typeof j.base === "string" && /^https:\/\/[a-z0-9.-]+$/i.test(j.base)) return j.base;
    } catch (e) {}
  }
  return FALLBACK_BASE;
}

async function tmdbMeta(tmdbId, type) {
  try {
    var kind = type === "movie" ? "movie" : "tv";
    var key = (typeof TMDB_API_KEY !== "undefined") ? TMDB_API_KEY : "";
    if (!key) return null;
    var r = await httpText("https://api.themoviedb.org/3/" + kind + "/" + tmdbId +
      "?api_key=" + key, FALLBACK_BASE + "/");
    var d = JSON.parse(r.text);
    if (!d || !(d.title || d.name)) return null;
    var rd = d.release_date || d.first_air_date || "";
    return { title: d.title || d.name || "", year: rd.length >= 4 ? rd.slice(0, 4) : "",
      runtime: d.runtime || (d.episode_run_time && d.episode_run_time[0]) || null };
  } catch (e) { return null; }
}

function qualityRank(q) { var m = String(q || "").match(/(\d{3,4})/); return m ? parseInt(m[1], 10) : 0; }
function stickTier(r) {
  var q = qualityRank(r && r.quality);
  var heavy = !!(r && r._heavy);
  if (q > 1440) return 9;
  if (q >= 1080) return heavy ? 3 : 0;
  if (q >= 720) return heavy ? 2 : 1;
  if (q >= 480) return 4;
  if (q > 0) return 5;
  return 6;
}
function finish(rows) {
  var sorted = rows.map(function (r, i) { return { r: r, i: i }; })
    .sort(function (a, b) { var d = stickTier(a.r) - stickTier(b.r); if (d !== 0) return d; var e = (a.r._audioRank || 0) - (b.r._audioRank || 0); return e !== 0 ? e : a.i - b.i; })
    .map(function (x) { return x.r; });
  for (var k = 0; k < sorted.length; k++) {
    if (stickTier(sorted[k]) <= 4) {
      var r = sorted[k];
      if (typeof r.size === "string" && r.size.indexOf("Fire Stick pick") === -1)
        r.size += "\n\uD83D\uDCFA Fire Stick pick";
      break;
    }
  }
  sorted.forEach(function (r) {
    delete r._heavy; delete r._audioRank;
    var rank = qualityRank(r.quality);
    var n = rank > 1440 ? 6 : rank >= 1080 ? 5 : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = ""; for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return sorted;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  var out = [];
  try {
    var type = mediaType === "movie" ? "movie" : "tv";
    var sNum = season == null || season === "" ? 1 : parseInt(season, 10);
    var eNum = episode == null || episode === "" ? 1 : parseInt(episode, 10);
    if (isNaN(sNum)) sNum = 1;
    if (isNaN(eNum)) eNum = 1;
    var both = await Promise.all([
      resolveBase().catch(function () { return FALLBACK_BASE; }),
      tmdbMeta(tmdbId, type).catch(function () { return null; })
    ]);
    var base = both[0], meta = both[1];
    if (!meta) return out;
    var qs = "tmdb_id=" + encodeURIComponent(tmdbId) + "&media_type=" + type +
      (type === "tv" ? "&season=" + sNum + "&episode=" + eNum : "");
    var r = await httpText(base + "/api/app-sources?" + qs, base + "/");
    if (r.status !== 200 || !r.text) return out;
    var lines = r.text.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      var d = null;
      try { d = JSON.parse(line); } catch (e) { continue; }
      var s = d && d.source;
      if (!s || typeof s.url !== "string" || s.url.indexOf("http") !== 0) continue;
      if (/embed/i.test(String(s.type || "")) || /embed/i.test(s.url)) continue;
      var quality = String(s.quality || "HD");
      var audio = String(s.label || "").replace(/\s*dub\s*$/i, "").trim();
      var subs = [];
      if (Array.isArray(s.tracks)) {
        var wanted = { en: 1, hi: 1 };
        for (var ti = 0; ti < s.tracks.length && subs.length < 4; ti++) {
          var t = s.tracks[ti];
          if (!t || !t.url || !wanted[t.lang]) continue;
          var dup = false;
          for (var di = 0; di < subs.length; di++) if (subs[di].lang === t.lang) dup = true;
          if (dup) continue;
          subs.push({ id: "pvrplay-" + t.lang,
            url: t.url.indexOf("http") === 0 ? t.url : base + t.url,
            lang: t.lang, label: t.label || t.lang });
        }
      }
      var host = (s.url.split("/")[2] || "").replace(/^www\./, "");
      var sz = formatStreamSize({ source: "PVRPlay", title: meta.title, year: meta.year,
        runtime: meta.runtime, quality: quality,
        season: type === "tv" ? sNum : undefined, episode: type === "tv" ? eNum : undefined,
        audio: audio ? [audio] : [], subtitles: subs, server: host, url: s.url });
      var hdrs = { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" };
      if (s.headers && typeof s.headers === "object") {
        for (var hk in s.headers) hdrs[hk] = s.headers[hk];
      }
      if (!hdrs.Referer) hdrs.Referer = base + "/";
      var st = { name: "PVRPlay", title: "PVRPlay", size: sz, url: s.url,
        quality: quality, type: /m3u8/i.test(s.url) ? "m3u8" : "mp4",
        _heavy: /h265|hevc|x265/i.test(s.url), _audioRank: /english/i.test(audio) ? 0 : /hindi/i.test(audio) ? 1 : 2, headers: hdrs };
      if (subs.length) st.subtitles = subs;
      out.push(st);
    }
  } catch (err) {}
  return finish(out);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
}
try { global.getStreams = getStreams; } catch (e) {}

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
