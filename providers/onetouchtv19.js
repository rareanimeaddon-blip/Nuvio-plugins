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



// OneTouchTV provider — rebuilt 2026-10-20 (onetouchtv2.js).
// v1.1.17 (onetouchtv18, 2026-12-24): Hollywood episode endpoint flaps
// 404 not_found for tens of seconds then answers 200 (Matrix 0/21.5s
// with only 3 episode tries — chain-retry gate <20s blocked a re-run;
// PHM 200 on the 9th try but rows died in the subtitle tail at the
// 60s kill; BB 200 on 7th try, 46.6s; Squid Game 1st try). Fix:
// episode fetch retries up to 10x in-chain (0.8s spin, no new attempt
// past 42s elapsed) instead of 3x + whole-chain re-runs redoing TMDB,
// and the tail is deadline-guarded — past 35s elapsed the subtitle
// addon attach is skipped (episode sd.track subs stay) so late rows
// return before the kill. Accept-Language added to FETCH_HEADERS
// (bare-header probe proved no header gate; explicit-header hygiene).
// Gate/formatter/audio unchanged.
// v1.1.16 (onetouchtv17, 2026-12-22): audio labels - capped master
// fetch per .m3u8 source (max 4 unique, parallel, no start past 25s
// elapsed (chain-retry attempts share the 60s kill), FETCH_HEADERS, fail-open to no label) parsing TYPE=AUDIO
// renditions into the formatter. Gate/order/quality unchanged.
// v1.1.14 (2026-11-29, onetouchtv15): (a) slug probes FIRST, incl. the
// TV season form mk-<slug>-season-<n>-<year> — Breaking Bad S1 lives at
// mk-breaking-bad-season-1-2008 (bare slug empty), so BB S1E1 was 0;
// PHM/Matrix only ever matched via slug anyway. Keyword search stays as
// fallback. Gate unchanged. (b) Subtitle tail parallelised: IMDb id +
// SubDL/Wyzie keys are prefetched alongside the match chain instead of
// sequentially after the rows (~10s of a 15-20s chain); the chain was
// slow enough that on the Fire TV Stick any flap pushed it past the
// app budget / the chain-retry gates, giving 0 while the sandbox gave 1.
// (c) fetchEncrypted retry now spins ~1.2s first — the episode endpoint
// flaps 404->200 and an instant retry lands inside the flap.
// v1.1.12 (2026-11-24): Infinite Subtitles addon attach (addon-only, no
// direct SubDL/Wyzie/mirror) - rows carry _releaseTitle, final return
// wrapped with osAttachSubtitles; IMDb id fetched lazily via TMDB.
// The episode API's own sd.track subtitles are kept: the addon only
// overwrites row.subtitles on a release-fit hit, never otherwise.
// 2026-10-31 (onetouchtv11): the API's word search never surfaces some
// carried entries — "Project Hail Mary" returns 18 stopword matches and
// no PHM, and neither do "Hail Mary", "Project Hail", "Hail" or "Mary"
// probes, yet /vod/mk-project-hail-mary-2026/detail exists and is
// completed. So, ONLY after the keyword chain fails, probe the site's
// own mk-<slug>-<year> detail id built from the TMDB title+year, and
// run the result through the UNCHANGED bestMatch gate (exact title +
// year ±1, season for TV). This changes which candidates are SEEN,
// never which are ACCEPTED — a wrong guess simply fails the gate.
// v1 could never run in Nuvio: AES via WebCrypto (crypto.subtle), Abort-
// Controller timeouts, TextEncoder/TextDecoder, and it never set
// global.getStreams. This build does AES-256-CBC decryption in pure JS
// (tables generated at load), decodes the API's custom base64 variant and
// UTF-8 by hand, and matches titles with the exact-title gate instead of
// the old 0.45 fuzzy scorer (which happily matched lookalike titles).
// API: https://api3.devcorp.me, responses are AES-256-CBC encrypted JSON.

