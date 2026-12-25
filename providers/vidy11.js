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

// Vidy scraper for Nuvio (vidy10.js v1.0.10).
// v1.0.10 (2026-12-22): audio labels - capped master fetches (max 2
// unique .m3u8 rows, row Referer/UA/Accept-Language headers, no start
// past 20s elapsed, goldenkite rows skipped - IP-bound probe host)
// started DURING the lane walk and NEVER awaited, same done-flag
// pattern as the goldenkite probe and subtitle attach: labels apply
// only if the fetch already resolved by walk end, else the row
// returns unlabelled. A hanging master can therefore never stall or
// zero the provider. Also folds the drafted seed pre-warm .catch
// (work/vidy-phone-2026-12-17/vidy9-draft.js): the cooldown path
// returns a bare rejected promise the discarded pre-warm left
// unhandled. Accept-Language headers kept everywhere v1.0.9 put them.
// v1.0.9: PHONE ROOT CAUSE found 2026-12-17: api.wecollege.net
// 403s {"error":"forbidden"} when Accept-Language is absent.
// Node/undici (tvsim/harness) sends one automatically, OkHttp
// (phone) does not — so sandbox always passed, phone always
// zero. VIDY_HEADERS now sets Accept-Language explicitly
// (curl-verified: without=403, with=200 seed).
// v1.0.8: phone still zero on PHM at 1.2.334. Diagnosis 2026-12-17:
// munich (first lane) now HANGS unbounded — seed OK at ~8-11s, then
// the lane fetch never returned (4/4 sandbox PHM runs + Matrix hit
// the 60s kill; probe: munich/portland/berlin each hang >12-15s at
// times, other lanes answer 0.2-0.7s when the seed/IP is consistent).
// The guest has no fetch timeout and deadlines were only checked
// BEFORE a lane, so one hanging lane = zero rows, however many good
// lanes sit behind it; chain-retry never fires because attempt 1
// never returns. Fix: fastest/most reliable lanes first, known
// hangers (portland/berlin/munich) last; stop after 2-3 yielding
// lanes / 4+ rows (every extra lane is another unbounded-hang
// gamble — chicago hung with 4 rows in hand, 2026-12-17); hard
// lane-start deadlines (22s with rows, 18s
// empty so chain-retry can still fire); seed pre-warmed in parallel
// with TMDB (in-flight cached, mint-failure cooldown vs 429s);
// goldenkite probe and subtitle attach are NEVER awaited — started
// early, applied only if already resolved (done-flag), else
// fail-open/skip with the API's own subtitles kept; movie imdbId
// comes from TMDB details (no external_ids call for movies, no
// episode-runtime call for TV — details' episode_run_time is used).
// v1.0.7: phone still zero on PHM at 1.2.333. Sequential sandbox
// chain measured 22-35s (8 sequential lane fetches, high variance);
// on the phone 10 providers share CPU/network and the app kills at
// 60s, so the walk must finish much earlier. Tighten: stop after 6
// known-good lanes once 10+ rows are in (was 8 lanes/14 rows), walk
// time-box 12s when rows exist (was 20s), skip subtitle attach past
// 20s (was 30s). Rows already in hand always return.
// v1.0.6: user reported no streams on PHONE for PHM while sandbox
// returned 18. Chain was slow (18 sequential lanes + goldenkite
// probes + subtitle attach = 24-28s sandbox alone); phone app kills
// a provider at 60s while running 10 concurrently, so a slow chain
// shows as zero. NOTE: parallel lanes do NOT work — the seed is
// effectively single-use/IP-bound, concurrent lanes 401 each other
// (tested: 5 rows in 38s vs 18 in 24s sequential). Fix instead:
// walk known-good lanes first and stop early once enough rows are
// in, overlap the goldenkite probe with the lane walk, pre-warm the
// subtitle key file in parallel with TMDB, and skip the optional
// subtitle attach when the chain already took >30s.
// v1.0.5: user reported no streams on device. Diagnosis 2026-12-14:
// the walk stopped after miami+boise (8 rows, all moon.goldenkite.top)
// and that host's signed playlist URLs answer 403 (IP-bound token
// class; 10 of 12 sandbox probes 403, one run 200). Later lanes
// (munich/vegas/reno/oakland/portland on sun1.warmsquare.top, berlin
// direct MP4) serve real playlists/segments with the row headers but
// were never reached. Fix: walk ALL lanes (time-boxed), then probe
// the goldenkite lanes with playback headers and drop their rows if
// the host answers 4xx/5xx — dead top rows never reach the app, and
// goldenkite rows that validate on the device are kept.
// v1.0.2: Infinite Subtitles addon-only attach (osAttachSubtitles).
// Own API subtitles are kept; the addon overwrites on a release-fit hit.
// vidy.st is an embed-player site (TMDB-keyed: /movie/{tmdbId},
// /tv/{tmdbId}/{s}/{e}); its player is served through the SAME
// backend as the removed Movy provider: api.wecollege.net, with the
// same 18 named lanes (Miami, Boise, Nashville, Chicago, Vegas,
// Reno, Oakland, Seattle, Phoenix, Atlanta, Portland, Austin,
// Dallas, Munich, Berlin, Paris, Delhi, Cancun). The site DOES play
// real video (browser-verified 2026-11-12: The Matrix plays in full
// 1080p with subtitles, no sign-in) — but it does NOT host its own
// files; it aggregates upstream streams through its API. So this
// provider is a first-party-API aggregator, not a direct host.
// Flow (reverse-engineered from the site's own JS, 2026-11-12):
//   1. GET https://api.wecollege.net/seed?mediaId=<tmdbId>
//      -> {seed, ttlMs:30000}. Short-lived seed (30s).
//   2. GET https://api.wecollege.net/<lane>/sources
//      ?title=<enc>&mediaType=<movie|tv>&tmdbId=<id>&imdbId=<id>
//      [&episodeId&seasonId for TV]&enc=2&seed=<seed>
//      -> base64url string: "mvm1" magic + XOR-encrypted JSON
//      {sources:[{url,quality}], subtitles:[...], thumbnail}.
//      A 401 means a stale seed; the site re-fetches the seed once.
//   3. Decrypt with the site's own XOR keystream (ported verbatim
//      from its JS — identical to the Movy port, same backend):
//      key = f(seed, mediaId); keystream length = payload length;
//      XOR; check "mvm1"; UTF-8 decode.
// The seed is likely IP-bound (same class as vidsrc tokens) and the
// API sits behind Cloudflare, so sandbox validation is not proof;
// the device test is the decider. Lanes are tried in order and the
// first lanes that return streams win; a lane that 500s is skipped.
// Movies + TV series. Anime lane (anikoto) is not wired (movies and
// series only, matching the site's own client).
// NOTE: Vidy shares its backend/lanes with the removed Movy
// provider (same api.wecollege.net, same 18 lanes, same crypto).
// It is a different frontend/site, built here at the user's order.

