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



// XPass scraper for Nuvio (xpass21.js v1.4.8) — RENAMED from DooFlix
// v1.4.8 (2026-12-22): TYPE=AUDIO labels from masters already captured for quality; no extra fetches (label-only).
// v1.4.7: HARD CAPS (healthcheck 2026-12-19: phone slow-risk 3rd run
// running, 40.9s; harness Matrix/BB hung past 90s). fetchWithTimeout
// is plain fetch (no timers in the guest), so the rolling pools only
// resolved when in-flight hit 0 — one hung throttled playlist hop
// held every row already in hand past the phone's 60s kill. Pools
// now abandon in-flight hops at a hard cap, checked on each
// completion: walk resolves at 40s with 3+ rows (52s with 1+),
// redirector resolution at 46s (rows keep original URLs, fail-open
// as before), quality probe at 50s (labels stay Unknown). Healthy
// walks finish long before any cap and are unchanged.
// v1.4.6: REAL QUALITY LABELS. Source labels are server names only
// (MOL 1, TIK 2, ...), so every row was "Unknown" and quality
// ranking + phone space-prefix sort were inert. Quality now comes
// from the HLS master playlist's RESOLUTION (max variant width:
// 1920->1080p, 1280/1336->720p, 720->480p; cropped heights ignored).
// MOL/LUL masters are captured during redirector resolution (body
// already fetched, no extra hop); remaining Unknown HLS rows (TIK)
// get a capped probe pass (pool 6, no starts past 40s, fail-open).
// MIX direct-mp4 rows stay "Unknown": no playlist, and probing the
// mp4 would download media bytes (sandbox 429s it anyway).
// v1.4.4: FAST PATH (slow-provider audit 2026-12-17). Requests ordered
// primary/live-labels (MOL/LUL/MIX/TIK) first, dead labels
// (VIP/BIG/WIS/SAF/VXR/VRK/VID) last, nothing dropped; signed-data hop
// overlaps the walk and merges into the queue tail; subtitle addon
// pre-warmed in parallel, applied only if already resolved. Gate,
// formatter, servers and allowlist unchanged.
// v1.4.5: TUNED after tvsim showed v1.4.4 dropped too many rows
// (PHM 2 / Matrix 1 / BB 1 vs xpass17's 6/8/9): playlist hops take
// 5-15s and most requests yield no allowed row, so waves of 4 with
// 18s/14s start-deadlines cut the walk after ~2 waves. Now a rolling
// pool of 6 (next request starts as soon as a slot frees, no wave
// barrier) with tiered start-deadlines — 22s while empty, 30s while
// under 5 rows, 24s once 5+ rows are in hand (leaves budget for
// redirector resolution) — and early stop only at 8+ rows past 16s.
// Redirector resolution: rolling pool of 6, not started past 36s
// (original URL kept, fail-open as before).
// (dooflix11.js v1.1.0, same code) at the user's request: XPass is the
// service's original name. Standalone, sandbox-compatible (WebCrypto for
// SHA-256 + AES-256-GCM).
// v1.4.1: ADDON-ONLY subtitles. The addon block (already present in
// v1.4.0) is now WIRED IN: getStreams wraps its final return with
// osAttachSubtitles, one addon call per title. The direct-source code
// is REMOVED: xpFetchBestEffortLists / xpPickBestEffortSync calls (their
// definitions were already gone in v1.4.0, the dangling calls only ever
// threw into try/catch), the SubSync helper + subsync wrapper +
// hardcoded Sunsync map (SubSync getSubtitle flow), and the temporary
// diagnostic row marker. Rows carry no release filename, so
// _releaseTitle is title + quality for the per-row matcher. All XPass
// stream/host/retry logic unchanged.
// v1.4.0: SUBDL DIRECT .SRT (the .zip bug). User's theory was right:
// the subtitles they saw came from the OpenSubtitles addon, not XPass.
// SubDL's top-level `url` is a .ZIP archive; the Nuvio app downloads it,
// guesses ".srt" from the URL, decodes the binary zip as text and the
// subtitle never shows. So every SubDL attach was silently unusable.
// SubDL's `unpack_files[0].url` is a DIRECT .srt link for the file
// inside the zip — that is what we attach now. Items with no unpack
// file are skipped (a .zip URL is worse than no subtitle: it occupies
// the row's one subtitle slot with a file the app cannot play).
// Wyzie + mirror already serve direct files and are unchanged. The 4
// Sunsync titles still win first (synchronous hardcoded attach).
// NOTE: the same
// .zip bug is in the shared subtitle_attach helper (10 providers) —
// fix those next once XPass is device-confirmed. All XPass stream
// logic unchanged.
// v1.1.8: SUBTITLES (pilot). XPass rows carry no release name, so the
// release-matched helper attaches 0. New best-effort layer: the pre-synced
// SubSync subtitle (Sunsync index) wins when the title is in the index;
// else ONE best-effort pick per row from SubDL -> Wyzie -> mirror
// (resolution match, then popularity; Wyzie downloadCount/quality).
// SubDL download URLs are stripped of their api_key param (the file
// serves anonymously) so the attached URL never reveals a key.
// Best-effort is NOT a release-matched guarantee — the device test
// decides whether it is good enough. All XPass logic, gate, servers
// and the pattern allowlist unchanged.
// v1.1.7: worker hosts ROTATE, so the allowlist + redirector now match by
// pattern (cflul.ne<digits>, cfmix.<id>) instead of an enumerated list
// that broke at every rotation (ne3 -> ne4 -> ne9 -> ne6). VIP DROPPED:
// host-wide dead, its segment host mov3.4pa.top Cloudflare-403s every
// segment for every title. TIK kept (per-title: Malcolm's TikTok CDN
// objects are gone, Matrix plays fine). LUL ne6 verified live end to end
// for Malcolm S1E1 (tnmr master + segments 200).
// v1.1.0: MORE SERVERS. The embed's signed data endpoint lists ~26
// servers per title, but v1.0.0 only returned VIP 1: it capped playlist
// fetches at 8 (so MIX/LUL/BIG were never fetched) and its host allowlist
// kept only vip/mol. Probe-verified live on The Matrix and ADDED here:
// tik.1x2.space (TIK/FIL, direct HLS, 206 with xpass Referer),
// cflul.ne3.workers.dev (LUL, 302s to a live tnmr.org HLS master, 8h
// token — resolved server-side like MOL), cfmix.bx7.workers.dev (MIX,
// direct mp4, 200). NOT added (probe-verified dead/unproven):
// suprox.xpass.top (WIS 1, 404), cfbw.p2l.workers.dev (BIG, 404),
// se8x.clarvista.shop (VID 1, host unreachable). SAF/VXR/VRK return
// /video/error at the source (already filtered). Request cap raised 8→22
// so every listed server is fetched, not just the first 8.
// v1.1.1: LUL host moved cflul.ne3.workers.dev → ne4.workers.dev
// (the worker subdomain rotates); allowlist BOTH ne3 and ne4 so LUL
// streams are not dropped when the live subdomain changes.
// Source: XPass provider — fetches XPass embed, decrypts the signed data
// endpoint (key = SHA-256("spv3-data-response|BUILD|pathname|token")),
// then resolves playlist JSON. NOTE: the source addon's server-side relay
// for region-locked hosts is not available on-device; direct URLs are returned.


