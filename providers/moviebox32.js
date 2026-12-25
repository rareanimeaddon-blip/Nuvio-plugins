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

// ---------- pure-JS MD5 ----------
function md5cycle(x, k) {
  var a=x[0],b=x[1],c=x[2],d=x[3];
  function ff(a,b,c,d,x,s,t){a=((a+((b&c)|(~b&d))+x+t)|0);return ((((a<<s)|(a>>>(32-s)))+b)|0);}
  function gg(a,b,c,d,x,s,t){a=((a+((b&d)|(c&~d))+x+t)|0);return ((((a<<s)|(a>>>(32-s)))+b)|0);}
  function hh(a,b,c,d,x,s,t){a=((a+(b^c^d)+x+t)|0);return ((((a<<s)|(a>>>(32-s)))+b)|0);}
  function ii(a,b,c,d,x,s,t){a=((a+(c^(b|~d))+x+t)|0);return ((((a<<s)|(a>>>(32-s)))+b)|0);}
  a=ff(a,b,c,d,k[0],7,-680876936);d=ff(d,a,b,c,k[1],12,-389564586);c=ff(c,d,a,b,k[2],17,606105819);b=ff(b,c,d,a,k[3],22,-1044525330);
  a=ff(a,b,c,d,k[4],7,-176418897);d=ff(d,a,b,c,k[5],12,1200080426);c=ff(c,d,a,b,k[6],17,-1473231341);b=ff(b,c,d,a,k[7],22,-45705983);
  a=ff(a,b,c,d,k[8],7,1770035416);d=ff(d,a,b,c,k[9],12,-1958414417);c=ff(c,d,a,b,k[10],17,-42063);b=ff(b,c,d,a,k[11],22,-1990404162);
  a=ff(a,b,c,d,k[12],7,1804603682);d=ff(d,a,b,c,k[13],12,-40341101);c=ff(c,d,a,b,k[14],17,-1502002290);b=ff(b,c,d,a,k[15],22,1236535329);
  a=gg(a,b,c,d,k[1],5,-165796510);d=gg(d,a,b,c,k[6],9,-1069501632);c=gg(c,d,a,b,k[11],14,643717713);b=gg(b,c,d,a,k[0],20,-373897302);
  a=gg(a,b,c,d,k[5],5,-701558691);d=gg(d,a,b,c,k[10],9,38016083);c=gg(c,d,a,b,k[15],14,-660478335);b=gg(b,c,d,a,k[4],20,-405537848);
  a=gg(a,b,c,d,k[9],5,568446438);d=gg(d,a,b,c,k[14],9,-1019803690);c=gg(c,d,a,b,k[3],14,-187363961);b=gg(b,c,d,a,k[8],20,1163531501);
  a=gg(a,b,c,d,k[13],5,-1444681467);d=gg(d,a,b,c,k[2],9,-51403784);c=gg(c,d,a,b,k[7],14,1735328473);b=gg(b,c,d,a,k[12],20,-1926607734);
  a=hh(a,b,c,d,k[5],4,-378558);d=hh(d,a,b,c,k[8],11,-2022574463);c=hh(c,d,a,b,k[11],16,1839030562);b=hh(b,c,d,a,k[14],23,-35309556);
  a=hh(a,b,c,d,k[1],4,-1530992060);d=hh(d,a,b,c,k[4],11,1272893353);c=hh(c,d,a,b,k[7],16,-155497632);b=hh(b,c,d,a,k[10],23,-1094730640);
  a=hh(a,b,c,d,k[13],4,681279174);d=hh(d,a,b,c,k[0],11,-358537222);c=hh(c,d,a,b,k[3],16,-722521979);b=hh(b,c,d,a,k[6],23,76029189);
  a=hh(a,b,c,d,k[9],4,-640364487);d=hh(d,a,b,c,k[12],11,-421815835);c=hh(c,d,a,b,k[15],16,530742520);b=hh(b,c,d,a,k[2],23,-995338651);
  a=ii(a,b,c,d,k[0],6,-198630844);d=ii(d,a,b,c,k[7],10,1126891415);c=ii(c,d,a,b,k[14],15,-1416354905);b=ii(b,c,d,a,k[5],21,-57434055);
  a=ii(a,b,c,d,k[12],6,1700485571);d=ii(d,a,b,c,k[3],10,-1894986606);c=ii(c,d,a,b,k[10],15,-1051523);b=ii(b,c,d,a,k[1],21,-2054922799);
  a=ii(a,b,c,d,k[8],6,1873313359);d=ii(d,a,b,c,k[15],10,-30611744);c=ii(c,d,a,b,k[6],15,-1560198380);b=ii(b,c,d,a,k[13],21,1309151649);
  a=ii(a,b,c,d,k[4],6,-145523070);d=ii(d,a,b,c,k[11],10,-1120210379);c=ii(c,d,a,b,k[2],15,718787259);b=ii(b,c,d,a,k[9],21,-343485551);
  x[0]=(x[0]+a)|0;x[1]=(x[1]+b)|0;x[2]=(x[2]+c)|0;x[3]=(x[3]+d)|0;
}
function md5Bytes(msgBytes) {
  var origLen = msgBytes.length;
  var withOne = msgBytes.concat([0x80]);
  while (withOne.length % 64 !== 56) withOne.push(0);
  var bitLen = origLen * 8;
  for (var i = 0; i < 8; i++) withOne.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 0xff);
  var h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (var off = 0; off < withOne.length; off += 64) {
    var w = new Array(16);
    for (var j = 0; j < 16; j++) {
      w[j] = withOne[off+j*4] | (withOne[off+j*4+1]<<8) | (withOne[off+j*4+2]<<16) | (withOne[off+j*4+3]<<24);
    }
    md5cycle(h, w);
  }
  var out = [];
  for (var k = 0; k < 4; k++) {
    out.push(h[k]&0xff, (h[k]>>>8)&0xff, (h[k]>>>16)&0xff, (h[k]>>>24)&0xff);
  }
  return out;
}
function utf8Bytes(str) {
  var bytes = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0|(c>>6), 0x80|(c&0x3f));
    else if (c < 0xd800 || c >= 0xe000) bytes.push(0xe0|(c>>12), 0x80|((c>>6)&0x3f), 0x80|(c&0x3f));
    else { i++; var cp = 0x10000 + (((c&0x3ff)<<10) | (str.charCodeAt(i)&0x3ff));
      bytes.push(0xf0|(cp>>18), 0x80|((cp>>12)&0x3f), 0x80|((cp>>6)&0x3f), 0x80|(cp&0x3f)); }
  }
  return bytes;
}
function bytesToHex(b) { return b.map(function(x){ var s=(x&0xff).toString(16); return s.length<2?"0"+s:s; }).join(""); }
function md5Hex(str) { return bytesToHex(md5Bytes(utf8Bytes(str))); }
function hmacMd5Base64(keyBytes, msgBytes) {
  var block = keyBytes.slice();
  if (block.length > 64) block = md5Bytes(block);
  while (block.length < 64) block.push(0);
  var okey = block.map(function(b){return b^0x5c;});
  var ikey = block.map(function(b){return b^0x36;});
  var inner = md5Bytes(ikey.concat(msgBytes));
  var outer = md5Bytes(okey.concat(inner));
  var bin = outer.map(function(b){return String.fromCharCode(b);}).join("");
  // base64 encode
  var b64chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var out = "", i = 0;
  while (i < bin.length) {
    var c1 = bin.charCodeAt(i++), c2 = bin.charCodeAt(i++), c3 = bin.charCodeAt(i++);
    var n = (c1<<16)|(c2<<8)|c3;
    out += b64chars[(n>>>18)&63]+b64chars[(n>>>12)&63]+(isNaN(c2)?"=":b64chars[(n>>>6)&63])+(isNaN(c3)?"=":b64chars[n&63]);
  }
  return out;
}
function base64ToBytes(b64) {
  var bin = atob(b64);
  var out = [];
  for (var i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
  return out;
}
var SECRET_KEY_DEFAULT = base64ToBytes("76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O");

// ---------- request signing ----------
var DEVICE_ID = (function(){
  var h = "";
  for (var i = 0; i < 32; i++) h += "0123456789abcdef"[Math.floor(Math.random()*16)];
  return h;
})();
var BRAND_MODELS = {
  Samsung: ["SM-S918B","SM-A528B"], Xiaomi: ["2201117TI","Redmi Note 11"],
  OnePlus: ["LE2111"], Google: ["Pixel 7","Pixel 8"], Realme: ["RMX3085"]
};
function randomBrandModel() {
  var brands = Object.keys(BRAND_MODELS);
  var b = brands[Math.floor(Math.random()*brands.length)];
  var ms = BRAND_MODELS[b];
  return { brand: b, model: ms[Math.floor(Math.random()*ms.length)] };
}

// ===================================================================
//  MovieBox — current app protocol (per the maintained moviebox-api
//  client, updated 2026-10-21): apig host, /wefeed-mobile-bff prefix,
//  guest Bearer token bootstrapped tokenlessly from ranking-list's
//  x-user response header (a stale Bearer poisons every request),
//  x-tr-signature canonical with "application/json;charset=UTF-8",
//  signed host=<netloc> query param on every request, POST search
//  (v1), GET play-info -> data.streamList[] + data.signCookie.
//  Exact-title gate for matching. Pure-JS crypto above; no timers.
// ===================================================================
var TMDB_KEY_MB = "5f39fd16e987a9e3fce30d55cf09b438";
var MB_HOSTS = ["https://apig.inmoviebox.com", "https://api.inmoviebox.com"];
// v1.1.15 (2026-12-10): direct mobile-API hosts the phone app itself
// uses (from phisher98's MovieBoxProvider v49 dex strings), same
// /wefeed-mobile-bff protocol + signing as the gateway hosts above.
var MB_MOBILE_HOSTS = ["https://api3.aoneroom.com", "https://api4.aoneroom.com", "https://api5.aoneroom.com", "https://api6.aoneroom.com", "https://api7.aoneroom.com", "https://api4sg.aoneroom.com"];
var MB_BASE = "/wefeed-mobile-bff";
var MB_UA = "MovieBox/4.0.02 (Android 14; Pixel 6)";
var MB_MEDIA_UA = "ExoPlayerLib/2.18.7";
var MB_CLIENT_INFO = "{\"package_name\":\"com.community.oneroom\",\"version_name\":\"4.0.02\",\"version_code\":50020126,\"os\":\"android\",\"os_version\":\"14\",\"install_ch\":\"ps\",\"device_id\":\"868203051234567\",\"install_store\":\"ps\",\"gaid\":\"\",\"brand\":\"Google\",\"model\":\"Pixel 6\",\"system_language\":\"en\",\"net\":\"wifi\",\"region\":\"IN\",\"timezone\":\"Asia/Kolkata\",\"sp_code\":\"404\"}";
var MB_TOKEN = "";
// Fast-path budgets (v1.1.19): anchored at getStreams entry. The
// guest has no timers and a microtask poll starves fetch I/O, so
// speed comes only from parallel chains, ordering, and
// start-deadlines checked between hops (Date.now elapsed);
// essential hops are awaited, optional work is done-flagged.
var MB_T0 = 0;
function mbElapsed() { return MB_T0 ? Date.now() - MB_T0 : 0; }
// Done-flag for optional pre-warmed work (subtitle attach, imdb
// lookup): the result is applied only if already resolved when
// rows are ready, never awaited.
function mbDoneFlag(promise, fallback) {
  var state = { done: false, value: fallback };
  Promise.resolve(promise).then(function (v) { state.done = true; state.value = v; },
    function () { state.done = true; });
  return state;
}
// Shared TMDB meta: chains receive the entry promise/object instead
// of each re-fetching the title; fall back to a fresh fetch only if
// the shared one came back empty.
function mbMeta(meta, tmdbId, mediaType) {
  return Promise.resolve(meta).then(function (m) {
    return (m && m.title) ? m : mbTmdb(tmdbId, mediaType);
  }).catch(function () { return mbTmdb(tmdbId, mediaType); });
}
function mbAbsorbToken(res) {
  try {
    var xu = res && res.headers && res.headers.get ? res.headers.get("x-user") : null;
    if (xu) { var u = JSON.parse(xu); if (u && u.token) MB_TOKEN = String(u.token); }
  } catch (e) {}
}
function mbBootstrap(hosts) {
  // Tokenless guest bootstrap: ranking-list issues a fresh guest JWT
  // via the x-user response header. A stale/expired Bearer poisons
  // every request (401, no re-issue), so this call sends NO token.
  var saved = MB_TOKEN;
  MB_TOKEN = "";
  return mbRequest("GET", MB_BASE + "/tab/ranking-list", { tabId: "0", categoryType: "4516404531735022304", page: "1", perPage: "1" }, null, hosts)
    .then(function () { return !!MB_TOKEN; })
    .catch(function () { if (!MB_TOKEN) MB_TOKEN = saved; return !!MB_TOKEN; });
}
function mbSortedQuery(params) {
  var keys = Object.keys(params).sort();
  return keys.map(function (k) { return k + "=" + params[k]; }).join("&");
}
function mbWireQuery(params) {
  var keys = Object.keys(params).sort();
  return keys.map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]); }).join("&");
}
function mbRequest(method, path, params, bodyStr, hosts) {
  function attempt(i, retried401) {
    var list = hosts || MB_HOSTS;
    if (i >= list.length) return Promise.reject(new Error("moviebox hosts failed"));
    var hostBase = list[i];
    var netloc = hostBase.replace(/^https?:\/\//, "");
    var p = {};
    Object.keys(params || {}).forEach(function (k) { p[k] = params[k]; });
    p.host = netloc;
    var resource = path + "?" + mbSortedQuery(p);
    var url = hostBase + path + "?" + mbWireQuery(p);
    var ts = Date.now();
    var bodyHash = "", bodyLen = "";
    if (bodyStr) { bodyLen = String(bodyStr.length); bodyHash = bytesToHex(md5Bytes(utf8Bytes(bodyStr))); }
    var canonical = [method.toUpperCase(), "application/json", "application/json;charset=UTF-8", bodyLen, String(ts), bodyHash, resource].join("\n");
    var sig = hmacMd5Base64(SECRET_KEY_DEFAULT, utf8Bytes(canonical));
    var rev = String(ts).split("").reverse().join("");
    var headers = {
      "User-Agent": MB_UA,
      Accept: "application/json",
      "Content-Type": "application/json;charset=UTF-8",
      "X-M-Version": "4.0.02",
      "X-Sign-Version": "2.0",
      "X-Play-Mode": "2",
      appid: "4U01pxRu278GqCZKY9",
      region: "IN",
      lang: "en",
      os: "android",
      "X-Timestamp": String(ts),
      "X-Client-Token": ts + "," + md5Hex(rev),
      "X-Client-Info": MB_CLIENT_INFO,
      "X-Client-Status": MB_TOKEN ? "0" : "1",
      "x-tr-signature": ts + "|2|" + sig,
      Referer: hostBase + "/"
    };
    if (MB_TOKEN) headers.Authorization = "Bearer " + MB_TOKEN;
    var opts = { method: method, headers: headers };
    if (bodyStr) opts.body = bodyStr;
    return fetch(url, opts).then(function (res) {
      mbAbsorbToken(res);
      if (res.status === 401 && !retried401 && mbElapsed() <= 45000) {
        MB_TOKEN = "";
        return mbBootstrap(hosts).then(function () { return attempt(i, true); });
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (j) {
      if (!j || typeof j !== "object") throw new Error("bad json");
      return j;
    }).catch(function (e) {
      if (e && e.message && e.message.indexOf("HTTP 401") === 0) throw e;
      // Host-walk caps: past 25s elapsed try at most 2 mobile hosts
      // (a region-block on host 1 predicts the rest); never start
      // another host past 45s elapsed. (10s/30s killed chains whose
      // first hosts were merely slow under parallel-chain load.)
      if (i + 1 >= 2 && list.length > 2 && mbElapsed() >= 25000) throw e;
      if (mbElapsed() > 45000) throw e;
      return attempt(i + 1, retried401);
    });
  }
  return attempt(0, false);
}
function mbTmdbRaw(tmdbId, mediaType) {
  var isTv = mediaType === "tv" || mediaType === "series";
  var url;
  if (String(tmdbId).indexOf("tt") === 0) {
    url = "https://api.themoviedb.org/3/find/" + tmdbId + "?api_key=" + TMDB_KEY_MB + "&external_source=imdb_id";
    return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      var arr = isTv ? j.tv_results : j.movie_results;
      var d = arr && arr[0];
      if (!d) return null;
      return { title: isTv ? d.name : d.title, year: (isTv ? d.first_air_date : d.release_date || "").slice(0, 4) };
    });
  }
  url = "https://api.themoviedb.org/3/" + (isTv ? "tv" : "movie") + "/" + tmdbId + "?api_key=" + TMDB_KEY_MB;
  return fetch(url).then(function (r) { return r.json(); }).then(function (d) {
    if (!d || (!d.title && !d.name)) return null;
    return { title: isTv ? d.name : d.title, year: ((isTv ? d.first_air_date : d.release_date) || "").slice(0, 4) };
  });
}
function mbTmdb(tmdbId, mediaType) {
  return mbTmdbRaw(tmdbId, mediaType).catch(function () { return null; })
    .then(function (m) { return m || null; });
}
function mbNormTitle(t) {
  var s = String(t || "").toLowerCase();
  s = s.replace(/\[[^\]]*\]/g, " ");
  s = s.replace(/\((?:19|20)\d{2}\)/g, " ");
  s = s.replace(/^(the|a|an)\s+/, "");
  s = s.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  return s;
}
function mbQualityOf(s) {
  var cands = [];
  ["quality", "definition", "label", "videoQuality", "profile", "format"].forEach(function (k) { if (s[k]) cands.push(s[k]); });
  if (Array.isArray(s.resolutions)) s.resolutions.forEach(function (r) { cands.push(r); });
  else if (typeof s.resolutions === "string") s.resolutions.split(",").forEach(function (r) { cands.push(r.trim()); });
  else if (s.resolution) cands.push(s.resolution);
  if (s.width && s.height) cands.push(s.width + "x" + s.height);
  for (var i = 0; i < cands.length; i++) {
    var q = String(cands[i] || "");
    var mx = q.match(/(\d{3,4})\s*x\s*(\d{3,4})/);
    if (mx) return mx[2] + "p";
    var mp = q.match(/(\d{3,4})\s*p/i);
    if (mp) return mp[1] + "p";
    var mn = q.match(/^(\d{3,4})$/);
    if (mn) return mn[1] + "p";
    if (/2160|4k|uhd/i.test(q)) return "2160p";
  }
  return "HD";
}
var MB_LANGS = [["hindi", "Hindi"], ["english", "English"], ["tamil", "Tamil"], ["telugu", "Telugu"], ["malayalam", "Malayalam"], ["kannada", "Kannada"], ["bengali", "Bengali"], ["punjabi", "Punjabi"], ["marathi", "Marathi"], ["urdu", "Urdu"], ["spanish", "Spanish"], ["french", "French"], ["german", "German"], ["japanese", "Japanese"], ["korean", "Korean"], ["chinese", "Chinese"], ["arabic", "Arabic"], ["russian", "Russian"]];
// Audio pilot (2026-12-22): return EVERY language the API exposes
// (audioTracks array), not only the first match. Formatter joins
// the array into the 🔊 line. Title/format are fallback hay only
// when no audioTracks are present, so a language word in the title
// cannot invent a track the API did not list.
var MB_LANG_CODES = { hi: "Hindi", hin: "Hindi", en: "English", eng: "English", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu", ml: "Malayalam", mal: "Malayalam", kn: "Kannada", kan: "Kannada", bn: "Bengali", ben: "Bengali", pa: "Punjabi", pan: "Punjabi", mr: "Marathi", mar: "Marathi", ur: "Urdu", urd: "Urdu", es: "Spanish", spa: "Spanish", fr: "French", fra: "French", de: "German", deu: "German", ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", zh: "Chinese", zho: "Chinese", ar: "Arabic", ara: "Arabic", ru: "Russian", rus: "Russian" };
function mbLangOf(subject, s) {
  var out = [], seen = {};
  var push = function (name) { if (name && !seen[name]) { seen[name] = 1; out.push(name); } };
  if (Array.isArray(s.audioTracks) && s.audioTracks.length) {
    s.audioTracks.forEach(function (t) {
      var raw = "";
      if (typeof t === "string") raw = t;
      else if (t && typeof t === "object") raw = [t.language, t.lang, t.name, t.label, t.code, t.audioLanguage].filter(Boolean).join(" ");
      var low = String(raw || "").toLowerCase();
      var code = low.replace(/[^a-z]/g, "");
      if (MB_LANG_CODES[code]) { push(MB_LANG_CODES[code]); return; }
      for (var i = 0; i < MB_LANGS.length; i++) if (low.indexOf(MB_LANGS[i][0]) !== -1) push(MB_LANGS[i][1]);
    });
    if (out.length) return out;
  }
  var hay = "";
  if (s.format) hay += " " + s.format;
  if (subject.title) hay += " " + subject.title;
  hay = hay.toLowerCase();
  for (var j = 0; j < MB_LANGS.length; j++) if (hay.indexOf(MB_LANGS[j][0]) !== -1) push(MB_LANGS[j][1]);
  return out;
}
var MB_H5_UA = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36";
function mbRouteOf(detailUrl) {
  if (typeof detailUrl !== "string" || !detailUrl) return null;
  var m = detailUrl.match(/^(https?:\/\/[^/]+)(\/[^?#]*)?/);
  if (!m) return null;
  var segs = (m[2] || "").split("/").filter(function (s) { return !!s; });
  if (!segs.length) return null;
  return { origin: m[1], detailPath: segs[segs.length - 1] };
}
function mbH5(origin, path, referer) {
  return fetch(origin + path, { headers: { accept: "application/json", origin: origin, referer: referer, "User-Agent": MB_H5_UA, "x-client-info": "{\"timezone\":\"Asia/Calcutta\"}", "x-request-lang": "en" } })
    .then(function (res) { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); })
    .then(function (j) {
      var root = (j && typeof j === "object" && !Array.isArray(j)) ? j : {};
      return (root.data && typeof root.data === "object") ? root.data : root;
    });
}
function mbQualityFromRes(r) {
  var parts = String(r || "").split(",");
  var best = 0;
  parts.forEach(function (p) { var m = p.match(/(\d{3,4})/); if (m) { var n = parseInt(m[1], 10); if (n > best) best = n; } });
  if (best >= 2160) return "2160p";
  if (best >= 1440) return "1440p";
  if (best >= 1080) return "1080p";
  if (best >= 720) return "720p";
  if (best >= 480) return "480p";
  if (best >= 360) return "360p";
  return "HD";
}
// Release string for subtitle matching (osAttachSubtitles). The row URL
// basename is a hex hash (or "index" for DASH), so without this no
// subtitle ever scores. Built per row from data the provider already
// parses: the subject title + year, the source tag from the subject's
// postTitle (e.g. [CAM], [WEB-DL] — the only place the source lives),
// the row's own quality, and the play response's codecName. The res
// comes from the ROW, not the postTitle, because one subject's streams
// span several resolutions and a 720p row must not claim 1080p.
function mbReleaseTitle(subject, s, q) {
  var parts = [];
  if (subject.title) parts.push(subject.title);
  if (subject.year) parts.push(subject.year);
  var pt = String(subject.postTitle || "");
  var tag = "";
  var m = pt.match(/\b(CAM|TELESYNC|HDTS|HDTC|TS|WEB-?DL|WEBRip|BluRay|BDRip|HDTV|HDRip|DVDRip)\b/i);
  if (m) tag = m[1].toUpperCase().replace(/^WEBDL$/, "WEB-DL");
  if (tag) parts.push(tag);
  if (q) parts.push(q);
  var codec = String((s && s.codec) || "").toLowerCase();
  if (codec) parts.push(codec);
  return parts.join(" ");
}
// The playable DASH manifest URL is not the one in the play response
// (index_web.mpd); it is rebuilt from the sign cookie: the
// Edge-Cache-Cookie urlprefix (base64) is the manifest directory, and
// the manifest is its index.mpd. CloudFront-signed items carry the
// resource in the decoded policy instead. (Pattern proven by the
// mavonyx provider, whose streams play on-device.)
function mbB64UrlDecode(s) {
  var b = String(s).replace(/_/g, "/").replace(/-/g, "+");
  while (b.length % 4) b += "=";
  return atob(b);
}
function mbDashUrlFromCookie(signCookie) {
  if (!signCookie) return null;
  var edge = /Edge-Cache-Cookie=urlprefix=([^:;\s]+)/.exec(signCookie);
  if (edge) {
    try { return mbB64UrlDecode(edge[1]).replace(/\/+$/, "") + "/index.mpd"; } catch (e) { return null; }
  }
  var pol = /CloudFront-Policy=([^;]+)/.exec(signCookie);
  if (!pol) return null;
  var attempts = [pol[1].replace(/-/g, "+").replace(/~/g, "/").replace(/_/g, "="), pol[1].replace(/-/g, "+").replace(/_/g, "/")];
  for (var i = 0; i < attempts.length; i++) {
    try {
      var policy = JSON.parse(mbB64UrlDecode(attempts[i]));
      var resource = policy && policy.Statement && policy.Statement[0] && policy.Statement[0].Resource;
      if (resource) {
        var trimmed = String(resource).replace(/[*\/]+$/, "");
        return /\.mpd$/i.test(trimmed) ? trimmed : trimmed + "/index.mpd";
      }
    } catch (e) {}
  }
  return null;
}
// Playback headers the player must send (top-level `headers` field,
// the form the app honors): the site origin/referer pair plus the
// minting UA, and for cookie-signed streams the sign cookie under
// both its named header and Cookie.
function mbPlaybackHeaders(s) {
  var origin = s._origin || "https://movie-box.co";
  var headers = {
    Origin: origin,
    Referer: origin + "/movies/" + (s._detailPath || "") + "?id=" + (s._subjectId || "") + "&type=/movie/detail&detailSe=&detailEp=&lang=en",
    "User-Agent": MB_H5_UA,
    Accept: "*/*"
  };
  if (s.signCookie) {
    headers[s.signHeaderKey || "X-MB-Token"] = s.signCookie;
    headers.Cookie = s.signCookie;
  }
  return headers;
}
function mbParsePlay(data) {
  var groups = [{ key: "dash", format: "DASH" }, { key: "hls", format: "HLS" }, { key: "streams", format: "" }];
  var results = [];
  groups.forEach(function (g) {
    var raw = data[g.key];
    var values = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? [raw] : []);
    values.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      var url = item.url || item.playUrl || item.videoUrl || item.link;
      if (!url || typeof url !== "string") return;
      var format = String(item.format || item.type || g.format).toUpperCase();
      var signCookie = item.signCookie || "";
      if ((format === "DASH" || /\.mpd/i.test(url)) && signCookie) {
        var rebuilt = mbDashUrlFromCookie(signCookie);
        if (rebuilt) url = rebuilt;
      }
      results.push({
        url: url,
        format: format,
        resolutions: String(item.resolutions || item.resolution || item.quality || ""),
        codec: String(item.codecName || ""),
        lang: item.lang || item.lanName || item.language || "",
        signCookie: signCookie,
        signHeaderKey: item.signHeaderKey || "",
        isPreview: !!(item.isPreview || item.preview || item.isTrailer || item.trailer)
      });
    });
  });
  return results;
}
function mbPlayForSubject(subject, se, ep, hosts) {
  return mbRequest("GET", MB_BASE + "/subject-api/get", { subjectId: String(subject.subjectId) }, null, hosts).then(function (det) {
    var d = (det && det.data) || {};
    var route = mbRouteOf(d.detailUrl);
    if (!route) return [];
    // No detail warm-up await: the H5 chain proves play answers
    // cold; the warm-up was a pure sequential tax per subject.
    return (function () {
      var qs = "subjectId=" + encodeURIComponent(subject.subjectId) + "&se=" + se + "&ep=" + ep + "&detailPath=" + encodeURIComponent(route.detailPath) + "&streamSignType=1&" + encodeURIComponent("supportCodecs[hevc]") + "=1&" + encodeURIComponent("supportCodecs[h264]") + "=1";
      var referer = route.origin + "/movies/" + encodeURIComponent(route.detailPath) + "?id=" + encodeURIComponent(subject.subjectId) + "&type=/movie/detail&detailSe=&detailEp=&lang=en";
      return mbH5(route.origin, "/wefeed-h5api-bff/subject/play?" + qs, referer).then(function (data) {
        var parsed = mbParsePlay(data || {});
        parsed.forEach(function (s) { s._origin = route.origin; s._detailPath = route.detailPath; s._subjectId = subject.subjectId; });
        return parsed;
      }).catch(function () { return []; });
    })();
  }).catch(function () { return []; });
}
function mbDirectStreams(tmdbId, mediaType, season, episode, hosts, searchPaths, meta) {
  var isTv = mediaType === "tv" || mediaType === "series";
  var boot = MB_TOKEN ? Promise.resolve(true) : mbBootstrap(hosts);
  return boot.then(function () {
    // No guest token = the app gateway is unreachable from this
    // client; the signed search cannot succeed, so stop here and
    // let the caller fall back to the web-player chain.
    if (!MB_TOKEN) return [];
    return mbMeta(meta, tmdbId, mediaType);
  }).then(function (meta) {
    if (Array.isArray(meta)) return meta;
    if (!meta || !meta.title) return [];
    var body = JSON.stringify({ keyword: meta.title, q: meta.title, page: 1, pageSize: 20, type: 0 });
    var paths = searchPaths || [MB_BASE + "/subject-api/search"];
    function trySearch(pi) {
      if (pi >= paths.length) return Promise.resolve(null);
      // Start-deadline between search-path hops.
      if (pi > 0 && mbElapsed() > 40000) return Promise.resolve(null);
      return mbRequest("POST", paths[pi], {}, body, hosts).catch(function () { return trySearch(pi + 1); });
    }
    return trySearch(0).then(function (res) {
      if (!res) return [];
      var d = (res && res.data) || res || {};
      var items = [];
      if (Array.isArray(d.items)) items = d.items;
      else if (Array.isArray(d.results)) d.results.forEach(function (r) { (r.subjects || []).forEach(function (s) { items.push(s); }); });
      else if (Array.isArray(d.subjects)) items = d.subjects;
      var subjects = [];
      items.forEach(function (it) {
        if (!it || it.subjectId == null || !it.title) return;
        var y = it.year || "";
        if (!y && it.releaseDate) y = String(it.releaseDate).slice(0, 4);
        var rawT = String(it.title);
      var lang = "";
      for (var li = 0; li < MB_LANGS.length; li++) { if (rawT.toLowerCase().indexOf(MB_LANGS[li][0]) !== -1) { lang = MB_LANGS[li][1]; break; } }
      subjects.push({ subjectId: it.subjectId, title: rawT.split("[")[0].trim(), year: String(y).slice(0, 4), lang: lang, postTitle: String(it.postTitle || "") });
      });
      var want = mbNormTitle(meta.title);
      var wantYear = parseInt(meta.year, 10) || 0;
      var matched = subjects.filter(function (s) {
        if (mbNormTitle(s.title) !== want) return false;
        var sy = parseInt(s.year, 10) || 0;
        if (wantYear && sy && Math.abs(sy - wantYear) > 1) return false;
        return true;
      }).slice(0, 3);
      if (!matched.length) return [];
      var se = isTv ? (season || 1) : 0;
      var ep = isTv ? (episode || 1) : 0;
      return Promise.all(matched.map(function (s) {
        return mbPlayForSubject(s, se, ep, hosts).then(function (streams) { return { subject: s, streams: streams }; })
          .catch(function () { return { subject: s, streams: [] }; });
      })).then(function (perSubject) {
        var out = [], seen = {};
        perSubject.forEach(function (ps) {
          ps.streams.forEach(function (s) {
            if (!s || !s.url || s.isPreview || seen[s.url]) return;
            seen[s.url] = 1;
            var q = mbQualityFromRes(s.resolutions);
            if (q === "HD" && /m3u8|\.mpd/i.test(s.url)) q = "1080p";
            var lang = mbLangOf(ps.subject, s); if (!lang.length) lang = s.lang || ps.subject.lang || undefined;
            // DASH segments on this CDN are gated by an Edge-Cache-Cookie
            // issued per play response; without it every segment fails.
            // Forward it (and the UA the signs were minted with) to the
            // player as proxy headers.
            var reqH = { "User-Agent": MB_H5_UA };
            if (s.signCookie) reqH.Cookie = s.signCookie;
            // The app list renders only name + quality, so the format and
            // language must be IN the name to tell entries apart.
            var mbBody = formatStreamSize({ source: "MovieBox", title: ps.subject.title || meta.title, year: meta.year, quality: q,
              season: isTv ? se : undefined, episode: isTv ? ep : undefined, audio: lang || undefined,
              extra: s.format || undefined, url: s.url });
            out.push({
              name: "MovieBox",
              title: "MovieBox",
              size: mbBody,
              url: s.url,
              quality: q,
              headers: mbPlaybackHeaders(s),
              behaviorHints: { proxyHeaders: { request: reqH } },
              _releaseTitle: mbReleaseTitle(ps.subject, s, q)
            });
          });
        });
        out.sort(function (a, b) {
          var dq = (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0);
          if (dq) return dq;
          var ra = /dash|\.mpd/i.test(a.format + a.url) ? 1 : 0;
          var rb = /dash|\.mpd/i.test(b.format + b.url) ? 1 : 0;
          return ra - rb;
        });
        return out.slice(0, 25);
      });
    });
  }).catch(function () { return []; });
}