// ---------- UTF-8 shims (TV QuickJS guest has no TextEncoder/Decoder) ----------
if (typeof TextEncoder === "undefined") {
  globalThis.TextEncoder = function TextEncoder() {};
  globalThis.TextEncoder.prototype.encode = function (str) {
    str = String(str == null ? "" : str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var cp = str.codePointAt(i);
      if (cp > 0xffff) i++;
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    return new Uint8Array(out);
  };
}
if (typeof TextDecoder === "undefined") {
  globalThis.TextDecoder = function TextDecoder() {};
  globalThis.TextDecoder.prototype.decode = function (bytes) {
    if (!bytes) return "";
    var out = "", i = 0;
    while (i < bytes.length) {
      var b = bytes[i];
      if (b < 0x80) { out += String.fromCharCode(b); i++; }
      else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) { out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i += 2; }
      else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) { out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 3; }
      else if ((b & 0xf8) === 0xf0 && i + 3 < bytes.length) {
        var cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); i += 4;
      } else i++;
    }
    return out;
  };
}
function _b64ToBytes(b64) {
  var bin = atob(b64);
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
  return bytes;
}
function _b64UrlToBytes(value) {
  var normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  while (normalized.length % 4) normalized += "=";
  return _b64ToBytes(normalized);
}
function _bytesToUtf8(bytes) {
  return new TextDecoder("utf-8").decode(bytes);
}

var VIDY_API = "https://api.wecollege.net";
var VIDY_ORIGIN = "https://www.vidy.st";
var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";
var VIDY_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var VIDY_HEADERS = {
  "User-Agent": VIDY_UA,
  "Accept": "*/*",
  "Accept-Language": "en-US,en;q=0.9",
  "Origin": VIDY_ORIGIN,
  "Referer": VIDY_ORIGIN + "/"
};