// Pure-JS crypto block for Nuvio providers (TV-compat).
// The NuvioTVSmart (webOS) QuickJS guest has NO WebCrypto and no
// TextEncoder/TextDecoder. Everything here is dependency-free ES5-ish JS.
// Contents: UTF-8 codec shims (install only if missing), AES (128/192/256)
// block encrypt+decrypt with key expansion, CBC decrypt (PKCS#7), SHA-256,
// AES-GCM decrypt (12-byte IV, 128-bit tag, no AAD).

// ---------- UTF-8 shims ----------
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

// ---------- AES core (tables generated at load) ----------
function _gfMul(a, b) {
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
var _SBOX = [], _INV_SBOX = [], _M9 = [], _M11 = [], _M13 = [], _M14 = [];
(function _buildAesTables() {
  var inv = new Array(256).fill(0), a, b, i;
  for (a = 1; a < 256; a++) for (b = 1; b < 256; b++) if (_gfMul(a, b) === 1) { inv[a] = b; break; }
  function rotl(x, n) { return ((x << n) | (x >> (8 - n))) & 0xff; }
  for (i = 0; i < 256; i++) {
    var s = inv[i] ^ rotl(inv[i], 1) ^ rotl(inv[i], 2) ^ rotl(inv[i], 3) ^ rotl(inv[i], 4) ^ 0x63;
    _SBOX[i] = s; _INV_SBOX[s] = i;
    _M9[i] = _gfMul(i, 9); _M11[i] = _gfMul(i, 11); _M13[i] = _gfMul(i, 13); _M14[i] = _gfMul(i, 14);
  }
})();
function _expandKey(keyBytes) {
  var Nk = keyBytes.length / 4, Nr = Nk + 6, w = [], i;
  for (i = 0; i < keyBytes.length; i++) w[i] = keyBytes[i];
  var rcon = 1;
  for (var j = Nk; j < 4 * (Nr + 1); j++) {
    var temp = [w[4 * (j - 1)], w[4 * (j - 1) + 1], w[4 * (j - 1) + 2], w[4 * (j - 1) + 3]];
    if (j % Nk === 0) {
      temp = [_SBOX[temp[1]] ^ rcon, _SBOX[temp[2]], _SBOX[temp[3]], _SBOX[temp[0]]];
      rcon = _gfMul(rcon, 2);
    } else if (Nk > 6 && j % Nk === 4) {
      temp = [_SBOX[temp[0]], _SBOX[temp[1]], _SBOX[temp[2]], _SBOX[temp[3]]];
    }
    for (var t = 0; t < 4; t++) w[4 * j + t] = w[4 * (j - Nk) + t] ^ temp[t];
  }
  return { w: w, Nr: Nr };
}
function _encBlock(rk, input, offset) {
  var w = rk.w, Nr = rk.Nr, s = new Array(16), i, r, c;
  for (i = 0; i < 16; i++) s[i] = input[offset + i] ^ w[i];
  for (r = 1; r < Nr; r++) {
    var t = new Array(16);
    for (c = 0; c < 4; c++) for (var row = 0; row < 4; row++) t[c * 4 + row] = _SBOX[s[((c + row) % 4) * 4 + row]];
    for (c = 0; c < 4; c++) {
      var a0 = t[c * 4], a1 = t[c * 4 + 1], a2 = t[c * 4 + 2], a3 = t[c * 4 + 3];
      s[c * 4] = _gfMul(a0, 2) ^ _gfMul(a1, 3) ^ a2 ^ a3 ^ w[16 * r + c * 4];
      s[c * 4 + 1] = a0 ^ _gfMul(a1, 2) ^ _gfMul(a2, 3) ^ a3 ^ w[16 * r + c * 4 + 1];
      s[c * 4 + 2] = a0 ^ a1 ^ _gfMul(a2, 2) ^ _gfMul(a3, 3) ^ w[16 * r + c * 4 + 2];
      s[c * 4 + 3] = _gfMul(a0, 3) ^ a1 ^ a2 ^ _gfMul(a3, 2) ^ w[16 * r + c * 4 + 3];
    }
  }
  var out = new Array(16);
  for (c = 0; c < 4; c++) for (var row2 = 0; row2 < 4; row2++) out[c * 4 + row2] = _SBOX[s[((c + row2) % 4) * 4 + row2]] ^ w[16 * Nr + c * 4 + row2];
  return out;
}
function _decBlock(rk, input, offset) {
  var w = rk.w, Nr = rk.Nr, s = new Array(16), i, r, c;
  for (i = 0; i < 16; i++) s[i] = input[offset + i] ^ w[16 * Nr + i];
  for (r = Nr - 1; r >= 1; r--) {
    var t = new Array(16);
    for (c = 0; c < 4; c++) for (var row = 0; row < 4; row++) t[c * 4 + row] = _INV_SBOX[s[((c - row + 4) % 4) * 4 + row]];
    for (i = 0; i < 16; i++) s[i] = t[i] ^ w[16 * r + i];
    for (c = 0; c < 4; c++) {
      var a0 = s[c * 4], a1 = s[c * 4 + 1], a2 = s[c * 4 + 2], a3 = s[c * 4 + 3];
      s[c * 4] = _M14[a0] ^ _M11[a1] ^ _M13[a2] ^ _M9[a3];
      s[c * 4 + 1] = _M9[a0] ^ _M14[a1] ^ _M11[a2] ^ _M13[a3];
      s[c * 4 + 2] = _M13[a0] ^ _M9[a1] ^ _M14[a2] ^ _M11[a3];
      s[c * 4 + 3] = _M11[a0] ^ _M13[a1] ^ _M9[a2] ^ _M14[a3];
    }
  }
  var out = new Array(16);
  for (c = 0; c < 4; c++) for (var row2 = 0; row2 < 4; row2++) out[c * 4 + row2] = _INV_SBOX[s[((c - row2 + 4) % 4) * 4 + row2]] ^ w[c * 4 + row2];
  return out;
}
function _toArr(u8) { var a = []; for (var i = 0; i < u8.length; i++) a.push(u8[i]); return a; }
function _toU8(arr) { return new Uint8Array(arr); }
// AES-CBC decrypt (PKCS#7 unpad). keyBytes/ivBytes/cipherBytes: Uint8Array. Returns Uint8Array.
function aesCbcDecryptBytes(keyBytes, ivBytes, cipherBytes) {
  var rk = _expandKey(_toArr(keyBytes));
  var out = [], prev = _toArr(ivBytes), i, k;
  for (var off = 0; off + 16 <= cipherBytes.length; off += 16) {
    var block = _decBlock(rk, cipherBytes, off);
    for (k = 0; k < 16; k++) out.push(block[k] ^ prev[k]);
    prev = _toArr(cipherBytes.subarray ? cipherBytes.subarray(off, off + 16) : cipherBytes.slice(off, off + 16));
  }
  if (out.length) {
    var pad = out[out.length - 1];
    if (pad >= 1 && pad <= 16) out = out.slice(0, out.length - pad);
  }
  return _toU8(out);
}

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

// ---------- AES-GCM decrypt (12-byte IV, tag appended or separate, no AAD) ----------
// encrypted: Uint8Array = ciphertext || tag(16). Returns Uint8Array plaintext. Throws on bad tag.
function _ghashMul(x, y) {
  var z = new Array(16).fill(0), v = Array.prototype.slice.call(y), i, j;
  for (i = 0; i < 16; i++) {
    for (j = 7; j >= 0; j--) {
      if ((x[i] >> j) & 1) { for (var k = 0; k < 16; k++) z[k] ^= v[k]; }
      var lsb = v[15] & 1;
      for (var m = 15; m > 0; m--) v[m] = ((v[m] >>> 1) | ((v[m - 1] & 1) << 7)) & 0xff;
      v[0] = (v[0] >>> 1) & 0xff;
      if (lsb) v[0] ^= 0xe1;
    }
  }
  return z;
}
function _ghash(H, data) {
  var y = new Array(16).fill(0);
  for (var off = 0; off < data.length; off += 16) {
    for (var i = 0; i < 16; i++) y[i] ^= (data[off + i] || 0);
    y = _ghashMul(y, H);
  }
  return y;
}
function aesGcmDecryptBytes(keyBytes, ivBytes, ctAndTag) {
  if (ctAndTag.length < 16) throw new Error("gcm: too short");
  var ct = ctAndTag.subarray(0, ctAndTag.length - 16);
  var tag = ctAndTag.subarray(ctAndTag.length - 16);
  var rk = _expandKey(_toArr(keyBytes));
  var H = _encBlock(rk, new Array(16).fill(0), 0);
  var J0 = _toArr(ivBytes).concat([0, 0, 0, 1]);
  // GHASH over ciphertext + length block (AAD empty)
  var ghInput = _toArr(ct);
  while (ghInput.length % 16 !== 0) ghInput.push(0);
  var bitLen = ct.length * 8;
  var lenBlock = new Array(16).fill(0);
  lenBlock[11] = (bitLen >>> 24) & 255; lenBlock[12] = (bitLen >>> 16) & 255;
  lenBlock[13] = (bitLen >>> 8) & 255; lenBlock[14] = 0; lenBlock[15] = bitLen & 255;
  // length block: high 64 bits = AAD bits (0), low 64 bits = C bits
  lenBlock = new Array(16).fill(0);
  lenBlock[8] = 0; lenBlock[9] = 0; lenBlock[10] = 0; lenBlock[11] = 0;
  lenBlock[12] = (bitLen >>> 24) & 255; lenBlock[13] = (bitLen >>> 16) & 255;
  lenBlock[14] = (bitLen >>> 8) & 255; lenBlock[15] = bitLen & 255;
  var S = _ghash(H, ghInput.concat(lenBlock));
  var EJ0 = _encBlock(rk, J0, 0);
  for (var i = 0; i < 16; i++) {
    if ((S[i] ^ EJ0[i]) !== tag[i]) throw new Error("gcm: invalid tag");
  }
  // CTR decryption starting at inc32(J0)
  var counter = J0.slice();
  var out = new Uint8Array(ct.length);
  for (var off = 0; off < ct.length; off += 16) {
    // inc32
    var n = ((counter[12] << 24) | (counter[13] << 16) | (counter[14] << 8) | counter[15]) >>> 0;
    n = (n + 1) >>> 0;
    counter[12] = (n >>> 24) & 255; counter[13] = (n >>> 16) & 255; counter[14] = (n >>> 8) & 255; counter[15] = n & 255;
    var ks = _encBlock(rk, counter, 0);
    for (var j = 0; j < 16 && off + j < ct.length; j++) out[off + j] = ct[off + j] ^ ks[j];
  }
  return out;
}

var XPASS_BASE = "https://play.xpass.top";
var XPASS_DATA_BUILD = "spv3-build-1787821613-50e5fc97c9dce367";
var STREAM_REFERER = "https://streamsrcs.2embed.cc/";
var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";

var EMBED_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "*/*",
  Referer: STREAM_REFERER,
};
// Playback: the 1x2.space/4pa.top CDN chain (master, variants AND
// segments) 403s unless the player sends the xpass origin as Referer
// (probe-verified: bare 403, with Referer 200). Streams previously
// carried no headers, so both servers failed at playback everywhere.
var PLAYBACK_HEADERS = { Referer: "https://play.xpass.top/", "User-Agent": EMBED_HEADERS["User-Agent"] };
var PLAYBACK_HINTS = { notWebReady: true, proxyHeaders: { request: PLAYBACK_HEADERS } };

