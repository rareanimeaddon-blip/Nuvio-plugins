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

/* CNO (cno.to) — REMADE FROM SCRATCH (cno11, v1.0.0, 2026-11-28).
   The site is a TMDB-keyed app with a JSON detail API listing every
   playable source per title. Only one source is a direct stream:
   kind "hls" (own servers, e.g. "Server 21"): /api/s/{n}/movie/{tmdb}
   or /api/s/{n}/tv/{tmdb}/{s}/{e} returns a master playlist whose
   variants live on v.lumenbox.top (segments ALWAYS on lumenbox.top,
   even when the variant playlist is served from a mirror host).
   The two "embed" sources are not direct streams: CineSrc (cinesrc.st)
   is a JS-driven Next.js player with no direct video URL in its HTML,
   and VidFast (vidfast.vc) is an RSA-encrypted embed API the TV guest
   cannot use (no WebCrypto). Both are skipped.
   THE GATE, RE-CHECKED 2026-11-28: the video hosts gate on User-Agent,
   but it is now a NARROW blocklist of scripting/automation UAs (curl,
   wget, python-requests, Go, okhttp default, Lavf/ffmpeg, bare
   Mozilla/5.0). Browser UAs pass — and so do real player UAs:
   ExoPlayerLib, mpv, Nuvio, Dalvik, stagefright all return 200/206,
   and an empty UA passes too. Referer is NOT required. (In Nov 2026
   a desktop Chrome UA was 403 on every video hop; today it is 200.)
   So this remake returns the DIRECT 1080p variant URL with NO headers
   at all — the player sends its own UA to segments, and the provider's
   headers never reached them anyway (proven Nov 2026). The one thing
   only a device test can settle is which UA the Nuvio player sends.
   Variant pick is by height range (1000-1399 = 1080p): PHM lists
   non-standard resolutions (1922x1080, 3832x2152). Rows capped at 4.
   v1.0.4 (cno15, 2026-12-15): also returns the 720p variant (height
   700-999) as a row below the 1080p row — CNO's server is slow
   (~4.9 Mbps), so 1080p stalls on the Fire TV Stick; 720p is the
   lighter option the same server can feed. Quality sort keeps every
   1080p row above every 720p row; space-prefix tiers unchanged.
   Gate: detail id echo + exact TMDB title match. No timers, no
   TextEncoder/WebCrypto - TV guest safe.
   v1.0.1 (cno12, 2026-11-28): the site tightened its gate the same
   morning it shipped — /api/s now 404s "Not on this server" unless
   the request carries Sec-Fetch-Site: same-origin (a real browser
   sends it; curl and the app's fetch do not). One header, proven by
   bisection: Sec-Fetch-Site alone -> 200; Sec-Fetch-Mode, Dest,
   client hints, Accept-Language alone -> 404. Provider fetches are
   back on the ANDROID Chrome UA: the lumenbox variant/segment gate
   now 403s the DESKTOP Chrome UA but still allows Android UA and
   ExoPlayerLib (the player's own UA), so the player-side hops pass.
   The header is sent on every provider fetch (detail + master).
   v1.0.5 (cno16, 2026-12-19 evening healthcheck): the listed own
   server (s21) intermittently 404s "Not on this server" for titles
   its own detail API lists — measured ~1 in 4 requests answering
   200 with the master playlist, the rest 404, each ~2.4s (Matrix,
   PHM and Breaking Bad all affected; 14:00 run was clean). Retry
   the listed HLS source's master fetch up to 4 sequential attempts
   before giving up to the own-server fallback; a title the detail
   API does not list as HLS is unchanged.
   v1.0.6 (cno17, 2026-12-20): /api/s/{n} now gate-404s
   "Not on this server" for non-residential egress on EVERY probe
   (curl, Node with full browser headers, site pass cookie from
   POST /api/p — all 404; browser-fetch egress 403), while the
   website plays fine from the user's own IP and the detail API
   still lists Server 21 HLS (sealed:false). The gate is on the
   fetching IP/fingerprint, not headers or cookies. So when the
   provider-side master fetch is gated after retries, emit the
   master playlist URL itself as an HLS row (quality "HD",
   adaptive) with playback headers (Android UA, Referer,
   Sec-Fetch-Site same-origin) — the player fetches it from the
   device IP, same as the website. When the master fetch works,
   variant rows (1080p + 720p) are returned exactly as before.
   v1.0.7 (cno18, 2026-12-22): audio labels - TYPE=AUDIO renditions
   parsed from the master text already fetched (no extra fetch) and
   passed to the formatter. The IP-gated master-to-player fallback row
   is unchanged and stays unlabelled (its playlist fetch is the gated
   one); label only when the fetch succeeded.
   v1.0.9 (cno20, 2026-12-25): user: CNO "1080p written firestick
   pick and that streams lags a lot" on the stick. Cause: variant
   pick only ever emitted 1080p (+720p if present) - 480p/360p
   variants were discarded, so a master with no 720p variant left
   the lagging 1080p as the only row and the stick-sort labelled it
   the pick; the adaptive master fallback (HD) also got the pick
   label though the player may choose 1080p from it. Now ALL
   variants are emitted (relative URLs resolved, BANDWIDTH/CODECS
   read), TV order puts the lowest-bitrate 720p (else 480p/360p)
   first, and only a <=720p variant row can be labelled Fire Stick
   pick. Master fallback is "HD (adaptive)", never the pick.
   v1.0.10 (cno21, 2026-12-25): user stick PHM playback HTTP 404
   on the pick row. Sandbox cannot reproduce (master IP-gated,
   404 "Not on this server" here; on device master fetch works
   and variant rows are emitted). Suspects: relative variant
   URLs resolved against the /api/s/... master path invent a
   cno.to path that 404s, and/or variant rows carried no
   playback headers. Fix, device-judged: every variant URL is
   PROBED provider-side (same headers) before emission - only
   variants answering a real playlist become rows, so a
   mis-resolved/dead variant can never be the pick; variant
   rows now carry playback headers + proxyHeaders, type hls;
   the master adaptive row is always appended last as the
   website-proven fallback. No passing variant -> master only. */