// ---------- Movy stream-crypto (ported from the site's own JS) ----------
// SHA-256 round constants (first 16), "mvm1" magic, and the two
// mix helpers. r() is always true (e*(e+1) is always even) and the
// length-parity branch is always false, but both are kept verbatim
// so the port stays faithful to the source.
var _VD_D = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174];
var _VD_MAGIC = [109, 118, 109, 49]; // "mvm1"
function _vd_r(e) { return (e * (e + 1) & 1) == 0; }
function _vd_o(e) {
  e >>>= 0;
  e ^= e >>> 16;
  e = Math.imul(e, 0x85ebca6b) >>> 0;
  e ^= e >>> 13;
  e = Math.imul(e, 0xc2b2ae35) >>> 0;
  e ^= e >>> 16;
  return e >>> 0;
}
function _vd_u(e, a) {
  e >>>= 0;
  a &= 31;
  if (a === 0) return e >>> 0;
  return (e << a | e >>> (32 - a)) >>> 0;
}

// Seed cache: one seed per (origin|mediaId), 30s TTL, refreshed 5s early.
// In-flight mints are shared (pre-warm + first lane = one mint), and a
// failed mint cools down 2.5s: the seed endpoint 429s under repeated
// minting, and 18 lanes each re-minting only deepens the limit — lanes
// fail fast instead and the chain-retry re-runs seconds later.
var _vdSeedCache = {};
var _vdSeedInflight = {};
var _vdSeedFailAt = {};
function _vdOrigin(url) {
  try { return new URL(url).origin; } catch (e) { return url; }
}
function _vdFetchSeed(baseUrl, mediaId) {
  var key = _vdOrigin(baseUrl) + "|" + mediaId;
  var now = Date.now();
  var hit = _vdSeedCache[key];
  if (hit && hit.expiresAt - 5000 > now) return Promise.resolve(hit.seed);
  if (_vdSeedInflight[key]) return _vdSeedInflight[key];
  if (_vdSeedFailAt[key] && now - _vdSeedFailAt[key] < 2500) {
    return Promise.reject(new Error("vidy: seed cooldown"));
  }
  var url = _vdOrigin(baseUrl) + "/seed?mediaId=" + encodeURIComponent(mediaId);
  var mint = fetch(url, { headers: VIDY_HEADERS }).then(function (r) {
    if (!r.ok) throw new Error("vidy: seed HTTP " + r.status);
    return r.json();
  }).then(function (j) {
    var ttl = (j && j.ttlMs) ? j.ttlMs : 30000;
    _vdSeedCache[key] = { seed: j.seed, expiresAt: Date.now() + ttl };
    delete _vdSeedInflight[key];
    delete _vdSeedFailAt[key];
    return j.seed;
  }, function (e) {
    delete _vdSeedInflight[key];
    _vdSeedFailAt[key] = Date.now();
    throw e;
  });
  _vdSeedInflight[key] = mint;
  // Pre-warm may never be awaited (bad TMDB id): keep the rejection
  // handled on a side branch; awaiters of `mint` still see it.
  mint.catch(function () {});
  return mint;
}
function _vdDropSeed(baseUrl, mediaId) {
  delete _vdSeedCache[_vdOrigin(baseUrl) + "|" + mediaId];
}

// Keystream state builder: state = f(seed, mediaId).
function _vdBuildState(seed, mediaId) {
  var t;
  if (((t = seed.length) * (t + 1) & 1) == 1) {
    // Dead branch in the source (length*(length+1) is always even);
    // kept for fidelity, never taken.
    var a256 = [];
    for (var q = 0; q < 256; q++) a256[q] = q;
    var tt = 0;
    for (var s2 = 0; s2 < 256; s2++) {
      tt = (tt + a256[s2] + seed.charCodeAt(s2 % seed.length)) & 255;
      var tmp = a256[s2]; a256[s2] = a256[tt]; a256[tt] = tmp;
    }
    var acc0 = 0x67452301;
    for (var t2 = 0; t2 < seed.length; t2++) acc0 = _vd_u((acc0 ^ Math.imul(seed.charCodeAt(t2), _VD_D[15 & t2])) >>> 0, 5);
    return { S: a256, acc: _vd_o(acc0) };
  }
  var s = new Array(61);
  var n = _vd_o((function (e) {
    var a = 0x811c9dc5;
    for (var t3 = 0; t3 < e.length; t3++) a = Math.imul(a ^ e.charCodeAt(t3), 0x1000193) >>> 0;
    return _vd_o(a);
  })(seed) ^ _vd_o(mediaId >>> 0 ^ 0x9e3779b9)) >>> 0;
  for (var e = 0; e < 8; e++) {
    if (_vd_r(e)) {
      var a = n % 61;
      n = _vd_u((n + 0x9e3779b9) >>> 0, 7 + (7 & e));
      s[a] = (n ^ _vd_o(n)) >>> 0;
      n = _vd_o((n + a) >>> 0);
    } else {
      s[e] = _VD_D[15 & e];
    }
  }
  return { S: s, acc: _vd_o(0xa5a5a5a5 ^ n) >>> 0 };
}