var ALLOWED_SOURCE_HOSTNAMES = {
  "mol.1x2.space": true, "tik.1x2.space": true,
};
// Worker hosts ROTATE (LUL ne3 -> ne4 -> ne9 -> ne6, MIX bx7 -> p6l):
// an enumerated list breaks at every rotation and drops live servers.
// Match by pattern instead. VIP DROPPED 2026-11-20: host-wide dead —
// its segment host mov3.4pa.top Cloudflare-403s every segment for every
// title (Malcolm S1E1 + The Matrix, device-confirmed buffering). TIK is
// KEPT: per-title only (Malcolm's TikTok CDN objects are gone, Matrix
// plays fine — dropping it would kill working titles). BIG (cfbw),
// WIS (suprox) and FIL (cfd) are NOT added: probed dead (404/504).
// LUL is the live server for Malcolm S1E1 (tnmr master + segments 200).
function isWorkerHost(host) {
  return /^cflul\.ne\d+\.workers\.dev$/.test(host || "") || /^cfmix\.[a-z0-9]+\.workers\.dev$/.test(host || "");
}
// mol.1x2.space and cflul.ne3.workers.dev file URLs are REDIRECTORS:
// a live one 302s to the real signed HLS master (MOL → rotating
// prx-*.vmpx.online, 12h expiry; LUL → tnmr.org, 8h expiry, probe-verified
// still 200 after 60s). Master/variant/segments probe-verified 200 with
// the standard playback headers. The app player cannot follow that
// cross-host jump for an HLS master, so these streams failed at playback
// while VIP (direct 200) played. A dead mol entry 302s to the bare
// /playlist/ root instead (probe-verified stable); a dead LUL entry 404s.
// So: resolve each redirect here, emit the final master URL, and drop
// entries proven dead rather than handing the player a guaranteed failure.
// Resolution errors keep the original URL (unproven either way; the
// device may still succeed).
function isDeadPlaylistRoot(u) {
  try {
    var p = new URL(u);
    return p.hostname === "mol.1x2.space" && (p.pathname === "/playlist/" || p.pathname === "/playlist");
  } catch (e) { return false; }
}