var CNO_BASE = "https://cno.to";
var CNO_UA = "Mozilla/5.0 (Linux; Android 14; CPH2585) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

function cnHeaders(referer) {
  return { "User-Agent": CNO_UA, "Referer": referer || (CNO_BASE + "/"), "Accept": "*/*", "Sec-Fetch-Site": "same-origin" };
}
function cnFetchText(url, referer) {
  return fetch(url, { headers: cnHeaders(referer) }).then(function (r) { return r.ok ? r.text() : ""; }).catch(function () { return ""; });
}
function cnFetchJson(url, referer) {
  return cnFetchText(url, referer).then(function (t) { try { return t ? JSON.parse(t) : null; } catch (e) { return null; } });
}
function cnNorm(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}
function cnTmdbMeta(tmdbId, type) {
  var key = "";
  try { key = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) ? TMDB_API_KEY : ""; } catch (e) {}
  if (!key) return Promise.resolve(null);
  var seg = type === "tv" ? "tv" : "movie";
  return cnFetchJson("https://api.themoviedb.org/3/" + seg + "/" + tmdbId + "?api_key=" + key, "https://www.themoviedb.org/").then(function (d) {
    if (!d || !d.id) return null;
    var date = d.release_date || d.first_air_date || "";
    return { title: d.title || d.name || "", year: date ? parseInt(date.slice(0, 4), 10) || 0 : 0 };
  }).catch(function () { return null; });
}
function cnGate(detail, meta, tmdbId) {
  if (!detail || String(detail.id) !== String(tmdbId)) return false;
  if (meta && meta.title) {
    if (cnNorm(detail.title) !== cnNorm(meta.title)) return false;
    var dy = parseInt(detail.year, 10) || 0;
    if (meta.year && dy && Math.abs(dy - meta.year) > 1) return false;
  }
  return true;
}
function cnQualityFromRes(w, h) {
  if (h >= 2100) return "4K";
  if (h >= 1400) return "1440p";
  if (h >= 1000) return "1080p";
  if (h >= 700) return "720p";
  if (h >= 460) return "480p";
  if (h > 0) return "360p";
  return "HD";
}
/* Pick variants from a master playlist (v1.0.9, 2026-12-25): emit
   EVERY variant, not just 1080p+720p. CNO's server is slow
   (~4.9 Mbps measured) so on the Fire TV Stick the 1080p variant
   lags; the stick needs the lowest-bitrate 720p variant (480p/360p
   if no 720p exists) as its first row. Relative variant URLs are
   resolved against the master URL (previously skipped, which could
   also hide the 720p row). BANDWIDTH/CODECS are read so the pick
   is the lightest 720p and codec/bitrate can be shown. Returns
   {url, quality, height, bandwidth, codec} in stick order:
   pick (720p, else 480p/360p) first, then lower variants, then
   1080p and up ascending. Phone re-sorts by quality prefix. */