// One 32-bit keystream word; advances the state (mutates state.S/acc).
function _vdNextWord(state, counter) {
  var t, s;
  var n = state.S, l = state.acc;
  var d = l % 61;
  var i = 0 - Number(d in n);
  var r = n[d] >>> 0;
  var c = Math.imul(0x9e3779b9, counter + 1) >>> 0;
  var b = (((t = l) ^ (s = (r ^ c) >>> 0)) >>> 0 | (t & s & i) >>> 0) >>> 0;
  l = _vd_o(((b = (_vd_u((b + l) >>> 0, 31 & d) ^ _vd_u(l, 31 & Math.imul(d, 7))) >>> 0)) + 0x9e3779b9 >>> 0);
  n[d] = l >>> 0;
  state.acc = l;
  return l >>> 0;
}

// Keystream of `len` bytes from (seed, mediaId).
function _vdKeystream(seed, mediaId, len) {
  var state = _vdBuildState(seed, mediaId);
  var out = new Uint8Array(len);
  var ctr = 0;
  for (var e = 0; e < len;) {
    var a = _vdNextWord(state, ctr++);
    out[e++] = 255 & a;
    if (e < len) out[e++] = (a >>> 8) & 255;
    if (e < len) out[e++] = (a >>> 16) & 255;
    if (e < len) out[e++] = (a >>> 24) & 255;
  }
  return out;
}

// Decrypt one encrypted sources payload (base64url string) -> JSON text.
function _vdDecryptPayload(payloadB64, seed, mediaId) {
  var enc = _b64UrlToBytes(payloadB64);
  var ks = _vdKeystream(seed, mediaId, enc.length);
  for (var e = 0; e < enc.length; e++) enc[e] ^= ks[e];
  for (var k = 0; k < _VD_MAGIC.length; k++) {
    if (enc[k] !== _VD_MAGIC[k]) throw new Error("vidy: decrypt failed (bad seed or tampered payload)");
  }
  var body = enc.subarray(_VD_MAGIC.length);
  return _bytesToUtf8(body);
}

// Fetch + decrypt one lane's /sources. Returns parsed {sources, subtitles}.
// A 401 clears the cached seed and retries once (the site does the same).
function _vdFetchLane(lane, params, mediaId, retryDeadline) {
  var base = VIDY_API + "/" + lane + "/sources";
  var attempt = function () {
    return _vdFetchSeed(VIDY_API, mediaId).then(function (seed) {
      var q = [];
      var keys = Object.keys(params);
      for (var i = 0; i < keys.length; i++) q.push(encodeURIComponent(keys[i]) + "=" + encodeURIComponent(params[keys[i]]));
      q.push("enc=2");
      q.push("seed=" + encodeURIComponent(seed));
      var url = base + "?" + q.join("&");
      return fetch(url, { headers: VIDY_HEADERS }).then(function (r) {
        if (r.status === 401) {
          var err = new Error("vidy: seed invalid");
          err.status = 401;
          throw err;
        }
        if (!r.ok) throw new Error("vidy: lane " + lane + " HTTP " + r.status);
        return r.text();
      }).then(function (text) {
        var trimmed = String(text || "").trim();
        if (!trimmed) throw new Error("vidy: empty lane response");
        if (trimmed.charAt(0) === "{") {
          try {
            var errObj = JSON.parse(trimmed);
            if (errObj && typeof errObj.error === "string") throw new Error("vidy: " + errObj.error);
          } catch (e) {
            if (e && e.message && e.message.indexOf("vidy:") === 0) throw e;
          }
        }
        var jsonText = _vdDecryptPayload(trimmed, seed, mediaId);
        var data = JSON.parse(jsonText);
        return data;
      });
    });
  };
  return attempt().catch(function (e) {
    if (e && e.status === 401 && (!retryDeadline || Date.now() < retryDeadline)) {
      _vdDropSeed(VIDY_API, mediaId);
      return attempt();
    }
    throw e;
  });
}