// v1.4.6: quality from an HLS master playlist body. Max variant
// RESOLUTION width decides (heights are letterbox-cropped: 1920x800
// is 1080p-class, 1280x532 is 720p-class, 720x400 is 480p-class).

// Audio labels (v1.4.8, 2026-12-22): parse every
// #EXT-X-MEDIA:TYPE=AUDIO rendition from a master body already
// captured for quality (redirector landing / Unknown-quality
// probe). NO extra fetches and no new probe targets — slow-risk
// budget unchanged. Muxed masters yield [] — never invent.
var XP_AUDIO_LANGS = { en: "English", eng: "English", hi: "Hindi", hin: "Hindi", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", it: "Italian", ita: "Italian", pt: "Portuguese", por: "Portuguese", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function xpAudioFromMaster(text) {
  var out = [], seen = {};
  var lines = String(text || "").split("\n");
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-MEDIA:") !== 0) continue;
    if (!/TYPE=AUDIO(,|$)/.test(line)) continue;
    var nameM = /NAME="([^"]+)"/i.exec(line);
    var langM = /LANGUAGE="([^"]+)"/i.exec(line);
    var name = nameM ? nameM[1].trim() : "";
    var code = langM ? (langM[1].toLowerCase().split(/[^a-z]+/)[0] || "") : "";
    var label = "";
    if (name && !/^(audio|default|track\s*\d*|und|unknown)$/i.test(name)) label = name;
    else if (XP_AUDIO_LANGS[code]) label = XP_AUDIO_LANGS[code];
    else if (name) label = name;
    if (!label) continue;
    var chM = /CHANNELS="(\d+)"/i.exec(line);
    if (chM && chM[1] === "6" && label.indexOf("5.1") === -1) label += " 5.1";
    else if (chM && chM[1] === "8" && label.indexOf("7.1") === -1) label += " 7.1";
    var key = label.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(label);
  }
  return out;
}

function xpQualityFromMaster(text) {
  if (!text) return null;
  var best = 0;
  var re = /RESOLUTION=(\d+)x(\d+)/g;
  var m;
  while ((m = re.exec(text)) !== null) {
    var w = parseInt(m[1], 10);
    if (w > best) best = w;
  }
  if (!best) return null;
  if (best >= 3200) return "2160p";
  if (best >= 1600) return "1080p";
  if (best >= 1100) return "720p";
  if (best >= 700) return "480p";
  if (best >= 500) return "360p";
  return null;
}
// Read a response body only when it plausibly is a playlist; the
// guest fetch bridge has already read the body, so this is free
// there, and the content-type guard keeps Node/harness from ever
// streaming media bytes. Fail-open null.
function xpCaptureMaster(r) {
  try {
    if (!r || typeof r.text !== "function") return Promise.resolve(null);
    var ct = "";
    try { ct = (r.headers && typeof r.headers.get === "function") ? String(r.headers.get("content-type") || "") : ""; } catch (e) {}
    if (ct && !/mpegurl|text|octet-stream/i.test(ct)) return Promise.resolve(null);
    return r.text().then(function (t) {
      if (!t || t.length > 200000 || t.indexOf("#EXTM3U") === -1) return null;
      return { quality: xpQualityFromMaster(t), audio: xpAudioFromMaster(t) };
    }).catch(function () { return null; });
  } catch (e) { return Promise.resolve(null); }
}

function resolveRedirector(url) {
  var current = url;
  var hops = 0;
  var step = function () {
    return fetch(current, { headers: PLAYBACK_HEADERS, redirect: "manual" }).then(function (r) {
      if (!r) return { url: url };
      var status = r.status || 0;
      if (r.url && r.url !== current) {
        // the fetch bridge followed the redirect itself: judge the landing
        if (isDeadPlaylistRoot(r.url)) return { url: null };
        if (status >= 400) return { url: url };
        return xpCaptureMaster(r).then(function (cap) { return { url: r.url, quality: cap && cap.quality, audio: cap && cap.audio }; });
      }
      if (status >= 300 && status < 400 && r.headers && typeof r.headers.get === "function") {
        var loc = r.headers.get("location");
        if (loc) {
          var next;
          try { next = new URL(loc, current).href; } catch (e) { return { url: url }; }
          if (isDeadPlaylistRoot(next)) return { url: null };
          if (hops < 4) { hops++; current = next; return step(); }
          return { url: next };
        }
      }
      if (status >= 200 && status < 300) {
        return xpCaptureMaster(r).then(function (cap) { return { url: current, quality: cap && cap.quality, audio: cap && cap.audio }; });
      }
      if (status >= 400) return { url: null }; // proven dead (e.g. LUL 404)
      return { url: url };
    }).catch(function () { return { url: url }; });
  };
  return step();
}

