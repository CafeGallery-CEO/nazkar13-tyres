/* Live-stock guard: if live stock fails to load, block checkout instead of showing unorderable sample tyres. */
(function () {
  if (!window.NK_API || typeof PO !== 'function') return;
  var base = String(window.NK_API).replace(/\/$/, ''), failed = false;
  var isSample = function () { return D.length === 25 && D[0].code === 'NK-1001' && D[24].code === 'NK-1025'; };
  var MSG = 'Live stock could not be loaded, so the tyres shown are samples and cannot be ordered.';
  function banner() {
    if (document.getElementById('nk-stock-warn')) return;
    var d = document.createElement('div');
    d.id = 'nk-stock-warn';
    d.setAttribute('role', 'alert');
    d.style.cssText = 'background:#b00020;color:#fff;padding:12px 16px;text-align:center;font:600 15px Inter,sans-serif';
    d.innerHTML = MSG + ' <a href="#" onclick="location.reload();return false" style="color:#fff;text-decoration:underline">Reload</a> or call 011 028 8777.';
    document.body.insertBefore(d, document.body.firstChild);
  }
  function settle() { setTimeout(function () { if (failed || isSample()) { failed = true; banner(); } }, 1500); }
  fetch(base + '/api/stock.csv')
    .then(function (r) { if (!r.ok) throw 0; return r.text(); })
    .then(function (t) { if (t.split(/\r?\n/).filter(Boolean).length < 2) throw 0; settle(); })
    .catch(function () { failed = true; banner(); });
  var orig = PO;
  PO = function (f) {
    if (failed || isSample()) {
      var e = document.getElementById('oe');
      if (e) e.textContent = 'Live stock is unavailable right now, so we cannot place an order. Please reload the page or call 011 028 8777.';
      return;
    }
    return orig(f);
  };
})();
