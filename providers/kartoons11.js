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



// Kartoons scraper for Nuvio
// Standalone, sandbox-compatible (no Node APIs, no external deps).
// Source: Kartoons provider. It is a thin client over another Stremio addon
// API (api.kartoons.to/api/stremio) protected by a token query parameter.
// The token below is the provider's own hardcoded default fallback (from
// KARTOONS_TOKEN default in the source) — no secret env needed.
// Flow: TMDB title -> kartoons catalog search -> best match -> (series:
// episode id via meta) -> /stream endpoint -> direct stream URLs.

var BASE_URL = "https://api.kartoons.to/api/stremio";
var TOKEN = "DNU1ZBzyTpwPldcjg09_RBKp5KgrQaMv0tdqDr9SX48";
var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";
var TIMEOUT = 20000;
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

var cache = {};

function fetchWithTimeout(url, options, timeoutMs) {
  // Timer-free (webOS TV QuickJS has no setTimeout): plain fetch;
  // the platform service bounds each request.
  return fetch(url, options || {});
}

function addonUrl(path) {
  var sep = path.indexOf("?") !== -1 ? "&" : "?";
  return BASE_URL + path + sep + "token=" + TOKEN;
}

function addonGet(path, timeoutMs) {
  return fetchWithTimeout(addonUrl(path), {
    headers: { "User-Agent": UA, "Accept": "application/json" },
  }, timeoutMs || TIMEOUT)
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; });
}

function cached(key, ttlMs, loader) {
  var entry = cache[key];
  if (entry && Date.now() < entry.expiresAt) return Promise.resolve(entry.data);
  return loader().then(function (data) {
    cache[key] = { data: data, expiresAt: Date.now() + ttlMs };
    return data;
  });
}

function tmdbMeta(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout(
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY,
    { headers: { Accept: "application/json" } },
    10000
  )
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return null;
      var title = j.title || j.name || null;
      var date = j.release_date || j.first_air_date || "";
      var year = /^\d{4}/.test(date) ? parseInt(date.substring(0, 4), 10) : null;
      return title ? { title: title, year: year } : null;
    })
    .catch(function () { return null; });
}

function getFullCatalog(type) {
  var catalogId = type === "movie" ? "kartoons_movies" : "kartoons_shows";
  return cached("catalog:full:" + type, 3600 * 1000, function () {
    return addonGet("/catalog/" + type + "/" + catalogId + ".json").then(function (data) {
      return (data && data.metas) || [];
    });
  });
}

function searchCatalog(type, query) {
  var catalogId = type === "movie" ? "kartoons_movies" : "kartoons_shows";
  var cleanQuery = String(query).replace(/\[.*?\]|\(.*?\)/g, "").trim();
  var queries = [cleanQuery, cleanQuery.replace(/[:\-–—]/g, " ").replace(/\s+/g, " ").trim()];
  if (cleanQuery.indexOf(":") !== -1) queries.push(cleanQuery.split(":")[0].trim());
  var i = 0;
  function next() {
    if (i >= queries.length) {
      // Fall back to the full catalog and let scoring pick the best.
      return getFullCatalog(type);
    }
    var q = queries[i++];
    if (!q || q.length < 2) return next();
    return addonGet("/catalog/" + type + "/" + catalogId + "/search=" + encodeURIComponent(q) + ".json")
      .then(function (data) {
        if (data && data.metas && data.metas.length) return data.metas;
        return next();
      });
  }
  return next();
}

function normWords(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .split(/\s+/).filter(Boolean);
}

function itemYear(meta) {
  var m = /\b(19\d\d|20\d\d)\b/.exec(meta.releaseInfo || "");
  return m ? parseInt(m[1], 10) : null;
}

function scoreCandidate(meta, title, year) {
  var titleWords = normWords(title);
  var set = {};
  normWords(meta.name).forEach(function (w) { set[w] = 1; });
  var hit = titleWords.filter(function (w) { return set[w]; }).length;
  if (!titleWords.length) return 0;
  var text = hit / titleWords.length;
  var yearBonus = 0;
  var iy = itemYear(meta);
  if (year && iy) yearBonus = iy === year ? 0.15 : -0.1;
  return text + yearBonus;
}

function matchItem(type, title, year) {
  return searchCatalog(type, title).then(function (metas) {
    if (!metas.length) return null;
    var best = null, bestScore = -1;
    metas.forEach(function (meta) {
      var s = scoreCandidate(meta, title, year);
      if (s > bestScore) { bestScore = s; best = meta; }
    });
    return bestScore >= 0.45 ? best : null;
  });
}