var REDIRECTOR_HOSTNAMES = { "mol.1x2.space": true };
// LUL is a redirector (302 -> tnmr.org HLS master, 8h token) at ANY
// cflul.ne<digits> host; mol too. Other worker hosts (MIX) are direct.
function isRedirectorHost(host) {
  return host === "mol.1x2.space" || /^cflul\.ne\d+\.workers\.dev$/.test(host || "");
}

function resolveRedirectorStreams(streams, t0) {
  // v1.4.5: rolling pool of 6 (was one unbounded burst in xpass17,
  // waves of 4 in v1.4.4), mol before cflul, and no row STARTS
  // resolving past 36s elapsed — it keeps its original URL instead
  // (same fail-open as a resolution error). The 36s deadline sits
  // after the playlist walk's 24s/30s start-deadlines so rows found
  // by the tuned walk still get resolved when the walk ends in time;
  // a walk that runs past 36s returns its rows unresolved rather
  // than risking the phone's 60s kill. Output order is the original
  // input order.
  var entries = streams.map(function (s, i) {
    var host = "";
    try { host = new URL(s.url).hostname; } catch (e) {}
    return { s: s, i: i, host: host, redirector: isRedirectorHost(host), dead: false };
  });
  var queue = entries.filter(function (e) { return e.redirector; }).sort(function (a, b) {
    var ra = a.host === "mol.1x2.space" ? 0 : 1;
    var rb = b.host === "mol.1x2.space" ? 0 : 1;
    return ra !== rb ? ra - rb : a.i - b.i;
  });
  var idx = 0;
  var inFlight = 0;
  var walk = function () {
    return new Promise(function (resolve) {
      var settled = false;
      var pump = function () {
        if (settled) return;
        // v1.4.7 hard cap: a hung redirector hop must not hold the
        // rows; unresolved rows keep their original URLs.
        if (t0 && Date.now() - t0 > 46000) { settled = true; resolve(); return; }
        while (inFlight < 6 && idx < queue.length &&
               !(t0 && Date.now() - t0 > 36000)) { // past deadline: keep original URLs
          var entry = queue[idx++];
          inFlight++;
          (function (e) {
            resolveRedirector(e.s.url).then(function (res) {
              if (!res || !res.url) { e.dead = true; return; } // proven dead at the source
              e.s.url = res.url;
              if (res.quality && (!e.s.quality || e.s.quality === "Unknown")) e.s.quality = res.quality;
              if (res.audio && res.audio.length) e.s._audio = res.audio;
            }, function () {}).then(function () { inFlight--; pump(); });
          })(entry);
        }
        if (inFlight === 0) resolve();
      };
      pump();
    });
  };
  return walk().then(function () {
    return entries.filter(function (e) { return !e.dead; }).map(function (e) { return e.s; });
  });
}

// v1.4.6 quality probe for rows still "Unknown" after redirector
// resolution (TIK direct masters, unresolved redirectors). Rolling
// pool of 6, no probe STARTS past 40s elapsed, every failure is
// fail-open (row kept, label stays Unknown). MIX mp4 rows are not
// probed: no playlist to read and probing downloads media bytes.
function xpProbeQualities(rows, t0) {
  var targets = (rows || []).filter(function (r) {
    if (!r || (r.quality && r.quality !== "Unknown")) return false;
    var host = "";
    try { host = new URL(r.url).hostname; } catch (e) { return false; }
    return /\.m3u8(\?|$)/i.test(r.url) || host === "tik.1x2.space" || isRedirectorHost(host);
  });
  if (!targets.length) return Promise.resolve(rows);
  var idx = 0;
  var inFlight = 0;
  return new Promise(function (resolve) {
    var settled = false;
    var pump = function () {
      if (settled) return;
      // v1.4.7 hard cap: quality labels are optional; a hung probe
      // must not hold the rows (labels stay Unknown, fail-open).
      if (t0 && Date.now() - t0 > 50000) { settled = true; resolve(rows); return; }
      while (inFlight < 6 && idx < targets.length &&
             !(t0 && Date.now() - t0 > 40000)) {
        var row = targets[idx++];
        inFlight++;
        (function (r) {
          fetch(r.url, { headers: PLAYBACK_HEADERS }).then(function (res) {
            if (!res || res.status >= 400) return null;
            return xpCaptureMaster(res);
          }).then(function (cap) {
            if (cap && cap.quality && (!r.quality || r.quality === "Unknown")) r.quality = cap.quality;
            if (cap && cap.audio && cap.audio.length) r._audio = cap.audio;
          }, function () {}).then(function () { inFlight--; pump(); });
        })(row);
      }
      if (inFlight === 0) resolve(rows);
    };
    pump();
  });
}

function fetchWithTimeout(url, options, timeoutMs) {
  // Timer-free (webOS TV QuickJS has no setTimeout): plain fetch;
  // the platform service bounds each request.
  return fetch(url, options || {});
}

function base64UrlToBytes(value) {
  var normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  while (normalized.length % 4) normalized += "=";
  var bin = atob(normalized);
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
  return bytes;
}

function sha256Bytes(str) {
  return Promise.resolve(sha256BytesPure(new TextEncoder().encode(str)));
}

function aesGcmDecrypt(encrypted, keyBytes) {
  if (encrypted.length <= 12 + 16) throw new Error("XPass: response too short");
  var iv = encrypted.subarray(0, 12);
  var ctAndTag = encrypted.subarray(12);
  var pt = aesGcmDecryptBytes(keyBytes, iv, ctAndTag);
  return Promise.resolve(new TextDecoder().decode(pt));
}

function tmdbToImdb(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "/external_ids?api_key=" + TMDB_API_KEY, {}, 10000)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { return j && j.imdb_id ? j.imdb_id : null; })
    .catch(function () { return null; });
}