// ===================================================================
//  Mobile-direct chain (v1.1.15, 2026-12-10): the SAME mobile-bff
//  protocol as the gateway chain above (same signing, same v1 search
//  contract, same /subject-api/get + H5 play), but on the direct
//  api*.aoneroom.com hosts the phone app itself uses (phisher98's
//  MovieBoxProvider v49 dex strings), instead of the inmoviebox.com
//  gateway hosts. Tries search/v2 first (the app's current search),
//  then v1 — the parse is defensive, so an unknown v2 shape just
//  yields no matches and falls through to v1. NOTE: every mobile-bff
//  host answers 403 "Service not available in current region" from
//  the sandbox IP (verified 2026-12-10, signed + unsigned), so this
//  chain is device-judged like the gateway chain; it runs only when
//  the TV chain returns nothing.
// ===================================================================
function mbMobileStreams(tmdbId, mediaType, season, episode, meta) {
  return mbDirectStreams(tmdbId, mediaType, season, episode, MB_MOBILE_HOSTS, [MB_BASE + "/subject-api/search/v2", MB_BASE + "/subject-api/search"], meta);
}

// ===================================================================
//  TV-app chain (v1.1.13, 2026-12-09): the MovieBox TV app
//  (com.community.mbox.tv 1.1.9.0820.03) talks to its OWN BFF on
//  tv.aoneroom.com under /wefeed-tv-bff/ — found by inspecting the
//  TV APK's dex strings (endpoints) + live probes. It uses the SAME
//  x-tr-signature scheme as the phone gateway (HMAC-MD5 over the same
//  canonical string, same secret + appid — verified live 2026-12-09),
//  but a different host, and its search index DOES carry titles the
//  web H5 search never surfaces (Project Hail Mary: TV search returns
//  it first try, H5 search missed it in 12 probes). Search returns
//  subjectId + title + releaseDate; play-info/v2 returns
//  data.resources[] with direct signed MP4 URLs (sign+t in URL, so
//  no cookie handling needed). Tried FIRST because it is the only
//  chain carrying PHM; the gateway + H5 chains stay as fallbacks for
//  titles the TV catalog lacks. Exact-title gate unchanged.
// ===================================================================
var MB_TV_HOST = "https://tv.aoneroom.com";
var MB_TV_BASE = "/wefeed-tv-bff";
var MB_TV_UA = "MovieBoxTV/1.1.9.0820.03 (Android 13; TV)";
var MB_TV_CLIENT_INFO = "{\"package_name\":\"com.community.mbox.tv\",\"version_name\":\"1.1.9.0820.03\",\"version_code\":1109082003,\"os\":\"android\",\"os_version\":\"13\",\"install_ch\":\"ps\",\"device_id\":\"868203051234567\",\"install_store\":\"ps\",\"gaid\":\"\",\"brand\":\"Google\",\"model\":\"TV\",\"system_language\":\"en\",\"net\":\"wifi\",\"region\":\"IN\",\"timezone\":\"Asia/Kolkata\",\"sp_code\":\"404\"}";
var MB_TV_TOKEN = "";
function mbTvLogin() {
  return mbTvRequest("POST", MB_TV_BASE + "/user/visitor-login", {}, "{}", true)
    .then(function (d) {
      if (d && d.token) MB_TV_TOKEN = String(d.token);
      return !!MB_TV_TOKEN;
    }).catch(function () { return false; });
}
function mbTvRequest(method, path, params, bodyStr, retried) {
  var p = {};
  Object.keys(params || {}).forEach(function (k) { p[k] = params[k]; });
  p.host = "tv.aoneroom.com";
  var resource = path + "?" + mbSortedQuery(p);
  var url = MB_TV_HOST + path + "?" + mbWireQuery(p);
  var ts = Date.now();
  var bodyLen = "", bodyHash = "";
  if (bodyStr) { bodyLen = String(bodyStr.length); bodyHash = bytesToHex(md5Bytes(utf8Bytes(bodyStr))); }
  var canonical = [method.toUpperCase(), "application/json", "application/json;charset=UTF-8", bodyLen, String(ts), bodyHash, resource].join("\n");
  var sig = hmacMd5Base64(SECRET_KEY_DEFAULT, utf8Bytes(canonical));
  var rev = String(ts).split("").reverse().join("");
  var headers = {
    "User-Agent": MB_TV_UA,
    Accept: "application/json",
    "Content-Type": "application/json;charset=UTF-8",
    "X-M-Version": "1.1.9.0820.03",
    "X-Sign-Version": "2.0",
    "X-Play-Mode": "2",
    appid: "4U01pxRu278GqCZKY9",
    region: "IN",
    lang: "en",
    os: "android",
    "X-Timestamp": String(ts),
    "X-Client-Token": ts + "," + md5Hex(rev),
    "X-Client-Info": MB_TV_CLIENT_INFO,
    "X-Client-Status": MB_TV_TOKEN ? "0" : "1",
    "x-tr-signature": ts + "|2|" + sig,
    Referer: MB_TV_HOST + "/"
  };
  if (MB_TV_TOKEN) headers.Authorization = "Bearer " + MB_TV_TOKEN;
  var opts = { method: method, headers: headers };
  if (bodyStr) opts.body = bodyStr;
  return fetch(url, opts).then(function (res) {
    try {
      var xu = res.headers && res.headers.get ? res.headers.get("x-user") : null;
      if (xu) { var u = JSON.parse(xu); if (u && u.token) MB_TV_TOKEN = String(u.token); }
    } catch (e) {}
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }).then(function (j) {
    if (!j || typeof j !== "object") throw new Error("bad json");
    if (j.code !== undefined && j.code !== 0) throw new Error("tv api code " + j.code);
    return (j.data !== undefined) ? j.data : j;
  }).catch(function (e) {
    if (!retried && mbElapsed() <= 45000 && e && e.message && e.message.indexOf("HTTP 401") === 0) {
      return mbTvLogin().then(function () { return mbTvRequest(method, path, params, bodyStr, true); });
    }
    throw e;
  });
}
function mbTvStreams(tmdbId, mediaType, season, episode, meta) {
  var isTv = mediaType === "tv" || mediaType === "series";
  var boot = MB_TV_TOKEN ? Promise.resolve(true) : mbTvLogin();
  return boot.then(function () {
    return mbMeta(meta, tmdbId, mediaType);
  }).then(function (meta) {
    if (!meta || !meta.title) return [];
    return mbTvRequest("GET", MB_TV_BASE + "/search/result", { keyword: meta.title }, null).then(function (d) {
      var items = (d && Array.isArray(d.items)) ? d.items : [];
      var want = mbNormTitle(meta.title);
      var wantYear = parseInt(meta.year, 10) || 0;
      var matched = [];
      items.forEach(function (it) {
        if (!it || it.subjectId == null || !it.title) return;
        var y = "";
        if (it.releaseDate) y = String(it.releaseDate).slice(0, 4);
        else if (it.year) y = String(it.year).slice(0, 4);
        var rawT = String(it.title);
        if (mbNormTitle(rawT) !== want) return;
        var sy = parseInt(y, 10) || 0;
        if (wantYear && sy && Math.abs(sy - wantYear) > 1) return;
        var lang = "";
        for (var li = 0; li < MB_LANGS.length; li++) { if (rawT.toLowerCase().indexOf(MB_LANGS[li][0]) !== -1) { lang = MB_LANGS[li][1]; break; } }
        matched.push({ subjectId: String(it.subjectId), title: rawT.split("[")[0].trim(), year: y, lang: lang, postTitle: "" });
      });
      matched = matched.slice(0, 3);
      if (!matched.length) return [];
      var se = isTv ? (season || 1) : 0;
      var ep = isTv ? (episode || 1) : 0;
      return Promise.all(matched.map(function (s) {
        var params = { subjectId: s.subjectId };
        if (isTv) { params.se = String(se); params.ep = String(ep); }
        return mbTvRequest("GET", MB_TV_BASE + "/subject/play-info/v2", params, null).then(function (d2) {
          return { subject: s, resources: (d2 && Array.isArray(d2.resources)) ? d2.resources : [] };
        }).catch(function () { return { subject: s, resources: [] }; });
      })).then(function (perSubject) {
        var out = [], seen = {};
        perSubject.forEach(function (ps) {
          ps.resources.forEach(function (rs) {
            if (!rs || !rs.url || seen[rs.url]) return;
            seen[rs.url] = 1;
            var q = mbQualityFromRes(rs.resolution || "");
            var lang = mbLangOf(ps.subject, rs); if (!lang.length) lang = ps.subject.lang || undefined;
            var rtMin = 0;
            if (rs.duration) rtMin = Math.round(Number(rs.duration) / 60);
            var reqH = { "User-Agent": MB_TV_UA };
            var mbBody = formatStreamSize({ source: "MovieBox TV", title: ps.subject.title || meta.title, year: meta.year, quality: q,
              runtime: rtMin > 0 ? rtMin : undefined,
              season: isTv ? se : undefined, episode: isTv ? ep : undefined, audio: lang || undefined, url: rs.url });
            out.push({
              name: "MovieBox TV",
              title: "MovieBox TV",
              size: mbBody,
              url: rs.url,
              quality: q,
              // No Referer on playback: bcdnt.hakunaymatata.com answers
              // HTTP 429 to any request carrying Referer tv.aoneroom.com
              // (verified 2026-12-10, header-by-header); the same URL
              // without it returns 206 video/mp4. Origin + UA are fine.
              headers: { Origin: MB_TV_HOST, "User-Agent": MB_TV_UA, Accept: "*/*" },
              behaviorHints: { proxyHeaders: { request: reqH } },
              _releaseTitle: mbReleaseTitle(ps.subject, { codec: rs.codec || "" }, q)
            });
          });
        });
        out.sort(function (a, b) {
          var dq = (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0);
          if (dq) return dq;
          var ra = /dash|\.mpd/i.test(a.format + a.url) ? 1 : 0;
          var rb = /dash|\.mpd/i.test(b.format + b.url) ? 1 : 0;
          return ra - rb;
        });
        return out.slice(0, 25);
      });
    });
  }).catch(function () { return []; });
}