function getEpisodeId(showId, season, episode) {
  var formattedId = showId.indexOf("kartoons:") === 0 ? showId : "kartoons:" + showId;
  return cached("meta:series:" + formattedId, 3600 * 1000, function () {
    return addonGet("/meta/series/" + formattedId + ".json").then(function (data) {
      return (data && data.meta && data.meta.videos) || [];
    });
  }).then(function (videos) {
    var exact = null, byIndex = null;
    var seasonEps = videos.filter(function (v) { return v.season === season; })
      .sort(function (a, b) { return a.episode - b.episode; });
    for (var i = 0; i < videos.length; i++) {
      if (videos[i].season === season && videos[i].episode === episode) { exact = videos[i]; break; }
    }
    if (exact) return exact.id;
    if (seasonEps[episode - 1]) return seasonEps[episode - 1].id;
    var sorted = videos.slice().sort(function (a, b) { return a.episode - b.episode; });
    return sorted[episode - 1] ? sorted[episode - 1].id : null;
  });
}

// Audio labels (2026-12-22): the stream title carries the tag when the source
// exposes one (e.g. "Odelu (Multi) - S1E1" live 2026-12-22; the
// proxy master has no TYPE=AUDIO renditions, so no extra fetch).
// Every language named in the text, in order — full names anywhere,
// abbreviations (Hin/Tel/Mal/Ben/Jap...) only inside []/() tags or in
// a hyphen/slash chain, so a title word like "Ben" cannot invent
// Bengali. A language next to sub/subs/esub is a subtitle language,
// not audio, and is skipped. No language named => [] (never guess);
// Dual/Multi-Audio is returned only when the text itself says so.
var kt_AUDIO_LANGS = { hindi: "Hindi", english: "English", tamil: "Tamil", telugu: "Telugu", malayalam: "Malayalam", kannada: "Kannada", bengali: "Bengali", punjabi: "Punjabi", marathi: "Marathi", urdu: "Urdu", gujarati: "Gujarati", odia: "Odia", oriya: "Odia", assamese: "Assamese", nepali: "Nepali", japanese: "Japanese", korean: "Korean", chinese: "Chinese", arabic: "Arabic", russian: "Russian", spanish: "Spanish", french: "French", german: "German", italian: "Italian", portuguese: "Portuguese", thai: "Thai", vietnamese: "Vietnamese", indonesian: "Indonesian", malay: "Malay", filipino: "Filipino", sinhala: "Sinhala", persian: "Persian", turkish: "Turkish", dutch: "Dutch", polish: "Polish", ukrainian: "Ukrainian", czech: "Czech", greek: "Greek", hebrew: "Hebrew", romanian: "Romanian", hungarian: "Hungarian", swedish: "Swedish", danish: "Danish", finnish: "Finnish", norwegian: "Norwegian" };
var kt_AUDIO_ABBR = { hin: "Hindi", eng: "English", tam: "Tamil", tel: "Telugu", mal: "Malayalam", kan: "Kannada", ben: "Bengali", pun: "Punjabi", mar: "Marathi", urd: "Urdu", guj: "Gujarati", ori: "Odia", asm: "Assamese", nep: "Nepali", jap: "Japanese", jpn: "Japanese", kor: "Korean", chi: "Chinese", spa: "Spanish", fre: "French", fra: "French", ger: "German", deu: "German", ita: "Italian", por: "Portuguese", ara: "Arabic", rus: "Russian", tha: "Thai", vie: "Vietnamese", ind: "Indonesian" };
function ktAudioFromText(text) {
  var s = String(text || "");
  if (!s) return [];
  var bracket = "", bm, bre = /[\[\(]([^\]\)]*)[\]\)]/g;
  while ((bm = bre.exec(s)) !== null) bracket += " " + bm[1];
  var btoks = {};
  bracket.toLowerCase().split(/[^a-z]+/).forEach(function (t) { if (t) btoks[t] = 1; });
  var toks = [], tm, tre = /[a-z]+/gi;
  while ((tm = tre.exec(s)) !== null) toks.push({ t: tm[0].toLowerCase(), at: tm.index, end: tm.index + tm[0].length });
  var out = [], seen = {};
  function push(name) { if (name && !seen[name]) { seen[name] = 1; out.push(name); } }
  function isLangTok(t) { return !!(kt_AUDIO_LANGS[t] || kt_AUDIO_ABBR[t]); }
  for (var i = 0; i < toks.length; i++) {
    var t = toks[i].t;
    var prev = i > 0 ? toks[i - 1].t : "";
    var next = i + 1 < toks.length ? toks[i + 1].t : "";
    if (/^(sub|subs|subtitle|subtitles|subtitled|subbed|esub)$/.test(next)) continue;
    if (/^(sub|subs|subtitle|subtitles)$/.test(prev)) continue;
    if (kt_AUDIO_LANGS[t]) { push(kt_AUDIO_LANGS[t]); continue; }
    if (kt_AUDIO_ABBR[t]) {
      var chain = false;
      if (i > 0 && isLangTok(prev) && /^\s*[-+&\/]\s*$/.test(s.slice(toks[i - 1].end, toks[i].at))) chain = true;
      if (i + 1 < toks.length && isLangTok(next) && /^\s*[-+&\/]\s*$/.test(s.slice(toks[i].end, toks[i + 1].at))) chain = true;
      if (btoks[t] || chain) push(kt_AUDIO_ABBR[t]);
    }
  }
  if (out.length) return out;
  if (/\bdual[ ._-]?audio\b/i.test(s) || /\(dual\)/i.test(s)) return ["Dual Audio"];
  if (/\bmulti[ ._-]?(audio|dub)\b/i.test(s) || /\(multi\)/i.test(s)) return ["Multi Audio"];
  if (/\boriginal[ ._-]?audio\b/i.test(s)) return ["Original"];
  return [];
}
function ktAudioFromValue(v) {
  if (!v) return [];
  if (Array.isArray(v)) {
    var out = [], seen = {};
    v.forEach(function (item) {
      ktAudioFromValue(item).forEach(function (name) {
        if (!seen[name]) { seen[name] = 1; out.push(name); }
      });
    });
    return out;
  }
  if (typeof v === "object") return ktAudioFromValue(v.language || v.lang || v.name || v.label || v.code || "");
  var raw = String(v).trim();
  var code = raw.toLowerCase().replace(/[^a-z]/g, "");
  var codes = { hi: "Hindi", hin: "Hindi", en: "English", eng: "English", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German" };
  if (codes[code]) return [codes[code]];
  return ktAudioFromText(raw);
}
function ktAudioFromPageTitle(title) {
  var s = String(title || "").replace(/&amp;/g, "&");
  var tail = /(?:watch|available)(?:\s+now)?\s+in\s+(.+)$/i.exec(s);
  if (tail) { var a = ktAudioFromText(tail[1]); if (a.length) return a; }
  var bracket = "", bm, bre = /[\[\(]([^\]\)]*)[\]\)]/g;
  while ((bm = bre.exec(s)) !== null) bracket += " " + bm[1];
  if (bracket) { var b = ktAudioFromText(bracket); if (b.length) return b; }
  var dub = /([a-z]+(?:\s*[-+&]\s*[a-z]+)*)\s+(?:dubbed|dub|audio)\b/i.exec(s);
  if (dub) return ktAudioFromText(dub[1]);
  return [];
}