function getSetCookieHeader(response) {
  try {
    var getSet = response.headers.getSetCookie;
    if (typeof getSet !== "function") return undefined;
    var cookies = getSet.call(response.headers) || [];
    if (!cookies.length) return undefined;
    return cookies.map(function (c) { return c.split(";")[0]; })
      .filter(function (c) { return c.length > 0; }).join("; ");
  } catch (e) { return undefined; }
}

function extractPrimaryPath(html) {
  var m = /"playlist"\s*:\s*"(\/[^"]+)"/.exec(html);
  return m ? m[1] : null;
}

function extractDataUrl(html) {
  var m = /\bdataUrl\s*=\s*["']([^"']+)["']/.exec(html);
  return m ? m[1] : null;
}

function extractBackups(html) {
  var start = html.indexOf("var backups=");
  if (start < 0) return [];
  var arrayStart = html.indexOf("[", start);
  if (arrayStart < 0) return [];
  var depth = 0, arrayEnd = -1;
  for (var i = arrayStart; i < html.length; i++) {
    if (html[i] === "[") depth++;
    if (html[i] === "]") { depth--; if (depth === 0) { arrayEnd = i; break; } }
  }
  if (arrayEnd < 0) return [];
  try {
    var entries = JSON.parse(html.slice(arrayStart, arrayEnd + 1));
    return entries.filter(function (e) {
      return e && e.dl !== true && typeof e.name === "string" && typeof e.url === "string" && e.url.length > 0;
    }).map(function (e) { return { name: e.name, url: e.url }; });
  } catch (e) { return []; }
}

function decryptDataResponse(raw, dataUrl) {
  var trimmed = raw.trim();
  if (trimmed.charAt(0) === "{") {
    try {
      var errObj = JSON.parse(trimmed);
      if (typeof errObj.error === "string") throw new Error("XPass: " + errObj.error);
    } catch (e) {
      if (e.message.indexOf("XPass:") === 0) throw e;
    }
  }
  var endpoint;
  try { endpoint = new URL(dataUrl, XPASS_BASE); } catch (e) { throw new Error("XPass: bad dataUrl"); }
  var token = endpoint.searchParams.get("token");
  if (!token || token.split(".").length !== 2 || !/^[0-9a-f]{64}$/i.test(token.split(".")[1])) {
    throw new Error("XPass: invalid XPass data token");
  }
  var keyMaterial = "spv3-data-response|" + XPASS_DATA_BUILD + "|" + endpoint.pathname + "|" + token;
  var encrypted = base64UrlToBytes(trimmed);
  return sha256Bytes(keyMaterial).then(function (key) {
    return aesGcmDecrypt(encrypted, key);
  }).then(function (plaintext) {
    var entries = JSON.parse(plaintext);
    if (!Array.isArray(entries)) throw new Error("XPass: not a backup list");
    return entries.filter(function (e) {
      return e && typeof e === "object" && e.dl !== true &&
        typeof e.name === "string" && typeof e.url === "string" && e.url.length > 0;
    });
  });
}

function isAllowedSource(sourceFile) {
  try { var h = new URL(sourceFile).hostname; return !!ALLOWED_SOURCE_HOSTNAMES[h] || isWorkerHost(h); }
  catch (e) { return false; }
}

function fetchPlaylistStreams(playlistUrl, embedUrl, sourceLabel, season, episode, mediaTitle, mediaYear, mediaRuntime) {
  return fetchWithTimeout(playlistUrl, { headers: Object.assign({}, EMBED_HEADERS, { Referer: embedUrl }) }, 15000)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (json) {
      if (!json) return [];
      var now = Math.floor(Date.now() / 1000);
      var streams = [];
      (json.playlist || []).forEach(function (item) {
        (item.sources || []).forEach(function (source) {
          if (!source.file) return;
          if (/\/video\/error\b/i.test(source.file) || source.file.trim() === "/video/error") return;
          var exp = /[?&]e=(\d+)/.exec(source.file);
          if (exp && parseInt(exp[1], 10) < now) return;
          if (!isAllowedSource(source.file)) return;
          var label = source.label || sourceLabel || "HD";
          var streamQuality = /(\d{3,4})p/i.exec(label) ? /(\d{3,4})p/i.exec(label)[1] + "p" : "Unknown";
          var streamSize = formatStreamSize({ title: mediaTitle, year: mediaYear, runtime: mediaRuntime, quality: streamQuality, season: season, episode: episode, source: "XPass", url: source.file });
          streams.push({
            name: "XPass",
            title: "XPass",
            size: streamSize,
            url: source.file,
            quality: streamQuality,
            type: "direct",
            headers: PLAYBACK_HEADERS,
            behaviorHints: PLAYBACK_HINTS,
            _fmt: { title: mediaTitle, year: mediaYear, runtime: mediaRuntime, season: season, episode: episode, url: source.file },
          });
        });
      });
      return streams;
    }).catch(function () { return []; });
}

// v1.4.4 request order: primary first, then known-live server labels
// (MOL/LUL/MIX/TIK), then unlabeled/other, known-dead labels
// (VIP/BIG/WIS/SAF/VXR/VRK/VID, probed dead — see allowlist notes)
// last. Nothing is dropped; dead labels are reached only if rows are
// still short and time remains.
function xpRequestRank(req) {
  if (req.primary) return 0;
  var label = String(req.label || "").toUpperCase();
  if (/(^|[^A-Z])(MOL|LUL|MIX|TIK)([^A-Z]|$)/.test(label)) return 1;
  if (/(^|[^A-Z])(VIP|BIG|WIS|SAF|VXR|VRK|VID)([^A-Z]|$)/.test(label)) return 3;
  return 2;
}
function xpSortQueueTail(queue, fromIdx) {
  var tail = queue.splice(fromIdx);
  tail.sort(function (a, b) {
    var d = xpRequestRank(a) - xpRequestRank(b);
    return d !== 0 ? d : a.seq - b.seq;
  });
  for (var i = 0; i < tail.length; i++) queue.push(tail[i]);
}

