// Flicx (fli.cx) v1.0.0 (2026-12-25): new source at user order.
// IMDb-keyed own HLS: TMDB -> imdb_id (exact, no search), then
// GET /api/play?id=<imdb>[&s=&e=] -> master.m3u8 on own video hosts
// (v.rentasolarpanel.top / v.starlantern.top), x264/AAC variants
// 2160/1080/720/480. Master parsed for variant rows + TYPE=AUDIO
// renditions (muxed today, so no invented audio label). Subs from
// /api/subs (en/hi attached). /api/servers answered empty from
// sandbox (embeds), not used. Bogus id -> 404 none -> [].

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


var API = "https://fli.cx";
var UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";

function headersFor(referer) {
  return { "User-Agent": UA, "Accept": "application/json, text/plain, */*",
    "Referer": referer, "Accept-Language": "en-US,en;q=0.9" };
}
async function httpText(url, referer) {
  var res = await fetch(url, { method: "GET", headers: headersFor(referer) });
  var text = await res.text();
  return { status: res.status, text: text };
}
async function httpJson(url, referer) {
  var r = await httpText(url, referer);
  var json = null;
  try { json = JSON.parse(r.text); } catch (e) {}
  return { status: r.status, json: json };
}

async function tmdbMeta(tmdbId, type) {
  try {
    var kind = type === "movie" ? "movie" : "tv";
    var key = (typeof TMDB_API_KEY !== "undefined") ? TMDB_API_KEY : "";
    if (!key) return null;
    var r = await httpJson("https://api.themoviedb.org/3/" + kind + "/" + tmdbId +
      "?api_key=" + key + "&append_to_response=external_ids", API + "/");
    if (!r.json) return null;
    var d = r.json;
    var imdb = d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || "";
    var title = d.title || d.name || "";
    var rd = d.release_date || d.first_air_date || "";
    return { imdb: imdb, title: title, year: rd.length >= 4 ? rd.slice(0, 4) : "",
      runtime: d.runtime || (d.episode_run_time && d.episode_run_time[0]) || null };
  } catch (e) { return null; }
}

function parseMaster(text, masterUrl) {
  var variants = [], audios = [], lines = String(text || "").split(/\r?\n/);
  var base = masterUrl.slice(0, masterUrl.lastIndexOf("/") + 1);
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-MEDIA:") === 0 && /TYPE=AUDIO/.test(line)) {
      var nm = line.match(/NAME="([^"]+)"/), lg = line.match(/LANGUAGE="([^"]+)"/);
      var label = nm ? nm[1] : (lg ? lg[1] : "");
      if (label && audios.indexOf(label) === -1) audios.push(label);
    } else if (line.indexOf("#EXT-X-STREAM-INF:") === 0) {
      var res = line.match(/RESOLUTION=(\d+)x(\d+)/);
      var bw = line.match(/BANDWIDTH=(\d+)/);
      var cod = line.match(/CODECS="([^"]+)"/);
      var url = "";
      for (var j = i + 1; j < lines.length; j++) {
        var n = lines[j].trim();
        if (n && n.charAt(0) !== "#") { url = n; break; }
      }
      if (!url) continue;
      if (url.indexOf("http") !== 0) url = base + url;
      variants.push({ url: url, height: res ? parseInt(res[2], 10) : 0,
        bandwidth: bw ? parseInt(bw[1], 10) : 0, codecs: cod ? cod[1] : "" });
    }
  }
  return { variants: variants, audios: audios };
}

function qualityRank(q) { var m = String(q || "").match(/(\d{3,4})/); return m ? parseInt(m[1], 10) : 0; }
function stickTier(r) {
  var q = qualityRank(r && r.quality);
  var heavy = /hevc|x265|h\.?265|av1/i.test(String((r && r._codecs) || ""));
  if (q > 1440) return heavy ? 9 : 8;
  if (q >= 1080) return heavy ? 4 : 0;
  if (q >= 720) return heavy ? 5 : 1;
  if (q > 0) return 6;
  return 7;
}
function finish(rows) {
  var sorted = rows.map(function (r, i) { return { r: r, i: i }; })
    .sort(function (a, b) { var d = stickTier(a.r) - stickTier(b.r); return d !== 0 ? d : a.i - b.i; })
    .map(function (x) { return x.r; });
  for (var k = 0; k < sorted.length; k++) {
    if (stickTier(sorted[k]) <= 3) {
      var r = sorted[k];
      if (typeof r.size === "string" && r.size.indexOf("Fire Stick pick") === -1)
        r.size += "\n\uD83D\uDCFA Fire Stick pick";
      break;
    }
  }
  sorted.forEach(function (r) {
    delete r._codecs;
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
    var meta = await tmdbMeta(tmdbId, type);
    if (!meta || !/^tt\d+$/.test(meta.imdb)) return out;
    var titleRef = API + "/title/" + meta.imdb + "/";
    var qs = "id=" + meta.imdb + (type === "tv" ? "&s=" + sNum + "&e=" + eNum : "");
    var both = await Promise.all([
      httpJson(API + "/api/play?" + qs, titleRef).catch(function () { return null; }),
      httpJson(API + "/api/subs?" + qs, titleRef).catch(function () { return null; })
    ]);
    var play = both[0];
    if (!play || !play.json || !Array.isArray(play.json.sources)) return out;
    var subs = [];
    var subData = both[1] && both[1].json;
    if (subData && Array.isArray(subData.tracks)) {
      var wanted = { en: 1, hi: 1 };
      for (var si = 0; si < subData.tracks.length && subs.length < 4; si++) {
        var t = subData.tracks[si];
        if (!t || !wanted[t.language] || t.sdh || !t.src) continue;
        var dup = false;
        for (var di = 0; di < subs.length; di++) if (subs[di].lang === t.language) dup = true;
        if (dup) continue;
        subs.push({ id: "flicx-" + t.language, url: t.src.indexOf("http") === 0 ? t.src : API + t.src,
          lang: t.language, label: t.label || t.language });
      }
    }
    for (var i = 0; i < play.json.sources.length; i++) {
      var src = play.json.sources[i];
      if (!src || typeof src.file !== "string" || !src.file) continue;
      var rows = [];
      try {
        var master = await httpText(src.file, API + "/");
        if (master.status === 200 && master.text.indexOf("#EXTM3U") !== -1) {
          var parsed = parseMaster(master.text, src.file);
          for (var vi = 0; vi < parsed.variants.length; vi++) {
            var v = parsed.variants[vi];
            rows.push({ url: v.url, quality: v.height ? v.height + "p" : "HD",
              codecs: v.codecs, audios: parsed.audios });
          }
        }
      } catch (e) {}
      if (!rows.length) rows.push({ url: src.file,
        quality: src.height ? src.height + "p" : "HD", codecs: "", audios: [] });
      for (var ri = 0; ri < rows.length; ri++) {
        var row = rows[ri];
        var host = (row.url.split("/")[2] || "").replace(/^www\./, "");
        var sz = formatStreamSize({ source: "Flicx", title: meta.title, year: meta.year,
          runtime: meta.runtime, quality: row.quality,
          season: type === "tv" ? sNum : undefined, episode: type === "tv" ? eNum : undefined,
          audio: row.audios, subtitles: subs, server: host, url: row.url });
        var st = { name: "Flicx", title: "Flicx", size: sz, url: row.url,
          quality: row.quality, type: "m3u8", _codecs: row.codecs,
          headers: { "User-Agent": UA, "Referer": API + "/" } };
        if (subs.length) st.subtitles = subs;
        out.push(st);
      }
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