// Lanes in the site's own order (first = Miami). We walk them in
// order and stop once we have streams; a lane that errors/500s is
// skipped. Cap the walk so a slow provider never overruns the budget.
// All 18 lanes the site lists (2026-11-10 probe): Miami, Boise,
// Nashville, Chicago, Vegas, Reno, Oakland, Seattle, Phoenix,
// Atlanta, Portland, Austin, Dallas, Munich, Berlin, Paris, Delhi,
// Cancun. Upstream per lane (The Matrix probe): goldenkite
// (Miami/Boise), vividstone (Nashville/Phoenix/Portland),
// workers.dev proxy (Chicago/Oakland/Munich), Hindi mirror
// (Austin/Delhi), majorplay (Dallas). Vegas/Reno/Seattle/Atlanta/
// Berlin/Paris/Cancun 500'd or seed-401'd on that probe — transient.
var VIDY_LANES = ["miami", "boise", "nashville", "chicago", "vegas", "reno", "oakland", "seattle", "phoenix", "atlanta", "portland", "austin", "dallas", "munich", "berlin", "paris", "delhi", "cancun"];

function _vdQualityOf(src) {
  if (!src) return "Unknown";
  var q = src.quality || src.label || "";
  var m = /(\d{3,4})\s*p/i.exec(String(q));
  if (m) return m[1] + "p";
  if (/2160|4k/i.test(String(q))) return "2160p";
  if (/1080/i.test(String(q))) return "1080p";
  if (/720/i.test(String(q))) return "720p";
  if (/480/i.test(String(q))) return "480p";
  if (/360/i.test(String(q))) return "360p";
  return "Unknown";
}

/* Audio labels (2026-12-22): non-awaited capped fetches during the lane walk; done-flag apply.
   Parse every #EXT-X-MEDIA:TYPE=AUDIO rendition (MultiMovies pilot
   pattern): label = NAME when meaningful, else LANGUAGE name, 5.1/7.1
   from CHANNELS, deduped, capped 16. Muxed masters with no TYPE=AUDIO
   lines yield [] - never invent a language. Label-only. */