function getXpassStreams(imdbId, kind, season, episode, mediaTitle, mediaYear, mediaRuntime, t0) {
  if (!t0) t0 = Date.now();
  var embedUrl = kind === "movie"
    ? XPASS_BASE + "/e/movie/" + encodeURIComponent(imdbId)
    : XPASS_BASE + "/e/tv/" + encodeURIComponent(imdbId) + "/" + season + "/" + episode;
  return fetchWithTimeout(embedUrl, { headers: EMBED_HEADERS }, 30000)
    .then(function (r) {
      if (!r.ok) throw new Error("embed fetch failed");
      var cookie = getSetCookieHeader(r);
      return r.text().then(function (html) { return { html: html, cookie: cookie }; });
    })
    .then(function (obj) {
      var html = obj.html;
      var queue = [];
      var tried = {};
      var seq = 0;
      var primaryPath = extractPrimaryPath(html);
      var dataUrl = extractDataUrl(html);
      if (primaryPath) { tried[primaryPath] = true; queue.push({ path: primaryPath, primary: true, seq: seq++ }); }
      extractBackups(html).forEach(function (b) {
        if (!tried[b.url] && queue.length < 22) { tried[b.url] = true; queue.push({ path: b.url, label: b.name, seq: seq++ }); }
      });
      xpSortQueueTail(queue, 0);
      var idx = 0;
      var seen = {}, out = [];
      // v1.4.4: the signed-data hop launches NOW, in parallel with
      // wave 1 (it used to sit serially in front of the burst even
      // though primary + HTML backups were already fetchable). Its
      // backups merge into the unstarted queue tail, re-sorted so
      // live labels jump ahead of not-yet-started dead ones.
      var dataState = { done: !dataUrl, promise: null, awaited: false };
      if (dataUrl) {
        var headers = Object.assign({}, EMBED_HEADERS, { Referer: embedUrl });
        if (obj.cookie) headers.Cookie = obj.cookie;
        var fullUrl = null;
        try { fullUrl = new URL(dataUrl, XPASS_BASE).href; } catch (e) { dataState.done = true; }
        if (fullUrl) {
          dataState.promise = fetchWithTimeout(fullUrl, { headers: headers }, 30000)
            .then(function (r) { return r.ok ? r.text() : null; })
            .then(function (text) {
              if (!text) return;
              return decryptDataResponse(text, dataUrl).then(function (backups) {
                backups.forEach(function (b) {
                  if (!tried[b.url] && queue.length < 22) { tried[b.url] = true; queue.push({ path: b.url, label: b.name, seq: seq++ }); }
                });
                xpSortQueueTail(queue, idx);
              }).catch(function () {});
            }).catch(function () {})
            .then(function () { dataState.done = true; });
        }
      }
      var reqToRows = function (req) {
        var url = req.path.charAt(0) === "/" ? XPASS_BASE + req.path : req.path;
        // only fetch playlist JSON for xpass paths; absolute backup URLs are direct
        if (req.path.charAt(0) !== "/") {
          if (!isAllowedSource(req.path)) return [];
          var backupSize = formatStreamSize({ title: mediaTitle, year: mediaYear, runtime: mediaRuntime, quality: "Unknown", season: kind === "tv" ? season : undefined, episode: kind === "tv" ? episode : undefined, source: "XPass", url: req.path });
          return [{
            name: "XPass", title: "XPass", size: backupSize,
            url: req.path, quality: "Unknown", type: "direct",
            headers: PLAYBACK_HEADERS, behaviorHints: PLAYBACK_HINTS,
            _fmt: { title: mediaTitle, year: mediaYear, runtime: mediaRuntime, season: kind === "tv" ? season : undefined, episode: kind === "tv" ? episode : undefined, url: req.path },
          }];
        }
        return fetchPlaylistStreams(url, embedUrl, req.label, kind === "tv" ? season : undefined, kind === "tv" ? episode : undefined, mediaTitle, mediaYear, mediaRuntime);
      };
      // v1.4.5 rolling-pool walk: concurrency 6, next request starts
      // as soon as a slot frees (v1.4.4's sequential waves of 4 let
      // the slowest lane of each wave stall the rest, and its
      // 18s/14s start-deadlines then cut the walk after ~2 waves —
      // tvsim PHM 2 / Matrix 1 / BB 1 vs xpass17's 6/8/9, because
      // playlist hops take 5-15s and most requests yield no allowed
      // row, so most of the queue must start to collect 4-5 rows).
      // Tiered start-deadlines (a deadline only gates STARTING a
      // request; in-flight hops always finish):
      //   empty        -> no starts past 22s
      //   1-4 rows     -> no starts past 30s (still hunting rows)
      //   5+ rows      -> no starts past 24s (target met; leaves
      //                   budget for redirector resolution by 36s)
      // Early stop: 8+ rows past 16s starts nothing new. A fast,
      // healthy walk still processes every request. Worst shape:
      // last start at 30s + a 15s hop = return ~45s, redirector
      // skipped fail-open; typical slow walk ends ~30-38s with
      // redirectors resolved inside the phone's 60s kill.
      var startDeadline = function () {
        if (out.length === 0) return 22000;
        if (out.length < 5) return 30000;
        return 24000;
      };
      var inFlight = 0;
      var walk = function () {
        return new Promise(function (resolve) {
          var settled = false;
          var pump = function () {
            if (settled) return;
            var elapsed = Date.now() - t0;
            // v1.4.7 hard cap: abandon hung in-flight hops once
            // enough rows are in hand (checked on each completion;
            // a completion is the only timer-free wakeup available).
            if ((elapsed > 40000 && out.length >= 3) ||
                (elapsed > 52000 && out.length > 0)) {
              settled = true;
              resolve(out);
              return;
            }
            var canStart = elapsed <= startDeadline() &&
              !(out.length >= 8 && elapsed > 16000);
            while (canStart && inFlight < 6 && idx < queue.length) {
              var req = queue[idx++];
              inFlight++;
              var p;
              try { p = Promise.resolve(reqToRows(req)); }
              catch (e) { p = Promise.resolve([]); }
              p.then(function (arr) {
                (arr || []).forEach(function (s) { if (!seen[s.url]) { seen[s.url] = true; out.push(s); } });
              }, function () {}).then(function () { inFlight--; pump(); });
            }
            if (inFlight === 0) {
              // Queue drained (or deadline passed) with nothing in
              // flight. If the data hop is still out and a start
              // would still be allowed, await it once — it has had
              // the whole walk so far — then pump its backups.
              if (idx >= queue.length && canStart && out.length < 5 &&
                  elapsed <= 25000 &&
                  !dataState.done && !dataState.awaited && dataState.promise) {
                dataState.awaited = true;
                dataState.promise.then(function () { pump(); });
                return;
              }
              resolve(out);
            }
          };
          pump();
        });
      };
      return walk()
        .then(function (rows) { return resolveRedirectorStreams(rows, t0); })
        .then(function (rows) { return xpProbeQualities(rows, t0); })
        .then(function (rows) {
          // v1.4.6: size body was formatted before quality was known
          // (💎 line omitted for Unknown) — re-format rows that now
          // carry a real quality, keeping the original server host.
          (rows || []).forEach(function (r) {
            if (r._fmt && ((r.quality && r.quality !== "Unknown") || (r._audio && r._audio.length))) {
              r.size = formatStreamSize({ title: r._fmt.title, year: r._fmt.year, runtime: r._fmt.runtime, quality: r.quality, season: r._fmt.season, episode: r._fmt.episode, source: "XPass", url: r._fmt.url, audio: (r._audio && r._audio.length) ? r._audio : undefined });
            }
            delete r._fmt;
            delete r._audio;
          });
          return rows;
        });
    }).catch(function () { return []; });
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



// ===== Subtitle addon (Infinite Streams Subtitles, Cloudflare Worker) =====
// Subtitles come ONLY from the addon (osAttachSubtitles below). No direct
// SubDL/Wyzie/mirror calls, no Sunsync/SubSync flow. XPass rows carry no
// release filename, so getStreams sets _releaseTitle = title + quality.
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
  // Synchronous apply of already-fetched addon subtitles (v1.4.4
  // split): the fetch is pre-warmed in parallel with the stream walk
  // and NEVER awaited at the end — if it has not resolved, rows
  // return bare. Subtitles come ONLY from the Infinite Subtitles
  // addon; the best subtitle for each row's own release is attached.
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
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg) {
  // Fetch-then-apply wrapper kept for compatibility; getStreams now
  // pre-warms addonSubs itself and calls osApplySubtitles directly.
  try {
    if (cfg && cfg.osSubtitles === false) return Promise.resolve(rows);
    if (!imdbId || !rows || !rows.length) return Promise.resolve(rows);
    return addonSubs(imdbId, isSeries, season, episode, cfg).then(function (adSubs) {
      return osApplySubtitles(rows, adSubs);
    }).catch(function () { return osApplySubtitles(rows, []); });
  } catch (e) { return Promise.resolve(rows); }
}

