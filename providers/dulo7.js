// Dulo (dulo.mov) — ported from replitfree6-lang/Nuvio-streams
// (upstream providers/dulo.js, single-file scraper, no deps).
// TMDB-keyed first-party resolve endpoint, no site search, so no
// title matching to go wrong. Port changes vs upstream: guest
// TMDB_API_KEY (no embedded key), v5 fetch prelude + chain-
// retry postlude v2. Subtitles and the site's own proxy HLS
// URLs are kept verbatim; plugin stays standalone.
// v1.1.1 (2026-12-26): device fail on PHM while Flicx/NxSha played.
// Labels lie: "Lotus Antler 1080p" PHM is really 3840x2160 h264
// L5.1 (ffprobe) and was the Fire Stick pick; "Ivy Antler 720p"
// is really 480p multi-audio. TV order now 720-labelled first as
// pick, Lotus last within 1080; phone quality prefixes unchanged.
// Resolve pending never clears, so polling stops once the source
// set is stable for 2 polls (17s -> ~7s). Rows carry proxyHeaders.
// v1.1.0 (2026-12-25): re-added at user order. Resolve endpoint is
// BACK (200, sources merge while pending; PHM streams verified,
// playlist 200 mpegurl, muxed - no TYPE=AUDIO renditions, so no
// invented audio label). doolo now answers cap_required (401) and
// /sources 301/403, so doolo only runs if its source list answers
// (no fallback fan-out). Added: Fire Stick pick ordering, phone
// quality prefixes, Accept-Language, no timers at all.
// v1.0.4 (2026-11-16): Pickle KEPT — the 2026-10-25 drop (12s
// promo clip) is outdated; the site's player was verified playing
// full Project Hail Mary via Pickle 4K (2:36:31) on 2026-11-16
// and the user asked for Pickle by name. (Pickle only flows when
// the resolve endpoint answers; it is 503 from the sandbox but
// the site's player proves it works in a real browser.)
// v1.0.3 (2026-11-16): the /api/streams/resolve endpoint is down
// (503 "Source discovery is temporarily unavailable" since
// 2026-11-14, both direct and via the site's proxy) while the
// site's player still plays — it also queries the per-source API
// on doolo.dulo.mov (the site's VITE_SOURCES_API_URL). This port
// now uses that API as its primary path: GET /sources for the
// source names, then GET /sources/<name>?tmdb=&type= (plus
// season/episode for TV) per source, all in parallel. The
// resolve endpoint is kept as a secondary source for when it
// recovers. Verified live: PHM 4, Matrix 6, BB S1E1 4 streams
// via doolo; its HLS master playlists load and play (H.264/AAC).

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