var TMDB_KEY = "5f39fd16e987a9e3fce30d55cf09b438";
var MAIN_URL = "https://api3.devcorp.me";
var AES_KEY_STR = "im72charPasswordofdInitVectorStm"; // 32 bytes
var AES_IV_STR = "im72charPassword"; // 16 bytes
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var FETCH_HEADERS = { "User-Agent": UA, Referer: "https://onetouchtv.xyz/", "Accept-Language": "en-US,en;q=0.9" };

function fetchWithTimeout(url, options, timeoutMs) {
  options = options || {};
  var headers = {};
  for (var k in FETCH_HEADERS) headers[k] = FETCH_HEADERS[k];
  if (options.headers) for (var k2 in options.headers) headers[k2] = options.headers[k2];
  options.headers = headers;
  return fetch(url, options);
}
function getJson(url, timeoutMs) {
  return fetchWithTimeout(url, {}, timeoutMs || 10000).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  });
}

// ---------- pure-JS AES-256 (decrypt direction) ----------
function gfMul(a, b) {
  var p = 0;
  for (var i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    var hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}
var SBOX = [], INV_SBOX = [], MUL9 = [], MUL11 = [], MUL13 = [], MUL14 = [];
(function buildTables() {
  // generate the AES S-box via GF inverse + affine transform
  var inv = new Array(256).fill(0);
  for (var a = 1; a < 256; a++) {
    for (var b = 1; b < 256; b++) {
      if (gfMul(a, b) === 1) { inv[a] = b; break; }
    }
  }
  function rotl(x, n) { return ((x << n) | (x >> (8 - n))) & 0xff; }
  for (var i = 0; i < 256; i++) {
    var s = inv[i] ^ rotl(inv[i], 1) ^ rotl(inv[i], 2) ^ rotl(inv[i], 3) ^ rotl(inv[i], 4) ^ 0x63;
    SBOX[i] = s;
    INV_SBOX[s] = i;
    MUL9[i] = gfMul(i, 9); MUL11[i] = gfMul(i, 11);
    MUL13[i] = gfMul(i, 13); MUL14[i] = gfMul(i, 14);
  }
})();
function expandKey(keyBytes) {
  var Nk = keyBytes.length / 4, Nr = Nk + 6, w = [];
  for (var i = 0; i < keyBytes.length; i++) w[i] = keyBytes[i];
  var rcon = 1;
  for (var j = Nk; j < 4 * (Nr + 1); j++) {
    var temp = [w[4 * (j - 1)], w[4 * (j - 1) + 1], w[4 * (j - 1) + 2], w[4 * (j - 1) + 3]];
    if (j % Nk === 0) {
      temp = [SBOX[temp[1]] ^ rcon, SBOX[temp[2]], SBOX[temp[3]], SBOX[temp[0]]];
      rcon = gfMul(rcon, 2);
    } else if (Nk > 6 && j % Nk === 4) {
      temp = [SBOX[temp[0]], SBOX[temp[1]], SBOX[temp[2]], SBOX[temp[3]]];
    }
    for (var t = 0; t < 4; t++) w[4 * j + t] = w[4 * (j - Nk) + t] ^ temp[t];
  }
  return { w: w, Nr: Nr };
}
function decryptBlock(roundKeys, input, offset) {
  var w = roundKeys.w, Nr = roundKeys.Nr, s = new Array(16), i, r, c, tmp;
  for (i = 0; i < 16; i++) s[i] = input[offset + i] ^ w[16 * Nr + i];
  for (r = Nr - 1; r >= 1; r--) {
    // InvShiftRows + InvSubBytes
    var t = new Array(16);
    for (c = 0; c < 4; c++) {
      for (var row = 0; row < 4; row++) {
        t[c * 4 + row] = INV_SBOX[s[((c - row + 4) % 4) * 4 + row]];
      }
    }
    for (i = 0; i < 16; i++) s[i] = t[i] ^ w[16 * r + i];
    // InvMixColumns
    for (c = 0; c < 4; c++) {
      var a0 = s[c * 4], a1 = s[c * 4 + 1], a2 = s[c * 4 + 2], a3 = s[c * 4 + 3];
      s[c * 4] = MUL14[a0] ^ MUL11[a1] ^ MUL13[a2] ^ MUL9[a3];
      s[c * 4 + 1] = MUL9[a0] ^ MUL14[a1] ^ MUL11[a2] ^ MUL13[a3];
      s[c * 4 + 2] = MUL13[a0] ^ MUL9[a1] ^ MUL14[a2] ^ MUL11[a3];
      s[c * 4 + 3] = MUL11[a0] ^ MUL13[a1] ^ MUL9[a2] ^ MUL14[a3];
    }
  }
  var out = new Array(16);
  for (c = 0; c < 4; c++) {
    for (var row2 = 0; row2 < 4; row2++) {
      out[c * 4 + row2] = INV_SBOX[s[((c - row2 + 4) % 4) * 4 + row2]] ^ w[c * 4 + row2];
    }
  }
  return out;
}
var KEY_EXP = null;
function aesCbcDecrypt(bytes) {
  if (!KEY_EXP) {
    var kb = [];
    for (var i = 0; i < AES_KEY_STR.length; i++) kb.push(AES_KEY_STR.charCodeAt(i) & 0xff);
    KEY_EXP = expandKey(kb);
  }
  var iv = [];
  for (var j = 0; j < 16; j++) iv.push(AES_IV_STR.charCodeAt(j) & 0xff);
  var out = [];
  var prev = iv;
  for (var off = 0; off + 16 <= bytes.length; off += 16) {
    var block = decryptBlock(KEY_EXP, bytes, off);
    for (var k = 0; k < 16; k++) out.push(block[k] ^ prev[k]);
    prev = Array.prototype.slice.call(bytes.slice(off, off + 16));
  }
  // PKCS#7 unpad
  if (out.length) {
    var pad = out[out.length - 1];
    if (pad >= 1 && pad <= 16) out = out.slice(0, out.length - pad);
  }
  return out;
}
var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function b64ToBytes(s) {
  // API's custom base64 variant: "-_." -> "/", "@" -> "+"
  s = s.replace(/-_\./g, "/").replace(/@/g, "+").replace(/\s+/g, "");
  var bytes = [], buf = 0, bits = 0;
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (ch === "=") break;
    var v = B64.indexOf(ch);
    if (v === -1) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((buf >> bits) & 0xff); }
  }
  return bytes;
}
function utf8Decode(bytes) {
  var out = "", i = 0;
  while (i < bytes.length) {
    var b = bytes[i];
    if (b < 0x80) { out += String.fromCharCode(b); i++; }
    else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i += 2;
    } else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 3;
    } else if ((b & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      var cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); i += 4;
    } else i++;
  }
  return out;
}
function decryptToJson(encoded) {
  var plain = aesCbcDecrypt(b64ToBytes(encoded));
  return JSON.parse(utf8Decode(plain));
}

