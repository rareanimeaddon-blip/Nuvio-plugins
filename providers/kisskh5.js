// KissKH (kisskh.do / kisskh.co) Nuvio provider v1.0.4 (kisskh5.js)
// v1.0.4 (2026-12-22): audio labels - when the resolved Video URL is
// .m3u8, one capped master fetch (no start past 20s elapsed, row
// Referer/UA headers, fail-open to no label) parses TYPE=AUDIO
// renditions, run in parallel with the subtitle fetch so it adds no
// serial hop. .mp4 rows are untouched. Exact gate unchanged.
// v1.0.1: exact-title gate hardened for TV (2026-11-29 healthcheck): the old
// loose prefix rule accepted "<Title> Season 2" and "<Title>: The Challenge"
// for a "<Title>" S1 request, so Breaking Bad S1E1 returned a Season 2 file
// and Squid Game S1E1 returned Squid Game: The Challenge. TV now accepts
// only an exact title or "<Title> Season <N>" for the requested season;
// findEpisode returns [] when the requested episode number is absent
// instead of falling back to a different episode.
// Stream labels use the collection formatter v4 (formatStreamSize), same as the
// other collection providers (v2 formatStreamLabel retained in-file for parity).
// KissKH is an Asian-drama streaming site (K-drama, C-drama, J-drama, Thai,
// movies) with its OWN first-party API and its OWN CDN hosts. Chain:
//   1. TMDB -> title (+ year, alternative titles)
//   2. GET {base}/api/DramaList/Search?q=<title>&type=0
//      -> [{id, title, episodesCount, thumbnail}]
//   3. GET {base}/api/DramaList/Drama/<id>
//      -> {title, episodesCount, releaseDate, episodes:[{id, number, sub}]}
//   4. Token: GET {base}/index.html -> <script src="common.js?v=...">
//      -> GET {base}/common.js?v=... -> eval it -> _0x54b991(episodeId, null,
//         "2.8.10", uid, 4830201, "kisskh" x6). The token is an AES-128-CBC
//         hex (uppercase) of a "|"-joined string; the site's bundle is only
//         ~8KB and self-contained. If eval is unavailable, a pure-JS
//         re-implementation with the extracted key/IV is used instead
//         (verified byte-identical to the eval token on 6 episode ids).
//   5. GET {base}/api/DramaList/Episode/<episodeId>.png?kkey=<token>
//      -> {Video: "<direct .mp4 or .m3u8 URL>", ThirdParty: null}
//      Video URLs are signed + IP-bound (ip= + verify= params) - resolve
//      fresh every call. Hosts seen: hls03.videocdndelivery05.site (.mp4),
//      hls09.cdnvideo11.shop / hls.cdnvideo11.shop (.m3u8), segments on
//      hls09.newvideostream5.site. Subtitles from
//      GET {base}/api/Sub/<episodeId>?kkey=<subToken> (subGuid) - .srt/.vtt
//      attached as-is; .txt/.txt1 subs are AES-encrypted and cannot be
//      served from a provider, so they are skipped.
// Verified live 2026-11-28/29 (kisskh.do): search + detail + token + stream
// for Game of True Love (mp4 206 video/mp4 ftypisom), Parasite (m3u8 200
// #EXTM3U + segment 206 first byte 0x47 MPEG-TS), Crash Landing on You
// (m3u8). Subtitle decrypt verified (AES-128-CBC txt1 key) but subs are
// NOT re-hosted, so only plain .srt/.vtt are emitted. kisskh.co is
// unreachable from this VM (000) - kisskh.do works; both are tried in
// order. No vidfamily anywhere in the chain (no VidLink/VidNest/VidFast/
// VidSrc/2Embed/Filemoon/Vixsrc/VidHide/MixDrop/StreamTape/DoodStream/
// Voe/Vidmoly/UpCloud/MegaCloud). No login, no bot gate from a plain
// client. KissKH has no seasons - every title is season 1 with episode
// numbers; multi-season shows are separate entries ("<Title> Season 2").
// webOS-safe (no setTimeout without a guard, no optional chaining,
// no matchAll, no .at()). Never throws; returns [] on any failure.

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