// ---------------------------------------------------------------------------
// Dulo — Nuvio plugin (scraper) for https://dulo.mov
// Movies, TV shows and anime, keyed directly by TMDB id (no site search).
//
// Flow (mirrors the site's own web client, which queries BOTH in
// parallel and merges them):
//   PRIMARY — per-source API on doolo.dulo.mov (VITE_SOURCES_API_URL):
//     GET https://doolo.dulo.mov/sources
//         -> { sources: [ { name, group }, ... ] }   (11 names, live)
//     GET https://doolo.dulo.mov/sources/<name>
//         ?tmdb=<id>&type=movie|tv[&season=<s>&episode=<e>]
//         -> { source, streams: [ { kind, url, label } ] }
//            or { error: { code: "no_streams" } }
//     kind "hls" -> m3u8, "mp4" -> mp4; label is the quality
//     ("2160p"). Stream URLs are direct HLS master playlists on
//     doolo.dulo.mov (verified live, H.264/AAC, multi-variant).
//   SECONDARY — first-party resolve endpoint (down since 2026-11-14):
//     GET https://dulo.mov/api/streams/resolve
//         ?tmdbId=<id>&type=movie|tv&progressive=true
//         [&seasonId=<s>&episodeId=<e>] [&title=&year=&runtime=]
//       -> { found: true, pending: false, sources: [
//            { label, url, type, captions: [
//                { id, url, language, display, format, hearingImpaired } ] } ] }
//     Kept so its pool (Prime, Zenith, Aurora, Cobalt, ...) returns
//     when the service recovers; a 503 answers fast with no sources
//     and costs nothing.
//
// Source kinds (observed live):
//   - "Pickle · 4K": KEPT since v1.0.4 (see the ordering block
//     below) — the site's player plays the full feature via
//     Pickle (verified PHM 2:36:31 on 2026-11-16); the old
//     12s-promo-clip drop (2026-10-25) is outdated.
//   - The doolo pool (Falcon, Osprey, Swift, Wren, Finch, Robin,
//     Sparrow, Lark, Egret, Ibis, Condor): direct HLS on
//     doolo.dulo.mov, label is the quality. (Swift has no PHM
//     streams right now — the API returns no_streams for it;
//     Sparrow IS a real website source, confirmed in the
//     player's Sources menu and via the API.)
//   - The resolve pool (Prime, Zenith, Chandra, Breeze, ...): HLS
//     playlists served through the site's stream proxy
//     (zstream-proxy.bluevelvet.space/?payload=...&headers=...). The
//     proxy URLs are plain GETs: the master playlist and its segments
//     are all proxy URLs, so any HLS player can follow them.
// Captions from the resolve response are attached to every stream
// as subtitles; doolo streams carry no captions.
//
// Platform notes (from earlier webOS work): no optional chaining /
// matchAll etc., every setTimeout use is guarded (that runtime has
// none), string season/episode arguments are coerced to numbers.
// ---------------------------------------------------------------------------

var API = "https://dulo.mov";
var DOOLO_API = "https://doolo.dulo.mov";
var DOOLO_SOURCES_FALLBACK = ["falcon", "osprey", "swift", "wren", "finch", "robin", "sparrow", "lark", "egret", "ibis", "condor"];
var DOOLO_TIMEOUT_MS = 20000;
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";
var RESOLVE_TIMEOUT_MS = 24000;
var TMDB_TIMEOUT_MS = 12000;

function isBlank(s) {
    return s == null || String(s).trim() === "";
}

function qualityFromLabel(label) {
    var m = String(label || "").match(/\b(2160|1440|1080|720|480|360)\s*p\b/i);
    if (m) return m[1] + "p";
    if (/\b4K\b/i.test(String(label || ""))) return "2160p";
    return "Auto";
}

function spinWait(ms) { var end = Date.now() + ms; while (Date.now() < end) {} }

async function httpJson(url, timeoutMs, referer) {
    var headers = {
        "User-Agent": UA,
        "Accept": "application/json, text/plain, */*",
        "Referer": referer || API + "/",
        "Accept-Language": "en-US,en;q=0.9",
    };
    var res = await fetch(url, {
        method: "GET",
        headers: headers,
    });
    var text = await res.text();
    var json = null;
    try { json = JSON.parse(text); } catch (e) {}
    return { status: res.status, text: text, json: json };
}