function qualityFromLabel(label) {
  var m = /(\d{3,4})p/i.exec(label || "");
  return m ? m[1] + "p" : "Unknown";
}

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


// Quality rank (v1.0.8, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function kartoonsQualityRank(q) {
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
function kartoonsStickTier(r) {
  var q = kartoonsQualityRank(r && r.quality);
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
function kartoonsStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function kartoonsSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = kartoonsStickTier(a.r) - kartoonsStickTier(b.r);
    if (d !== 0) return d;
    d = kartoonsStickSize(a.r) - kartoonsStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (kartoonsStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function kartoonsPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = kartoonsQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var type = mediaType === "tv" ? "series" : "movie";
  return tmdbMeta(tmdbId, mediaType).then(function (meta) {
    if (!meta) return [];
    return matchItem(type, meta.title, meta.year);
  }).then(function (item) {
    if (!item) return [];
    var id = String(item.id || "").replace(/^kartoons:/, "");
    if (type === "movie") return { streamId: id, title: item.name };
    return getEpisodeId(id, seasonNum || 1, episodeNum || 1).then(function (epId) {
      if (!epId) return null;
      return { streamId: String(epId).replace(/^kartoons:/, ""), title: item.name };
    });
  }).then(function (resolved) {
    if (!resolved) return [];
    var formattedId = "kartoons:" + resolved.streamId;
    return cached("streams:" + formattedId, 1800 * 1000, function () {
      return addonGet("/stream/" + type + "/" + formattedId + ".json").then(function (data) {
        return (data && data.streams) || [];
      });
    }).then(function (streams) {
      return kartoonsPrefixQuality(kartoonsSortByQuality(streams.filter(function (s) {
        return s && typeof s.url === "string" && /^https?:\/\//.test(s.url);
      }).map(function (s) {
        var label = [s.name, s.title].filter(Boolean).join(" ").trim();
        var kAudio = ktAudioFromText([s.name, s.title, s.description].filter(Boolean).join(" "));
        if (!kAudio.length) kAudio = ktAudioFromPageTitle(resolved.title || "");
        var kBody = formatStreamSize({ source: "Kartoons", title: resolved.title || "",
          quality: qualityFromLabel(label),
          season: type === "series" ? (seasonNum || 1) : undefined,
          episode: type === "series" ? (episodeNum || 1) : undefined,
          audio: kAudio.length ? kAudio : undefined,
          server: (s.name && s.name !== "Kartoons") ? s.name : undefined, url: s.url });
        return {
          name: "Kartoons",
          title: "Kartoons",
          size: kBody,
          url: s.url,
          quality: qualityFromLabel(label),
          type: "direct",
        };
      })));
    });
  }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.KartoonsScraperModule = { getStreams: getStreams };
}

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