(function () {
  "use strict";

  var TMDB_API_KEY = "d80ba92bc7cefe3359668d30d06f3305";
  var TMDB_BASE = "https://api.themoviedb.org/3";
  var KISSKH_BASES = ["https://kisskh.do", "https://kisskh.co"];
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";
  var TIMEOUT_MS = 12000;
  var VI_GUID = "62f176f3bb1b5b8e70e39932ad34a0c7";
  var SUB_GUID = "VgV52sWhwvBSf8BsM3BRY9weWiiCbtGp";
  var TOKEN_VERSION = "2.8.10";
  var TOKEN_NUM = 4830201;
  var TOKEN_CONST = "mg3c3b04ba";
  var TOKEN_KEY_HEX = "4f6bdaa39e2f8cb07f5e722d9edef314";
  var TOKEN_IV_HEX = "01504af356e619cf2e42bba68c3f70f9";
  var TICKCOUNTER_HOST = "tickcounter.com";
  var RATE_LIMIT_MARKER = "Rate limit";

  var tokenJsCache = {};

  function fetchWithTimeout(url, headers) {
    var controller = null;
    var timer = null;
    try {
      if (typeof AbortController !== "undefined") {
        controller = new AbortController();
        if (typeof setTimeout === "function") {
          timer = setTimeout(function () { try { controller.abort(); } catch (e) {} }, TIMEOUT_MS);
        }
      }
    } catch (e) { controller = null; }
    var opts = { headers: headers || {} };
    if (controller) opts.signal = controller.signal;
    return fetch(url, opts).then(function (res) {
      if (timer && typeof clearTimeout === "function") { try { clearTimeout(timer); } catch (e) {} }
      return res;
    }).catch(function (err) {
      if (timer && typeof clearTimeout === "function") { try { clearTimeout(timer); } catch (e) {} }
      throw err;
    });
  }

  function fetchJson(url, headers) {
    return fetchWithTimeout(url, headers).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json().catch(function () { return null; });
    }).catch(function () { return null; });
  }

  function fetchText(url, headers) {
    return fetchWithTimeout(url, headers).then(function (res) {
      if (!res || !res.ok) return null;
      return res.text().catch(function () { return null; });
    }).catch(function () { return null; });
  }

  function hostOf(url) {
    try {
      var parts = String(url).split("/");
      return (parts[2] || "").toLowerCase();
    } catch (e) { return ""; }
  }

  function normalizeTitle(t) {
    try {
      return String(t || "").toLowerCase().replace(/&amp;/g, "&").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
    } catch (e) { return ""; }
  }

  // ---- Pure-JS AES-128 (encrypt only), used by the fallback token. ----
  var AES_SBOX = [0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16];
  var AES_RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];
  function aesXtime(a) { return ((a << 1) ^ (((a >> 7) & 1) * 0x1b)) & 0xff; }
  function aesMul(a, b) { var r = 0; while (b) { if (b & 1) r ^= a; a = aesXtime(a); b >>= 1; } return r; }
  function aesKeyExpand(keyBytes) {
    var w = [], i;
    for (i = 0; i < 4; i++) w[i] = ((keyBytes[4 * i] << 24) | (keyBytes[4 * i + 1] << 16) | (keyBytes[4 * i + 2] << 8) | keyBytes[4 * i + 3]) >>> 0;
    for (i = 4; i < 44; i++) {
      var t = w[i - 1];
      if (i % 4 === 0) { t = (((AES_SBOX[(t >>> 16) & 0xff] << 24) | (AES_SBOX[(t >>> 8) & 0xff] << 16) | (AES_SBOX[t & 0xff] << 8) | AES_SBOX[(t >>> 24) & 0xff]) ^ (AES_RCON[(i / 4) - 1] << 24)) >>> 0; }
      w[i] = (w[i - 4] ^ t) >>> 0;
    }
    return w;
  }
  function aesAddRoundKey(s, w, round) { for (var i = 0; i < 16; i++) s[i] ^= (w[round * 4 + (i >> 2)] >>> (24 - 8 * (i & 3))) & 0xff; }
  function aesSubBytes(s) { for (var i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]]; }
  function aesShiftRows(s) {
    var t = s.slice();
    s[1] = t[5]; s[5] = t[9]; s[9] = t[13]; s[13] = t[1];
    s[2] = t[10]; s[6] = t[14]; s[10] = t[2]; s[14] = t[6];
    s[3] = t[15]; s[7] = t[3]; s[11] = t[7]; s[15] = t[11];
  }
  function aesMixColumns(s) {
    for (var c = 0; c < 4; c++) {
      var i = 4 * c, a = s[i], b = s[i + 1], d = s[i + 2], e = s[i + 3];
      s[i] = aesMul(a, 2) ^ aesMul(b, 3) ^ d ^ e;
      s[i + 1] = a ^ aesMul(b, 2) ^ aesMul(d, 3) ^ e;
      s[i + 2] = a ^ b ^ aesMul(d, 2) ^ aesMul(e, 3);
      s[i + 3] = aesMul(a, 3) ^ b ^ d ^ aesMul(e, 2);
    }
  }
  function aesEncryptBlock(block, w) {
    var s = block.slice();
    aesAddRoundKey(s, w, 0);
    for (var r = 1; r < 10; r++) { aesSubBytes(s); aesShiftRows(s); aesMixColumns(s); aesAddRoundKey(s, w, r); }
    aesSubBytes(s); aesShiftRows(s); aesAddRoundKey(s, w, 10);
    return s;
  }
  function aes128CbcEncrypt(plainBytes, keyBytes, ivBytes) {
    var w = aesKeyExpand(keyBytes), out = [], prev = ivBytes.slice(), i, j;
    for (i = 0; i < plainBytes.length; i += 16) {
      var blk = [];
      for (j = 0; j < 16; j++) blk[j] = plainBytes[i + j] ^ prev[j];
      blk = aesEncryptBlock(blk, w);
      out = out.concat(blk); prev = blk;
    }
    return out;
  }
  function bytesToHex(b) { var h = ""; for (var i = 0; i < b.length; i++) { var x = b[i].toString(16); h += x.length === 1 ? "0" + x : x; } return h; }
  function strToBytes(s) { var b = []; for (var i = 0; i < s.length; i++) b.push(s.charCodeAt(i) & 0xff); return b; }
  function hexToBytes(h) { var b = []; for (var i = 0; i < h.length; i += 2) b.push(parseInt(h.substr(i, 2), 16)); return b; }

  // KissKH token, pure-JS re-implementation of common.js _0x54b991.
  // NOTE: the site's hash step uses sloppy double arithmetic (no int32
  // coercion per round) - replicate it exactly, do NOT add |0.
  function kisskhTokenFallback(episodeId, uid) {
    function h(s) { var x = 0; for (var i = 0; i < s.length; i++) { x = (x << 5) - x + s.charCodeAt(i); } return x; }
    var parts = ["", String(episodeId), null, TOKEN_CONST, TOKEN_VERSION, uid, TOKEN_NUM, "kisskh", "kisskh", "kisskh", "kisskh", "kisskh", "kisskh", "00", ""];
    parts.splice(1, 0, h(parts.join("|")));
    var s = parts.join("|");
    var pad = 16 - (s.length % 16);
    for (var k = 0; k < pad; k++) s += String.fromCharCode(pad);
    var enc = aes128CbcEncrypt(strToBytes(s), hexToBytes(TOKEN_KEY_HEX), hexToBytes(TOKEN_IV_HEX));
    return bytesToHex(enc).toUpperCase();
  }

  // Token via the site's own freshly-fetched common.js (self-updating if
  // the site rotates its key). Returns a Promise<string|null>.
  function kisskhTokenViaEval(base, episodeId, uid) {
    var cached = tokenJsCache[base];
    var jsPromise;
    if (cached) {
      jsPromise = Promise.resolve(cached);
    } else {
      jsPromise = fetchText(base + "/index.html", { "User-Agent": UA, "Accept": "text/html" }).then(function (html) {
        var src = null;
        if (html) {
          var m = html.match(/common\.js\?v=[A-Za-z0-9_\-]+/);
          src = m ? m[0] : "common.js";
        }
        if (!src) return null;
        return fetchText(base + "/" + src, { "User-Agent": UA, "Accept": "*/*" }).then(function (js) {
          if (js) tokenJsCache[base] = js;
          return js || null;
        });
      }).catch(function () { return null; });
    }
    return jsPromise.then(function (js) {
      if (!js) return null;
      try {
        var fn = new Function(js + "\n;return _0x54b991;");
        var gen = fn();
        if (typeof gen !== "function") return null;
        var token = gen(episodeId, null, TOKEN_VERSION, uid, TOKEN_NUM, "kisskh", "kisskh", "kisskh", "kisskh", "kisskh", "kisskh");
        if (token && typeof token === "string" && token.length >= 32) return token;
        return null;
      } catch (e) { return null; }
    }).catch(function () { return null; });
  }

  function kisskhToken(base, episodeId, uid) {
    return kisskhTokenViaEval(base, episodeId, uid).then(function (token) {
      if (token) return token;
      try {
        var fb = kisskhTokenFallback(episodeId, uid);
        if (fb && fb.length >= 32) return fb;
      } catch (e) {}
      return null;
    });
  }

  function getTmdbInfo(tmdbId, mediaType) {
    var kind = mediaType === "tv" ? "tv" : "movie";
    var detailUrl = TMDB_BASE + "/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY;
    var altUrl = TMDB_BASE + "/" + kind + "/" + tmdbId + "/alternative_titles?api_key=" + TMDB_API_KEY;
    return Promise.all([fetchJson(detailUrl, { "Accept": "application/json" }), fetchJson(altUrl, { "Accept": "application/json" })]).then(function (res) {
      var data = res[0] || {};
      var alt = res[1] || {};
      var title = data.title || data.name || null;
      var year = null;
      var dateStr = data.release_date || data.first_air_date || "";
      if (dateStr && dateStr.length >= 4) year = parseInt(dateStr.substr(0, 4), 10) || null;
      var titles = [];
      if (title) titles.push(title);
      var altList = alt.titles || alt.results || [];
      for (var i = 0; i < altList.length && titles.length < 4; i++) {
        var at = altList[i] && (altList[i].title || altList[i].name);
        if (at && titles.indexOf(at) === -1) titles.push(at);
      }
      return { title: title, year: year, titles: titles };
    }).catch(function () { return { title: null, year: null, titles: [] }; });
  }

  function kisskhSearch(base, query) {
    var url = base + "/api/DramaList/Search?q=" + encodeURIComponent(query) + "&type=0";
    return fetchJson(url, { "User-Agent": UA, "Accept": "application/json" }).then(function (data) {
      if (!data || !Array.isArray(data)) return null;
      return data;
    }).catch(function () { return null; });
  }

  function kisskhDetail(base, kisskhId) {
    var url = base + "/api/DramaList/Drama/" + kisskhId;
    return fetchJson(url, { "User-Agent": UA, "Accept": "application/json" }).then(function (data) {
      if (!data || !data.episodes || !Array.isArray(data.episodes)) return null;
      return data;
    }).catch(function () { return null; });
  }

  // TV gate (zero-mismatch): accept an entry only when its normalized title
  // is exactly the query, or "<query> season <N>" for the requested season N.
  // A bare prefix match is NOT enough: "breaking bad" must never match
  // "breaking bad season 2", and "squid game" must never match
  // "squid game the challenge". Movies keep the old loose rule (year-suffixed
  // titles like "Bad Influence (2025)" need it); TV has no such case.
  function pickCandidate(results, queryNorm, mediaType, year, season) {
    if (!results || !results.length) return null;
    var exact = [];
    var loose = [];
    for (var i = 0; i < results.length; i++) {
      var r = results[i];
      if (!r || r.id === undefined || !r.title) continue;
      var n = normalizeTitle(r.title);
      if (!n) continue;
      if (n === queryNorm) exact.push(r);
      else if (mediaType === "tv" && season && n === queryNorm + " season " + season) exact.push(r);
      else if (mediaType !== "tv" && (n.indexOf(queryNorm) === 0 || queryNorm.indexOf(n) === 0)) loose.push(r);
    }
    var pool = exact.length ? exact : loose;
    if (!pool.length) return null;
    function classOk(r) {
      var eps = (r.episodesCount === undefined || r.episodesCount === null) ? -1 : Number(r.episodesCount);
      if (mediaType === "movie") return eps === 1;
      return eps > 1;
    }
    var inClass = [];
    for (var j = 0; j < pool.length; j++) { if (classOk(pool[j])) inClass.push(pool[j]); }
    var pick = (inClass.length ? inClass : pool)[0];
    return pick || null;
  }

  function findEpisode(detail, episode) {
    if (!detail || !detail.episodes) return null;
    var eps = detail.episodes;
    var count = detail.episodesCount || eps.length;
    var hasNumber = false;
    for (var i = 0; i < eps.length; i++) {
      if (eps[i] && Number(eps[i].number) === episode) return eps[i];
      if (eps[i] && eps[i].number !== undefined && eps[i].number !== null && !isNaN(Number(eps[i].number))) hasNumber = true;
    }
    // No episode with the requested number: return nothing rather than a
    // different episode — unless the list carries no numbers at all, in
    // which case the old index fallback is the only option.
    if (hasNumber) return null;
    var fallback = eps[count - episode];
    if (fallback && fallback.id !== undefined) return fallback;
    if (eps.length && eps[eps.length - 1] && eps[eps.length - 1].id !== undefined) return eps[eps.length - 1];
    return null;
  }

  function parseQuality(url) {
    if (!url) return "Unknown";
    var re = /(2160|1080|720|480|360)(?:p|[^0-9]|$)/g;
    var m, last = null;
    while ((m = re.exec(url)) !== null) { last = m[1]; }
    return last ? last + "p" : "Unknown";
  }

  function getPlainSubtitles(base, episodeId) {
    return kisskhToken(base, episodeId, SUB_GUID).then(function (token) {
      if (!token) return [];
      var url = base + "/api/Sub/" + episodeId + "?kkey=" + token;
      return fetchJson(url, { "User-Agent": UA, "Accept": "application/json" }).then(function (list) {
        if (!list || !Array.isArray(list)) return [];
        var out = [];
        var enFirst = [];
        for (var i = 0; i < list.length; i++) {
          var s = list[i];
          if (!s || !s.src) continue;
          var src = String(s.src);
          var low = src.split("?")[0].toLowerCase();
          if (low.indexOf(".txt") !== -1) continue;
          if (low.substr(-4) !== ".srt" && low.substr(-4) !== ".vtt") continue;
          var item = { url: src, language: (s.land || "Unknown"), label: (s.label || s.land || "Subtitle") };
          if (String(s.land || "").toLowerCase() === "en") enFirst.push(item);
          else out.push(item);
        }
        var all = enFirst.concat(out);
        return all.slice(0, 3);
      }).catch(function () { return []; });
    }).catch(function () { return []; });
  }

  function resolveOnBase(base, tmdbInfo, mediaType, season, episode) {
    var queries = [];
    var titles = tmdbInfo.titles && tmdbInfo.titles.length ? tmdbInfo.titles : (tmdbInfo.title ? [tmdbInfo.title] : []);
    for (var t = 0; t < titles.length; t++) {
      var baseTitle = titles[t];
      if (mediaType === "tv" && season && season > 1) {
        queries.push(baseTitle + " Season " + season);
        queries.push(baseTitle + " " + season);
      }
      queries.push(baseTitle);
    }
    var chain = Promise.resolve(null);
    for (var qi = 0; qi < queries.length; qi++) {
      (function (query) {
        chain = chain.then(function (found) {
          if (found) return found;
          return kisskhSearch(base, query).then(function (results) {
            if (!results) return null;
            var pick = pickCandidate(results, normalizeTitle(query), mediaType, tmdbInfo.year, season);
            if (!pick) return null;
            return { pick: pick, query: query };
          });
        });
      })(queries[qi]);
    }
    return chain.then(function (found) {
      if (!found || !found.pick) return null;
      return kisskhDetail(base, found.pick.id).then(function (detail) {
        if (!detail) return null;
        var ep = findEpisode(detail, episode);
        if (!ep || ep.id === undefined) return null;
        var episodeId = String(ep.id);
        return kisskhToken(base, episodeId, VI_GUID).then(function (token) {
          if (!token) return null;
          var url = base + "/api/DramaList/Episode/" + episodeId + ".png?kkey=" + token;
          return fetchJson(url, { "User-Agent": UA, "Accept": "application/json" }).then(function (body) {
            if (!body || !body.Video || typeof body.Video !== "string") return null;
            var video = body.Video;
            if (video.indexOf(RATE_LIMIT_MARKER) !== -1) return null;
            if (hostOf(video) === TICKCOUNTER_HOST) return null;
            var low = video.toLowerCase();
            var isMp4 = low.indexOf(".mp4") !== -1;
            var isM3u8 = low.indexOf(".m3u8") !== -1;
            if (!isMp4 && !isM3u8) return null;
            return { video: video, episodeId: episodeId, isMp4: isMp4, detail: detail };
          }).catch(function () { return null; });
        });
      });
    }).catch(function () { return null; });
  }

  // Quality rank (v1.0.3, 2026-12-12): rows sort highest first —
  // 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
  // 480p, anything unrecognized ranks last (0). The sort is stable:
  // equal qualities keep their original order.
  function kisskhQualityRank(q) {
    var s = String(q || "").toLowerCase();
    if (/4k|2160|uhd/.test(s)) return 2160;
    var m = s.match(/(\d{3,4})/);
    if (m) return parseInt(m[1], 10);
    if (/hd/.test(s)) return 720;
    if (/sd/.test(s)) return 480;
    return 0;
  }
  function kisskhSortByQuality(rows) {
    return rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
      var d = kisskhQualityRank(b.r.quality) - kisskhQualityRank(a.r.quality);
      return d !== 0 ? d : a.i - b.i;
    }).map(function (x) { return x.r; });
  }
  // The Nuvio phone app re-sorts each provider's rows alphabetically by
  // description text (quality first), which flips highest-first into
  // lowest-first. Prefixing the quality label with invisible spaces —
  // more spaces for higher quality — makes that alphabetical sort land
  // highest-first again. Labels still read normally; the TV app keeps
  // provider order and is unaffected.
  function kisskhPrefixQuality(rows) {
    (rows || []).forEach(function (r) {
      if (!r || r.quality == null || String(r.quality) === "") return;
      var rank = kisskhQualityRank(r.quality);
      var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
        : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
      var pad = "";
      for (var i = 0; i < n; i++) pad += " ";
      r.quality = pad + r.quality;
    });
    return rows;
  }

