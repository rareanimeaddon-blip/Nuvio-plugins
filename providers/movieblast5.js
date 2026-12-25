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

// MovieBlast scraper for Nuvio — v1.0.3 (2026-12-22 audio labels;
// v1.0.2 2026-12-20) — use dex API base mb.cloud-mb.xyz: app.cloud-mb.xyz returns plain filename paths the stream host 404s; mb returns the base64 file paths the host actually serves (verified PHM+Wednesday, both bases compared)
// Converted from user-uploaded MovieBlast.cs3 (phisher98 CloudStream):
// own app API (search -> media/detail | series/show -> videos[]),
// direct signed links (HMAC-SHA256 ?verify=, as in the cs3
// generateSignedUrl). Exact title gate v3 + detail tmdb_id check.
// Pure QuickJS: no timers/TextEncoder/WebCrypto/Node APIs.

var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";
var MB_BASE = "https://mb.cloud-mb.xyz";
var MB_TOKEN = "jdvhhjv255vghhghdhvfch2565656jhdcghfdf";
var MB_APP = "com.movieblast";
var MB_HASH = "7dea2cf97e7946a1bef883436024b9a9f2daee9e9c363dcf57c63ffd1912a3b7";
var MB_SECRET = "GJ8reydarI7Jqat9rvbAJKNQ9gY4DoEQF2H5nfuI1gi";
var MB_UA = "MovieBlast/2.6 (Android 15; sdk_gphone64_x86_64; google)";
var MB_SIGNATURE = "3082039130820279a00302010202041919ed60300d06092a864886f70d01010b05003078310b30090603550406130255533111300f06035504081308496c6c696e6f69733110300e060355040713074368696361676f31133011060355040a130a4d6f766965426c61737431183016060355040b130f41505020446576656c6f706d656e74311530130603550403130c53686172756b68204b68616e3020170d3232303730363034303332335a180f32303732303632333034303332335a3078310b30090603550406130255533111300f06035504081308496c6c696e6f69733110300e060355040713074368696361676f31133011060355040a130a4d6f766965426c61737431183016060355040b130f41505020446576656c6f706d656e74311530130603550403130c53686172756b68204b68616e30820122300d06092a864886f70d01010105000382010f003082010a0282010100d5668db1ac343c3acf5c363e517a0ec5ddacb57cae2b95a71de864e5cf0ee461df264b211c374451d0909af1ecfb14d12dff38f1e5788a22e5719b1fb4ce45297bb0297593cca6d83b080f1307586eccbd2ec33dc1fc1174b97b55a84c9782f7ec1df9130ff3e613bee24fd9cccc317e43b1f38e8b4b43d2fd017498abaa4e85a8059b0745f10c80002fa0b5384b01e4a71b2dbf5c2c1c26e4bc309b22ff9b9308bec2a1e4952d73ce9a5357ee567ae6ec2ece930a6a97d606ec9df9a205c9f30182ed76424d5650e22b7489ffa19ec7e6561a20a68ac3300887651860f077d3b9f983e4d314754cb18eabeebf459597ee09364409b04dd162d1221d393eef250203010001a321301f301d0603551d0e041604143bc5b5dcb673d243e21877281d539aedbc68ce8c300d06092a864886f70d01010b0500038201010069ad4d3fd2d4e93819c02dd9dfb175f8cc74e49e82d4de13c264a75d786b31badc680b28df895e3be3c8c6a98465a1698e3db82c6a473345372d0ee727b0e8a16ef1034bd398efde9bdcd678a2f5f90d4c62d8a739a745e27ae8ea55bbb5e2350cf0e496d41d92d05ea324056d41a52d424382ee9a6387acf73f91060cb243802c4c663d3c3f76a18a406dc00688dc64b91bb23a15569175ac86db0d163392178e8345376928cfa85855f4f87eb27bd962dd2523b25307d1a74e9af543538de08abfe34f6f48ba0b0eb2020baf4aeeac15d1aa22d3e9e220ad07b28b93dba089bd0be414e0234e0b4723c837d89ad5d02bf084024de3aba1587df9b82f7dea67";
var MB_HEADERS = {
  "Accept": "application/json",
  "Accept-Language": "en-US,en;q=0.5",
  "hash256": MB_HASH,
  "packagename": MB_APP,
  "signature": MB_SIGNATURE,
  "User-Agent": MB_UA
};
var MB_SEARCH_HEADERS = MB_HEADERS;

function fetchWithTimeout(url, options, timeoutMs) { return fetch(url, options || {}); }
function getJson(url, headers) {
  return fetch(url, { headers: headers }).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  });
}

