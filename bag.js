/* ============================================================
   Macar Panel bağlantısı — programların içine konan küçük parça
   - Panelden yalnızca şunları okur: kilit, duyuru, yenileme isteği, ödenen aylar.
   - Panele yalnızca şunları yazar: cihaz türü, sürüm, son görülme saati.
   - Müşteri, borç, stok gibi hiçbir kaydı göndermez, silmez, değiştirmez.
   - İnternet yoksa ya da hata olursa program son bilinen durumuyla çalışır.
   Asıl dosya: macar-panel/bag.js (diğer programlardaki kopyaları bununla aynı tutulur)
   ============================================================ */
(function () {
  "use strict";
  if (window.MacarBag) return;
  var ANAHTAR = "AIzaSyANp6T99lwUHCk49x4M2P5XfJA9us4mJAI";
  var BELGE = "projects/macar-stok/databases/(default)/documents";
  var KOK = "https://firestore.googleapis.com/v1/" + BELGE;
  var ARALIK = 2 * 60 * 1000, KILITLI_ARALIK = 20 * 1000, HABER_ARALIK = 10 * 60 * 1000;
  var ayar = null, durum = null, sonHaber = 0, sonBakis = 0, bakiliyor = false, kilitPen = null;

  function oku(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function yaz(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function ad(k) { return "macar_bag_" + ayar.id + "_" + k; }
  function iste(adres, secenek) {
    var d = window.AbortController ? new AbortController() : null;
    var z = setTimeout(function () { if (d) d.abort(); }, 15000);
    secenek = secenek || {}; secenek.cache = "no-store"; if (d) secenek.signal = d.signal;
    return fetch(adres, secenek).finally(function () { clearTimeout(z); });
  }
  function json(govde) { return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(govde) }; }

  /* ---------- panelden oku ---------- */
  function coz(b) {
    var f = (b && b.fields) || {};
    function yazi(a) { return f[a] && f[a].stringValue || ""; }
    return {
      kilitli: !!(f.kilitli && f.kilitli.booleanValue), kilitNot: yazi("kilitNot"),
      duyuru: yazi("duyuru"), duyuruNo: yazi("duyuruNo"),
      yenile: Number(f.yenile && f.yenile.integerValue || 0),
      odenen: ((f.odenen && f.odenen.arrayValue && f.odenen.arrayValue.values) || []).map(function (x) { return x.stringValue; }).filter(function (x) { return /^\d{4}-\d{2}$/.test(x); })
    };
  }
  function bak(zorla) {
    if (bakiliyor || (!zorla && document.hidden)) return Promise.resolve(false);
    bakiliyor = true; sonBakis = Date.now();
    return iste(KOK + "/programlar/" + ayar.id + "?key=" + ANAHTAR).then(function (r) {
      if (r.status === 404) return {};           // panelde henüz kaydı yok: kısıtlama yok
      if (!r.ok) throw new Error("durum " + r.status);
      return r.json();
    }).then(function (b) {
      durum = coz(b); yaz(ad("durum"), durum); uygula(true); return true;
    }).catch(function () { return false; })      // ulaşılamadı: son bilinen durum geçerli
      .then(function (s) { bakiliyor = false; haberVer(); return s; });
  }

  /* ---------- panele haber ver ---------- */
  function cihazAdi() {
    var u = navigator.userAgent;
    if (/iPhone/.test(u)) return "iPhone";
    if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return "iPad";
    if (/Android/.test(u)) return "Android telefon";
    if (/Windows/.test(u)) return "Windows bilgisayar";
    if (/Macintosh/.test(u)) return "Mac";
    return "Cihaz";
  }
  function kimlik() {
    var k = oku("macar_bag_kimlik");
    function yeni() {
      return iste("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + ANAHTAR, json({ returnSecureToken: true }))
        .then(function (r) { if (!r.ok) throw new Error("kimlik"); return r.json(); })
        .then(function (b) { yaz("macar_bag_kimlik", { u: b.localId, r: b.refreshToken }); return { u: b.localId, t: b.idToken }; });
    }
    if (!k || !k.r) return yeni();
    return iste("https://securetoken.googleapis.com/v1/token?key=" + ANAHTAR, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token&refresh_token=" + encodeURIComponent(k.r)
    }).then(function (r) {
      if (r.status === 400) return yeni();
      if (!r.ok) throw new Error("kimlik");
      return r.json().then(function (b) { yaz("macar_bag_kimlik", { u: b.user_id, r: b.refresh_token }); return { u: b.user_id, t: b.id_token }; });
    });
  }
  function surum() { try { return String(ayar.surum() || "").slice(0, 20); } catch (e) { return ""; } }
  function haberVer() {
    if (ayar.haber === false || Date.now() - sonHaber < HABER_ARALIK) return;
    sonHaber = Date.now();
    kimlik().then(function (k) {
      var s = json({ writes: [{
        update: { name: BELGE + "/programlar/" + ayar.id + "/cihazlar/" + k.u,
          fields: { cihaz: { stringValue: cihazAdi() }, surum: { stringValue: surum() } } },
        updateTransforms: [{ fieldPath: "son", setToServerValue: "REQUEST_TIME" }]
      }] });
      s.headers.Authorization = "Bearer " + k.t;
      return iste(KOK + ":commit", s);
    }).catch(function () {});
  }

  /* ---------- uygula ---------- */
  function uygula(taze) {
    try { if (durum.kilitli) kilitle(); else kilitAc(); } catch (e) {}
    if (taze && ayar.odeme) { try { ayar.odeme(durum.odenen.slice()); } catch (e) {} }
    if (durum.kilitli) return;
    try { duyuruGoster(); } catch (e) {}
    if (taze) { try { yenilemeGoster(); } catch (e) {} }
  }
  var CSS = ".mbag,.mbag *{box-sizing:border-box;margin:0;letter-spacing:normal;text-transform:none;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,Roboto,sans-serif}" +
    "dialog.mbag{width:100vw;height:100vh;height:100dvh;max-width:none;max-height:none;border:0;padding:24px;background:#08090b;color:#f5f5f7;overflow:auto}" +
    "dialog.mbag[open]{display:flex;align-items:center;justify-content:center}" +
    "dialog.mbag::backdrop{background:#08090b}dialog.mbag:focus{outline:none}" +
    ".mbag-ic{max-width:380px;text-align:center}.mbag-ic svg{width:72px;height:72px;margin-bottom:20px}" +
    ".mbag-ic h2{font-size:26px;line-height:1.15;letter-spacing:-.02em;font-weight:700;color:#f5f5f7;margin-bottom:10px}" +
    ".mbag-ic p{font-size:16px;line-height:1.5;color:#b4b4bb;margin-bottom:10px;overflow-wrap:anywhere}" +
    ".mbag button{font-size:15px;font-weight:600;border:0;border-radius:12px;min-height:44px;padding:0 18px;cursor:pointer;background:#2f5de0;color:#fff;transition:transform .1s ease-out}" +
    ".mbag button:active{transform:scale(.97)}.mbag button:disabled{opacity:.6}.mbag button:focus-visible{outline:3px solid #9db6ff;outline-offset:2px}" +
    ".mbag-ic button{margin-top:14px}" +
    ".mbag-bant{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 88px);transform:translateX(-50%);z-index:2147483500;width:min(440px,calc(100vw - 24px));background:#17181c;color:#f5f5f7;border:1px solid rgba(255,255,255,.14);border-radius:18px;padding:14px 14px 14px 18px;box-shadow:0 14px 40px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center}" +
    ".mbag-bant div{flex:1;min-width:0;font-size:15px;line-height:1.4;overflow-wrap:anywhere;white-space:pre-line;max-height:40vh;overflow:auto}" +
    ".mbag-bant .ikinci{background:#3a3b42}" +
    ".mbag-bant.ust{bottom:auto;top:calc(env(safe-area-inset-top,0px) + 12px)}" +
    "@media print{.mbag-bant{display:none!important}}";
  function css() {
    if (document.getElementById("mbag-css")) return;
    var s = document.createElement("style"); s.id = "mbag-css"; s.textContent = CSS; document.head.appendChild(s);
  }
  function el(tur, sinif, yazi) { var e = document.createElement(tur); if (sinif) e.className = sinif; if (yazi) e.textContent = yazi; return e; }

  // Kilit: arkadaki hiçbir şeye dokunulamaz, sayfa yenilenmez, yarım kalan iş yerinde durur
  function kilitle() {
    css();
    if (!kilitPen) {
      kilitPen = el("dialog", "mbag"); kilitPen.setAttribute("aria-label", ayar.ad + " kapalı");
      var ic = el("div", "mbag-ic");
      ic.innerHTML = '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="#3f6ff5" d="M79 280C102 226 139 186 183 186c31 0 58 19 73 49 15-30 42-49 73-49 44 0 81 40 104 94-21-22-45-33-74-33-43 0-77 32-103 78-26-46-60-78-103-78-29 0-53 11-74 33z"/></svg>';
      ic.appendChild(el("h2", "", ayar.ad + " şu an kapalı"));
      ic.appendChild(el("p", "mbag-not"));
      ic.appendChild(el("p", "", "Kayıtların duruyor. Açılınca kaldığın yerden devam edersin."));
      var b = el("button", "", "Tekrar dene"); b.type = "button";
      b.onclick = function () {
        b.disabled = true; b.textContent = "Bakılıyor";
        bak(true).then(function (s) { b.disabled = false; b.textContent = s ? "Hâlâ kapalı, tekrar dene" : "İnternet yok, tekrar dene"; });
      };
      ic.appendChild(b); kilitPen.appendChild(ic);
      kilitPen.addEventListener("cancel", function (e) { e.preventDefault(); });
      kilitPen.addEventListener("close", function () { if (durum && durum.kilitli) setTimeout(kilitle, 0); });
      document.body.appendChild(kilitPen);
    }
    var n = kilitPen.querySelector(".mbag-not"); n.textContent = durum.kilitNot; n.style.display = durum.kilitNot ? "" : "none";
    if (!kilitPen.open) kilitPen.showModal();
  }
  function kilitAc() { if (kilitPen) { var p = kilitPen; kilitPen = null; if (p.open) p.close(); p.remove(); } }

  function bant(id, yazi, ust) {
    css(); var e = document.getElementById(id); if (e) e.remove();
    e = el("div", "mbag mbag-bant" + (ust ? " ust" : "")); e.id = id; e.setAttribute("role", "status");
    e.appendChild(el("div", "", yazi)); document.body.appendChild(e); return e;
  }
  function duyuruGoster() {
    var e = document.getElementById("mbag-duyuru");
    if (!durum.duyuru || oku(ad("okunan")) === durum.duyuruNo) { if (e) e.remove(); return; }
    if (e && e.dataset.no === durum.duyuruNo) return;
    e = bant("mbag-duyuru", durum.duyuru, true); e.dataset.no = durum.duyuruNo;
    var b = el("button", "ikinci", "Tamam"); b.type = "button"; var no = durum.duyuruNo;
    b.onclick = function () { yaz(ad("okunan"), no); e.remove(); }; e.appendChild(b);
  }
  // Yenileme kendiliğinden yapılmaz: yarım yazılmış bir kayıt kaybolmasın diye düğmeyi kullanıcı basar
  function yenilemeGoster() {
    var eski = oku(ad("yenilendi"));
    if (eski == null) { yaz(ad("yenilendi"), durum.yenile); return; }
    if (!durum.yenile || durum.yenile <= eski || document.getElementById("mbag-yenile")) return;
    var istek = durum.yenile, e = bant("mbag-yenile", "Yeni sürüm hazır. İşin bitince yenile.");
    var b = el("button", "", "Yenile"); b.type = "button";
    b.onclick = function () {
      b.disabled = true; b.textContent = "Yenileniyor"; yaz(ad("yenilendi"), istek);
      var yukle = function () { location.reload(); };
      setTimeout(yukle, 10000);
      if (!navigator.serviceWorker || !navigator.serviceWorker.getRegistration) return yukle();
      navigator.serviceWorker.getRegistration().then(function (k) {
        if (!k) return yukle();
        return k.update().then(function () {
          var y = k.installing || k.waiting;
          if (!y) return yukle();
          var gec = function () { if (y.state === "installed") y.postMessage("gec"); if (y.state === "activated" || y.state === "redundant") yukle(); };
          y.addEventListener("statechange", gec); gec();
        });
      }).catch(yukle);
    };
    e.appendChild(b);
  }

  // Ödemeyi programın içindeki abonelik uyarısına işler. Elle kod girilen aylara dokunmaz.
  function odemeIsle(lis, odenen) {
    var elde = Array.isArray(lis.odenen) ? lis.odenen : [], bizim = Array.isArray(lis.bagAy) ? lis.bagAy : [];
    var once = JSON.stringify([elde, bizim]);
    var liste = elde.filter(function (a) { return bizim.indexOf(a) < 0 || odenen.indexOf(a) >= 0; });
    var yeniBizim = bizim.filter(function (a) { return odenen.indexOf(a) >= 0; });
    odenen.forEach(function (a) { if (liste.indexOf(a) < 0) { liste.push(a); yeniBizim.push(a); } });
    liste.sort();
    if (JSON.stringify([liste, yeniBizim]) === once) return false;
    lis.odenen = liste; lis.bagAy = yeniBizim; return true;
  }

  window.MacarBag = {
    odemeIsle: odemeIsle,
    kur: function (a) {
      try {
        if (ayar || !window.fetch || !window.Promise) return;
        ayar = a;
        var basla = function () {
          durum = oku(ad("durum")); if (durum && Array.isArray(durum.odenen)) uygula(false); else durum = null;
          bak(true);
          setInterval(function () { if (Date.now() - sonBakis >= (durum && durum.kilitli ? KILITLI_ARALIK : ARALIK)) bak(); }, 5000);
          document.addEventListener("visibilitychange", function () { if (!document.hidden && Date.now() - sonBakis > 5000) bak(); });
          window.addEventListener("online", function () { bak(); });
        };
        if (document.body) basla(); else document.addEventListener("DOMContentLoaded", basla);
      } catch (e) {}
    }
  };
})();
