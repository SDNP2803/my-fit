/* ตัวละคร 8-bit ที่เปลี่ยนรูปร่างตามส่วนสูงและ BMI
   วาดเป็นตาราง pixel แล้วแปลงเป็น SVG (ภาพคมทุกขนาดจอ)
   - ส่วนสูง → ลำตัวและขายาวขึ้น
   - BMI → ลำตัวกว้างขึ้น (มุมโค้งมนให้ดูน่ารัก)
   - เพศ → ทรงผมเริ่มต้น (เปลี่ยนเองได้)                                    */
window.Avatar = (function () {
  const PAL = {
    skin: ['#f6d2b3', '#e8b48f', '#c98d63', '#8d5a3b'],
    hair: ['#2b2220', '#6b4226', '#c99a4b', '#9aa0a8', '#d9577a'],
    shirt: ['#e2462f', '#1e66d0', '#2f9e6b', '#f5b82e', '#8b5cf6', '#ec7fb0'],
    pants: '#3b4252', shoe: '#22262d', line: '#1c1a22', eye: '#1c1a22', cheek: '#ff9aa8', white: '#ffffff'
  };
  const HAIR = ['short', 'long', 'bun'];

  function bodyFrom(h, bmi) {
    const tw = bmi < 18.5 ? 5 : bmi < 23 ? 6 : bmi < 25 ? 7 : bmi < 27.5 ? 8 : bmi < 30 ? 9 : bmi < 35 ? 10 : 11;
    const th = h < 150 ? 4 : h < 160 ? 5 : h < 172 ? 6 : h < 184 ? 7 : 8;
    const lh = h < 150 ? 2 : h < 165 ? 3 : h < 180 ? 4 : 5;
    return { tw, th, lh };
  }

  // สร้างตาราง: g[y][x] = สี หรือ null
  function grid(opts) {
    const { tw, th, lh } = bodyFrom(opts.h, opts.bmi);
    const skin = PAL.skin[opts.skin || 0], hair = PAL.hair[opts.hairColor || 0], shirt = PAL.shirt[opts.shirt || 0];
    const W = 18, HEAD = 10, headH = 9;
    const H = 1 + headH + th + lh + 2;
    const g = Array.from({ length: H }, () => Array(W).fill(null));
    const put = (x, y, c) => { if (y >= 0 && y < H && x >= 0 && x < W) g[y][x] = c; };
    const rect = (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(x + i, y + j, c); };
    const cx = Math.floor(W / 2);
    const top = 1;

    // หัว (มุมมน)
    const hx = cx - HEAD / 2;
    rect(hx, top, HEAD, headH, skin);
    [[0, 0], [HEAD - 1, 0], [0, headH - 1], [HEAD - 1, headH - 1]].forEach(([i, j]) => put(hx + i, top + j, null));
    // ผม
    const style = opts.hair || 'short';
    rect(hx, top, HEAD, 3, hair);
    put(hx, top, null); put(hx + HEAD - 1, top, null);
    rect(hx, top + 2, 1, 3, hair); rect(hx + HEAD - 1, top + 2, 1, 3, hair);     // จอนข้าง
    if (style === 'short') {                                                       // ผมสั้นชี้ ๆ
      put(hx + 3, top - 1, hair); put(hx + 6, top - 1, hair);
      put(hx + 1, top + 3, hair); put(hx + 5, top + 3, hair); put(hx + 6, top + 3, hair);
    }
    if (style === 'long') {                                                        // ผมยาวคลุมไหล่
      rect(hx - 1, top + 1, 1, headH + 2, hair); rect(hx + HEAD, top + 1, 1, headH + 2, hair);
      rect(hx, top + 3, 1, headH - 1, hair); rect(hx + HEAD - 1, top + 3, 1, headH - 1, hair);
      rect(hx + 1, top + 3, 3, 1, hair);
    }
    if (style === 'bun') {                                                         // มวยผมบนหัว
      rect(cx - 2, top - 1, 4, 1, hair);
      rect(hx + 6, top + 3, 3, 1, hair);
    }
    // หน้า: ตา แก้มชมพู ปากยิ้ม
    const ey = top + 5;
    put(hx + 3, ey, PAL.eye); put(hx + 6, ey, PAL.eye);
    put(hx + 2, ey + 1, PAL.cheek); put(hx + 7, ey + 1, PAL.cheek);
    put(hx + 3, ey + 2, PAL.eye); put(hx + 6, ey + 2, PAL.eye);      // ปากยิ้ม ‿
    put(hx + 4, ey + 3, PAL.eye); put(hx + 5, ey + 3, PAL.eye);

    // ลำตัว (เสื้อ) + แขน
    const by = top + headH;
    const bx = cx - Math.ceil(tw / 2);
    rect(bx, by, tw, th, shirt);
    if (tw >= 8) { put(bx, by + th - 1, null); put(bx + tw - 1, by + th - 1, null); }   // พุงกลม ๆ
    rect(bx - 1, by + 1, 1, th - 2, shirt); rect(bx + tw, by + 1, 1, th - 2, shirt);   // แขนเสื้อ
    put(bx - 1, by + th - 1, skin); put(bx + tw, by + th - 1, skin);                     // มือ
    // ขา + รองเท้า
    const ly = by + th;
    const inset = tw >= 8 ? 1 : 0;                                   // ตัวกว้าง: ขาหดเข้าจากขอบพุง
    const legW = Math.max(2, Math.floor((tw - 2 * inset - 1) / 2));
    const lx = bx + inset, rx = bx + tw - inset - legW;               // มีช่องว่างระหว่างขาเสมอ
    rect(lx, ly, legW, lh, PAL.pants); rect(rx, ly, legW, lh, PAL.pants);
    rect(lx - 1, ly + lh, legW + 1, 1, PAL.shoe); rect(rx, ly + lh, legW + 1, 1, PAL.shoe);

    // เส้นขอบรอบตัว (สไตล์ 8-bit)
    const out = g.map(r => r.slice());
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (g[y][x]) continue;
      const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g[y + dy] && g[y + dy][x + dx] && g[y + dy][x + dx] !== PAL.line);
      if (n) out[y][x] = PAL.line;
    }
    return out;
  }

  // แปลงตารางเป็น SVG (รวม pixel ที่สีเดียวกันในแถวเดียวกันเป็นสี่เหลี่ยมเดียว)
  function svg(opts) {
    const g = grid(opts), H = g.length, W = g[0].length;
    let r = '';
    for (let y = 0; y < H; y++) {
      let x = 0;
      while (x < W) {
        const c = g[y][x];
        if (!c) { x++; continue; }
        let w = 1; while (x + w < W && g[y][x + w] === c) w++;
        r += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="1" fill="' + c + '"/>';
        x += w;
      }
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" shape-rendering="crispEdges" role="img" aria-label="' + (opts.label || 'ตัวละคร') + '" style="width:100%;height:100%">' + r + '</svg>';
  }

  return { svg, PAL, HAIR, bodyFrom };
})();
