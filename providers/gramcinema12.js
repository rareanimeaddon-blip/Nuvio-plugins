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



var _0x1c6b03=_0x199d;(function(_0x18ce7f,_0x4cf4d0){var _0x1dff7c={_0x16691d:0x16f,_0x5d7b3e:0x164,_0x2c65ce:0x131,_0x961a84:0x12d,_0x26bce6:0x149,_0x3e024a:0x123,_0x26c984:0x121},_0x566082=_0x199d,_0x3e9f08=_0x18ce7f();while(!![]){try{var _0x2b552e=-parseInt(_0x566082(_0x1dff7c._0x16691d))/0x1+parseInt(_0x566082(_0x1dff7c._0x5d7b3e))/0x2+parseInt(_0x566082(0x15f))/0x3*(-parseInt(_0x566082(0x166))/0x4)+-parseInt(_0x566082(_0x1dff7c._0x2c65ce))/0x5*(parseInt(_0x566082(_0x1dff7c._0x961a84))/0x6)+parseInt(_0x566082(_0x1dff7c._0x26bce6))/0x7+parseInt(_0x566082(_0x1dff7c._0x3e024a))/0x8*(-parseInt(_0x566082(_0x1dff7c._0x26c984))/0x9)+parseInt(_0x566082(0x13b))/0xa;if(_0x2b552e===_0x4cf4d0)break;else _0x3e9f08['push'](_0x3e9f08['shift']());}catch(_0x421f21){_0x3e9f08['push'](_0x3e9f08['shift']());}}}(_0x5eb7,0x777dd));function _0x199d(_0x4e437c,_0x3381ec){_0x4e437c=_0x4e437c-0x11f;var _0x5eb7c3=_0x5eb7();var _0x199d71=_0x5eb7c3[_0x4e437c];if(_0x199d['zDDrKW']===undefined){var _0x272c05=function(_0x48819b){var _0x381195='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';var _0x2abbc7='',_0x4b7d49='';for(var _0x3042d4=0x0,_0x13949c,_0x54d5f7,_0x3ae674=0x0;_0x54d5f7=_0x48819b['charAt'](_0x3ae674++);~_0x54d5f7&&(_0x13949c=_0x3042d4%0x4?_0x13949c*0x40+_0x54d5f7:_0x54d5f7,_0x3042d4++%0x4)?_0x2abbc7+=String['fromCharCode'](0xff&_0x13949c>>(-0x2*_0x3042d4&0x6)):0x0){_0x54d5f7=_0x381195['indexOf'](_0x54d5f7);}for(var _0x1aa0f4=0x0,_0x3e7692=_0x2abbc7['length'];_0x1aa0f4<_0x3e7692;_0x1aa0f4++){_0x4b7d49+='%'+('00'+_0x2abbc7['charCodeAt'](_0x1aa0f4)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x4b7d49);};_0x199d['RiIAxi']=_0x272c05,_0x199d['WkuLtg']={},_0x199d['zDDrKW']=!![];}var _0x24fbdb=_0x5eb7c3[0x0],_0x1aecd0=_0x4e437c+_0x24fbdb,_0x39d319=_0x199d['WkuLtg'][_0x1aecd0];return!_0x39d319?(_0x199d71=_0x199d['RiIAxi'](_0x199d71),_0x199d['WkuLtg'][_0x1aecd0]=_0x199d71):_0x199d71=_0x39d319,_0x199d71;}
// v1.1.4: CinemaTV token rotation (settings + gist cinemaTvToken/2/3, round-robin per title + 429 fallback to next token); genLink cap 3 per title; Infinite Subtitles addon-only attach (osAttachSubtitles);
// rows carry no own subtitles today, so the addon subtitle is the
// first subtitle these rows ever get (overwrites nothing).
// --- Token-file fallback (added 2026-10-22) -------------------------
// The webOS TV app has NO settings UI, so SCRAPER_SETTINGS is always
// empty there. When (and only when) the settings token is missing,
// fetch the user's own token file (a secret gist only they control)
// and use its values. Settings always win; the file is cached for the
// session. Empty URL = fallback disabled.
var TOKEN_FILE_URL = "https://gist.githubusercontent.com/rareanimeaddon-blip/6fc363ac74cb8921d61c07a2c6bb59d6/raw/gistfile1.txt";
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
function fileToken(key) {
  try { if (_fileTokens && _fileTokens[key]) return String(_fileTokens[key]).trim(); } catch (e) {}
  return "";
}
// ---------------------------------------------------------------------

function getToken() {
  try {
    if (typeof global !== "undefined" && global.SCRAPER_SETTINGS && global.SCRAPER_SETTINGS.cinemaTvToken)
      return Promise.resolve(String(global.SCRAPER_SETTINGS.cinemaTvToken).trim());
    if (typeof window !== "undefined" && window.SCRAPER_SETTINGS && window.SCRAPER_SETTINGS.cinemaTvToken)
      return Promise.resolve(String(window.SCRAPER_SETTINGS.cinemaTvToken).trim());
  } catch (e) {}
  return loadTokenFile().then(function (j) { return j && j.cinemaTvToken ? String(j.cinemaTvToken).trim() : ""; });
}
// ---- CinemaTV token rotation (added 2026-11-29, v1.1.4) -------------
// 3 user tokens (settings + gist cinemaTvToken/2/3), each with its own
// 100 genLink/day quota. Round-robin per title so no single token takes
// the whole load; a 429 on one token retries the same file with the next
// token in the list. Works with 1, 2 or 3 tokens. Pure JS, no timers,
// no TextEncoder/WebCrypto.
var _gramRotIdx = 0;
function getCinemaTokens() {
  var list = [];
  function pushTok(t) { try { t = String(t || '')['trim'](); if (t && list['indexOf'](t) === -1) list['push'](t); } catch (e) {} }
  try {
    if (typeof global !== 'undefined' && global.SCRAPER_SETTINGS && global.SCRAPER_SETTINGS.cinemaTvToken) pushTok(global.SCRAPER_SETTINGS.cinemaTvToken);
    if (typeof window !== 'undefined' && window.SCRAPER_SETTINGS && window.SCRAPER_SETTINGS.cinemaTvToken) pushTok(window.SCRAPER_SETTINGS.cinemaTvToken);
  } catch (e) {}
  return loadTokenFile().then(function (j) {
    if (j) { pushTok(j.cinemaTvToken); pushTok(j.cinemaTvToken2); pushTok(j.cinemaTvToken3); }
    return list;
  }).catch(function () { return list; });
}
// v1.1.6 draft: a dead/expired primary token no longer stops the chain.
// Search and genLink both fall through to the next token on 401/403/429
// (and on a genLink body that says the token/quota is the problem).
// Other failures keep today's behaviour, so a missing file does not burn
// every token. No timers, pure JS.
function gramTokenProblem(m) {
  m = String(m || '').toLowerCase();
  return m.indexOf('401') !== -1 || m.indexOf('403') !== -1 || m.indexOf('429') !== -1 ||
    m.indexOf('unauthorized') !== -1 || m.indexOf('expired') !== -1 ||
    m.indexOf('quota') !== -1 || m.indexOf('limit reached') !== -1 || m.indexOf('invalid token') !== -1;
}
function gramOrder(tokens, startIdx) {
  var order = [startIdx];
  for (var j = 0; j < tokens['length']; j++) { if (j !== startIdx) order['push'](j); }
  return order;
}
function gramHeaders(headersTemplate, token) {
  var h = {};
  for (var k in headersTemplate) h[k] = headersTemplate[k];
  try { h['Authorization'] = _0x199d(0x14c) + token; } catch (e) { h['Authorization'] = 'Bearer ' + token; }
  return h;
}
function gramSearchJson(url, headersTemplate, tokens, startIdx) {
  var order = gramOrder(tokens, startIdx);
  function tryAt(pos) {
    return fetchJson(url, {'headers': gramHeaders(headersTemplate, tokens[order[pos]])}).then(function (res) { return res; }, function (e) {
      var m = '';
      try { m = String((e && e['message']) || e); } catch (e2) {}
      if (gramTokenProblem(m) && pos + 1 < order['length']) return tryAt(pos + 1);
      throw e;
    });
  }
  return tryAt(0);
}
function gramGenLinkJson(url, headersTemplate, tokens, startIdx) {
  var order = gramOrder(tokens, startIdx);
  function tryAt(pos) {
    if (pos >= order['length']) return Promise['resolve'](null);
    return fetchJson(url, {'headers': gramHeaders(headersTemplate, tokens[order[pos]])}).then(function (res) {
      if (res && res['success'] && res['url']) return res;
      var m = '';
      try { m = String((res && (res['message'] || res['error'])) || ''); } catch (e) {}
      if (gramTokenProblem(m) && pos + 1 < order['length']) return tryAt(pos + 1);
      return res;
    }, function (e) {
      var m = '';
      try { m = String((e && e['message']) || e); } catch (e2) {}
      if (gramTokenProblem(m)) return tryAt(pos + 1);
      return null;
    });
  }
  return tryAt(0);
}
function formatBytes(_0x3042d4){var _0x56ef83={_0x5009d7:0x124,_0x58f728:0x15a,_0x5b9229:0x14f},_0x2f89b1=_0x199d;if(!_0x3042d4||_0x3042d4==0x0)return'Unknown';var _0x13949c=0x400,_0x54d5f7=['Bytes','KB','MB','GB','TB'],_0x3ae674=Math[_0x2f89b1(_0x56ef83._0x5009d7)](Math[_0x2f89b1(_0x56ef83._0x58f728)](_0x3042d4)/Math['log'](_0x13949c));return parseFloat((_0x3042d4/Math['pow'](_0x13949c,_0x3ae674))[_0x2f89b1(_0x56ef83._0x5b9229)](0x2))+'\x20'+_0x54d5f7[_0x3ae674];}function _0x5eb7(){var _0x1e488c=['ihWG8j+rGE+4JYbPtufy','nJuZmdm4tgv3ANDO','u0nsqvbfuL9trvrusu5huW','mty5mdu2tNrbzgnz','Edi2na','C29YDa','BMfTzq','qufdidCUmq','ihWG8j+oPsa','8j+oNU+4JYbnudq','Ahr0Chm6lY9IB2XSExDVB2qUzxuUB3jNlW','qufdidiUma','ntqZmdKWB3z2BM1m','rhvHBc1bDwrPBW','w0nPBMvTyvrwxsbgzxrJAcbgywLSzwq6ia','C2XPy2u','C2vYAwvZ','zMLSDgvY','zxjYB3i','zxHWB3j0CW','iokaOIa','ywXS','Dg9vChbLCKnHC2u','nZC0wvzAsuDq','kI8Q','odu3odr1vhvUyNK','zMXVB3i','w0nPBMvTyvrwxsboBYb0B2TLBIbMB3vUzcbPBIbZzxr0Aw5NCYeGugXLyxnLignVBMzPz3vYzsbhCMfTq2LUzw1HihnLDhrPBMDZlG','8j+uLYbhCMfTq2LUzw1HiokaOIa','zM9YrwfJAa','sers','DgvZDa','C3vIC3rYAw5N','w0nPBMvTyvrwxsbfCNjVCJOG','mJe2mfa','mJa5odKZmMHPt1zhsG','ywfJmJa','vgfTAwW','rerqiduUmq','nwrwwe9HBW','Dgv4Da','veDblunetG','Dw5KzwzPBMvK','Dg9mB3DLCKnHC2u','sersmtaR','DhjPBq','BwvZC2fNzq','vhj1zuHeidCUmq','rw5NBgLZAa','mtKXmdeYmJb4vvvmt3m','sersmta','sevwqYb4mJy1','Aw5KzxHpzG','BgvUz3rO','AgvHzgvY','DgL0Bgu','Ahr0Chm6lY90z2eTAgqUyxbPlMHHC2HOywnRzxjZlMnVBs9TAxHFBwvKAwfFzMLSzxmVC2vHCMnOp3e9','jtiW','Bwf0y2G','v0vclurm','Ahr0Chm6lY90z2eTAgqUyxbPlMHHC2HOywnRzxjZlMnVBs9Nzw5mAw5Rp3r5Cgu9BwL4x21LzgLHjMLKpq','ihWG','DhzFCMvZDwX0CW','nJy4odaXmhDqq2PfCa','BwfW','y2LUzw1HvhzuB2TLBG','qMvHCMvYia','mta4mfa','DxjS','Dg9gAxHLza','zMLSzv9Uyw1L','ywfJ','y2f0y2G','mJe2mha','C3bSAxq','w0nPBMvTyvrwxsboBYb0B2TLBIbHDMfPBgfIBguSigfIB3j0Aw5NigDLDfn0CMvHBxm','CMvWBgfJzq','CMvZB2X2zq','ChvZAa','w0nPBMvTyvrwxsbfCNjVCIbJAgvJA2LUzYbZzxr0Aw5NCYbWyw5LBdO','Bg9N','ihWG8j+sVIa','Bw92Awu','x3jLC1DLAwDODa','8j+uHIaXmejPDa','nJnwtu1pzw4','sfruuca','DgHLBG','AM9PBG'];_0x5eb7=function(){return _0x1e488c;};return _0x5eb7();}function fetchJson(_0x1aa0f4,_0x3e7692){var _0x47b830={_0x5a66e7:0x175},_0xd24dd5={_0xd421a9:0x160},_0x4f1a68=_0x199d;return console['log']('[CinemaTV]\x20Fetching:\x20'+_0x1aa0f4),fetch(_0x1aa0f4,_0x3e7692||{})['then'](function(_0x1d8111){var _0x5e8072=_0x199d;if(!_0x1d8111['ok'])throw new Error(_0x5e8072(_0xd24dd5._0xd421a9)+_0x1d8111['status']);return _0x1d8111['json']();})[_0x4f1a68(0x152)](function(_0x47bbc0){var _0x40b7f8=_0x4f1a68;console[_0x40b7f8(_0x47b830._0x5a66e7)](_0x40b7f8(0x171)+_0x47bbc0[_0x40b7f8(0x138)]);throw _0x47bbc0;});}function makeStream(_0x34124b,_0x57f14b,_0x4c8df1,_0x4cdc1a,_0xmediaTitle,_0xseasonNum,_0xepisodeNum){var _0x3e8153={_0x247a8e:0x14d,_0x1e782a:0x12f,_0x8d8ed5:0x13a,_0x3215f9:0x156,_0x17719d:0x137,_0xa1fbaf:0x12c,_0x308548:0x15b,_0x1b72bb:0x129,_0x4befac:0x13c,_0x2aaa3e:0x158,_0x309be3:0x13f,_0x45a91a:0x16c,_0x36f88e:0x13e,_0x47122f:0x139,_0x22944d:0x13e,_0x497d40:0x16a,_0x3db50f:0x130,_0x4a9d87:0x145,_0x27176c:0x129,_0x350162:0x129,_0x38b552:0x145,_0xa4810d:0x133,_0x1d1a8f:0x126,_0x3105b7:0x147},_0x529be3={_0x22fe6c:0x120},_0x4709e2=_0x199d,_0x27b0fb='';try{_0x27b0fb=decodeURIComponent(_0x57f14b)+'\x20'+_0x34124b;}catch(_0x3183f7){_0x27b0fb=_0x57f14b+'\x20'+_0x34124b;}var _0x378a0c=_0x27b0fb[_0x4709e2(0x135)](),_0x7a7df6=/[\s\.\-\+\[\]_\(\)\|]+/g,_0x308a7d=_0x378a0c['replace'](_0x7a7df6,''),_0x3dd72a=_0x4709e2(_0x3e8153._0x247a8e);if(/2160p|4k|uhd/i['test'](_0x378a0c))_0x3dd72a='2160P';else{if(/1080p/i['test'](_0x378a0c))_0x3dd72a='1080P';else{if(/720p/i['test'](_0x378a0c))_0x3dd72a='720P';else{if(/480p/i[_0x4709e2(0x129)](_0x378a0c))_0x3dd72a='480P';}}}var _0x528b99='Dual-Audio',_0x4ca506=/hindi/i['test'](_0x378a0c),_0xbb4795=/(english|eng)/i[_0x4709e2(0x129)](_0x378a0c),_0x35ebd9=/tamil/i['test'](_0x378a0c),_0x4034d6=/telugu/i['test'](_0x378a0c),_0xdb86ad=0x0;if(_0x4ca506)_0xdb86ad++;if(_0xbb4795)_0xdb86ad++;if(_0x35ebd9)_0xdb86ad++;if(_0x4034d6)_0xdb86ad++;if(/(multi|multi\-audio|multi\.audio)/i['test'](_0x378a0c)||_0xdb86ad>=0x3)_0x528b99='Multi-Audio';else{if(/(dual|dual\-audio|dual\.audio|dubbed)/i['test'](_0x378a0c)||_0xdb86ad===0x2)_0x528b99=_0x4709e2(0x170);else{if(_0xdb86ad===0x1){if(_0x4ca506)_0x528b99='Hindi';else{if(_0x35ebd9)_0x528b99=_0x4709e2(_0x3e8153._0x1e782a);else{if(_0x4034d6)_0x528b99='Telugu';else{if(_0xbb4795)_0x528b99=_0x4709e2(_0x3e8153._0x8d8ed5);}}}}}}var _0x170071=_0x34124b[_0x4709e2(_0x3e8153._0x3215f9)](/\.(mkv|mp4|avi)$/i,'')['replace'](/\./g,'\x20'),_0x31079d='',_0x56ddc6=_0x170071[_0x4709e2(0x144)](/\b(S\d{1,2}\s*E\d{1,2})\b/i);if(_0x56ddc6){_0x31079d='\x20|\x20'+_0x56ddc6[0x1]['toUpperCase']()[_0x4709e2(0x156)](/\s+/g,'');var _0x285c14=_0x170071[_0x4709e2(0x135)]()['indexOf'](_0x56ddc6[0x0]['toLowerCase']());if(_0x285c14>0x0)_0x170071=_0x170071['substring'](0x0,_0x285c14);}var _0x1b557b='',_0x4e4e43=_0x170071['match'](/\b(19|20)\d{2}\b/);if(_0x4e4e43){_0x1b557b=_0x4e4e43[0x0];var _0xe93330=_0x170071['indexOf'](_0x1b557b);if(_0xe93330>0x0)_0x170071=_0x170071[_0x4709e2(0x12a)](0x0,_0xe93330);}_0x170071=_0x170071['replace'](/AMZN|WEB\-DL|WEB|DL|AVC|x264|x265|HEVC|STAN|WEBRip|SDR|10bit|iTunes|HQ|HDRip|BluRay|6CH|Dual|Audio|Hindi|English|Tamil|Telugu|720p|1080p|2160p|4k/gi,'')[_0x4709e2(0x156)](/[-_()\[\]|]/g,'\x20')['replace'](/\s+/g,'\x20')[_0x4709e2(_0x3e8153._0x17719d)](),_0x170071=_0x170071[_0x4709e2(0x156)](/\b\w/g,function(_0x2d6e4d){var _0x487b4c=_0x4709e2;return _0x2d6e4d[_0x487b4c(_0x529be3._0x22fe6c)]();});var _0x5c4d42=_0x3dd72a===_0x4709e2(_0x3e8153._0xa1fbaf)?'🌟':'💎',_0x4d7682=_0x5c4d42+'\x20'+_0x3dd72a+'\x20|\x20🌍\x20'+_0x528b99+_0x4709e2(_0x3e8153._0x308548)+(_0x4cdc1a||'N/A'),_0x329b68='',_0x56a9ad=![];if(/hdr10\+|hdr10p/i['test'](_0x378a0c))_0x329b68=_0x4709e2(0x136),_0x56a9ad=!![];else{if(/hdr10/i[_0x4709e2(_0x3e8153._0x1b72bb)](_0x378a0c))_0x329b68=_0x4709e2(_0x3e8153._0x4befac),_0x56a9ad=!![];else/hdr(?!ip)/i['test'](_0x378a0c)&&(_0x329b68=_0x4709e2(0x128),_0x56a9ad=!![]);}var _0x3eaeb9=/10bit/i[_0x4709e2(_0x3e8153._0x1b72bb)](_0x378a0c)?_0x4709e2(0x15e):'',_0x545fb3=/(dv|dolby\s*vision|dolbyvision)/i[_0x4709e2(0x129)](_0x378a0c)?'🕵️‍♀️\x20DV':'',_0x51a343=/bluray/i['test'](_0x378a0c),_0x40f45b=_0x4709e2(0x167);if(/(hevc|x265|265|h265)/i[_0x4709e2(0x129)](_0x378a0c))_0x40f45b='HEVC\x20x265';else{if(/(x264|264|h264)/i['test'](_0x378a0c))_0x40f45b='x264';else _0x3dd72a==='2160P'&&(_0x40f45b=_0x4709e2(0x13d));}var _0x236a43=[];if(_0x329b68)_0x236a43[_0x4709e2(_0x3e8153._0x2aaa3e)](_0x329b68);if(_0x3eaeb9)_0x236a43[_0x4709e2(0x158)](_0x3eaeb9);if(_0x51a343)_0x236a43['push']('📀\x20BluRay');if(_0x545fb3)_0x236a43['push'](_0x545fb3);var _0x362c42='';if(_0x236a43[_0x4709e2(_0x3e8153._0x309be3)]>0x0){var _0x96895=_0x56a9ad?'⚡\x20':'';_0x362c42=_0x96895+_0x236a43[_0x4709e2(0x162)](_0x4709e2(0x177))+_0x4709e2(0x16b)+_0x40f45b;}else _0x362c42='🎥\x20'+_0x40f45b;var _0x2d9bd4='🎞️\x20MKV';if(/\bmp4\b/i[_0x4709e2(_0x3e8153._0x1b72bb)](_0x378a0c))_0x2d9bd4=_0x4709e2(_0x3e8153._0x45a91a);var _0x3641e3='AAC\x205.1',_0x3ed155=/atmos/i['test'](_0x378a0c);if(_0x308a7d[_0x4709e2(_0x3e8153._0x36f88e)]('ddp51')!==-0x1||_0x308a7d['indexOf']('eac351')!==-0x1||_0x308a7d['indexOf']('dd51')!==-0x1)_0x3641e3='DDP\x205.1';else{if(_0x308a7d[_0x4709e2(0x13e)]('truehd71')!==-0x1)_0x3641e3=_0x4709e2(_0x3e8153._0x47122f);else{if(_0x308a7d[_0x4709e2(_0x3e8153._0x22944d)]('aac71')!==-0x1)_0x3641e3=_0x4709e2(_0x3e8153._0x497d40);else(_0x308a7d[_0x4709e2(0x13e)](_0x4709e2(0x12e))!==-0x1||_0x308a7d['indexOf'](_0x4709e2(0x151))!==-0x1)&&(_0x3641e3=/aac\s*5\.1/i['test'](_0x378a0c)?'AAC\x205.1':_0x4709e2(0x16e));}}(/ddp\s*5\s*1/i[_0x4709e2(_0x3e8153._0x1b72bb)](_0x378a0c)||/ddp5\.1/i['test'](_0x378a0c))&&(_0x3641e3=_0x4709e2(_0x3e8153._0x3db50f));var _0xf1a207=_0x3ed155?'\x20•\x20🔊\x20Atmos':'',_0xc3d31c=_0x2d9bd4+'\x20|\x20🎧\x20'+_0x3641e3+_0xf1a207+'\x20|',_0xaf9143=_0x4709e2(_0x3e8153._0x4a9d87);if(_0x51a343)_0xaf9143='BluRay';else{if(/hdrip/i[_0x4709e2(_0x3e8153._0x27176c)](_0x378a0c))_0xaf9143='HDRip';else{if(/webrip/i[_0x4709e2(_0x3e8153._0x1b72bb)](_0x378a0c))_0xaf9143='WEB-Rip';else/(webdl|web\-dl|itunes|amzn)/i[_0x4709e2(_0x3e8153._0x350162)](_0x378a0c)&&(_0xaf9143=_0x4709e2(_0x3e8153._0x38b552));}}var _0x12c433='CDN1',_0x3bf275=_0x57f14b['match'](/cdn(\d+)/i);if(_0x3bf275)_0x12c433='CDN'+_0x3bf275[0x1];else _0x57f14b['indexOf']('tga-hd')!==-0x1&&(_0x12c433=_0x4709e2(_0x3e8153._0xa4810d));var _0x42a396=/imax/i['test'](_0x378a0c)?_0x4709e2(0x163):'',_0x3ad39f=_0x4709e2(_0x3e8153._0x1d1a8f)+_0x12c433+'\x20|\x20☁️\x20'+_0xaf9143+_0x42a396,_0x644a15='GramCinema\x20|\x20'+_0x3dd72a+_0x4709e2(_0x3e8153._0x3105b7)+_0x528b99,_0x176aa3='🎬\x20'+_0x170071+(_0x1b557b?'\x20-\x20('+_0x1b557b+')':'')+_0x31079d+'\x0a'+_0x4d7682+'\x0a'+_0x362c42+'\x0a'+_0xc3d31c+'\x0a'+_0x3ad39f;var _0xfmtLabel=formatStreamLabel({source:'GramCinema',title:_0xmediaTitle,quality:_0x3dd72a,season:_0xseasonNum,episode:_0xepisodeNum,audio:_0x528b99,size:(_0x4cdc1a&&_0x4cdc1a!=='Unknown'?_0x4cdc1a:undefined),server:_0x12c433,url:_0x57f14b});return{'name':_0xfmtLabel,'title':_0xfmtLabel,'size':_0x176aa3,'quality':_0x3dd72a,'url':_0x57f14b[_0x4709e2(0x156)](/ /g,_0x4709e2(0x143)),'behaviorHints':{'notWebReady':!![],'proxyHeaders':{'request':{'Referer':_0x4c8df1||_0x4709e2(0x16d)}}},'_releaseTitle':_0x34124b};}// __STREAM_LABEL_FORMATTER__ v2: one-line emoji label for every stream.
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
function getStreams(_0x238989,_0x2242d2,_0x251aec,_0x1ed877){var _0x457f02={_0x1eca4f:0x15c},_0x20754b={_0x5cd093:0x173,_0x13f0c7:0x161},_0x2aa917={_0x587582:0x12b,_0x154a3c:0x138},_0x459333={_0x45acde:0x14c},_0x353120=_0x199d;console['log']('[Hashhackers]\x20getStreams:\x20'+_0x238989+'\x20|\x20Type:\x20'+_0x2242d2);if(_0x2242d2!==_0x353120(_0x457f02._0x1eca4f)&&_0x2242d2!=='tv'&&_0x2242d2!=='series')return Promise[_0x353120(0x157)]([]);return getCinemaTokens()['then'](function(_0x49c4c6){var _0x4bc7b0=_0x353120;if(!_0x49c4c6||!_0x49c4c6['length'])return console['error'](_0x4bc7b0(0x155)),[];var _gramTokensLocal=_0x49c4c6,_gramPrimaryLocal=_gramRotIdx++%_0x49c4c6['length'];_0x49c4c6=_0x49c4c6[_gramPrimaryLocal];var _0x4af95b=_0x2242d2==='tv'||_0x2242d2===_0x4bc7b0(_0x20754b._0x5cd093),_0x5def22=String(_0x238989)['indexOf']('tt')===0x0,_0x3aae38=_0x5def22?'https://api.themoviedb.org/3/find/'+_0x238989+'?api_key=d131017ccc6e5462a81c9304d21476de&external_source=imdb_id&language=en-US':'https://api.themoviedb.org/3/'+(_0x4af95b?'tv':'movie')+'/'+_0x238989+'?api_key=d131017ccc6e5462a81c9304d21476de&language=en-US';return fetchJson(_0x3aae38)[_0x4bc7b0(_0x20754b._0x13f0c7)](function(_0x43dba6){var _0x4cacab={_0x3a98ba:0x174,_0x3f5272:0x168,_0x24ee63:0x127},_0x2539d0={_0x3e2fa7:0x146},_0x1f96cd={_0x18e031:0x150},_0x5942fa=_0x4bc7b0,_0x2d04fa;_0x5def22?_0x2d04fa=_0x4af95b?_0x43dba6[_0x5942fa(0x148)]&&_0x43dba6['tv_results'][0x0]:_0x43dba6['movie_results']&&_0x43dba6['movie_results'][0x0]:_0x2d04fa=_0x43dba6;if(!_0x2d04fa)return[];var _0x21dfd6=_0x4af95b?_0x2d04fa[_0x5942fa(0x169)]:_0x2d04fa[_0x5942fa(0x141)],_0x29355f=_0x4af95b?_0x2d04fa['first_air_date']:_0x2d04fa['release_date'],_0x392c10=_0x29355f?_0x29355f[_0x5942fa(0x154)]('-')[0x0]:'',_0x342cb4=_0x21dfd6+'\x20'+_0x392c10;if(_0x4af95b&&_0x251aec!==void 0x0&&_0x1ed877!==void 0x0){var _0x26c796=_0x251aec<0xa?'0'+_0x251aec:''+_0x251aec,_0x2746bf=_0x1ed877<0xa?'0'+_0x1ed877:''+_0x1ed877;_0x342cb4+='\x20S'+_0x26c796+'E'+_0x2746bf;}var _0x2e80ad=encodeURIComponent(_0x342cb4['trim']()),_0x24f8fa={'User-Agent':'Mozilla/5.0\x20(iPhone;\x20CPU\x20iPhone\x20OS\x2018_7\x20like\x20Mac\x20OS\x20X)\x20AppleWebKit/605.1.15\x20(KHTML,\x20like\x20Gecko)\x20Version/26.0.1\x20Mobile/15E148\x20Safari/604.1','Accept':_0x5942fa(0x122),'Authorization':_0x5942fa(_0x459333._0x45acde)+_0x49c4c6,'Origin':'https://bollywood.eu.org','Referer':'https://bollywood.eu.org/'},_0x456e3b=_0x5942fa(0x142)+_0x2e80ad+'&page=1';return gramSearchJson(_0x456e3b,_0x24f8fa,_gramTokensLocal,_gramPrimaryLocal)[_0x5942fa(0x161)](function(_0x1dda15){var _0x47836c={_0x373a1a:0x15d},_0x4647f4={_0x12856f:0x15d},_0x388a20={_0x393800:0x141,_0x58aa35:0x15d},_0x465356=_0x5942fa,_0x38af0a=_0x1dda15['files']||[],_0x58562e=_0x38af0a['filter'](function(_0x17a79e){var _0xb7a4d0=_0x199d,_0x3ef857=_0x17a79e[_0xb7a4d0(_0x1f96cd._0x18e031)]['toLowerCase']()['trim']();return/\.(mkv|mp4)$/[_0xb7a4d0(0x129)](_0x3ef857);});if(_0x58562e[_0x465356(0x13f)]===0x0)return[];var _0x4a9dda=gcPickFiles(_0x58562e),_0x2bcd51=_0x4a9dda[_0x465356(0x14a)](function(_0x2f4bf1){var _0x2e2c63={_0x4edc12:0x14e},_0x3a1ceb=_0x465356;return gramGenLinkJson(_0x3a1ceb(_0x2539d0._0x3e2fa7)+_0x2f4bf1['id'],_0x24f8fa,_gramTokensLocal,_gramPrimaryLocal)['then'](function(_0x168f49){var _0x2a43e2=_0x3a1ceb;if(_0x168f49&&_0x168f49['success']&&_0x168f49['url']){var _0x4518d4=formatBytes(parseInt(_0x2f4bf1['file_size']));return makeStream(_0x2f4bf1['file_name'],_0x168f49[_0x2a43e2(_0x2e2c63._0x4edc12)],'https://bollywood.eu.org/',_0x4518d4,_0x21dfd6,_0x251aec,_0x1ed877);}return null;})['catch'](function(){return null;});});return Promise[_0x465356(0x11f)](_0x2bcd51)[_0x465356(0x161)](function(_0x206faa){var _0x2daad1=_0x465356,_0x12d18d=_0x206faa[_0x2daad1(_0x4cacab._0x3a98ba)](function(_0x4f9c86){return _0x4f9c86!==null;});return _0x12d18d['forEach'](function(_0x1d68ed){var _0x50c626=_0x2daad1,_0x51cd84=(_0x1d68ed[_0x50c626(_0x388a20._0x393800)]||'')['toLowerCase']();if(_0x51cd84['indexOf'](_0x50c626(0x153))!==-0x1||_0x51cd84['indexOf']('4k')!==-0x1)_0x1d68ed['_resWeight']=0x4;else{if(_0x51cd84[_0x50c626(0x13e)]('1080p')!==-0x1)_0x1d68ed[_0x50c626(_0x388a20._0x58aa35)]=0x3;else{if(_0x51cd84[_0x50c626(0x13e)]('720p')!==-0x1)_0x1d68ed['_resWeight']=0x2;else _0x1d68ed['_resWeight']=0x1;}}}),_0x12d18d[_0x2daad1(_0x4cacab._0x3f5272)](function(_0x43e32a,_0x32b70a){var _0x38ea33=_0x2daad1;return _0x32b70a['_resWeight']-_0x43e32a[_0x38ea33(_0x4647f4._0x12856f)];}),_0x12d18d[_0x2daad1(_0x4cacab._0x24ee63)](function(_0x8e9bb2){var _0x2f865d=_0x2daad1;delete _0x8e9bb2[_0x2f865d(_0x47836c._0x373a1a)];}),_0x12d18d;});});})['catch'](function(_0x141460){var _0x3a326d=_0x4bc7b0;return console[_0x3a326d(0x175)](_0x3a326d(_0x2aa917._0x587582)+_0x141460[_0x3a326d(_0x2aa917._0x154a3c)]),[];});});}function onSettings(){var _0x5ddc9e={_0xf32243:0x157,_0x5625af:0x140},_0xa0e3b8=_0x199d;return Promise[_0xa0e3b8(_0x5ddc9e._0xf32243)]([{'type':_0xa0e3b8(_0x5ddc9e._0x5625af),'label':'GramCinema\x20Configuration'},{'type':_0xa0e3b8(0x132),'isPassword':!![],'key':_0xa0e3b8(0x14b),'label':'CinemaTV\x20Token','placeholder':'Enter\x20token\x20here...','description':'Provide\x20the\x20authorization\x20token\x20required\x20to\x20access\x20CinemaTV\x20links.'}]);}function _setting(cfg, key) {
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
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg) {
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
    return addonSubs(imdbId, isSeries, season, episode, cfg).then(function (adSubs) {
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

// Fire Stick compat (2026-12-24): cap-3 selection used to take the first
// 3 files unsorted (often 2160p HEVC huge mkv = stick falls). Pick best
// stick row (1080p/720p x264 smallest) + highest quality + next stick row.
// TV keeps return order; phone re-sorts by quality prefix (unchanged).
function gcStickTierName(name, sizeBytes) {
  var t = String(name || "");
  var q = /2160p|4k|uhd/i.test(t) ? 2160 : /1080p/i.test(t) ? 1080 : /720p/i.test(t) ? 720 : /480p/i.test(t) ? 480 : 0;
  var heavy = /hevc|x265|h\.?265|av1|10\s*-?bit/i.test(t);
  var light = /x264|h\.?264|\bavc\b/i.test(t);
  if (q >= 2160) return heavy ? 9 : 8;
  if (q >= 1080) return light ? 0 : heavy ? 5 : 2;
  if (q >= 720) return light ? 1 : heavy ? 6 : 3;
  if (q > 0) return 4;
  return 7;
}
function gcPickFiles(files) {
  var arr = (files || []).slice();
  var byStick = arr.slice().sort(function (a, b) {
    var d = gcStickTierName(a.file_name) - gcStickTierName(b.file_name);
    if (d !== 0) return d;
    return (parseInt(a.file_size, 10) || 1e12) - (parseInt(b.file_size, 10) || 1e12);
  });
  var byQuality = arr.slice().sort(function (a, b) {
    return gramcinemaQualityRank(/2160p|4k/i.test(b.file_name) ? "2160p" : /1080p/i.test(b.file_name) ? "1080p" : /720p/i.test(b.file_name) ? "720p" : "480p")
         - gramcinemaQualityRank(/2160p|4k/i.test(a.file_name) ? "2160p" : /1080p/i.test(a.file_name) ? "1080p" : /720p/i.test(a.file_name) ? "720p" : "480p");
  });
  var out = [], seen = {};
  [byStick[0], byQuality[0], byStick[1], byStick[2], byQuality[1]].forEach(function (f) {
    if (f && !seen[f.id] && out.length < 3) { seen[f.id] = 1; out.push(f); }
  });
  return out;
}
function gcStickSortRows(rows) {
  var sorted = (rows || []).slice().sort(function (a, b) {
    return gcStickTierName((a && a._releaseTitle) || (a && a.size) || "") - gcStickTierName((b && b._releaseTitle) || (b && b.size) || "");
  });
  for (var i = 0; i < sorted.length; i++) {
    if (gcStickTierName((sorted[i] && sorted[i]._releaseTitle) || "") <= 3) {
      if (sorted[i] && typeof sorted[i].size === "string" && sorted[i].size.indexOf("Fire Stick pick") === -1)
        sorted[i].size += "\n\uD83D\uDCFA Fire Stick pick";
      break;
    }
  }
  return sorted;
}

// Quality rank (v1.1.5, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). GramCinema sorts
// internally by resolution weight; the rank only drives the
// invisible-space quality prefix below.
function gramcinemaQualityRank(q) {
  var s = String(q || "").toLowerCase();
  if (/4k|2160|uhd/.test(s)) return 2160;
  var m = s.match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/hd/.test(s)) return 720;
  if (/sd/.test(s)) return 480;
  return 0;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function gramcinemaPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = gramcinemaQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

// ---- GramCinema addon wiring ---------------------------------------
// getStreams is obfuscated, so wrap it here instead of editing it:
// resolve the IMDb id (tt-input used directly, else TMDB external_ids
// via the guest TMDB_API_KEY), then attach addon subtitles per row.
function gcImdbId(tmdbId, mediaType) {
  try {
    var idStr = String(tmdbId || "");
    if (idStr.indexOf("tt") === 0) return Promise.resolve(idStr);
    var kind = mediaType === "tv" ? "tv" : "movie";
    var key = (typeof TMDB_API_KEY !== "undefined") ? TMDB_API_KEY : "";
    if (!key) return Promise.resolve("");
    return fetch("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + key + "&append_to_response=external_ids")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return (j && j.external_ids && j.external_ids.imdb_id) || ""; })
      .catch(function () { return ""; });
  } catch (e) { return Promise.resolve(""); }
}
var _gcBaseGetStreams = getStreams;
getStreams = function (tmdbId, mediaType, seasonNum, episodeNum) {
  return Promise.resolve().then(function () {
    return _gcBaseGetStreams(tmdbId, mediaType, seasonNum, episodeNum);
  }).then(function (rows) {
    if (!rows || !rows.length) return rows;
    return gcImdbId(tmdbId, mediaType).then(function (imdbId) {
      return osAttachSubtitles(rows, imdbId, mediaType === "tv", seasonNum || 1, episodeNum || 1, {
        osSubtitles: (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
        subdlApiKey: (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
        subdlApiKey2: (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
        year: 0
      }).then(function (r) { return gramcinemaPrefixQuality(gcStickSortRows(r)); });
    });
  });
};

module[_0x1c6b03(0x176)]={'getStreams':getStreams,'onSettings':onSettings};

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