// ===================================================================
//  Web-player (H5) chain: same service, different front door. The
//  app gateway (apig/api.inmoviebox.com) is unreachable from some
//  clients (the LG TV's fetch service gets 407 proxy refusals
//  there), while movie-box.co answers and its BFF needs only its
//  own guest token. Search returns subjectId + detailPath directly,
//  and the play step is the same one the app chain uses.
// ===================================================================
var MB_H5_ORIGIN = "https://movie-box.co";
var MB_H5_TOKEN = "";
function mbH5ClientToken() {
  var e = String(Math.floor(Date.now() / 1000));
  return e + "," + md5Hex(e.split("").reverse().join(""));
}
function mbH5Api(path, method, bodyStr) {
  var headers = { accept: "application/json", "User-Agent": MB_H5_UA, referer: MB_H5_ORIGIN + "/", "x-client-info": "{\"timezone\":\"Asia/Calcutta\"}", "x-request-lang": "en" };
  if (bodyStr) headers["content-type"] = "application/json";
  if (MB_H5_TOKEN) headers.Authorization = "Bearer " + MB_H5_TOKEN;
  else headers["X-Client-Token"] = mbH5ClientToken();
  var opts = { method: method || "GET", headers: headers };
  if (bodyStr) opts.body = bodyStr;
  return fetch(MB_H5_ORIGIN + path, opts).then(function (res) {
    try {
      var xu = res.headers && res.headers.get ? res.headers.get("x-user") : null;
      if (xu) { var p = JSON.parse(xu); if (p && p.token) MB_H5_TOKEN = p.token; }
    } catch (e) {}
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }).then(function (j) {
    var root = (j && typeof j === "object" && !Array.isArray(j)) ? j : {};
    return (root.data && typeof root.data === "object") ? root.data : root;
  });
}
function mbPlayWithRoute(subject, route, se, ep) {
  // No /detail warm-up: the play endpoint answers cold (verified).
  var qs = "subjectId=" + encodeURIComponent(subject.subjectId) + "&se=" + se + "&ep=" + ep + "&detailPath=" + encodeURIComponent(route.detailPath) + "&streamSignType=1&" + encodeURIComponent("supportCodecs[hevc]") + "=1&" + encodeURIComponent("supportCodecs[h264]") + "=1";
  var referer = route.origin + "/movies/" + encodeURIComponent(route.detailPath) + "?id=" + encodeURIComponent(subject.subjectId) + "&type=/movie/detail&detailSe=&detailEp=&lang=en";
  return mbH5(route.origin, "/wefeed-h5api-bff/subject/play?" + qs, referer).then(function (data) {
    var parsed = mbParsePlay(data || {});
    parsed.forEach(function (s) { s._origin = route.origin; s._detailPath = route.detailPath; s._subjectId = subject.subjectId; });
    return parsed;
  }).catch(function () { return []; });
}
function mbFormatResults(perSubject, meta, isTv, se, ep) {
  var out = [], seen = {};
  perSubject.forEach(function (ps) {
    ps.streams.forEach(function (s) {
      if (!s || !s.url || s.isPreview || seen[s.url]) return;
      seen[s.url] = 1;
      var q = mbQualityFromRes(s.resolutions);
      if (q === "HD" && /m3u8|\.mpd/i.test(s.url)) q = "1080p";
      var lang = mbLangOf(ps.subject, s); if (!lang.length) lang = s.lang || ps.subject.lang || undefined;
      var reqH = { "User-Agent": MB_H5_UA };
      if (s.signCookie) reqH.Cookie = s.signCookie;
      var mbBody = formatStreamSize({ source: "MovieBox", title: ps.subject.title || meta.title, year: meta.year, quality: q,
        season: isTv ? se : undefined, episode: isTv ? ep : undefined, audio: lang || undefined,
        extra: s.format || undefined, url: s.url });
      out.push({
        name: "MovieBox",
        title: "MovieBox",
        size: mbBody,
        url: s.url,
        quality: q,
        headers: mbPlaybackHeaders(s),
        behaviorHints: { proxyHeaders: { request: reqH } },
        _releaseTitle: mbReleaseTitle(ps.subject, s, q)
      });
    });
  });
  out.sort(function (a, b) {
    var dq = (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0);
    if (dq) return dq;
    var ra = /dash|\.mpd/i.test(a.format + a.url) ? 1 : 0;
    var rb = /dash|\.mpd/i.test(b.format + b.url) ? 1 : 0;
    return ra - rb;
  });
  return out.slice(0, 25);
}
function mbH5Streams(tmdbId, mediaType, season, episode, meta) {
  var isTv = mediaType === "tv" || mediaType === "series";
  var boot = MB_H5_TOKEN ? Promise.resolve() : mbH5Api("/wefeed-h5api-bff/country-code", "GET", null).catch(function () { return null; });
  return Promise.all([mbMeta(meta, tmdbId, mediaType), boot]).then(function (vals) {
    var meta = vals[0];
    if (!meta || !meta.title) return [];
    return (function () {
      // The web search is fuzzy and its ranking varies between calls,
      // so probe a few query forms and pool the candidates; the exact
      // title/year gate below decides what is usable.
      var mediaTypeNum = isTv ? 2 : 1;
      var probes = [
        { keyword: meta.title, page: 1, perPage: 20, subjectType: 0 },
        { keyword: meta.title, page: 1, perPage: 20, subjectType: mediaTypeNum },
        { keyword: meta.title, page: 2, perPage: 20, subjectType: mediaTypeNum }
      ];
      var words = String(meta.title).split(/\s+/).filter(Boolean);
      if (words.length >= 3) probes.push({ keyword: words.slice(words.length - 2).join(" "), page: 1, perPage: 20, subjectType: mediaTypeNum });
      var pooled = [];
      var poolIds = {};
      // The web catalog renders one entry per season ("Breaking Bad
      // S1".."S5", all the same subjectId) and sometimes drops the
      // leading article from titles. Its dates are real release
      // dates, so the year check stays mandatory - it is what keeps
      // a same-named different film (e.g. "Matrix" 2020, IMDb 5.8)
      // from ever matching "The Matrix" (1999).
      function h5BaseTitle(t) {
        var s = String(t || "").split("[")[0].trim();
        s = s.replace(/\s+S\d+(\s*-\s*S?\d+)?$/i, "");
        return s;
      }
      function h5Norm(t) {
        return mbNormTitle(h5BaseTitle(t)).replace(/^(the|a|an) /, "");
      }
      var wantH5 = h5Norm(meta.title);
      var wantYearH5 = parseInt(meta.year, 10) || 0;
      function h5ItemYear(it) {
        var y = it.year || (it.releaseDate ? String(it.releaseDate).slice(0, 4) : "");
        return parseInt(y, 10) || 0;
      }
      function h5ItemSeason(it) {
        if (it.season != null) { var n = parseInt(it.season, 10); if (n > 0) return n; }
        var m = String(it.title || "").match(/\sS(\d+)(\s*-\s*S?\d+)?$/i);
        return m ? parseInt(m[1], 10) : 0;
      }
      // A single item validates when its title matches and its date
      // fits: for movies the release year (±1); for series the item
      // is a per-season rendering whose date is that season's year,
      // so it is checked season-adjusted (season 1 anchors on the
      // series year). The final acceptance groups by subjectId.
      function h5Matches(it) {
        if (!it || it.subjectId == null || !it.title || !it.detailPath) return false;
        if (h5Norm(it.title) !== wantH5) return false;
        var sy = h5ItemYear(it);
        if (!wantYearH5 || !sy) return true;
        if (!isTv) return Math.abs(sy - wantYearH5) <= 1;
        var sn = h5ItemSeason(it) || 1;
        return Math.abs(sy - (sn - 1) - wantYearH5) <= 2;
      }
      function gateCount(list) { return list.filter(h5Matches).length; }
      function runProbe(i) {
        if (i >= probes.length) return pooled;
        if (i > 0 && gateCount(pooled) > 0) return pooled;
        // Later probes are optional recall: don't start one past
        // 25s elapsed (the merge waits on this chain).
        if (i > 0 && mbElapsed() > 25000) return pooled;
        return mbH5Api("/wefeed-h5api-bff/subject/search", "POST", JSON.stringify(probes[i])).then(function (d) {
          var items = Array.isArray(d.items) ? d.items : [];
          items.forEach(function (it) { if (it && it.subjectId != null && !poolIds[it.subjectId]) { poolIds[it.subjectId] = 1; pooled.push(it); } });
          return runProbe(i + 1);
        }).catch(function () { return runProbe(i + 1); });
      }
      return runProbe(0).then(function (items) {
        var subjects = [];
        var seenSubj = {};
        items.forEach(function (it) {
          if (!h5Matches(it) || seenSubj[it.subjectId]) return;
          seenSubj[it.subjectId] = 1;
          var y = it.year || "";
          if (!y && it.releaseDate) y = String(it.releaseDate).slice(0, 4);
          var rawT = String(it.title);
          var lang = "";
          for (var li = 0; li < MB_LANGS.length; li++) { if (rawT.toLowerCase().indexOf(MB_LANGS[li][0]) !== -1) { lang = MB_LANGS[li][1]; break; } }
          subjects.push({ subjectId: it.subjectId, title: h5BaseTitle(rawT), year: String(y).slice(0, 4), lang: lang, detailPath: it.detailPath, postTitle: String(it.postTitle || "") });
        });
        var matched = subjects.slice(0, 3);
        if (!matched.length) return [];
        var se = isTv ? (season || 1) : 0;
        var ep = isTv ? (episode || 1) : 0;
        return Promise.all(matched.map(function (s) {
          return mbPlayWithRoute(s, { origin: MB_H5_ORIGIN, detailPath: s.detailPath }, se, ep).then(function (streams) { return { subject: s, streams: streams }; })
            .catch(function () { return { subject: s, streams: [] }; });
        })).then(function (perSubject) { return mbFormatResults(perSubject, meta, isTv, se, ep); });
      });
    })();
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
  else if (set['ts'] || set['telesync'] || set['cam']) source = 'ts';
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
  var best = null, bestScore = 0, bestF = null;
  for (var k = 0; k < subs.length; k++) {
    var sf = osReleaseFeatures(subs[k].release);
    var sc = osScore(ff, sf);
    if (sc > bestScore) { bestScore = sc; best = subs[k]; bestF = sf; }
  }
  if (!best) return null;
  if (bestScore >= 4) return best;
  // CAM/TELESYNC releases carry no group and are often re-encoded, so
  // source+res is the whole signal: a same-resolution TS subtitle for a
  // TS file is the right class (the codec is only the re-encode, not
  // the timing). Accept that at 3; anything else still needs 4.
  if (bestScore === 3 && ff.source === 'ts' && bestF && bestF.source === 'ts' && ff.res && ff.res === bestF.res) return best;
  return null;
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
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg, subsState) {
  // Subtitles come ONLY from the Infinite Subtitles addon. One addon call
  // per title; the best subtitle for each row’s own release is attached
  // automatically. No direct SubDL/Wyzie/mirror calls from this provider.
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
    // Rows ready late: skip the attach entirely rather than risk
    // the phone kill for subtitles. Cleanup runs in every branch.
    if (MB_T0 && Date.now() - MB_T0 > 48000) return Promise.resolve(cleanup());
    // Done-flag: attach only if the pre-warmed addon call (started
    // at getStreams entry) already resolved; finished rows never
    // wait on the gist/addon.
    var adSubs = (subsState && subsState.done) ? subsState.value : null;
    if (adSubs && adSubs.length) {
      for (var i = 0; i < rows.length; i++) {
        var hit = osBestMatch(rows[i]._rel, adSubs);
        if (!hit) {
          var any = osBestAny(rows[i]._rel, adSubs);
          if (any && any.score >= 1) hit = any.sub;
        }
        if (hit) rows[i].subtitles = [{ id: String(hit.id), url: hit.url, lang: 'en' }];
      }
    }
    return Promise.resolve(cleanup());
  } catch (e) { return Promise.resolve(rows); }
}

// Quality rank (v1.1.19, 2026-12-17 fast-path; rank rules 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function movieboxQualityRank(q) {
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
function movieboxStickTier(r) {
  var q = movieboxQualityRank(r && r.quality);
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
function movieboxStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function movieboxSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = movieboxStickTier(a.r) - movieboxStickTier(b.r);
    if (d !== 0) return d;
    d = movieboxStickSize(a.r) - movieboxStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (movieboxStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function movieboxPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = movieboxQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, season, episode) {
  // Standalone by design: no dependency on any external addon/proxy.
  // Merge-all (v1.1.16, 2026-12-10, user order: "show all sources
  // together"): EVERY chain runs and its rows join one list, TV
  // first, each row labelled by its chain ("MovieBox TV" for TV,
  // "MovieBox" for the rest). Rows are deduped by URL across chains.
  // Fast-path (v1.1.19): TV + mobile + H5 start in PARALLEL with one
  // shared TMDB meta and are settle-collected in fixed chain order
  // (merged set identical to the old sequential merge, which needed
  // ~39s in sandbox). Gateway shares MB_TOKEN with mobile, so it
  // starts once mobile settles, inside a 32s start-deadline.
  MB_T0 = Date.now();
  var cfg = {
    osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
    subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
    subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined
  };
  try { loadTokenFile(); } catch (e) {} // subtitle token pre-warm
  var _mbImdbP = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY)
    ? fetch("https://api.themoviedb.org/3/" + (mediaType === "tv" ? "tv" : "movie") + "/" + tmdbId + "/external_ids?api_key=" + TMDB_API_KEY)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return (j && j.imdb_id) ? String(j.imdb_id) : null; })
        .catch(function () { return null; })
    : Promise.resolve(null);
  // Optional (subtitles only): done-flagged, never awaited.
  var imdbState = mbDoneFlag(_mbImdbP, null);
  var metaP = mbTmdb(tmdbId, mediaType);
  // Subtitle pre-warm: start the addon call as soon as the imdb id
  // lands, in parallel with the chains; applied via done-flag.
  var subsState = mbDoneFlag(_mbImdbP.then(function (imdb) {
    if (!imdb || cfg.osSubtitles === false) return [];
    return addonSubs(imdb, mediaType === "tv", season, episode, cfg);
  }).catch(function () { return []; }), []);

  var results = [null, null, null, null]; // TV, mobile, gateway, H5
  function track(idx, promise) {
    return Promise.resolve(promise).then(function (rows) {
      results[idx] = rows || [];
    }).catch(function () { results[idx] = []; });
  }
  var tvP = track(0, mbTvStreams(tmdbId, mediaType, season, episode, metaP));
  var mobileP = track(1, mbMobileStreams(tmdbId, mediaType, season, episode, metaP)).then(function () {
    // Gateway always runs after mobile on a healthy title (merge-all
    // preserved; sequential-after-mobile avoids the shared-token
    // race). Only a very slow mobile (>32s) skips it: at 15s the
    // region-blocked mobile chain routinely ate the gate and the
    // gateway chain that returns sandbox rows never started (0).
    if (mbElapsed() < 32000) {
      return track(2, mbDirectStreams(tmdbId, mediaType, season, episode, undefined, undefined, metaP));
    }
    results[2] = [];
    return null;
  });
  var h5P = track(3, mbH5Streams(tmdbId, mediaType, season, episode, metaP));

  // Settle-collect every started chain (merge-all); speed is
  // bounded by the parallel start and the start-deadlines inside
  // each chain, never by polling a started chain.
  return Promise.all([tvP, mobileP, h5P]).then(function () {
    var _imdbId = imdbState.done ? imdbState.value : null;
    var merged = [], seen = {};
    function collect(rows) {
      (rows || []).forEach(function (r) {
        if (!r || !r.url) return;
        // Dedupe by URL path, not the full URL: the TV chain mints
        // fresh signed query params (?sign=...) on every play-info
        // call, so the same file gets a different full URL each
        // time. The path identifies the file.
        var key = String(r.url).split("?")[0];
        if (seen[key]) return;
        seen[key] = 1;
        merged.push(r);
      });
    }
    results.forEach(collect); // fixed chain order: TV, mobile, gateway, H5
    return osAttachSubtitles(movieboxSortByQuality(merged).slice(0, 40), _imdbId, mediaType === "tv", season, episode, cfg, subsState)
      .then(movieboxPrefixQuality);
  }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.MovieBoxScraperModule = { getStreams: getStreams };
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