function cnResolveUrl(u, masterUrl) {
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  var base = String(masterUrl || "");
  if (u.charAt(0) === "/") {
    var m = /^(https?:\/\/[^\/]+)/i.exec(base);
    return m ? m[1] + u : cnAbs(u);
  }
  var dir = base.replace(/[^\/]*(\?.*)?$/, "");
  return dir ? dir + u : cnAbs(u);
}
function cnPickVariants(text, masterUrl) {
  if (!text || text.indexOf("#EXTM3U") === -1) return [];
  var lines = text.split("\n");
  var vars = [], seen = {};
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i] || "";
    if (line.indexOf("#EXT-X-STREAM-INF") !== 0) continue;
    var u = "";
    for (var j = i + 1; j < lines.length; j++) {
      var cand = (lines[j] || "").trim();
      if (!cand) continue;
      if (cand.charAt(0) === "#") break;
      u = cand;
      break;
    }
    if (!u) continue;
    u = cnResolveUrl(u, masterUrl);
    if (!u || seen[u]) continue;
    var rm = /RESOLUTION=(\d+)x(\d+)/.exec(line);
    var h = rm ? (parseInt(rm[2], 10) || 0) : 0;
    if (!h) {
      var um = /(2160|1440|1080|720|480|360)p?(?:[\/_\-.]|$)/i.exec(u);
      if (um) h = parseInt(um[1], 10) || 0;
    }
    if (!h) continue;
    var bm = /(?:AVERAGE-)?BANDWIDTH=(\d+)/.exec(line);
    var bw = bm ? (parseInt(bm[1], 10) || 0) : 0;
    var cm = /CODECS="([^"]+)"/.exec(line);
    var codecs = cm ? cm[1].toLowerCase() : "";
    var codec = /hvc1|hev1|hevc/.test(codecs) ? "HEVC" : (/av01/.test(codecs) ? "AV1" : (/avc1|avc/.test(codecs) ? "x264" : ""));
    seen[u] = 1;
    vars.push({ url: u, quality: cnQualityFromRes(rm ? (parseInt(rm[1], 10) || 0) : 0, h), height: h, bandwidth: bw, codec: codec });
  }
  if (!vars.length) return [];
  // Keep every variant here (cap 8): cnProbeVariants drops the
  // ones that do not answer a real playlist, THEN one row per
  // quality label survives (lowest bitrate). Deduping before the
  // probe could keep a dead mirror and drop the playable one.
  var uniq = vars.slice(0, 8);
  function stickRank(v) {
    if (v.height >= 700 && v.height < 1000) return 0;   // 720p: the pick
    if (v.height >= 460 && v.height < 700) return 1;    // 480p
    if (v.height > 0 && v.height < 460) return 2;       // 360p
    if (v.height >= 1000 && v.height < 1400) return 3;  // 1080p
    if (v.height >= 1400 && v.height < 2100) return 4;  // 1440p
    return 5;                                           // 4K
  }
  uniq.sort(function (a, b) {
    var d = stickRank(a) - stickRank(b);
    if (d !== 0) return d;
    return (a.bandwidth || 1e12) - (b.bandwidth || 1e12);
  });
  return uniq;
}
function cnAbs(url) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.charAt(0) === "/") return CNO_BASE + url;
  return CNO_BASE + "/" + url;
}
/* Audio labels (2026-12-22): master already fetched for variant pick; no extra fetch.
   Parse every #EXT-X-MEDIA:TYPE=AUDIO rendition (MultiMovies pilot
   pattern): label = NAME when meaningful, else LANGUAGE name, 5.1/7.1
   from CHANNELS, deduped, capped 16. Muxed masters with no TYPE=AUDIO
   lines yield [] - never invent a language. Label-only. */