/* Audio labels (2026-12-22): single row; capped master fetch in parallel with subtitles.
   Parse every #EXT-X-MEDIA:TYPE=AUDIO rendition (MultiMovies pilot
   pattern): label = NAME when meaningful, else LANGUAGE name, 5.1/7.1
   from CHANNELS, deduped, capped 16. Muxed masters with no TYPE=AUDIO
   lines yield [] - never invent a language. Label-only. */
var kkAudioLangs = { en: "English", eng: "English", hi: "Hindi", hin: "Hindi", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function kkParseMasterAudio(text) {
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
    if (name && !/^(audio|default|track|und|unknown|main|stereo|surround)[\s\d]*$/i.test(name)) label = kkAudioLangs[name.toLowerCase()] || name;
    else if (kkAudioLangs[code]) label = kkAudioLangs[code];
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
function kkFetchMasterAudio(url, headers, t0, deadlineMs) {
  if (!url || String(url).toLowerCase().indexOf(".m3u8") === -1) return Promise.resolve([]);
  if (t0 && Date.now() - t0 > (deadlineMs || 35000)) return Promise.resolve([]);
  try {
    return fetchText(url, headers || {}).then(function (t) {
      return t && t.indexOf("#EXTM3U") !== -1 ? kkParseMasterAudio(t) : [];
    }).catch(function () { return []; });
  } catch (e) { return Promise.resolve([]); }
}
  function getStreams(tmdbId, mediaType, season, episode) {
    var kkT0 = Date.now();
    try {
      tmdbId = String(tmdbId);
      mediaType = mediaType === "tv" ? "tv" : "movie";
      if (season !== null && season !== undefined && season !== "") season = Number(season);
      else season = null;
      if (episode !== null && episode !== undefined && episode !== "") episode = Number(episode);
      else episode = null;
      if (isNaN(season)) season = null;
      if (isNaN(episode)) episode = null;
      if (mediaType === "tv") {
        if (season === null || episode === null) return Promise.resolve([]);
        if (!season) season = 1;
        if (!episode) episode = 1;
      } else {
        season = 1;
        episode = 1;
      }

      return getTmdbInfo(tmdbId, mediaType).then(function (tmdbInfo) {
        if (!tmdbInfo || !tmdbInfo.title) return [];
        var baseChain = Promise.resolve(null);
        var usedBase = null;
        for (var bi = 0; bi < KISSKH_BASES.length; bi++) {
          (function (base) {
            baseChain = baseChain.then(function (found) {
              if (found) return found;
              return resolveOnBase(base, tmdbInfo, mediaType, season, episode).then(function (r) {
                if (r) usedBase = base;
                return r;
              });
            });
          })(KISSKH_BASES[bi]);
        }
        return baseChain.then(function (found) {
          if (!found || !found.video) return [];
          var quality = parseQuality(found.video);
          var title = tmdbInfo.title;
          var kkAudioP = found.isMp4 ? Promise.resolve([]) :
            kkFetchMasterAudio(found.video, { "Referer": usedBase + "/", "User-Agent": UA }, kkT0, 20000);
          return Promise.all([getPlainSubtitles(usedBase, found.episodeId), kkAudioP]).then(function (kkRes) {
            var subs = kkRes[0], kkAudio = kkRes[1];
            var subLangs = [];
            for (var si = 0; si < subs.length; si++) subLangs.push(subs[si].language || subs[si].label || "Subtitle");
            var body = formatStreamSize({
              title: title,
              year: tmdbInfo.year,
              quality: quality,
              season: mediaType === "tv" ? season : undefined,
              episode: mediaType === "tv" ? episode : undefined,
              audio: kkAudio,
              subtitles: subLangs,
              source: "KissKH",
              server: "KissKH",
              url: found.video
            });
            var stream = {
              name: "KissKH",
              title: "KissKH",
              size: body,
              url: found.video,
              quality: quality,
              type: found.isMp4 ? "mp4" : "hls",
              headers: {
                "Referer": usedBase + "/",
                "User-Agent": UA
              }
            };
            if (subs.length) stream.subtitles = subs;
            return kisskhSortByQuality([stream]);
          }).catch(function () {
            var body2 = formatStreamSize({
              title: title,
              year: tmdbInfo.year,
              quality: quality,
              season: mediaType === "tv" ? season : undefined,
              episode: mediaType === "tv" ? episode : undefined,
              source: "KissKH",
              server: "KissKH",
              url: found.video
            });
            return kisskhSortByQuality([{
              name: "KissKH",
              title: "KissKH",
              size: body2,
              url: found.video,
              quality: quality,
              type: found.isMp4 ? "mp4" : "hls",
              headers: { "Referer": usedBase + "/", "User-Agent": UA }
            }]);
          });
        }).then(kisskhPrefixQuality);
      }).catch(function () { return []; });
    } catch (e) {
      return Promise.resolve([]);
    }
  }

  var api = { getStreams: getStreams };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof global !== "undefined") { try { global.getStreams = getStreams; } catch (e) {} }
  if (typeof self !== "undefined") { try { self.getStreams = getStreams; } catch (e) {} }
})();