// Quality-rank sort: highest quality first, stable for equal ranks.
function xpassQualityRank(q) {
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
function xpassStickTier(r) {
  var q = xpassQualityRank(r && r.quality);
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
function xpassStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function xpassSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = xpassStickTier(a.r) - xpassStickTier(b.r);
    if (d !== 0) return d;
    d = xpassStickSize(a.r) - xpassStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (xpassStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function xpassPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = xpassQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var _xpT0 = Date.now();
  // Pre-warm the token gist in parallel with TMDB (cached promise).
  try { loadTokenFile(); } catch (e) {}
  var kind = mediaType === "tv" ? "tv" : "movie";
  var titleP = fetchWithTimeout("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY, {}, 10000)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return { title: "", year: "", runtime: 0 };
      var t = j.title || j.name || "";
      var d = j.release_date || j.first_air_date || "";
      var rt = 0;
      if (typeof j.runtime === "number" && j.runtime > 0) rt = j.runtime;
      else if (Array.isArray(j.episode_run_time) && j.episode_run_time.length && j.episode_run_time[0] > 0) rt = j.episode_run_time[0];
      return { title: t, year: d ? String(d).slice(0, 4) : "", runtime: rt };
    }).catch(function () { return { title: "", year: "", runtime: 0 }; });
  // TV: show-level episode_run_time is often empty — fetch the episode itself for its runtime.
  var epRtP = Promise.resolve(0);
  if (kind === "tv") {
    epRtP = fetchWithTimeout("https://api.themoviedb.org/3/tv/" + tmdbId + "/season/" + (seasonNum || 1) + "/episode/" + (episodeNum || 1) + "?api_key=" + TMDB_API_KEY, {}, 10000)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return (j && typeof j.runtime === "number" && j.runtime > 0) ? j.runtime : 0; })
      .catch(function () { return 0; });
  }
  return Promise.all([tmdbToImdb(tmdbId, mediaType), titleP, epRtP]).then(function (res) {
    var imdbId = res[0];
    var meta = res[1] || { title: "", year: "" };
    if (!meta.runtime && res[2] > 0) meta.runtime = res[2];
    if (!imdbId) return [];
    var isSeries = (kind === "tv");
    var season = isSeries ? (seasonNum || 1) : undefined;
    var episode = isSeries ? (episodeNum || 1) : undefined;
    // Subtitle config (keys/year), built once up front.
    var cfg = {
      osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
      subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
      subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
      wyzieApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.wyzieApiKey : undefined,
      wyzieApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.wyzieApiKey2 : undefined,
      year: meta.year || 0
    };
    // v1.4.4: pre-warm the subtitle addon fetch NOW, in parallel
    // with the stream walk; applied at the end only if already
    // resolved (done-flag), never awaited — a hanging addon can no
    // longer hold ready rows. Subtitles come ONLY from the Infinite
    // Subtitles addon, one call per title. Rows carry no release
    // filename, so _releaseTitle is title + quality.
    var subState = { done: false, subs: null };
    if (cfg.osSubtitles !== false) {
      try {
        addonSubs(imdbId, isSeries, season, episode, cfg).then(function (subs) {
          subState.done = true; subState.subs = subs;
        }, function () { subState.done = true; subState.subs = []; });
      } catch (e) { subState.done = true; subState.subs = []; }
    }
    var rowsP = (kind === "movie")
      ? getXpassStreams(imdbId, "movie", undefined, undefined, meta.title, meta.year, meta.runtime, _xpT0)
      : getXpassStreams(imdbId, "tv", seasonNum || 1, episodeNum || 1, meta.title, meta.year, meta.runtime, _xpT0);
    return rowsP.then(function (rows) {
      rows = rows || [];
      for (var i = 0; i < rows.length; i++) {
        rows[i]._releaseTitle = (meta.title || "") + " " + (rows[i].quality || "");
      }
      var sorted = xpassSortByQuality(rows);
      if (subState.done) osApplySubtitles(sorted, subState.subs);
      else sorted.forEach(function (r) { delete r._rel; delete r._releaseTitle; });
      return xpassPrefixQuality(sorted);
    });
  }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.XPassScraperModule = { getStreams: getStreams };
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