// ---- pure-JS SHA-256 + HMAC-SHA256 (signed playback URLs) ----
// ---------- SHA-256 (returns Uint8Array(32)) ----------
function sha256BytesPure(inputBytes) {
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  function rr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
  var msg = Array.prototype.slice.call(inputBytes);
  var bitLen = msg.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  // 64-bit length (inputs here are small; high 32 bits handled properly anyway)
  var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
  msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
           (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  var w = new Array(64);
  for (var off = 0; off < msg.length; off += 64) {
    var t;
    for (t = 0; t < 16; t++) w[t] = ((msg[off + 4 * t] << 24) | (msg[off + 4 * t + 1] << 16) | (msg[off + 4 * t + 2] << 8) | msg[off + 4 * t + 3]) >>> 0;
    for (t = 16; t < 64; t++) {
      var s0 = (rr(w[t - 15], 7) ^ rr(w[t - 15], 18) ^ (w[t - 15] >>> 3)) >>> 0;
      var s1 = (rr(w[t - 2], 17) ^ rr(w[t - 2], 19) ^ (w[t - 2] >>> 10)) >>> 0;
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (t = 0; t < 64; t++) {
      var S1 = (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) >>> 0;
      var ch = ((e & f) ^ (~e & g)) >>> 0;
      var temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      var S0 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) >>> 0;
      var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      var temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  var out = new Uint8Array(32);
  for (var i = 0; i < 8; i++) {
    out[4 * i] = (H[i] >>> 24) & 255; out[4 * i + 1] = (H[i] >>> 16) & 255;
    out[4 * i + 2] = (H[i] >>> 8) & 255; out[4 * i + 3] = H[i] & 255;
  }
  return out;
}
function mbUtf8(str) {
  var out = [];
  str = String(str);
  for (var i = 0; i < str.length; i++) {
    var cp = str.codePointAt(i);
    if (cp > 0xffff) i++;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}
function mbHmacSha256(keyStr, msgStr) {
  var key = mbUtf8(keyStr);
  if (key.length > 64) key = Array.prototype.slice.call(sha256BytesPure(key));
  while (key.length < 64) key.push(0);
  var ipad = [], opad = [], i;
  for (i = 0; i < 64; i++) { ipad.push(key[i] ^ 0x36); opad.push(key[i] ^ 0x5c); }
  var inner = sha256BytesPure(ipad.concat(mbUtf8(msgStr)));
  return sha256BytesPure(opad.concat(Array.prototype.slice.call(inner)));
}
function mbB64(bytes) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var out = "";
  for (var i = 0; i < bytes.length; i += 3) {
    var a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += chars.charAt(a >> 2) + chars.charAt(((a & 3) << 4) | (b >> 4));
    out += i + 1 < bytes.length ? chars.charAt(((b & 15) << 2) | (c >> 6)) : "=";
    out += i + 2 < bytes.length ? chars.charAt(c & 63) : "=";
  }
  return out;
}
function mbSignedUrl(urlStr) {
  try {
    var path = String(urlStr).replace(/^https?:\/\/[^\/]+/, "").split("?")[0];
    var ts = String(Math.floor(Date.now() / 1000));
    var sig = mbB64(mbHmacSha256(MB_SECRET, path + ts));
    return urlStr + (urlStr.indexOf("?") === -1 ? "?" : "&") + "verify=" + ts + "-" + encodeURIComponent(sig);
  } catch (e) { return urlStr; }
}
// Audio labels (2026-12-22): vid.lang is the only per-file language the API
// exposes (detail payload checked live 2026-12-22: videos[] carry
// lang + video_name + server; downloads[] empty). Detail-level
// spoken_languages is TMDB dub availability (PHM lists en/te/hi/ta
// while every video is English) and must NOT label a row. Parse
// every language vid.lang/video_name names; unknown raw lang text
// is kept verbatim rather than dropped.
// Every language named in the text, in order — full names anywhere,
// abbreviations (Hin/Tel/Mal/Ben/Jap...) only inside []/() tags or in
// a hyphen/slash chain, so a title word like "Ben" cannot invent
// Bengali. A language next to sub/subs/esub is a subtitle language,
// not audio, and is skipped. No language named => [] (never guess);
// Dual/Multi-Audio is returned only when the text itself says so.
var mb_AUDIO_LANGS = { hindi: "Hindi", english: "English", tamil: "Tamil", telugu: "Telugu", malayalam: "Malayalam", kannada: "Kannada", bengali: "Bengali", punjabi: "Punjabi", marathi: "Marathi", urdu: "Urdu", gujarati: "Gujarati", odia: "Odia", oriya: "Odia", assamese: "Assamese", nepali: "Nepali", japanese: "Japanese", korean: "Korean", chinese: "Chinese", arabic: "Arabic", russian: "Russian", spanish: "Spanish", french: "French", german: "German", italian: "Italian", portuguese: "Portuguese", thai: "Thai", vietnamese: "Vietnamese", indonesian: "Indonesian", malay: "Malay", filipino: "Filipino", sinhala: "Sinhala", persian: "Persian", turkish: "Turkish", dutch: "Dutch", polish: "Polish", ukrainian: "Ukrainian", czech: "Czech", greek: "Greek", hebrew: "Hebrew", romanian: "Romanian", hungarian: "Hungarian", swedish: "Swedish", danish: "Danish", finnish: "Finnish", norwegian: "Norwegian" };
var mb_AUDIO_ABBR = { hin: "Hindi", eng: "English", tam: "Tamil", tel: "Telugu", mal: "Malayalam", kan: "Kannada", ben: "Bengali", pun: "Punjabi", mar: "Marathi", urd: "Urdu", guj: "Gujarati", ori: "Odia", asm: "Assamese", nep: "Nepali", jap: "Japanese", jpn: "Japanese", kor: "Korean", chi: "Chinese", spa: "Spanish", fre: "French", fra: "French", ger: "German", deu: "German", ita: "Italian", por: "Portuguese", ara: "Arabic", rus: "Russian", tha: "Thai", vie: "Vietnamese", ind: "Indonesian" };
function mbAudioFromText(text) {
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
  function isLangTok(t) { return !!(mb_AUDIO_LANGS[t] || mb_AUDIO_ABBR[t]); }
  for (var i = 0; i < toks.length; i++) {
    var t = toks[i].t;
    var prev = i > 0 ? toks[i - 1].t : "";
    var next = i + 1 < toks.length ? toks[i + 1].t : "";
    if (/^(sub|subs|subtitle|subtitles|subtitled|subbed|esub)$/.test(next)) continue;
    if (/^(sub|subs|subtitle|subtitles)$/.test(prev)) continue;
    if (mb_AUDIO_LANGS[t]) { push(mb_AUDIO_LANGS[t]); continue; }
    if (mb_AUDIO_ABBR[t]) {
      var chain = false;
      if (i > 0 && isLangTok(prev) && /^\s*[-+&\/]\s*$/.test(s.slice(toks[i - 1].end, toks[i].at))) chain = true;
      if (i + 1 < toks.length && isLangTok(next) && /^\s*[-+&\/]\s*$/.test(s.slice(toks[i].end, toks[i + 1].at))) chain = true;
      if (btoks[t] || chain) push(mb_AUDIO_ABBR[t]);
    }
  }
  if (out.length) return out;
  if (/\bdual[ ._-]?audio\b/i.test(s) || /\(dual\)/i.test(s)) return ["Dual Audio"];
  if (/\bmulti[ ._-]?(audio|dub)\b/i.test(s) || /\(multi\)/i.test(s)) return ["Multi Audio"];
  if (/\boriginal[ ._-]?audio\b/i.test(s)) return ["Original"];
  return [];
}
function mbAudioFromValue(v) {
  if (!v) return [];
  if (Array.isArray(v)) {
    var out = [], seen = {};
    v.forEach(function (item) {
      mbAudioFromValue(item).forEach(function (name) {
        if (!seen[name]) { seen[name] = 1; out.push(name); }
      });
    });
    return out;
  }
  if (typeof v === "object") return mbAudioFromValue(v.language || v.lang || v.name || v.label || v.code || "");
  var raw = String(v).trim();
  var code = raw.toLowerCase().replace(/[^a-z]/g, "");
  var codes = { hi: "Hindi", hin: "Hindi", en: "English", eng: "English", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German" };
  if (codes[code]) return [codes[code]];
  return mbAudioFromText(raw);
}
function mbAudioFromPageTitle(title) {
  var s = String(title || "").replace(/&amp;/g, "&");
  var tail = /(?:watch|available)(?:\s+now)?\s+in\s+(.+)$/i.exec(s);
  if (tail) { var a = mbAudioFromText(tail[1]); if (a.length) return a; }
  var bracket = "", bm, bre = /[\[\(]([^\]\)]*)[\]\)]/g;
  while ((bm = bre.exec(s)) !== null) bracket += " " + bm[1];
  if (bracket) { var b = mbAudioFromText(bracket); if (b.length) return b; }
  var dub = /([a-z]+(?:\s*[-+&]\s*[a-z]+)*)\s+(?:dubbed|dub|audio)\b/i.exec(s);
  if (dub) return mbAudioFromText(dub[1]);
  return [];
}

function mbAudioLangs(vid) {
  if (!vid) return null;
  var out = [], seen = {};
  function add(list) {
    (list || []).forEach(function (name) {
      if (name && !seen[name]) { seen[name] = 1; out.push(name); }
    });
  }
  add(mbAudioFromValue(vid.lang));
  add(mbAudioFromText(vid.video_name || ""));
  if (!out.length) add(mbAudioFromText(vid.server || ""));
  if (out.length) return out;
  var raw = typeof vid.lang === "string" ? vid.lang.trim() : "";
  if (raw && raw.toLowerCase() !== "unknown") return [raw];
  return null;
}
function mbQuality(server) {
  var s = String(server || "");
  if (/2160|4k/i.test(s)) return "2160p";
  if (/1440/i.test(s)) return "1440p";
  if (/1080/i.test(s)) return "1080p";
  if (/720/i.test(s)) return "720p";
  if (/480/i.test(s)) return "480p";
  if (/360/i.test(s)) return "360p";
  return "Unknown";
}

// __EXACT_TITLE_GATE__ v3 (2026-11-25): the old pickBest used a Dice
// score with a 0.4 threshold — 40% word overlap accepted, so a
// wrong-but-similar title could win (e.g. "The Matrix Reloaded" for
// "The Matrix"), and the pick call passed no year, so the year penalty
// never applied. The gate is now exact: a post is accepted ONLY when
// its normalized title EQUALS the TMDB title (or a TMDB alternative
// title). No substring, no prefix, no score threshold, no best-of-fuzzy
// fallback — a title the site does not carry returns [] (honest 0).
// Normalization: lowercase, & -> and, non-alphanumerics -> space,
// collapse spaces, strip a leading the/a/an. A post that carries a year
// must match the TMDB year within 1 for movies, within 2 for series
// (multi-year runs); a post with no year is not year-checked.
function normTitle(s) {
  var t = String(s || "").toLowerCase();
  t = t.replace(/&amp;/g, "and").replace(/&/g, "and");
  t = t.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/^(the|a|an)\s+/, "");
  return t;
}
function titlesEqual(a, b) {
  var na = normTitle(a), nb = normTitle(b);
  return !!na && !!nb && na === nb;
}
function rowYear(row) {
  var y = row.year || row.releaseYear || row.release_year || null;
  if (y) { var m = /(\d{4})/.exec(String(y)); if (m) return parseInt(m[1], 10); }
  var d = row.releaseDate || row.release_date || row.firstAirDate || "";
  if (d) { var m2 = /(\d{4})/.exec(String(d)); if (m2) return parseInt(m2[1], 10); }
  return null;
}
// Gate-safe alias recall: TMDB /alternative_titles, Latin-script only,
// shortest first, cap 4, each tried through the SAME exact gate.
function tmdbAltTitles(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout(
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "/alternative_titles?api_key=" + TMDB_API_KEY,
    {}, 10000
  ).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return [];
      var list = j.titles || j.results || [];
      var out = [], seen = {};
      for (var i = 0; i < list.length; i++) {
        var t = String((list[i] && (list[i].title || list[i].name)) || "").trim();
        if (!t || seen[t]) continue;
        // Latin-script only: reject CJK / Cyrillic / Arabic / Hebrew ranges.
        if (/[\u0400-\u04FF\u4E00-\u9FFF\u0600-\u06FF\u0590-\u05FF\u0E00-\u0E7F\u3040-\u30FF]/.test(t)) continue;
        if (!/[a-zA-Z]/.test(t)) continue;
        seen[t] = true; out.push(t);
      }
      out.sort(function (a, b) { return a.length - b.length; });
      return out.slice(0, 4);
    })
    .catch(function () { return []; });
}

