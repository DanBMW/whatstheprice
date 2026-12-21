/* plate-blur.js - number plate finding and blurring for Price It uploads (Dan, 19 December 2026).
 *
 * Everything happens on the visitor's phone. The original photo never leaves the device:
 * the page draws it on a canvas, finds anything that looks like a number plate, lets the
 * owner check and adjust the boxes, then pixelates them and re-encodes the picture as a
 * fresh JPEG. Re-encoding also strips EXIF (GPS position, phone model, time taken).
 *
 * Detection is a classic plate locator, not a neural net, so it is light (no model to
 * download) but not perfect. That is why the owner always sees the boxes before upload,
 * can draw more or remove a wrong one, and why Dan checks every car before it goes live
 * (price-it-admin.html opens this same editor).
 *
 *   window.PlateBlur.detect(canvas)            -> [{x, y, w, h}] in canvas pixels
 *   window.PlateBlur.pixelate(canvas, boxes)   -> blurs those boxes in place
 *   window.PlateBlur.edit(src, {title})        -> Promise<{full, thumb, boxes}> | null if cancelled
 *        src: File, Blob, data URL or image URL. full is a JPEG data URL, at most 1280px on its long
 *        edge; thumb a 420px one. Resolves null when the person cancels.
 */
(function () {
  'use strict';

  var MAX_EDGE = 1280, THUMB_EDGE = 420, WORK_W = 720;

  /* ---------------- loading ---------------- */
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var url = src, revoke = false;
      if (src instanceof Blob) { url = URL.createObjectURL(src); revoke = true; }
      var img = new Image();
      img.decoding = 'async';
      if (typeof url === 'string' && /^https?:/.test(url)) img.crossOrigin = 'anonymous';
      img.onload = function () { if (revoke) URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { if (revoke) URL.revokeObjectURL(url); reject(new Error('That photo could not be opened. Try a JPEG or PNG.')); };
      img.src = url;
    });
  }

  /* The browser applies EXIF orientation when drawing (image-orientation: from-image is the
     default everywhere current), so a portrait phone photo comes out upright. */
  function toCanvas(img, maxEdge) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var s = Math.min(1, maxEdge / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    var x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  /* ---------------- detection ---------------- */
  /* UK plates: dark characters on a white (front) or yellow (rear) rectangle, about 4.7 wide
     to 1 high (520 x 111 mm). Two routes find candidates and both are scored the same way:
       1. vertical-edge density: seven characters make a tight band of strong left/right edges;
       2. a yellow mask: rear plates are a rare saturated yellow.
     A candidate must then look like a plate inside: a light background with enough dark/light
     switches along its middle to be characters. */
  function detect(canvas) {
    var W = Math.min(WORK_W, canvas.width);
    var sc = W / canvas.width;
    var H = Math.max(1, Math.round(canvas.height * sc));
    var wc = document.createElement('canvas');
    wc.width = W; wc.height = H;
    var wx = wc.getContext('2d', { willReadFrequently: true });
    wx.drawImage(canvas, 0, 0, W, H);
    var rgba = wx.getImageData(0, 0, W, H).data;
    var N = W * H, i, x, y;

    var gray = new Float32Array(N), yellow = new Uint8Array(N);
    var sum = 0;
    for (i = 0; i < N; i++) {
      var r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      var v = 0.299 * r + 0.587 * g + 0.114 * b;
      gray[i] = v; sum += v;
      if (r > 140 && g > 110 && b < 120 && r - b > 70 && g - b > 50 && Math.abs(r - g) < 70) yellow[i] = 1;
    }
    var meanGray = sum / N;

    /* horizontal gradient (|Sobel x|) */
    var gx = new Float32Array(N), gsum = 0, gsq = 0;
    for (y = 1; y < H - 1; y++) {
      for (x = 1; x < W - 1; x++) {
        i = y * W + x;
        var v2 = (gray[i - W + 1] + 2 * gray[i + 1] + gray[i + W + 1]) - (gray[i - W - 1] + 2 * gray[i - 1] + gray[i + W - 1]);
        v2 = v2 < 0 ? -v2 : v2;
        gx[i] = v2; gsum += v2; gsq += v2 * v2;
      }
    }
    var gmean = gsum / N, gstd = Math.sqrt(Math.max(0, gsq / N - gmean * gmean));
    var thr = gmean + 1.6 * gstd;
    var edge = new Uint8Array(N);
    for (i = 0; i < N; i++) edge[i] = gx[i] > thr ? 1 : 0;

    /* Sliding plate-shaped windows at a range of sizes. Integral images make each window's
       edge density, brightness and contrast cost four lookups, so the whole sweep is cheap;
       only the best few hundred windows get the detailed character check in scoreBox. The
       earlier blob approach failed on front plates, where the plate merges with the grille
       slats above it into one blob of the wrong shape. */
    var IE = integral(edge, W, H), IG = integral(gray, W, H), IG2 = integralSq(gray, W, H);
    /* Edge density falls as a plate gets bigger (strokes are thicker, their borders fewer per
       pixel), so the cut-off scales with the window, and each size keeps its own best windows:
       one global top list was all small windows, and close-up front plates never got checked. */
    var fast = [];
    var minW = Math.max(26, Math.round(W * 0.04)), maxW = Math.round(W * 0.5);
    for (var ww = minW; ww <= maxW; ww = Math.round(ww * 1.12) + 1) {
      [4.6, 3.7].forEach(function (aspect) {
        var hh = Math.max(7, Math.round(ww / aspect));
        var sx = Math.max(2, Math.round(ww / 14)), sy = Math.max(2, Math.round(hh / 5));
        var area = ww * hh, edThr = Math.max(0.03, 0.1 * Math.sqrt(minW / ww)), level = [];
        for (var yy = 0; yy + hh < H; yy += sy) {
          for (var xx = 0; xx + ww < W; xx += sx) {
            var ed = rect(IE, W, xx, yy, ww, hh) / area;
            if (ed < edThr) continue;
            var mu = rect(IG, W, xx, yy, ww, hh) / area;
            if (mu < 60) continue;
            var sd = Math.sqrt(Math.max(0, rect(IG2, W, xx, yy, ww, hh) / area - mu * mu));
            if (sd < 35) continue;
            level.push({ x: xx, y: yy, w: ww, h: hh, f: (ed / edThr) * sd });
          }
        }
        level.sort(function (p, q) { return q.f - p.f; });
        fast = fast.concat(nms(level.slice(0, 200), 0.5).slice(0, 18));
      });
    }

    var cands = fast.map(function (w) { return { x0: w.x, y0: w.y, x1: w.x + w.w - 1, y1: w.y + w.h - 1, n: w.w * w.h, win: true }; })
      .concat(components(dilateH(yellow, W, H, 2), W, H).map(function (b) { b.yellowRoute = true; return b; }));

    var out = [], dbg = detect.debug = [];
    cands.forEach(function (b) {
      var bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
      if (bh < 6 || bw < 24) return;
      var ar = bw / bh;
      if (ar < 2.0 || ar > 8.5) return;
      if (bw > W * 0.6 || bw < W * 0.035) return;
      if (b.yellowRoute && b.n / (bw * bh) < 0.5) return;
      var s = scoreBox(b.x0, b.y0, bw, bh, gray, yellow, W, H, meanGray, !!b.win), chars = -1;
      if (s >= 0.6) {
        chars = countChars(b.x0, b.y0, bw, bh, gray, W);
        s += chars >= 5 ? 0.6 : chars === 4 ? 0.3 : -0.8;
      }
      dbg.push({ x: b.x0, y: b.y0, w: bw, h: bh, route: b.win ? 'win' : 'yellow', chars: chars, s: +s.toFixed(2) });
      if (s < 1.25) return;
      out.push({ x: b.x0, y: b.y0, w: bw, h: bh, s: s });
    });

    /* windows that overlap are the same plate seen at two sizes or offsets: join them into
       one box covering both, so a plate is never half covered and is counted once */
    out.sort(function (a, b) { return b.s - a.s; });
    var merged = [];
    out.forEach(function (b) {
      var hit = null;
      merged.forEach(function (m) { if (!hit && iou(m, b) > 0.15) hit = m; });
      if (!hit) { merged.push({ x: b.x, y: b.y, w: b.w, h: b.h, s: b.s }); return; }
      var x1 = Math.max(hit.x + hit.w, b.x + b.w), y1 = Math.max(hit.y + hit.h, b.y + b.h);
      hit.x = Math.min(hit.x, b.x); hit.y = Math.min(hit.y, b.y); hit.w = x1 - hit.x; hit.h = y1 - hit.y;
    });
    out = merged.slice(0, 4);
    /* pad: the plate's border and the last characters often fall just outside the window */
    return out.map(function (b) {
      var px = b.w * 0.16, py = b.h * 0.4;
      var x0 = Math.max(0, b.x - px), y0 = Math.max(0, b.y - py);
      var x1 = Math.min(W, b.x + b.w + px), y1 = Math.min(H, b.y + b.h + py);
      return { x: Math.round(x0 / sc), y: Math.round(y0 / sc), w: Math.round((x1 - x0) / sc), h: Math.round((y1 - y0) / sc), score: +b.s.toFixed(2) };
    });
  }

  /* How many character-like marks sit in the box: dark blobs of about the same height,
     narrow, side by side across the middle. Seven of them is a UK plate; glass, grilles,
     lights and wheels give one or two odd shapes. This is the test that tells a plate from
     the other busy, contrasty rectangles on a car. */
  function countChars(x0, y0, bw, bh, gray, W) {
    var k = Math.min(1, 140 / bw), w = Math.max(8, Math.round(bw * k)), h = Math.max(4, Math.round(bh * k));
    var sub = new Float32Array(w * h), x, y, lo = 255, hi = 0;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var v = gray[(y0 + Math.min(bh - 1, Math.floor(y / k))) * W + x0 + Math.min(bw - 1, Math.floor(x / k))];
      sub[y * w + x] = v;
      if (x > w * 0.06 && x < w * 0.94 && y > h * 0.15 && y < h * 0.85) { if (v < lo) lo = v; if (v > hi) hi = v; }
    }
    if (hi - lo < 60) return 0;
    var cut = (lo + hi) / 2, bin = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) bin[i] = sub[i] < cut ? 1 : 0;
    var blobs = components(bin, w, h, 3).filter(function (b) {
      var cw = b.x1 - b.x0 + 1, ch = b.y1 - b.y0 + 1, cy = (b.y0 + b.y1) / 2;
      return ch >= h * 0.35 && cw >= w * 0.02 && cw <= w * 0.2 && ch > cw * 0.9 && cy > h * 0.25 && cy < h * 0.75;
    });
    if (blobs.length < 3) return blobs.length;
    var hs = blobs.map(function (b) { return b.y1 - b.y0 + 1; }).sort(function (a, b) { return a - b; });
    var med = hs[hs.length >> 1];
    return blobs.filter(function (b) { var ch = b.y1 - b.y0 + 1; return Math.abs(ch - med) <= med * 0.25; }).length;
  }

  function integral(src, W, H) {
    var I = new Float64Array((W + 1) * (H + 1));
    for (var y = 0; y < H; y++) {
      var row = 0;
      for (var x = 0; x < W; x++) { row += src[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; }
    }
    return I;
  }
  function integralSq(src, W, H) {
    var I = new Float64Array((W + 1) * (H + 1));
    for (var y = 0; y < H; y++) {
      var row = 0;
      for (var x = 0; x < W; x++) { var v = src[y * W + x]; row += v * v; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; }
    }
    return I;
  }
  function rect(I, W, x, y, w, h) {
    var s = W + 1;
    return I[(y + h) * s + x + w] - I[y * s + x + w] - I[(y + h) * s + x] + I[y * s + x];
  }

  function scoreBox(x0, y0, bw, bh, gray, yellow, W, H, meanGray, tight) {
    var x, y, i, sum = 0, ys = 0, n = 0;
    for (y = y0; y < y0 + bh; y++) for (x = x0; x < x0 + bw; x++) { i = y * W + x; sum += gray[i]; ys += yellow[i]; n++; }
    var mean = sum / n, yr = ys / n;
    /* local Otsu-ish split: count switches between dark and light along three rows */
    var mid = Math.round(y0 + bh / 2), rows = [mid, Math.round(y0 + bh * 0.35), Math.round(y0 + bh * 0.65)];
    var best = 0, counts = [];
    rows.forEach(function (ry) {
      if (ry < 0 || ry >= H) { counts.push(0); return; }
      var t = 0, prev = -1, lo = 255, hi = 0;
      for (x = x0; x < x0 + bw; x++) { var g = gray[ry * W + x]; if (g < lo) lo = g; if (g > hi) hi = g; }
      if (hi - lo < 50) { counts.push(0); return; }
      var cut = (hi + lo) / 2;
      for (x = x0; x < x0 + bw; x++) {
        var s = gray[ry * W + x] > cut ? 1 : 0;
        if (prev !== -1 && s !== prev) t++;
        prev = s;
      }
      counts.push(t);
      if (t > best) best = t;
    });
    /* characters cross all three rows; a window pillar or a reflection crosses one */
    var least = Math.min.apply(null, counts);
    /* split the box into dark and light at the midpoint of its range (inner 80% only, so a
       frame or bumper edge does not set the range): a plate is a light background with dark
       characters taking up a minority of it */
    var ix0 = x0 + Math.round(bw * 0.06), ix1 = x0 + bw - Math.round(bw * 0.06);
    var iy0 = y0 + Math.round(bh * 0.15), iy1 = y0 + bh - Math.round(bh * 0.15);
    var lo = 255, hi = 0;
    for (y = iy0; y < iy1; y++) for (x = ix0; x < ix1; x++) { var gv = gray[y * W + x]; if (gv < lo) lo = gv; if (gv > hi) hi = gv; }
    var cut = (lo + hi) / 2, dark = 0, lightSum = 0, lightSq = 0, lightN = 0, m = 0;
    for (y = iy0; y < iy1; y++) for (x = ix0; x < ix1; x++) {
      var gw = gray[y * W + x]; m++;
      if (gw < cut) dark++; else { lightSum += gw; lightSq += gw * gw; lightN++; }
    }
    var darkShare = m ? dark / m : 0, lightMean = lightN ? lightSum / lightN : 0;
    /* a plate's background is one flat colour; glass, paint and reflections are not */
    var lightSd = lightN ? Math.sqrt(Math.max(0, lightSq / lightN - lightMean * lightMean)) : 99;

    /* characters sit in the middle of a plate with light margins above and below them;
       grille slats and light clusters run the full height of any window over them */
    var band = function (f0, f1) {
      var d = 0, c = 0, ya = y0 + Math.floor(bh * f0), yb = Math.max(ya + 1, y0 + Math.ceil(bh * f1));
      for (var yy = ya; yy < yb && yy < H; yy++) for (var xx = ix0; xx < ix1; xx++) { c++; if (gray[yy * W + xx] < cut) d++; }
      return c ? d / c : 0;
    };
    var topD = band(0, 0.14), botD = band(0.86, 1), midD = band(0.3, 0.7);

    var s = 0;
    if (tight) {
      if (topD < 0.22 && botD < 0.22 && midD > 0.18 && midD < 0.62) s += 0.3;
      else if (Math.max(topD, botD) > 0.45) s -= 0.5;
    }
    if (best >= 10 && best <= 36 && least >= 7) s += 0.5;                              /* 7 characters: 12 to 30 switches */
    else if (best >= 7 && best <= 40 && least >= 5) s += 0.15;
    else s -= 0.6;
    if (lightSd < 22) s += 0.15; else if (lightSd > 34) s -= 0.3;
    if (darkShare > 0.12 && darkShare < 0.5) s += 0.2; else s -= 0.25;
    if (lightMean > 150 && lightMean > meanGray) s += 0.15;                            /* light background */
    if (hi - lo < 80) s -= 0.3;                                                        /* characters are high contrast */
    if (yr > 0.25) s += 0.35;                                                          /* rear plate yellow */
    var ar = bw / bh;
    if (ar > 3 && ar < 6.2) s += 0.15;
    if (y0 > H * 0.25) s += 0.05;                                                      /* plates are rarely at the top */
    return s;
  }

  function dilateH(src, W, H, k) {
    var out = new Uint8Array(src.length);
    for (var y = 0; y < H; y++) {
      var row = y * W, run = -1e9;
      for (var x = 0; x < W; x++) { if (src[row + x]) run = x; if (x - run <= k) out[row + x] = 1; }
      run = 1e9;
      for (x = W - 1; x >= 0; x--) { if (src[row + x]) run = x; if (run - x <= k) out[row + x] = 1; }
    }
    return out;
  }
  function erodeH(src, W, H, k) {
    var inv = new Uint8Array(src.length);
    for (var i = 0; i < src.length; i++) inv[i] = src[i] ? 0 : 1;
    var d = dilateH(inv, W, H, k);
    for (i = 0; i < src.length; i++) d[i] = d[i] ? 0 : 1;
    return d;
  }
  function dilateV(src, W, H, k) {
    var out = new Uint8Array(src.length);
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      if (!src[y * W + x]) continue;
      for (var d = -k; d <= k; d++) { var yy = y + d; if (yy >= 0 && yy < H) out[yy * W + x] = 1; }
    }
    return out;
  }
  function erodeV(src, W, H, k) {
    var out = new Uint8Array(src.length);
    for (var y = k; y < H - k; y++) for (var x = 0; x < W; x++) {
      var ok = 1;
      for (var d = -k; d <= k && ok; d++) if (!src[(y + d) * W + x]) ok = 0;
      out[y * W + x] = ok;
    }
    return out;
  }
  function components(bin, W, H, minN) {
    minN = minN || 30;
    var lab = new Int32Array(bin.length), boxes = [], stack = new Int32Array(bin.length), id = 0;
    for (var s = 0; s < bin.length; s++) {
      if (!bin[s] || lab[s]) continue;
      id++;
      var sp = 0, b = { x0: 1e9, y0: 1e9, x1: -1, y1: -1, n: 0 };
      stack[sp++] = s; lab[s] = id;
      while (sp) {
        var p = stack[--sp], px = p % W, py = (p - px) / W;
        b.n++;
        if (px < b.x0) b.x0 = px; if (px > b.x1) b.x1 = px;
        if (py < b.y0) b.y0 = py; if (py > b.y1) b.y1 = py;
        if (px > 0 && bin[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (px < W - 1 && bin[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (py > 0 && bin[p - W] && !lab[p - W]) { lab[p - W] = id; stack[sp++] = p - W; }
        if (py < H - 1 && bin[p + W] && !lab[p + W]) { lab[p + W] = id; stack[sp++] = p + W; }
      }
      if (b.n >= minN) boxes.push(b);
    }
    return boxes;
  }
  function iou(a, b) {
    var x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
    var x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
    var inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    return inter / Math.min(a.w * a.h, b.w * b.h);
  }
  function nms(list, t) {
    var keep = [];
    list.forEach(function (b) { if (!keep.some(function (k) { return iou(k, b) > t; })) keep.push(b); });
    return keep;
  }

  /* ---------------- blurring ---------------- */
  /* Pixelate to blocks a fifth of the box height, then blur over the top. Block size is
     large enough that no character survives, and the result is flattened into the JPEG,
     so there is nothing to undo. */
  function pixelate(canvas, boxes) {
    var ctx = canvas.getContext('2d');
    boxes.forEach(function (b) {
      var x = Math.max(0, Math.round(b.x)), y = Math.max(0, Math.round(b.y));
      var w = Math.min(canvas.width - x, Math.round(b.w)), h = Math.min(canvas.height - y, Math.round(b.h));
      if (w < 2 || h < 2) return;
      var block = Math.max(6, Math.round(Math.min(w, h) / 4));
      var sw = Math.max(1, Math.round(w / block)), sh = Math.max(1, Math.round(h / block));
      var t = document.createElement('canvas'); t.width = sw; t.height = sh;
      var tx = t.getContext('2d');
      tx.imageSmoothingEnabled = true;
      tx.drawImage(canvas, x, y, w, h, 0, 0, sw, sh);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(t, 0, 0, sw, sh, x, y, w, h);
      ctx.restore();
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.filter = 'blur(' + Math.max(4, Math.round(h / 6)) + 'px)';
      ctx.drawImage(canvas, x, y, w, h, x, y, w, h);
      ctx.restore();
    });
  }

  function encode(canvas, maxEdge, maxBytes) {
    var c = canvas;
    if (Math.max(canvas.width, canvas.height) > maxEdge) c = toCanvas(canvas, maxEdge);
    var q = 0.8, url = c.toDataURL('image/jpeg', q);
    while (url.length > maxBytes && q > 0.45) { q -= 0.08; url = c.toDataURL('image/jpeg', q); }
    while (url.length > maxBytes && c.width > 480) { c = toCanvas(c, Math.round(Math.max(c.width, c.height) * 0.8)); url = c.toDataURL('image/jpeg', 0.6); }
    return url;
  }

  /* ---------------- the editor ---------------- */
  var CSS = '' +
    '.pb-wrap{position:fixed;inset:0;z-index:2147483100;background:#05080d;display:flex;flex-direction:column;color:#eef3f8;font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '.pb-top{display:flex;align-items:center;gap:10px;padding:14px 16px 8px}' +
    '.pb-top h2{margin:0;font-size:17px;font-weight:700;flex:1}' +
    '.pb-x{background:none;border:0;color:#9fb1c3;font-size:15px;padding:8px;cursor:pointer}' +
    '.pb-msg{padding:0 16px 10px;color:#a9bccf;font-size:13.5px}' +
    '.pb-msg b{color:#ffd35c}' +
    '.pb-stage{flex:1;position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none;padding:0 10px}' +
    '.pb-stage canvas{max-width:100%;max-height:100%;display:block;border-radius:10px}' +
    '.pb-layer{position:absolute;left:0;top:0}' +
    '.pb-box{position:absolute;border:2px solid #ffd35c;background:rgba(255,211,92,.18);border-radius:4px;box-shadow:0 0 0 9999px rgba(0,0,0,0);cursor:move}' +
    '.pb-box button{position:absolute;right:-13px;top:-13px;width:26px;height:26px;border-radius:50%;border:0;background:#ff5a5a;color:#fff;font-weight:800;font-size:15px;line-height:26px;padding:0;cursor:pointer}' +
    '.pb-box i{position:absolute;right:-7px;bottom:-7px;width:14px;height:14px;background:#ffd35c;border-radius:3px;cursor:nwse-resize}' +
    '.pb-bar{display:flex;gap:10px;padding:12px 16px calc(14px + env(safe-area-inset-bottom))}' +
    '.pb-bar button{flex:1;padding:14px 10px;border-radius:12px;font-weight:700;font-size:15px;cursor:pointer;border:1px solid #2a3a4c;background:#101a26;color:#eef3f8}' +
    '.pb-bar .pb-ok{background:#1c69d4;border-color:#1c69d4}' +
    '.pb-bar .pb-add[aria-pressed="true"]{background:#ffd35c;color:#111;border-color:#ffd35c}' +
    '.pb-busy{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#a9bccf}';

  function injectCss() {
    if (document.getElementById('pb-css')) return;
    var s = document.createElement('style'); s.id = 'pb-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }

  function edit(src, opts) {
    opts = opts || {};
    injectCss();
    return loadImage(src).then(function (img) {
      var base = toCanvas(img, MAX_EDGE);
      var boxes = opts.skipDetect ? [] : detect(base);
      return new Promise(function (resolve) {
        var wrap = document.createElement('div');
        wrap.className = 'pb-wrap';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.innerHTML =
          '<div class="pb-top"><h2></h2><button type="button" class="pb-x">Cancel</button></div>' +
          '<div class="pb-msg"></div>' +
          '<div class="pb-stage"><canvas></canvas><div class="pb-layer"></div></div>' +
          '<div class="pb-bar"><button type="button" class="pb-add" aria-pressed="false">+ Add a blur</button><button type="button" class="pb-ok">Looks good</button></div>';
        var q = function (s) { return wrap.querySelector(s); };
        q('h2').textContent = opts.title || 'Hide the number plate';
        var view = q('canvas'), layer = q('.pb-layer'), stage = q('.pb-stage'), msg = q('.pb-msg'), add = q('.pb-add');
        view.width = base.width; view.height = base.height;
        view.getContext('2d').drawImage(base, 0, 0);
        document.body.appendChild(wrap);
        document.documentElement.style.overflow = 'hidden';

        function say() {
          msg.innerHTML = '';
          var t = document.createElement('span');
          if (add.getAttribute('aria-pressed') === 'true') t.innerHTML = '<b>Drag across</b> anything you want hidden: a plate, a face, a house number.';
          else if (boxes.length) t.innerHTML = 'We found <b>' + boxes.length + (boxes.length === 1 ? ' plate' : ' plates') + '</b>. Check the yellow box covers it, drag to move, corner to resize, &times; to remove.';
          else t.innerHTML = '<b>No plate found.</b> If one is showing, tap + Add a blur and drag across it.';
          msg.appendChild(t);
        }
        function scale() { return view.getBoundingClientRect().width / base.width; }
        function place() {
          var r = view.getBoundingClientRect(), sr = stage.getBoundingClientRect();
          layer.style.left = (r.left - sr.left) + 'px'; layer.style.top = (r.top - sr.top) + 'px';
          layer.style.width = r.width + 'px'; layer.style.height = r.height + 'px';
          var k = scale();
          layer.innerHTML = '';
          boxes.forEach(function (b, idx) {
            var d = document.createElement('div');
            d.className = 'pb-box';
            d.style.left = b.x * k + 'px'; d.style.top = b.y * k + 'px';
            d.style.width = b.w * k + 'px'; d.style.height = b.h * k + 'px';
            var del = document.createElement('button'); del.type = 'button'; del.setAttribute('aria-label', 'Remove this blur'); del.textContent = '\u00d7';
            del.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
            del.onclick = function (e) { e.stopPropagation(); boxes.splice(idx, 1); place(); say(); };
            var grip = document.createElement('i');
            d.appendChild(del); d.appendChild(grip);
            drag(d, b, false); drag(grip, b, true);
            layer.appendChild(d);
          });
        }
        function drag(el, b, resize) {
          el.addEventListener('pointerdown', function (e) {
            if (add.getAttribute('aria-pressed') === 'true') return;
            e.preventDefault(); e.stopPropagation();
            var k = scale(), sx = e.clientX, sy = e.clientY, o = { x: b.x, y: b.y, w: b.w, h: b.h };
            function mv(ev) {
              var dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
              if (resize) { b.w = Math.max(12, o.w + dx); b.h = Math.max(8, o.h + dy); }
              else { b.x = Math.min(base.width - b.w, Math.max(0, o.x + dx)); b.y = Math.min(base.height - b.h, Math.max(0, o.y + dy)); }
              place();
            }
            function up() { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }
            window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
          });
        }
        /* drawing a new box */
        layer.addEventListener('pointerdown', function (e) {
          if (add.getAttribute('aria-pressed') !== 'true') return;
          e.preventDefault();
          var r = view.getBoundingClientRect(), k = scale();
          var x0 = (e.clientX - r.left) / k, y0 = (e.clientY - r.top) / k;
          var b = { x: x0, y: y0, w: 1, h: 1 };
          boxes.push(b);
          function mv(ev) {
            var x1 = (ev.clientX - r.left) / k, y1 = (ev.clientY - r.top) / k;
            b.x = Math.max(0, Math.min(x0, x1)); b.y = Math.max(0, Math.min(y0, y1));
            b.w = Math.min(base.width - b.x, Math.abs(x1 - x0)); b.h = Math.min(base.height - b.y, Math.abs(y1 - y0));
            place();
          }
          function up() {
            window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
            if (b.w < 10 || b.h < 6) { /* a tap: drop a plate-sized box centred there */
              var bw = base.width * 0.22, bh = bw / 4.2;
              b.x = Math.max(0, Math.min(base.width - bw, x0 - bw / 2)); b.y = Math.max(0, Math.min(base.height - bh, y0 - bh / 2)); b.w = bw; b.h = bh;
            }
            add.setAttribute('aria-pressed', 'false'); add.textContent = '+ Add a blur';
            place(); say();
          }
          window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
        });
        add.onclick = function () {
          var on = add.getAttribute('aria-pressed') !== 'true';
          add.setAttribute('aria-pressed', on ? 'true' : 'false');
          add.textContent = on ? 'Drag across it now' : '+ Add a blur';
          layer.style.cursor = on ? 'crosshair' : '';
          say();
        };
        function close(result) {
          window.removeEventListener('resize', place);
          wrap.dispatchEvent(new Event('pb-close'));
          document.documentElement.style.overflow = '';
          if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
          resolve(result);
        }
        q('.pb-x').onclick = function () { close(null); };
        q('.pb-ok').onclick = function () {
          var out = document.createElement('canvas'); out.width = base.width; out.height = base.height;
          out.getContext('2d').drawImage(base, 0, 0);
          pixelate(out, boxes);
          close({
            full: encode(out, MAX_EDGE, 330000),
            thumb: encode(out, THUMB_EDGE, 60000),
            boxes: boxes.map(function (b) { return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }; })
          });
        };
        window.addEventListener('resize', place);
        /* the message goes in first: it pushes the photo down, and the boxes must be laid over
           the photo where it ends up (they were landing ~20px below the plate). Any later
           change to the stage's size moves them with it. */
        say();
        requestAnimationFrame(function () { place(); });
        if (window.ResizeObserver) { var ro = new ResizeObserver(function () { place(); }); ro.observe(stage); ro.observe(view); wrap.addEventListener('pb-close', function () { ro.disconnect(); }); }
        view.onload = place;
      });
    });
  }

  window.PlateBlur = { detect: detect, pixelate: pixelate, edit: edit, loadImage: loadImage, toCanvas: toCanvas, encode: encode };
})();