var cnAudioLangs = { en: "English", eng: "English", hi: "Hindi", hin: "Hindi", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function cnParseMasterAudio(text) {
  var out = [], seen = {};
  var lines = String(text || "").split("\n");
  for (var i = 0; i < lines.length && out.length < 16; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-MEDIA:") !== 0) continue;
    if (!/TYPE=AUDIO(,|$)/.test(line)) continue;
    var nm = /NAME="([^"]+)"/.exec(line);
    var name = nm ? nm[1].trim() : "";
    var lm = /LANGUAGE="([^"]+)"/.exec(line);
    var code = lm ? lm[1].toLowerCase().split(/[^a-z]+/)[0] : "";
    var label = "";
    if (name && !/^(audio|default|track|und|unknown|main|stereo|surround)[\s\d]*$/i.test(name)) label = cnAudioLangs[name.toLowerCase()] || name;
    else if (cnAudioLangs[code]) label = cnAudioLangs[code];
    else if (name) label = name;
    if (!label) continue;
    var ch = /CHANNELS="(\d+)"/.exec(line);
    if (ch && ch[1] === "6" && label.indexOf("5.1") === -1) label += " 5.1";
    else if (ch && ch[1] === "8" && label.indexOf("7.1") === -1) label += " 7.1";
    var key = label.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(label);
  }
  return out;
}
function cnStream(mediaTitle, seasonNum, episodeNum, server, url, quality, audio, variant) {
  var srv = server || "";
  if (variant) {
    var bits = [];
    if (variant.codec) bits.push(variant.codec);
    if (variant.bandwidth) bits.push((variant.bandwidth / 1000000).toFixed(1) + " Mbps");
    if (bits.length) srv = srv ? (srv + " • " + bits.join(" • ")) : bits.join(" • ");
  }
  var sz = formatStreamSize({ source: "CNO", title: mediaTitle, quality: quality, season: seasonNum, episode: episodeNum, server: srv, audio: audio, url: url });
  var row = { name: "CNO", title: "CNO", size: sz, url: url, quality: quality, type: "hls" };
  // v1.0.10: variant rows carry the same playback headers as the
  // master row (Android UA passes the video-host gate; Referer +
  // Sec-Fetch-Site for cno.to-resolved variants). Previously
  // headerless "direct" rows.
  var hdrs = { "User-Agent": CNO_UA, "Referer": CNO_BASE + "/", "Sec-Fetch-Site": "same-origin" };
  row.headers = hdrs;
  row.behaviorHints = { notWebReady: true, proxyHeaders: { request: hdrs } };
  return row;
}
/* v1.0.10: probe each variant URL provider-side; keep only those
   answering a real playlist, then one row per quality (lowest
   bitrate). A relative variant mis-resolved against the API
   master path 404s here and is dropped instead of becoming the
   Fire Stick pick that 404s in the player. */