var vdAudioLangs = { en: "English", eng: "English", hi: "Hindi", hin: "Hindi", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function vdParseMasterAudio(text) {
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
    if (name && !/^(audio|default|track|und|unknown|main|stereo|surround)[\s\d]*$/i.test(name)) label = vdAudioLangs[name.toLowerCase()] || name;
    else if (vdAudioLangs[code]) label = vdAudioLangs[code];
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
/* Capped master fetch for audio labels only: .m3u8 URLs only, no start
   past the deadline, fail-open to [] (no label) on any error. */
function vdFetchMasterAudio(url, headers, t0, deadlineMs) {
  if (!url || String(url).toLowerCase().indexOf(".m3u8") === -1) return Promise.resolve([]);
  if (t0 && Date.now() - t0 > (deadlineMs || 35000)) return Promise.resolve([]);
  try {
    return fetch(url, { headers: headers || {} }).then(function (r) {
      return r && r.ok ? r.text() : "";
    }).then(function (t) {
      return t && t.indexOf("#EXTM3U") !== -1 ? vdParseMasterAudio(t) : [];
    }).catch(function () { return []; });
  } catch (e) { return Promise.resolve([]); }
}
function _vdApplyAudio(row, labels) {
  try {
    var o = {}, k;
    for (k in row._vdFmt) o[k] = row._vdFmt[k];
    o.audio = labels;
    row.size = formatStreamSize(o);
  } catch (e) {}
}
function _vdStreamsFromLane(data, lane, meta, season, episode) {
  var out = [];
  if (!data || !Array.isArray(data.sources)) return out;
  var subs = [];
  if (Array.isArray(data.subtitles)) {
    for (var i = 0; i < data.subtitles.length; i++) {
      var sb = data.subtitles[i];
      if (!sb || typeof sb !== "object") continue;
      var surl = (typeof sb.url === "string" && sb.url) ? sb.url.trim() : "";
      if (!surl || !/^https?:\/\//i.test(surl)) continue;
      var slang = String(sb.lang || sb.language || sb.label || "en").toLowerCase();
      // The API returns real subtitle files ({lang, language, url}).
      // Attach them in the app's SubtitleDto shape {id, url, lang};
      // `language` is kept so formatStreamSize still shows the
      // language in the row label.
      subs.push({ id: "vidy-" + slang + "-" + i, url: surl, lang: slang, language: slang });
    }
  }
  data.sources.forEach(function (src) {
    var url = src && (src.url || src.file || src.src);
    if (!url || typeof url !== "string") return;
    if (!/^https?:\/\//i.test(url)) return;
    var quality = _vdQualityOf(src);
    var vdFmt = {
      title: meta.title, year: meta.year, runtime: meta.runtime,
      quality: quality, season: season, episode: episode,
      source: "Vidy", server: lane, subtitles: subs, url: url
    };
    var size = formatStreamSize(vdFmt);
    var row = {
      name: "Vidy", title: "Vidy", size: size,
      url: url, quality: quality, type: "direct",
      _releaseTitle: (meta.title || "") + " " + quality,
      _vdFmt: vdFmt,
      _lane: lane,
      headers: { Referer: VIDY_ORIGIN + "/", "User-Agent": VIDY_UA, "Accept-Language": "en-US,en;q=0.9" },
      behaviorHints: { notWebReady: true, proxyHeaders: { request: { Referer: VIDY_ORIGIN + "/", "User-Agent": VIDY_UA } } }
    };
    if (subs.length) row.subtitles = subs;
    out.push(row);
  });
  return out;
}

// Probe the goldenkite lanes (miami/boise) with playback headers
// and drop their rows if the host refuses (HTTP 4xx/5xx). That host
// signs playlist URLs bound to the resolving IP; when the binding
// does not hold for the player, every row 403s — and those rows sit
// on top (only 2160p source), so the user sees streams that never
// play. Probing from the device sees exactly what the player would:
// if the token validates there, rows are kept. Only goldenkite is
// probed: other dead lanes are single Unknown-quality rows sorted
// last (harmless), and probing every lane can stall the provider
// on one hanging host (no fetch timeout exists in the guest).
// Fail-open: a probe that rejects keeps its lane. The probe is
// NEVER awaited (it can hang like any fetch): it runs during the
// walk and only its already-resolved verdict is applied at the end
// via a done-flag. Internal _lane tags are stripped from survivors.
function _vdApplyProbe(rows, probeState) {
  var hasGold = false, nonGold = 0;
  rows.forEach(function (r) {
    if (/goldenkite/i.test(r.url || "")) hasGold = true; else nonGold++;
  });
  var kept = rows;
  if (hasGold) {
    // Drop goldenkite when the probe proved the host dead, or when it
    // never resolved but enough verified-lane rows remain (that host
    // is usually IP-bound-dead; unverified 2160p rows on top would
    // just fail on tap). Keep them only when dropping would leave
    // too little — something playable beats an empty result.
    var drop = (probeState && probeState.done && probeState.dead) ||
      ((!probeState || !probeState.done) && nonGold >= 3);
    if (drop) {
      var filtered = rows.filter(function (r) { return !/goldenkite/i.test(r.url || ""); });
      if (filtered.length) kept = filtered;
    }
  }
  kept.forEach(function (r) { delete r._lane; });
  return kept;
}
function _vdTmdbDetails(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetch("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY, { headers: { Accept: "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return { title: "", year: "", runtime: 0, imdbId: "" };
      var t = j.title || j.name || "";
      var d = j.release_date || j.first_air_date || "";
      var rt = 0;
      if (typeof j.runtime === "number" && j.runtime > 0) rt = j.runtime;
      else if (Array.isArray(j.episode_run_time) && j.episode_run_time.length && j.episode_run_time[0] > 0) rt = j.episode_run_time[0];
      return { title: t, year: d ? String(d).slice(0, 4) : "", runtime: rt, imdbId: j.imdb_id || "" };
    }).catch(function () { return { title: "", year: "", runtime: 0, imdbId: "" }; });
}

function _vdTmdbImdb(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetch("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "/external_ids?api_key=" + TMDB_API_KEY, { headers: { Accept: "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { return (j && j.imdb_id) ? j.imdb_id : ""; })
    .catch(function () { return ""; });
}

function _vdEpRuntime(tmdbId, season, episode) {
  return fetch("https://api.themoviedb.org/3/tv/" + tmdbId + "/season/" + season + "/episode/" + episode + "?api_key=" + TMDB_API_KEY, { headers: { Accept: "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { return (j && typeof j.runtime === "number" && j.runtime > 0) ? j.runtime : 0; })
    .catch(function () { return 0; });
}

// __STREAM_LABEL_FORMATTER__ v2: one-line emoji label for every stream.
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
        he: "Hebrew", heb: "Hebrew", ro: "Romanian", ron: "Romanian", rum: "Romanian", hu: "Hungarian", hun: "Hungarian" };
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
  else if (set['ts'] || set['telesync']) source = 'ts';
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
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sc = osScore(ff, osReleaseFeatures(subs[k].release));
    if (sc > bestScore) { bestScore = sc; best = subs[k]; }
  }
  return (best && bestScore >= 4) ? best : null;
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
function osApplySubtitles(rows, adSubs) {
  // Synchronous apply of already-fetched addon subtitles. Subtitles
  // come ONLY from the Infinite Subtitles addon; the fetch itself is
  // pre-warmed in parallel with the lane walk and NEVER awaited at
  // the end — if it has not resolved, rows keep the API's own subs.
  try {
    if (!rows || !rows.length) return rows;
    adSubs = adSubs || [];
    var cleanup = function () {
      for (var c = 0; c < rows.length; c++) { try { delete rows[c]._rel; delete rows[c]._releaseTitle; } catch (e) {} }
      return rows;
    };
    var prep = function () {
      for (var i = 0; i < rows.length; i++) {
        var rel = rows[i]._releaseTitle || '';
        if (!rel && rows[i].url) {
          try { rel = decodeURIComponent(String(rows[i].url).split('/').pop() || '').replace(/.[^.]+$/, ''); } catch (e) {}
        }
        rows[i]._rel = rel;
      }
    };
    prep();
    {
      for (var i = 0; i < rows.length; i++) {
        var hit = osBestMatch(rows[i]._rel, adSubs);
        if (!hit) {
          var any = osBestAny(rows[i]._rel, adSubs);
          if (any && any.score >= 1) hit = any.sub;
        }
        if (!hit && adSubs.length) {
          // No release fit at all (e.g. a 480p row when the addon only has
          // 1080p subtitles). The addon only returns subtitles for THIS
          // title, so the top-ranked non-Sunsync one is the right movie —
          // attach it, unless the row is a CAM/TS, where no proper-release
          // subtitle can match the recording's timing.
          var rl = (rows[i]._rel || '').toLowerCase();
          if (rl.indexOf('cam') === -1 && rl.indexOf('ts') === -1) {
            for (var k = 0; k < adSubs.length; k++) {
              var cand = adSubs[k];
              var cid = String(cand.id || '').toLowerCase();
              var crel = String(cand.release || '').toLowerCase();
              if (cid.indexOf('sunsync') === -1 && crel.indexOf('sunsync') === -1) { hit = cand; break; }
            }
          }
        }
        if (hit) rows[i].subtitles = [{ id: String(hit.id), url: hit.url, lang: 'en' }];
      }
      return cleanup();
    }
  } catch (e) {
    try { for (var c2 = 0; c2 < rows.length; c2++) { delete rows[c2]._rel; delete rows[c2]._releaseTitle; } } catch (e2) {}
    return rows;
  }
}

function vidyOsCfg() {
  return {
    osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
    subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
    subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
    year: 0
  };
}

// Quality-rank sort: highest quality first, stable for equal ranks.
function vidyQualityRank(q) {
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
function vidyStickTier(r) {
  var q = vidyQualityRank(r && r.quality);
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
function vidyStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function vidySortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = vidyStickTier(a.r) - vidyStickTier(b.r);
    if (d !== 0) return d;
    d = vidyStickSize(a.r) - vidyStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (vidyStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function vidyPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = vidyQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var _vdT0 = Date.now();
  try { loadTokenFile(); } catch (e) {}
  // Pre-warm the seed in parallel with TMDB: it needs only the id,
  // and minting it serially after TMDB cost 2-5s of the budget.
  try { var _vdPrewarm = _vdFetchSeed(VIDY_API, tmdbId); if (_vdPrewarm && _vdPrewarm.catch) _vdPrewarm.catch(function () {}); } catch (e) {}
  var kind = mediaType === "tv" ? "tv" : "movie";
  var season = seasonNum || 1, episode = episodeNum || 1;
  return Promise.all([
    _vdTmdbDetails(tmdbId, mediaType),
    // Movie details already carry imdb_id; external_ids only for TV.
    kind === "tv" ? _vdTmdbImdb(tmdbId, mediaType) : Promise.resolve("")
  ]).then(function (res) {
    var meta = res[0] || { title: "", year: "", runtime: 0, imdbId: "" };
    var imdbId = res[1] || meta.imdbId || "";
    if (!meta.title) return [];
    var params = {
      title: meta.title,
      mediaType: kind,
      tmdbId: String(tmdbId),
      imdbId: imdbId || ""
    };
    if (kind === "tv") {
      params.seasonId = String(season);
      params.episodeId = String(episode);
    }
    // Gate: the API is TMDB-keyed, so a response is by construction
    // for this exact title. We still require a non-empty title from
    // TMDB before calling it, so a bad id never yields streams.
    // Pre-warm the subtitle addon fetch NOW, in parallel with the
    // lane walk; its result is used only if already resolved at the
    // end (done-flag), never awaited.
    var subState = { done: false, subs: null };
    var osCfg = vidyOsCfg();
    if (imdbId && osCfg.osSubtitles !== false) {
      try {
        addonSubs(imdbId, kind === "tv", season, episode, osCfg).then(function (subs) {
          subState.done = true; subState.subs = subs;
        }, function () { subState.done = true; subState.subs = []; });
      } catch (e) { subState.done = true; subState.subs = []; }
    }
    // Fastest/most reliable lanes first (2026-12-17 probe: these
    // answer 0.2-0.7s with a consistent seed/IP), goldenkite
    // (miami/boise, only 2160p, often IP-bound-dead) after them,
    // known hangers portland/berlin/munich LAST — a hanging lane
    // cannot be timed out in the guest, so it must sit behind
    // enough good lanes that the walk stops before reaching it.
    var laneOrder = ["vegas", "reno", "oakland", "nashville", "chicago", "seattle",
      "phoenix", "austin", "delhi", "miami", "boise", "dallas",
      "paris", "cancun", "atlanta", "portland", "berlin", "munich"];
    var lanes = laneOrder.filter(function (l) { return VIDY_LANES.indexOf(l) !== -1; });
    var out = [];
    var seen = {};
    var idx = 0;
    var yielding = 0;
    var probeState = null;
    var audioStarted = 0;
    var walk = function () {
      if (idx >= lanes.length) return out;
      if (out.length >= 32) return out;
      // Enough rows from enough independent lanes: stop. Rows in
      // hand always return — never pay for more lanes.
      if (yielding >= 2 && out.length >= 10) return out;
      if (yielding >= 4 && out.length >= 4) return out;
      if (idx >= 6 && out.length >= 3) return out;
      // Hard lane-start deadlines, checked regardless of rows:
      // 22s once rows exist (the TMDB/seed phase can eat 10s+ under
      // contention; 22s still returns far inside the 60s kill);
      // 18s while empty, so an empty return
      // still lands inside the chain-retry gate (<20s) and the
      // re-run gets a fresh seed/IP instead of one long walk.
      var elapsed = Date.now() - _vdT0;
      if (out.length > 0 && elapsed > 22000) return out;
      if (elapsed > 18000) return out;
      var lane = lanes[idx++];
      var retryDeadline = _vdT0 + (out.length > 0 ? 22000 : 18000);
      return _vdFetchLane(lane, params, tmdbId, retryDeadline).then(function (data) {
        var streams = _vdStreamsFromLane(data, lane, meta, kind === "tv" ? season : undefined, kind === "tv" ? episode : undefined);
        var added = 0;
        streams.forEach(function (st) {
          if (!seen[st.url]) {
            seen[st.url] = true; out.push(st); added++;
            // Audio label fetch: capped, .m3u8 only, never goldenkite
            // (IP-bound probe host, usually dropped), no start past
            // 20s, NEVER awaited - done-flag applied at walk end.
            if (audioStarted < 2 && !/goldenkite/i.test(st.url || "") &&
                String(st.url || "").toLowerCase().indexOf(".m3u8") !== -1 &&
                Date.now() - _vdT0 < 20000) {
              audioStarted++;
              st._vdAudio = { done: false, labels: [] };
              _vdFetchMasterAudio(st.url, st.headers, _vdT0, 20000).then(function (labels) {
                st._vdAudio.done = true; st._vdAudio.labels = labels;
              });
            }
          }
          if (!probeState && /goldenkite/i.test(st.url || "")) {
            probeState = { done: false, dead: false };
            fetch(st.url, { headers: { Referer: VIDY_ORIGIN + "/", "User-Agent": VIDY_UA, "Accept-Language": "en-US,en;q=0.9", Range: "bytes=0-1023" } })
              .then(function (resp) { probeState.done = true; probeState.dead = resp.status >= 400; })
              .catch(function () { probeState.done = true; probeState.dead = false; });
          }
        });
        if (added > 0) yielding++;
        return walk();
      }).catch(function () {
        return walk();
      });
    };
    return Promise.resolve(walk())
      .then(function (rows) {
        // Never await optional work: apply probe/subtitle results
        // only if they already resolved during the walk.
        var kept = _vdApplyProbe(rows, probeState);
        kept.forEach(function (r) {
          if (r._vdAudio && r._vdAudio.done && r._vdAudio.labels && r._vdAudio.labels.length) _vdApplyAudio(r, r._vdAudio.labels);
          delete r._vdFmt; delete r._vdAudio;
        });
        var sorted = vidySortByQuality(kept);
        if (subState.done) osApplySubtitles(sorted, subState.subs);
        else sorted.forEach(function (r) { delete r._rel; delete r._releaseTitle; });
        return vidyPrefixQuality(sorted);
      });
  }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.VidyScraperModule = { getStreams: getStreams };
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
