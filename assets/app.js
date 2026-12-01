/* ไฟล์ JavaScript กลาง: เมนู, การเก็บข้อมูล, สูตรคำนวณ
   ทุกหน้าโหลดไฟล์นี้ก่อน แล้วเรียกใช้ผ่านตัวแปร FT */
window.FT = (function () {
  // ---------- เมนูด้านบน (แก้ที่นี่ที่เดียว ทุกหน้าเปลี่ยนตาม) ----------
  const PAGES = [
    { id: 'home', href: './', label: 'หน้าหลัก' },
    { id: 'calories', href: 'calories.html', label: 'คำนวณแคล' },
    { id: 'weight', href: 'weight.html', label: 'น้ำหนัก' },
    { id: 'timer', href: 'timer.html', label: 'จับเวลา' }
  ];
  function nav(current) {
    const el = document.getElementById('nav');
    if (!el) return;
    el.className = 'nav';
    el.innerHTML = '<a class="brand" href="./">My Fit</a><div class="links">' +
      PAGES.map(p => '<a href="' + p.href + '"' + (p.id === current ? ' aria-current="page"' : '') + '>' + p.label + '</a>').join('') +
      '</div><div class="acct" id="acct"></div>';
  }

  // ---------- เก็บ/อ่านข้อมูลในเบราว์เซอร์ ----------
  // ใช้คำนำหน้า ft- กันชื่อชนกับเว็บอื่นใน sdnp2803.github.io
  const KEYS = { plan: 'ft-plan', weights: 'ft-weights', timer: 'set-timer-cfg' };
  function load(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  // saveLocal: เขียนลงเครื่องอย่างเดียว (ใช้ตอนรับข้อมูลจากคลาวด์)
  function saveLocal(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) { return false; }
  }
  // save: เขียนลงเครื่อง แล้วแจ้ง sync.js ให้ส่งขึ้นคลาวด์ (ถ้าล็อกอินอยู่)
  const hooks = [];
  function save(key, value) {
    const prev = load(key, null);
    if (value && typeof value === 'object' && !Array.isArray(value)) value.u = Date.now(); // เวลาแก้ล่าสุด ใช้ตัดสินตอนรวมข้อมูล
    const ok = saveLocal(key, value);
    hooks.forEach(h => { try { h(key, value, prev); } catch (e) { console.error(e); } });
    return ok;
  }
  const onSave = fn => hooks.push(fn);
  // แจ้งทุกหน้าว่าข้อมูลเปลี่ยนจากที่อื่น (อีกเครื่อง / ล็อกเอาต์)
  const emit = () => window.dispatchEvent(new Event('ft-data'));

  // ---------- วันที่ ----------
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const fromISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  // วันจันทร์ของสัปดาห์ที่วันนั้นอยู่ (ใช้เป็น "รหัสสัปดาห์")
  function weekStart(d) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x;
  }
  const weeksBetween = (a, b) => Math.round((fromISO(b) - fromISO(a)) / (7 * 864e5));
  const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const thDate = d => d.getDate() + ' ' + TH_MONTH[d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(-2);

  // ---------- สูตรคำนวณ ----------
  const ACTIVITY = [
    { f: 1.2, label: 'นั่งทำงาน แทบไม่ออกกำลัง' },
    { f: 1.375, label: 'ออกกำลังเบา 1–3 วัน/สัปดาห์' },
    { f: 1.55, label: 'ออกกำลังปานกลาง 3–5 วัน/สัปดาห์' },
    { f: 1.725, label: 'ออกกำลังหนัก 6–7 วัน/สัปดาห์' },
    { f: 1.9, label: 'หนักมาก หรือใช้แรงงาน' }
  ];
  const KCAL_PER_KG = 7700;          // ไขมัน 1 kg ≈ 7,700 kcal (ค่าประมาณ)
  const MIN_KCAL = { m: 1500, f: 1200 };
  const LIMITS = { age: [18, 80], h: [120, 230], w: [30, 300], tw: [30, 300] };

  const bmi = (w, h) => w / Math.pow(h / 100, 2);

  // รับค่าที่ผู้ใช้กรอก คืนผลคำนวณทั้งหมด + คำเตือน
  function calc(inp) {
    const r = { errors: [], warns: [] };
    for (const k in LIMITS) {
      const v = inp[k];
      if (!(v >= LIMITS[k][0] && v <= LIMITS[k][1])) r.errors.push(k);
    }
    if (r.errors.length) return r;

    r.bmr = 10 * inp.w + 6.25 * inp.h - 5 * inp.age + (inp.sex === 'm' ? 5 : -161);
    r.tdee = r.bmr * inp.act;
    r.bmiNow = bmi(inp.w, inp.h);
    r.bmiTarget = bmi(inp.tw, inp.h);

    const diff = inp.tw - inp.w;
    r.goal = Math.abs(diff) < 0.5 ? 'keep' : diff < 0 ? 'lose' : 'gain';
    r.floor = Math.max(MIN_KCAL[inp.sex], r.bmr);

    if (r.bmiTarget < 18.5) {
      r.blocked = true;
      r.warns.push({ t: 'err', m: 'น้ำหนักเป้าหมายทำให้ BMI ต่ำกว่า 18.5 (น้ำหนักน้อยเกินไป) ควรตั้งเป้าอย่างน้อย ' + (18.5 * Math.pow(inp.h / 100, 2)).toFixed(1) + ' kg' });
    }

    let rate = r.goal === 'keep' ? 0 : inp.rate;
    if (r.goal === 'gain') rate = Math.min(rate, 0.5);
    const delta = rate * KCAL_PER_KG / 7;
    r.target = r.goal === 'lose' ? r.tdee - delta : r.goal === 'gain' ? r.tdee + delta : r.tdee;
    r.rate = rate;

    if (r.goal === 'lose') {
      if (r.target < r.floor) {
        r.target = r.floor;
        r.rate = Math.max(0, (r.tdee - r.floor) * 7 / KCAL_PER_KG);
        if (r.rate < 0.05) {
          r.warns.push({ t: 'warn', m: 'พลังงานที่ใช้ต่อวันใกล้กับขั้นต่ำที่ปลอดภัยแล้ว ลดด้วยการกินน้อยลงอย่างเดียวไม่ได้ ลองเพิ่มระดับกิจกรรมหรือออกกำลังกาย' });
        } else {
          r.warns.push({ t: 'warn', m: 'ความเร็วที่เลือกทำให้แคลต่ำกว่าขั้นต่ำที่ปลอดภัย จึงปรับเป้าเป็น ' + Math.round(r.floor) + ' kcal และลดความเร็วเหลือ ~' + r.rate.toFixed(2) + ' kg/สัปดาห์' });
        }
      }
      if (inp.rate > inp.w * 0.01) {
        r.warns.push({ t: 'warn', m: 'ลดเร็วกว่า 1% ของน้ำหนักตัวต่อสัปดาห์ เสี่ยงเสียกล้ามเนื้อ แนะนำไม่เกิน ' + (inp.w * 0.01).toFixed(1) + ' kg/สัปดาห์' });
      }
    }
    r.weeks = r.rate > 0 ? Math.abs(diff) / r.rate : 0;

    // สารอาหารหลัก: โปรตีนต่อน้ำหนักตัว, ไขมัน 25% ของแคล, ที่เหลือเป็นคาร์บ
    // ช่วงลดน้ำหนักใช้น้ำหนักเป้าหมาย ไม่ให้โปรตีนสูงเกินจริงในคนที่น้ำหนักมาก
    const pPerKg = r.goal === 'lose' ? 1.8 : 1.6;
    r.protein = pPerKg * (r.goal === 'lose' ? inp.tw : inp.w);
    r.fat = r.target * 0.25 / 9;
    r.carb = Math.max(0, (r.target - r.protein * 4 - r.fat * 9) / 4);
    return r;
  }

  // น้ำหนักตามแผน ณ สัปดาห์ที่ n นับจากวันเริ่ม
  function planWeightAt(plan, weeks) {
    const sign = plan.res.goal === 'lose' ? -1 : plan.res.goal === 'gain' ? 1 : 0;
    const rate = plan.lineRate != null ? plan.lineRate : plan.res.rate; // เส้นแผนใช้ความเร็วตอนตั้งแผน
    const w = plan.startWeight + sign * rate * weeks;
    return sign < 0 ? Math.max(w, plan.inp.tw) : sign > 0 ? Math.min(w, plan.inp.tw) : w;
  }

  const fmt0 = n => Math.round(n).toLocaleString('th-TH');
  const fmt1 = n => (Math.round(n * 10) / 10).toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  return { nav, KEYS, load, save, saveLocal, onSave, emit, toISO, fromISO, weekStart, weeksBetween, thDate, ACTIVITY, KCAL_PER_KG, calc, planWeightAt, bmi, fmt0, fmt1 };
})();