function cnProbeVariants(vars) {
  return Promise.all(vars.map(function (v) {
    return cnFetchText(v.url, CNO_BASE + "/").then(function (t) {
      return (t && t.indexOf("#EXTM3U") !== -1) ? v : null;
    }).catch(function () { return null; });
  })).then(function (ok) {
    var byQ = {}, order = [];
    ok.forEach(function (v) {
      if (!v) return;
      var cur = byQ[v.quality];
      if (!cur) { byQ[v.quality] = v; order.push(v.quality); return; }
      if ((v.bandwidth || 1e12) < (cur.bandwidth || 1e12)) byQ[v.quality] = v;
    });
    return order.map(function (q) { return byQ[q]; });
  }).catch(function () { return []; });
}
/* v1.0.6: master-playlist row for when the provider-side master
   fetch is IP-gated (see header note). The player fetches the
   master from the device IP with these headers, like the website. */
function cnMasterStream(mediaTitle, seasonNum, episodeNum, server, url) {
  // "HD (adaptive)": player picks the variant itself (may land on
  // lagging 1080p), so this row must never be the Fire Stick pick.
  var row = cnStream(mediaTitle, seasonNum, episodeNum, server, url, "HD (adaptive)");
  var hdrs = { "User-Agent": CNO_UA, "Referer": CNO_BASE + "/", "Sec-Fetch-Site": "same-origin" };
  row.type = "hls";
  row.headers = hdrs;
  row.behaviorHints = { notWebReady: true, proxyHeaders: { request: hdrs } };
  return row;
}
/* Resolve one listed HLS source: fetch its master, pick the 1080p
   variant plus the 720p variant below it, return them as streams. */
function cnHlsVariant(src, mediaTitle, seasonNum, episodeNum) {
  var masterUrl = cnAbs(src.url);
  // v1.0.5: s21 intermittently 404s its own listed titles (see header
  // note) — retry the master fetch sequentially, up to 4 attempts.
  var attempt = function (n) {
    return cnFetchText(masterUrl, CNO_BASE + "/").then(function (text) {
      var vars = cnPickVariants(text, masterUrl);
      if (!vars.length && n < 4) return attempt(n + 1);
      if (!vars.length) return [cnMasterStream(mediaTitle, seasonNum, episodeNum, src.label || "Server", masterUrl)];
      var audio = cnParseMasterAudio(text);
      return cnProbeVariants(vars).then(function (okVars) {
        var rows = okVars.map(function (v) {
          return cnStream(mediaTitle, seasonNum, episodeNum, src.label || "Server", v.url, v.quality, audio, v);
        });
        // Master adaptive row always last: website-proven fallback
        // if a variant still fails in the player. Never the pick.
        rows.push(cnMasterStream(mediaTitle, seasonNum, episodeNum, src.label || "Server", masterUrl));
        return rows;
      });
    });
  };
  return attempt(1).catch(function () {
    return [cnMasterStream(mediaTitle, seasonNum, episodeNum, src.label || "Server", masterUrl)];
  });
}
/* Own-server fallback: the detail API sometimes lists no HLS source
   even though the server endpoint still serves the title. Each title
   lives on exactly one own server (s21 for Matrix/PHM/BB, s19 for
   Shinchan); a wrong server answers {"error":"Not on this server"}.
   Probes both and ships the variants of whichever answers. */