async function tmdbDetails(tmdbId, type) {
    try {
        var kind = type === "movie" ? "movie" : "tv";
        var key = (typeof TMDB_API_KEY !== "undefined") ? TMDB_API_KEY : "";
        if (!key) return null;
        var r = await httpJson("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + key, TMDB_TIMEOUT_MS, "");
        if (r.json) return r.json;
    } catch (e) {}
    return null;
}

async function resolveStreams(tmdbId, type, season, episode, meta) {
    var qs = "tmdbId=" + encodeURIComponent(tmdbId) + "&type=" + type + "&progressive=true";
    if (type === "tv") {
        qs += "&seasonId=" + season + "&episodeId=" + episode;
    }
    if (meta) {
        if (meta.title) qs += "&title=" + encodeURIComponent(meta.title);
        if (meta.year) qs += "&year=" + encodeURIComponent(meta.year);
        if (meta.runtime) qs += "&runtime=" + encodeURIComponent(Math.round(meta.runtime));
    }
    var url = API + "/api/streams/resolve?" + qs;
    var referer = API + "/watch/" + type + "/" + tmdbId;
    // The endpoint long-polls while pending: like the site's client, keep
    // polling and merge sources by label until it stops pending (bounded
    // so the app's Test is never left hanging).
    var merged = [];
    var mergedLabels = {};
    var deadline = Date.now() + 15000;
    var pending = true;
    var polls = 0;
    var stablePolls = 0;
    while (pending && Date.now() < deadline) {
        var r = null;
        var before = merged.length;
        try { r = await httpJson(url, RESOLVE_TIMEOUT_MS, referer); } catch (e) { r = null; }
        polls++;
        if (r && r.json && Array.isArray(r.json.sources)) {
            for (var i = 0; i < r.json.sources.length; i++) {
                var s = r.json.sources[i];
                if (s && s.label && !mergedLabels[s.label]) {
                    mergedLabels[s.label] = true;
                    merged.push(s);
                }
            }
        }
        pending = !!(r && r.json && r.json.pending);
        if (!pending) break;
        // pending stays true long after the source set settles
        // (verified 2026-12-26: same 3 sources for 10+ polls);
        // stop after 2 stable polls instead of burning 15s.
        if (merged.length === before && polls >= 2) stablePolls++;
        else stablePolls = 0;
        if (stablePolls >= 2) break;
        if (Date.now() + 2000 >= deadline) break;
        spinWait(700);
    }
    return { found: merged.length > 0, sources: merged };
}

function capitalizeName(name) {
    var s = String(name || "");
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

async function dooloSourceNames() {
    try {
        var r = await httpJson(DOOLO_API + "/sources", DOOLO_TIMEOUT_MS, API + "/");
        if (r && r.json && Array.isArray(r.json.sources)) {
            var names = [];
            for (var i = 0; i < r.json.sources.length; i++) {
                var s = r.json.sources[i];
                if (s && typeof s.name === "string" && s.name) names.push(s.name);
            }
            if (names.length) return names;
        }
    } catch (e) {}
    return []; // cap_required era: no list, no fan-out
}

async function dooloSourceStreams(name, tmdbId, type, season, episode) {
    try {
        var qs = "tmdb=" + encodeURIComponent(tmdbId) + "&type=" + type;
        if (type === "tv") qs += "&season=" + season + "&episode=" + episode;
        var r = await httpJson(DOOLO_API + "/sources/" + encodeURIComponent(name) + "?" + qs, DOOLO_TIMEOUT_MS, API + "/");
        if (r && r.json && Array.isArray(r.json.streams)) return r.json.streams;
    } catch (e) {}
    return [];
}

// Primary path: the site's per-source API on doolo.dulo.mov. Fetch the
// source list, then query every source in parallel (as the site's own
// client does) and collect { label, url, type, pool, captions } rows.
// A source that errors, times out or returns no_streams contributes
// nothing; a bad /sources answer falls back to the known names.
async function dooloStreams(tmdbId, type, season, episode) {
    var out = [];
    try {
        var names = await dooloSourceNames();
        var jobs = [];
        for (var i = 0; i < names.length; i++) {
            (function (nm) {
                jobs.push(dooloSourceStreams(nm, tmdbId, type, season, episode).then(function (streams) {
                    for (var j = 0; j < streams.length; j++) {
                        var s = streams[j];
                        if (!s || typeof s.url !== "string" || !s.url) continue;
                        var kind = String(s.kind || "").toLowerCase();
                        if (kind !== "hls" && kind !== "mp4") continue;
                        out.push({
                            label: capitalizeName(nm) + (s.label ? " \u00b7 " + s.label : ""),
                            url: s.url,
                            type: kind === "mp4" ? "mp4" : "hls",
                            pool: capitalizeName(nm),
                            captions: []
                        });
                    }
                }));
            })(names[i]);
        }
        await Promise.all(jobs);
    } catch (e) {}
    return out;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

// __STREAM_LABEL_FORMATTER__ v2: one-line emoji label for every stream.
// Movie:  🎬 <Title> • 📺 <Quality> • 🔊 <Audio> • 💬 <Subs> • 🖥️ <Provider> • 🗄️ <Server>
// Series: 🎬 <Title> • 📺 <Quality> • 📂 Season <N> • 🎞️ Episode <N> • 🔊 <Audio> • 💬 <Subs> • 🖥️ <Provider> • 🗄️ <Server>
// Segments with no data are omitted, except Quality (always shown, "Unknown" fallback).
// Server = explicit server label when the provider knows one, else the stream URL's hostname.
// Pure string work, no timers, no TextEncoder, no fetch. Never throws.
function formatStreamLabel(o) {
  try {
    o = o || {};
    var parts = [];
    function str(v) { return (v === undefined || v === null) ? "" : String(v).trim(); }
    function langName(v) {
      var k = str(v).toLowerCase();
      var map = { en: "English", eng: "English", english: "English", hi: "Hindi", hin: "Hindi", hindi: "Hindi",
        es: "Spanish", spa: "Spanish", fr: "French", fre: "French", fra: "French", de: "German", ger: "German", deu: "German",
        it: "Italian", ita: "Italian", pt: "Portuguese", por: "Portuguese", ru: "Russian", rus: "Russian",
        ar: "Arabic", ara: "Arabic", bn: "Bengali", ben: "Bengali", zh: "Chinese", chi: "Chinese", zho: "Chinese",
        ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu",
        ml: "Malayalam", mal: "Malayalam", mr: "Marathi", mar: "Marathi", pa: "Punjabi", pan: "Punjabi",
        ur: "Urdu", urd: "Urdu", id: "Indonesian", ind: "Indonesian", ms: "Malay", msa: "Malay", vi: "Vietnamese",
        vie: "Vietnamese", th: "Thai", tha: "Thai", tl: "Filipino", fil: "Filipino", nl: "Dutch", nld: "Dutch",
        sv: "Swedish", swe: "Swedish", da: "Danish", dan: "Danish", fi: "Finnish", fin: "Finnish",
        no: "Norwegian", nor: "Norwegian", pl: "Polish", pol: "Polish", tr: "Turkish", tur: "Turkish",
        uk: "Ukrainian", ukr: "Ukrainian", cs: "Czech", ces: "Czech", cze: "Czech", el: "Greek", ell: "Greek",
        he: "Hebrew", heb: "Hebrew", ro: "Romanian", ron: "Romanian", rum: "Romanian", hu: "Hungarian", hun: "Hungarian", arabic: "Arabic", bengali: "Bengali", chinese: "Chinese", filipino: "Filipino", indonesian: "Indonesian", portuguese: "Portuguese", russian: "Russian", urdu: "Urdu", spanish: "Spanish", french: "French", german: "German", italian: "Italian", japanese: "Japanese", korean: "Korean", tamil: "Tamil", telugu: "Telugu", malayalam: "Malayalam", marathi: "Marathi", punjabi: "Punjabi", vietnamese: "Vietnamese", thai: "Thai", dutch: "Dutch", swedish: "Swedish", danish: "Danish", finnish: "Finnish", norwegian: "Norwegian", polish: "Polish", turkish: "Turkish", ukrainian: "Ukrainian", czech: "Czech", greek: "Greek", hebrew: "Hebrew", romanian: "Romanian", malay: "Malay" };
      if (map[k]) return map[k];
      return str(v);
    }
    var title = str(o.title);
    if (title) parts.push("🎬 " + title);
    var q = str(o.quality);
    if (!q || q.toLowerCase() === "unknown") q = "Unknown";
    parts.push("📺 " + q);
    if (o.season !== undefined && o.season !== null && String(o.season) !== "") parts.push("📂 Season " + o.season);
    if (o.episode !== undefined && o.episode !== null && String(o.episode) !== "") parts.push("🎞️ Episode " + o.episode);
    var audio = o.audio;
    if (Array.isArray(audio)) audio = audio.filter(function (a) { return str(a); }).join(" / ");
    audio = str(audio);
    if (audio && audio.toLowerCase() !== "unknown") parts.push("🔊 " + audio);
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
      parts.push("💬 " + shown);
    }
    var size = str(o.size);
    if (size) parts.push("📦 " + size);
    var extra = str(o.extra);
    if (extra) parts.push(extra);
    var src = str(o.source) || str(o.provider);
    if (src) parts.push("🖥️ " + src);
    var server = str(o.server);
    if (!server && str(o.url)) {
      var h = str(o.url).split("/")[2] || "";
      server = h.replace(/^www\./, "");
    }
    if (server) parts.push("🗄️ " + server);
    return parts.join(" • ");
  } catch (e) {
    try { return (o && (o.source || o.provider) ? String(o.source || o.provider) : "Stream") + " • " + (o && o.quality ? String(o.quality) : "Unknown"); } catch (e2) { return "Stream"; }
  }
}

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

function duloQualityRank(q){var s=String(q||"").toLowerCase();if(/4k|2160|uhd/.test(s))return 2160;var m=s.match(/(\d{3,4})/);if(m)return parseInt(m[1],10);if(/hd/.test(s))return 720;if(/sd/.test(s))return 480;return 0;}
function duloStickTier(r){var q=duloQualityRank(r&&r.quality);var t=String((r&&r.quality)||"")+" "+String((r&&r.size)||"");var heavy=/hevc|x265|h\.?265|av1|10\s*-?bit/i.test(t);if(q>=2160)return 9;if(q>=720&&q<1080)return heavy?5:0;if(q>0&&q<720)return 1;if(q>=1080)return /lotus/i.test(t)?3:2;return 7;}
function duloFinish(rows){var sorted=rows.map(function(r,i){return{r:r,i:i};}).sort(function(a,b){var d=duloStickTier(a.r)-duloStickTier(b.r);return d!==0?d:a.i-b.i;}).map(function(x){return x.r;});for(var k=0;k<sorted.length;k++){if(duloStickTier(sorted[k])<=3){var r=sorted[k];if(r&&typeof r.size==="string"&&r.size.indexOf("Fire Stick pick")===-1)r.size+="\n\uD83D\uDCFA Fire Stick pick";break;}}sorted.forEach(function(r){if(!r||r.quality==null||String(r.quality)==="")return;var rank=duloQualityRank(r.quality);var n=rank>=2160?6:rank>=1080?5:rank>=720?4:rank>=480?3:rank>=360?2:rank>0?1:0;var pad="";for(var i=0;i<n;i++)pad+=" ";r.quality=pad+r.quality;});return sorted;}

async function getStreams(tmdbId, mediaType, season, episode) {
    var out = [];
    try {
        var type = mediaType === "movie" ? "movie" : "tv";
        var sNum = season == null || season === "" ? 1 : parseInt(season, 10);
        var eNum = episode == null || episode === "" ? 1 : parseInt(episode, 10);
        if (isNaN(sNum)) sNum = 1;
        if (isNaN(eNum)) eNum = 1;

        var details = await tmdbDetails(tmdbId, type);
        var meta = null;
        var displayTitle = "TMDB " + tmdbId;
        var mediaTitle = "TMDB " + tmdbId;
        if (details) {
            var t = details.title || details.name || null;
            var y = null;
            var rd = details.release_date || details.first_air_date || "";
            if (rd && rd.length >= 4) y = rd.slice(0, 4);
            meta = { title: t, year: y, runtime: details.runtime || null };
            if (t) displayTitle = t + (type === "movie" ? "" : " S" + sNum + "E" + eNum);
            if (t) mediaTitle = t;
        }

        // Run both paths in parallel (as the site's own client does):
        // the first-party resolve endpoint (down since 2026-11-14,
        // answers fast with no sources) and the per-source API on
        // doolo.dulo.mov (live). Merge, dedupe by URL.
        var both = await Promise.all([
            resolveStreams(tmdbId, type, sNum, eNum, meta),
            dooloStreams(tmdbId, type, sNum, eNum)
        ]);
        var all = [];
        var data = both[0];
        if (data && Array.isArray(data.sources)) {
            for (var i = 0; i < data.sources.length; i++) {
                var s = data.sources[i];
                if (!s || typeof s.url !== "string" || !s.url) continue;
                all.push(s);
            }
        }
        var dsrc = both[1];
        for (var di = 0; di < dsrc.length; di++) {
            var ds = dsrc[di];
            if (!ds || typeof ds.url !== "string" || !ds.url) continue;
            all.push(ds);
        }
        if (!all.length) return out;

        // Pickle is KEPT (v1.0.4, 2026-11-16): the 2026-10-25 drop
        // (12s promo clip) is outdated — the site's own player was
        // verified playing full Project Hail Mary via Pickle 4K
        // (2:36:31, film footage) on 2026-11-16, and the user asked
        // for Pickle by name. If a Pickle row is ever found to be a
        // promo clip for a specific title, re-evaluate then.

        var seen = {};
        for (var j = 0; j < all.length; j++) {
            var src = all[j];
            if (seen[src.url]) continue;
            seen[src.url] = true;
            var subs = [];
            if (Array.isArray(src.captions) && src.captions.length) {
                for (var k = 0; k < src.captions.length; k++) {
                    var c = src.captions[k];
                    if (c && typeof c.url === "string" && c.url) {
                        // The app's SubtitleDto REQUIRES `lang` (not
                        // `language`) and reads `label`; without `lang`
                        // the whole subtitle is dropped, so Dulo's own
                        // captions never showed in the player.
                        var dlang = String(c.display || c.language || "Unknown").toLowerCase();
                        subs.push({ id: "dulo-" + dlang + "-" + k, url: c.url, lang: dlang, label: c.display || c.language || "Unknown" });
                    }
                }
            }
            var pool = (src.pool && String(src.pool).trim()) || "";
            if (!pool) {
                var lblParts = String(src.label || "").split("\u00b7");
                pool = lblParts.length > 1 ? lblParts[0].trim() : "";
                if (/^(2160p|1440p|1080p|720p|480p|360p|4K)$/i.test(pool)) pool = "";
            }
            var sz = formatStreamSize({ source: "Dulo", title: mediaTitle, year: meta ? meta.year : null, runtime: meta ? meta.runtime : null, quality: qualityFromLabel(src.label), season: type === "tv" ? sNum : undefined, episode: type === "tv" ? eNum : undefined, subtitles: subs, server: pool, url: src.url });
            var st = {
                name: "Dulo",
                title: "Dulo",
                size: sz,
                url: src.url,
                quality: qualityFromLabel(src.label),
                headers: { "User-Agent": UA, "Referer": API + "/", "Accept-Language": "en-US,en;q=0.9" },
                behaviorHints: { proxyHeaders: { request: { "User-Agent": UA, "Referer": API + "/", "Accept-Language": "en-US,en;q=0.9" } } },
            };
            var t2 = src.type;
            if (t2 === "mp4" || t2 === "mkv" || t2 === "webm") st.type = t2;
            else st.type = "m3u8";
            if (subs.length) st.subtitles = subs;
            out.push(st);
        }
    } catch (err) {
        // Return whatever was collected; a scraper must not throw.
    }
    return duloFinish(out);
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