function tmdbAltTitles(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetch("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "/alternative_titles?api_key=" + TMDB_API_KEY,
    { headers: { "Accept": "application/json", "Accept-Language": "en-US,en;q=0.5", "User-Agent": MB_UA } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return [];
      var list = j.titles || j.results || [], out = [], seen = {};
      for (var i = 0; i < list.length; i++) {
        var t = String((list[i] && (list[i].title || list[i].name)) || "").trim();
        if (!t || seen[t]) continue;
        if (/[\u0400-\u04FF\u4E00-\u9FFF\u0600-\u06FF\u0590-\u05FF\u0E00-\u0E7F\u3040-\u30FF]/.test(t)) continue;
        if (!/[a-zA-Z]/.test(t)) continue;
        seen[t] = true; out.push(t);
      }
      out.sort(function (a, b) { return a.length - b.length; });
      return out.slice(0, 4);
    }).catch(function () { return []; });
}
function tmdbMeta(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetch("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY,
    { headers: { "Accept": "application/json", "Accept-Language": "en-US,en;q=0.5", "User-Agent": MB_UA } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j || !(j.title || j.name)) return null;
      var d = j.release_date || j.first_air_date || "";
      var meta = { title: j.title || j.name, year: d ? parseInt(d.slice(0, 4), 10) : null };
      meta.aliasesP = tmdbAltTitles(tmdbId, mediaType);
      return meta;
    }).catch(function () { return null; });
}
function mbSearch(name) {
  return getJson(MB_BASE + "/api/search/" + encodeURIComponent(name) + "/" + MB_TOKEN, MB_SEARCH_HEADERS)
    .then(function (j) { return (j && j.search) || []; })
    .catch(function () { return []; });
}
function mbFindExact(name, meta, mediaType) {
  return mbSearch(name).then(function (items) {
    var tol = mediaType === "tv" ? 2 : 1;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var type = String(it.type || "").toLowerCase();
      var isSeries = type.indexOf("serie") !== -1 || type === "tv";
      if (mediaType === "tv" && !isSeries) continue;
      if (mediaType !== "tv" && isSeries) continue;
      if (!titlesEqual(it.name || it.title, name)) continue;
      if (meta.year) {
        var ry = rowYear({ release_date: it.release_date || it.first_air_date, year: it.year });
        if (ry && Math.abs(ry - meta.year) > tol) continue;
      }
      return it;
    }
    return null;
  });
}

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
function mbQualityRank(q) {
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
function mbStickTier(r) {
  var q = mbQualityRank(r && r.quality);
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
function mbStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function mbSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = mbStickTier(a.r) - mbStickTier(b.r);
    if (d !== 0) return d;
    d = mbStickSize(a.r) - mbStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (mbStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function mbPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = mbQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}


function getStreams(tmdbId, mediaType, season, episode) {
  var isTv = mediaType === "tv";
  return tmdbMeta(tmdbId, mediaType).then(function (meta) {
    if (!meta) return [];
    return mbFindExact(meta.title, meta, mediaType).then(function (match) {
      if (match) return match;
      return meta.aliasesP.then(function (aliases) {
        var chain = Promise.resolve(null);
        aliases.forEach(function (alias) {
          chain = chain.then(function (found) {
            return found || mbFindExact(alias, meta, mediaType);
          });
        });
        return chain;
      });
    }).then(function (match) {
      if (!match) return [];
      var path = isTv ? "series/show" : "media/detail";
      return getJson(MB_BASE + "/api/" + path + "/" + match.id + "/" + MB_TOKEN, MB_HEADERS)
        .then(function (detail) {
          if (!detail) return [];
          if (detail.tmdb_id != null && String(detail.tmdb_id) !== String(tmdbId)) return [];
          var videos = [];
          if (isTv) {
            var seasons = detail.seasons || [];
            for (var i = 0; i < seasons.length; i++) {
              if (Number(seasons[i].season_number) !== Number(season)) continue;
              var eps = seasons[i].episodes || [];
              for (var k = 0; k < eps.length; k++) {
                if (Number(eps[k].episode_number) === Number(episode)) videos = eps[k].videos || [];
              }
            }
          } else {
            videos = detail.videos || [];
          }
          var seen = {}, rows = [];
          videos.forEach(function (vid) {
            var raw = String((vid && vid.link) || "").trim();
            if (!raw) return;
            var url = /^https?:\/\//i.test(raw) ? raw : "https://" + raw.replace(/^\/+/, "");
            if (seen[url]) return;
            seen[url] = true;
            var quality = mbQuality(vid.server);
            var host = (url.split("/")[2] || "").replace(/^www\./, "");
            rows.push({
              name: "MovieBlast",
              title: "MovieBlast",
              size: formatStreamSize({
                title: meta.title, year: meta.year,
                season: isTv ? season : null, episode: isTv ? episode : null,
                quality: quality, runtime: isTv ? null : detail.runtime,
                audio: mbAudioLangs(vid), server: host, url: url
              }),
              url: mbSignedUrl(url),
              quality: quality,
              type: "direct",
              headers: {
                "Accept-Encoding": "identity",
                "Connection": "Keep-Alive",
                "Icy-MetaData": "1",
                "Referer": "MovieBlast",
                "User-Agent": "MovieBlast",
                "x-request-x": MB_APP
              }
            });
          });
          return mbPrefixQuality(mbSortByQuality(rows));
        });
    });
  }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.MovieBlastScraperModule = { getStreams: getStreams };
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