// ---------- encrypted API ----------
var cache = {};
var CACHE_TTL = 5 * 60 * 1000;
function fetchEncrypted(path, useCache) {
  var url = path.indexOf("https://") === 0 ? path : MAIN_URL + path;
  var entry = useCache === false ? null : cache[url];
  if (entry && Date.now() - entry.ts < CACHE_TTL) return Promise.resolve(entry.data);
  function attempt(n) {
    return fetchWithTimeout(url, {}, 15000)
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.text();
      })
      .then(function (text) {
        var parsed = decryptToJson(text);
        var result = parsed && parsed.result;
        if (useCache !== false) cache[url] = { data: result, ts: Date.now() };
        return result;
      })
      .catch(function (err) {
        if (n < 2) {
          // The episode endpoint flaps 404->200 (seen in healthchecks):
          // pause ~1.2s (busy spin — no timers exist in the guest) so
          // the retry lands after the flap instead of inside it.
          try { var t0 = Date.now(); while (Date.now() - t0 < 1200) {} } catch (e2) {}
          return attempt(n + 1);
        }
        throw err;
      });
  }
  return attempt(0);
}

// Episode endpoint only (v1.1.17): the Hollywood catalogue flaps
// 404 not_found for tens of seconds, then the SAME url answers 200
// (2026-12-24: PHM 9th try, BB 7th). The generic 3-try fetch plus
// chain-retry re-runs (which redo TMDB and are gated <20s/<38s)
// gave Matrix exactly 3 tries total. Retry in-chain instead: up to
// 10 attempts, 0.8s spin between (no timers in the guest), and no
// new attempt started past 42s elapsed so a genuinely missing
// episode still returns [] inside the 60s kill. Non-404/5xx/0
// errors fail fast.
function fetchEpisode(path, t0) {
  var url = MAIN_URL + path;
  function attempt(n) {
    return fetchWithTimeout(url, {}, 15000)
      .then(function (res) {
        if (!res.ok) { var e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
        return res.text();
      })
      .then(function (text) {
        var parsed = decryptToJson(text);
        return parsed && parsed.result;
      })
      .catch(function (err) {
        var st = (err && err.status) || 0;
        var retryable = st === 0 || st === 404 || st >= 500;
        if (retryable && n < 9 && Date.now() - t0 < 42000) {
          try { var s0 = Date.now(); while (Date.now() - s0 < 800) {} } catch (e2) {}
          return attempt(n + 1);
        }
        throw err;
      });
  }
  return attempt(0);
}

// ---------- exact-title gate (v3, shared design) ----------
var TITLE_NOISE = { the: 1, a: 1, an: 1, with: 1, season: 1, seasons: 1, episode: 1, episodes: 1, ep: 1,
  english: 1, hindi: 1, dub: 1, dubbed: 1, sub: 1, subbed: 1, subtitle: 1, subtitles: 1, subs: 1, multi: 1, audio: 1, complete: 1,
  hevc: 1, x264: 1, x265: 1, h264: 1, webdl: 1, hdtv: 1, bluray: 1, brrip: 1, hdrip: 1,
  "480p": 1, "720p": 1, "1080p": 1, "1440p": 1, "2160p": 1, "4k": 1, uhd: 1, hd: 1,
  watch: 1, download: 1, online: 1, sony: 1, yay: 1, uncensored: 1, uncut: 1, hungama: 1, tamil: 1, telugu: 1 };
var TAIL_JUNK = { mal: 1, ben: 1, jap: 1, kor: 1, chi: 1, eng: 1, hq: 1, dvdrip: 1, xvid: 1, aac: 1,
  proper: 1, repack: 1, extended: 1, unrated: 1, remastered: 1, dual: 1, web: 1, dl: 1 };
function isTailJunk(w) { return !!TAIL_JUNK[w] || /^\d{3,4}p$/.test(w) || /^\d+bit$/.test(w); }
var ACCENT_MAP = { "ā": "a", "á": "a", "à": "a", "â": "a", "ä": "a", "ã": "a", "å": "a",
  "ē": "e", "é": "e", "è": "e", "ê": "e", "ë": "e", "ī": "i", "í": "i", "ì": "i", "î": "i", "ï": "i",
  "ō": "o", "ó": "o", "ò": "o", "ô": "o", "ö": "o", "õ": "o", "ū": "u", "ú": "u", "ù": "u", "û": "u",
  "ü": "u", "ñ": "n", "ç": "c", "ý": "y", "ÿ": "y" };
function foldAccents(s) {
  return String(s).replace(/[āáàâäãåēéèêëīíìîïōóòôöõūúùûüñçýÿ]/g, function (ch) { return ACCENT_MAP[ch] || ch; });
}
function exactWords(value) {
  var seen = {}, out = [];
  foldAccents(String(value).toLowerCase()).replace(/[^a-z0-9]+/g, " ").split(" ").forEach(function (w) {
    if (!w || TITLE_NOISE[w] || /^\d+$/.test(w) || /^s\d{1,2}(e\d{1,2})?$/.test(w) || /^e\d{1,2}$/.test(w)) return;
    if (!seen[w]) { seen[w] = 1; out.push(w); }
  });
  return out;
}
function isExactTitle(queryTitle, candTitle) {
  var q = exactWords(queryTitle), c = exactWords(candTitle);
  if (!q.length || !c.length) return false;
  if (q.join("") === c.join("")) return true;
  var cset = {};
  c.forEach(function (w) { cset[w] = 1; });
  var contained = true;
  for (var i = 0; i < q.length; i++) if (!cset[q[i]]) { contained = false; break; }
  if (contained && (2 * q.length) / (q.length + c.length) >= 0.8) return true;
  var stripped = [];
  for (var j = 0; j < c.length; j++) { if (!isTailJunk(c[j])) stripped.push(c[j]); }
  if (stripped.length && stripped.join("") === q.join("") && c.slice(0, stripped.length).join("") === q.join("")) return true;
  return false;
}

// ---------- TMDB ----------
function tmdbMeta(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return getJson("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_KEY, 10000)
    .then(function (j) {
      if (!j || !(j.title || j.name)) return null;
      var d = j.release_date || j.first_air_date || "";
      return { title: j.title || j.name, year: d ? parseInt(d.slice(0, 4), 10) : null };
    })
    .catch(function () { return null; });
}

// ---------- matching ----------
function candYearOf(result) {
  if (result.year) { var y = parseInt(result.year, 10); if (isFinite(y)) return y; }
  var m = /\((\d{4})\)/.exec(String(result.title || ""));
  return m ? parseInt(m[1], 10) : null;
}
function candBaseTitle(result) {
  return String(result.title || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
}
function bestMatch(results, meta, isTv, seasonNum) {
  var best = null;
  (results || []).forEach(function (r) {
    if (!r || !r.id || !r.title) return;
    var base = candBaseTitle(r);
    // For series, a "Season N" catalog entry belongs to that season only.
    var seasonM = /season\s*(\d+)\s*$/i.exec(base);
    var entrySeason = seasonM ? parseInt(seasonM[1], 10) : 1;
    var baseNoSeason = base.replace(/\s*season\s*\d+\s*$/i, "").trim();
    if (isTv && seasonNum != null && entrySeason !== seasonNum) return;
    if (!isExactTitle(meta.title, baseNoSeason)) return;
    var cy = candYearOf(r);
    if (meta.year && cy && Math.abs(cy - meta.year) > 1) return;
    if (!best) best = r;
  });
  return best;
}
function qualityLabel(q) {
  if (!q) return "HD";
  var s = String(q).toLowerCase();
  if (s.indexOf("2160") !== -1 || s.indexOf("4k") !== -1) return "2160p";
  if (s.indexOf("1080") !== -1) return "1080p";
  if (s.indexOf("720") !== -1) return "720p";
  if (s.indexOf("480") !== -1) return "480p";
  if (s.indexOf("360") !== -1) return "360p";
  return "HD";
}

// ---------- main ----------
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
// addonSubsWith takes already-resolved keys so getStreams can prefetch
// them in parallel with the match chain (see v1.1.13 note).
function addonSubs(imdbId, isSeries, season, episode, cfg) {
  return Promise.all([getSubdlKeys(cfg), getWyzieKeys(cfg)]).then(function (ks) {
    return addonSubsWith(imdbId, ks[0], ks[1], isSeries, season, episode);
  }).catch(function () { return []; });
}
function addonSubsWith(imdbId, sdKeys, wzKeys, isSeries, season, episode) {
  try {
    var cfgStr = addonConfigStr(sdKeys, wzKeys);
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
  } catch (e) { return Promise.resolve([]); }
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
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg, pre) {
  // Subtitles come ONLY from the Infinite Subtitles addon. One addon call
  // per title; the best subtitle for each row’s own release is attached
  // automatically. No direct SubDL/Wyzie/mirror calls from this provider.
  // `pre` ({sdKeys, wzKeys}) carries keys prefetched in parallel with the
  // match chain; when present the key fetches are skipped.
  try {
    if (cfg && cfg.osSubtitles === false) return Promise.resolve(rows);
    if (!imdbId || !rows || !rows.length) return Promise.resolve(rows);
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
    var subsP = (pre && pre.sdKeys)
      ? addonSubsWith(imdbId, pre.sdKeys, pre.wzKeys || [], isSeries, season, episode)
      : addonSubs(imdbId, isSeries, season, episode, cfg);
    return subsP.then(function (adSubs) {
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
    }).catch(function () { return cleanup(); });
  } catch (e) { return Promise.resolve(rows); }
}

// ---- Infinite Subtitles attach helpers ----
// osCfg: subtitle keys from SCRAPER_SETTINGS (the addon block's token-file
// fallback covers the rest). tmdbImdbId: the addon is keyed by IMDb id;
// TMDB detail carries imdb_id for movies, external_ids for TV. Called only
// when rows exist, so a title with no streams costs no extra fetch.
function osCfg() {
  var s = (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS : {};
  return {
    osSubtitles: s.osSubtitles,
    subdlApiKey: s.subdlApiKey,
    subdlApiKey2: s.subdlApiKey2,
    wyzieApiKey: s.wyzieApiKey,
    wyzieApiKey2: s.wyzieApiKey2
  };
}
function tmdbImdbId(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  var url = "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + (kind === "tv" ? "/external_ids" : "") + "?api_key=" + TMDB_KEY;
  return function (u) { return getJson(u, 10000); }(url).then(function (j) { return (j && j.imdb_id) || ""; }).catch(function () { return ""; });
}

// Quality rank (v1.1.15, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function onetouchtvQualityRank(q) {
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
function onetouchtvStickTier(r) {
  var q = onetouchtvQualityRank(r && r.quality);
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
function onetouchtvStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function onetouchtvSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = onetouchtvStickTier(a.r) - onetouchtvStickTier(b.r);
    if (d !== 0) return d;
    d = onetouchtvStickSize(a.r) - onetouchtvStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (onetouchtvStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function onetouchtvPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = onetouchtvQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

/* Audio labels (2026-12-22): capped master fetch in the tail, before sort/subtitle attach.
   Parse every #EXT-X-MEDIA:TYPE=AUDIO rendition (MultiMovies pilot
   pattern): label = NAME when meaningful, else LANGUAGE name, 5.1/7.1
   from CHANNELS, deduped, capped 16. Muxed masters with no TYPE=AUDIO
   lines yield [] - never invent a language. Label-only. */
var otAudioLangs = { en: "English", eng: "English", hi: "Hindi", hin: "Hindi", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function otParseMasterAudio(text) {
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
    if (name && !/^(audio|default|track|und|unknown|main|stereo|surround)[\s\d]*$/i.test(name)) label = otAudioLangs[name.toLowerCase()] || name;
    else if (otAudioLangs[code]) label = otAudioLangs[code];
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
function otFetchMasterAudio(url, headers, t0, deadlineMs) {
  if (!url || String(url).toLowerCase().indexOf(".m3u8") === -1) return Promise.resolve([]);
  if (t0 && Date.now() - t0 > (deadlineMs || 35000)) return Promise.resolve([]);
  try {
    return fetch(url, { headers: headers || {} }).then(function (r) {
      return r && r.ok ? r.text() : "";
    }).then(function (t) {
      return t && t.indexOf("#EXTM3U") !== -1 ? otParseMasterAudio(t) : [];
    }).catch(function () { return []; });
  } catch (e) { return Promise.resolve([]); }
}
function otApplyAudio(row, labels) {
  try {
    var o = {}, k;
    for (k in row._otFmt) o[k] = row._otFmt[k];
    o.audio = labels;
    row.size = formatStreamSize(o);
  } catch (e) {}
}
/* Capped parallel enrich: at most `cap` unique .m3u8 masters fetched,
   none started past the deadline, fail-open (rows keep no audio line).
   Internal formatter params are stripped on every path. Row order,
   quality and URLs are untouched. */
function otEnrichAudio(rows, t0, cap, deadlineMs, fallbackHeaders) {
  rows = rows || [];
  var groups = {}, order = [];
  rows.forEach(function (row) {
    if (!row || !row._otFmt) return;
    if (!row.url || String(row.url).toLowerCase().indexOf(".m3u8") === -1) return;
    if (!groups[row.url]) { groups[row.url] = []; order.push(row.url); }
    groups[row.url].push(row);
  });
  var urls = order.slice(0, cap);
  if (t0 && Date.now() - t0 > (deadlineMs || 35000)) urls = [];
  var jobs = urls.map(function (url) {
    var row0 = groups[url][0];
    return otFetchMasterAudio(url, row0.headers || fallbackHeaders, t0, deadlineMs).then(function (labels) {
      if (labels && labels.length) groups[url].forEach(function (row) { otApplyAudio(row, labels); });
    });
  });
  var strip = function () {
    rows.forEach(function (row) { if (row) { delete row._otFmt; } });
    return rows;
  };
  return Promise.all(jobs).then(strip, strip);
}
function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var otT0 = Date.now();
  var isTv = mediaType === "tv";
  if (isTv && (seasonNum == null || episodeNum == null)) return Promise.resolve([]);
  var s = seasonNum || 1, ep = episodeNum || 1;
  // Prefetch handles for the subtitle tail (v1.1.13): the IMDb id and the
  // SubDL/Wyzie keys start loading NOW, in parallel with the match
  // chain, instead of sequentially after the rows are found. Declared
  // here (getStreams scope) because the tail .then below runs outside
  // the meta callback. Awaiting them happens only when rows exist, so
  // an empty result still returns immediately.
  var imdbP = null, keysP = null, cfg0 = null;
  return tmdbMeta(tmdbId, mediaType).then(function (meta) {
    if (!meta) return [];
    cfg0 = osCfg();
    imdbP = tmdbImdbId(tmdbId, mediaType);
    keysP = Promise.all([getSubdlKeys(cfg0), getWyzieKeys(cfg0)]).catch(function () { return [[], []]; });
    var keywords = [meta.title];
    if (isTv && s > 1) keywords.unshift(meta.title + " Season " + s);
    // 2026-10-30 (onetouchtv10): the API's search is stopword-polluted —
    // "The Matrix" returns unrelated "The ..." titles and never surfaces
    // mk-the-matrix-1999, while "Matrix" returns it first. So, ONLY after
    // the canonical keyword(s) fail to exact-match, probe the same
    // keyword(s) with a leading article stripped. The probe still goes
    // through the unchanged bestMatch gate (exact title + year ±1), so
    // this changes which candidates are SEEN, never which are ACCEPTED.
    (function () {
      var extra = [];
      keywords.forEach(function (kw) {
        var stripped = String(kw).replace(/^(the|a|an)\s+/i, "");
        if (stripped && stripped !== kw && keywords.indexOf(stripped) === -1 && extra.indexOf(stripped) === -1) extra.push(stripped);
      });
      extra.forEach(function (kw) { keywords.push(kw); });
    })();
    // Slug probes FIRST (v1.1.13): the keyword search can never surface
    // some carried entries — "Project Hail Mary" returns 18 stopword
    // matches and no PHM — while the mk-<slug>-<year> detail id exists,
    // and a slug fetch is ~150ms vs ~2-3s per keyword search. For TV the
    // site also lists seasons as mk-<slug>-season-<n>-<year> (Breaking
    // Bad S1: mk-breaking-bad-season-1-2008 — the bare slug is empty).
    // Every probe goes through the UNCHANGED bestMatch gate, so this
    // changes which candidates are SEEN, never which are ACCEPTED.
    // Keyword search stays below as the fallback for slugs we cannot
    // guess.
    var slugIds = [];
    if (meta.year) {
      var slug = foldAccents(String(meta.title).toLowerCase()).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      if (slug) {
        var bare = "mk-" + slug + "-" + meta.year;
        if (isTv) {
          if (s > 1) slugIds.push("mk-" + slug + "-season-" + s + "-" + meta.year, bare);
          else slugIds.push(bare, "mk-" + slug + "-season-1-" + meta.year);
        } else slugIds.push(bare);
      }
    }
    function slugProbe(id) {
      return fetchEncrypted("/vod/" + id + "/detail")
        .then(function (detail) {
          if (!detail || !detail.title) return null;
          return bestMatch([detail], meta, isTv, isTv ? s : null);
        })
        .catch(function () { return null; });
    }
    var chain = Promise.resolve(null);
    slugIds.forEach(function (id) {
      chain = chain.then(function (found) {
        if (found) return found;
        return slugProbe(id);
      });
    });
    keywords.forEach(function (kw) {
      chain = chain.then(function (found) {
        if (found) return found;
        return fetchEncrypted("/vod/search?keyword=" + encodeURIComponent(kw))
          .then(function (results) {
            if (!Array.isArray(results)) return null;
            return bestMatch(results, meta, isTv, isTv ? s : null);
          })
          .catch(function () { return null; });
      });
    });
    return chain.then(function (match) {
      if (!match) return [];
      return fetchEncrypted("/vod/" + match.id + "/detail").then(function (detail) {
        if (!detail || !detail.episodes || !detail.episodes.length) return [];
        var target = null;
        for (var i = 0; i < detail.episodes.length; i++) {
          var e = detail.episodes[i];
          if (!isTv || parseInt(e.episode, 10) === ep) { target = e; break; }
        }
        if (!target || target.playId == null) return [];
        return fetchEpisode("/vod/" + match.id + "/episode/" + target.playId, otT0)
          .then(function (sd) {
            var sources = (sd && sd.sources) || [];
            // The episode API returns sd.track[] with real subtitle
            // files ({file, kind, name, code, format}) — read them and
            // attach in the app's SubtitleDto shape {id, url, lang}.
            // `language` is kept so formatStreamSize still shows the
            // language in the row label.
            var subs = [];
            if (sd && Array.isArray(sd.track)) {
              for (var ti = 0; ti < sd.track.length; ti++) {
                var t = sd.track[ti];
                if (!t || typeof t.file !== "string" || !t.file) continue;
                var code = String(t.code || "en").toLowerCase();
                subs.push({ id: "onetouch-" + code + "-" + ti, url: t.file, lang: code, label: t.name || t.code || "Subtitle", language: code });
              }
            }
            var seen = {}, out = [];
            sources.forEach(function (src) {
              if (!src.url || seen[src.url]) return;
              seen[src.url] = 1;
              var olbl = formatStreamLabel({ source: "OneTouchTV", title: meta.title, quality: qualityLabel(src.quality),
                season: isTv ? s : undefined, episode: isTv ? ep : undefined, url: src.url });
              var otFmt = { source: "OneTouchTV", title: meta.title, year: meta.year, quality: qualityLabel(src.quality),
                season: isTv ? s : undefined, episode: isTv ? ep : undefined, subtitles: subs, url: src.url };
              var osz = formatStreamSize(otFmt);
              var row = {
                name: "OneTouchTV",
                title: "OneTouchTV",
                size: osz,
                url: src.url,
                quality: qualityLabel(src.quality),
                _releaseTitle: meta.title + " " + qualityLabel(src.quality),
                _otFmt: otFmt,
                type: /\.m3u8(\?|$)/i.test(src.url) ? "hls" : "direct",
              };
              if (subs.length) row.subtitles = subs;
              out.push(row);
            });
            return out;
          })
          .catch(function () { return []; });
      }).catch(function () { return []; });
    });
  }).then(function (rows) {
    if (!rows || !rows.length) return rows;
    return otEnrichAudio(rows, otT0, 4, 25000, FETCH_HEADERS);
  }).then(function (rows) {
    if (!rows || !rows.length) return rows;
    rows = onetouchtvSortByQuality(rows);
    // Deadline guard (v1.1.17): rows found late (episode flap) must
    // return before the 60s kill — skip the subtitle addon attach
    // past 35s elapsed; the episode API's own sd.track subs stay.
    if (Date.now() - otT0 > 35000) return onetouchtvPrefixQuality(rows);
    return Promise.all([imdbP, keysP]).then(function (kv) {
      var imdb = kv[0] || "";
      var sdKeys = (kv[1] && kv[1][0]) || [];
      var wzKeys = (kv[1] && kv[1][1]) || [];
      return osAttachSubtitles(rows, imdb, isTv, s, ep, cfg0, { sdKeys: sdKeys, wzKeys: wzKeys });
    }).catch(function () { return rows; }).then(onetouchtvPrefixQuality);
  }).catch(function () { return []; });
}

global.getStreams = getStreams;
if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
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