function cnOwnServerVariant(num, url, mediaTitle, seasonNum, episodeNum) {
  return cnFetchText(url, CNO_BASE + "/").then(function (text) {
    var audio = cnParseMasterAudio(text);
    var vars = cnPickVariants(text, url);
    if (!vars.length) return [];
    return cnProbeVariants(vars).then(function (okVars) {
      var rows = okVars.map(function (v) {
        return cnStream(mediaTitle, seasonNum, episodeNum, "Server " + num, v.url, v.quality, audio, v);
      });
      rows.push(cnMasterStream(mediaTitle, seasonNum, episodeNum, "Server " + num, url));
      return rows;
    });
  }).catch(function () { return []; });
}
function cnOwnServersFallback(type, tmdbId, s, e, mediaTitle) {
  var mid = type === "tv" ? ("/tv/" + tmdbId + "/" + s + "/" + e) : ("/movie/" + tmdbId);
  var seas = type === "tv" ? s : undefined, ep = type === "tv" ? e : undefined;
  return Promise.all([18, 19, 20, 21, 22, 23].map(function (num) {
    return cnOwnServerVariant(num, CNO_BASE + "/api/s/" + num + mid + "?v=3", mediaTitle, seas, ep);
  })).then(function (per) {
    var out = [];
    per.forEach(function (list) { list.forEach(function (st) { out.push(st); }); });
    return out;
  });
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

// Quality rank (v1.0.3, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function cnoQualityRank(q) {
  var s = String(q || "").toLowerCase();
  if (/4k|2160|uhd/.test(s)) return 2160;
  var m = s.match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/hd/.test(s)) return 720;
  if (/sd/.test(s)) return 480;
  return 0;
}
// Fire Stick compat (2026-12-24, CNO-tuned 2026-12-25): TV app keeps
// provider return order, phone re-sorts by quality prefix (highest
// first, unchanged). CNO's server is slow (~4.9 Mbps) and its 1080p
// variant lags on the stick (user report), so stick order is:
// 720p first (the pick), then 480p, 360p, then 1080p/1440p/4K.
// The adaptive master row sorts after real variants and is never
// the pick - the player may choose 1080p from it. Only a <=720p
// variant row gets the pick label; a lone 1080p row stays unlabelled
// rather than pretending it is stick-safe.
function cnoStickTier(r) {
  var q = cnoQualityRank(r && r.quality);
  if (/adaptive/i.test(String((r && r.quality) || ""))) return 6;
  if (q >= 720 && q < 1080) return 0;
  if (q >= 480 && q < 720) return 1;
  if (q > 0 && q < 480) return 2;
  if (q >= 1080 && q < 1440) return 3;
  if (q >= 1440 && q < 2160) return 4;
  if (q >= 2160) return 5;
  return 7;
}
function cnoStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function cnoSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = cnoStickTier(a.r) - cnoStickTier(b.r);
    if (d !== 0) return d;
    d = cnoStickSize(a.r) - cnoStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (cnoStickTier(__sorted[__k]) <= 2) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function cnoPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = cnoQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var type = mediaType === "tv" ? "tv" : "movie";
  var s = seasonNum || 1, e = episodeNum || 1;
  var detailUrl = type === "tv"
    ? (CNO_BASE + "/api/tv/" + tmdbId + "/episode/" + s + "/" + e)
    : (CNO_BASE + "/api/movie/" + tmdbId);
  var gateUrl = type === "tv" ? (CNO_BASE + "/api/tv/" + tmdbId) : detailUrl;
  return Promise.all([cnTmdbMeta(tmdbId, type), cnFetchJson(gateUrl), cnFetchJson(detailUrl)]).then(function (res) {
    var meta = res[0], gateDetail = res[1], detail = res[2];
    var mediaTitle = (meta && meta.title) || "";
    if (!cnGate(gateDetail, meta, tmdbId)) return [];
    var sources = (detail && detail.sources) || [];
    var seas = type === "tv" ? s : undefined, ep = type === "tv" ? e : undefined;
    var jobs = [];
    sources.forEach(function (src) {
      if (src && src.kind === "hls" && src.url) jobs.push(cnHlsVariant(src, mediaTitle, seas, ep));
    });
    return Promise.all(jobs).then(function (per) {
      var out = [], seen = {};
      per.forEach(function (list) {
        list.forEach(function (st) {
          if (seen[st.url]) return;
          seen[st.url] = 1;
          out.push(st);
        });
      });
      if (out.length) return cnoSortByQuality(out).slice(0, 6);
      return cnOwnServersFallback(type, tmdbId, s, e, mediaTitle).then(function (fb) {
        fb.forEach(function (st) {
          if (seen[st.url]) return;
          seen[st.url] = 1;
          out.push(st);
        });
        return cnoSortByQuality(out).slice(0, 6);
      });
    });
  }).catch(function () { return []; }).then(cnoPrefixQuality);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.CNOScraperModule = { getStreams: getStreams };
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
