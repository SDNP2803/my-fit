/* ระบบซิงก์ข้อมูลกับ Firebase
   หลักการ: localStorage ยังเป็นที่เก็บหลักของหน้าเว็บ (เร็ว ใช้ได้แม้ออฟไลน์)
   ไฟล์นี้คอย "ส่งขึ้น" เมื่อมีการบันทึก และ "ดึงลง" เมื่อคลาวด์เปลี่ยน
   โครงสร้างบน Firestore:
     users/{uid}                 → { plan, timer, avatar, updatedAt }
     users/{uid}/weights/{week}  → { w, t }
     users/{uid}/meals/{id}      → { date, time, meal, items[], note, t }                                   */
(function () {
  const acct = () => document.getElementById('acct');
  if (typeof firebase === 'undefined' || !window.FT_FIREBASE_CONFIG) {
    // โหลด Firebase ไม่ได้ (ออฟไลน์ หรือเปิดจากไฟล์ในเครื่อง) → ใช้แบบเดิมไปก่อน
    document.addEventListener('DOMContentLoaded', () => { if (acct()) acct().innerHTML = '<span class="st">ใช้แบบออฟไลน์</span>'; });
    return;
  }

  firebase.initializeApp(window.FT_FIREBASE_CONFIG);
  const auth = firebase.auth();
  const db = firebase.firestore();
  db.settings({ ignoreUndefinedProperties: true });
  // เก็บสำเนาไว้ในเครื่อง เขียนตอนออฟไลน์ได้ แล้วส่งขึ้นเองเมื่อกลับมาออนไลน์
  db.enablePersistence({ synchronizeTabs: true }).catch(() => {});

  const K = FT.KEYS;
  const SYNC_MARK = 'ft-sync-uid';   // เครื่องนี้รวมข้อมูลกับบัญชีไหนไปแล้ว
  let user = null, ready = false, unsubs = [], pending = 0, lastErr = '', authKnown = false;

  const userDoc = () => db.collection('users').doc(user.uid);
  
  // ---------- แสดงสถานะบนเมนู ----------
  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4500);
  }
  function status() {
    if (!navigator.onLine) return '<span class="st">ออฟไลน์ · จะซิงก์เมื่อออนไลน์</span>';
    if (lastErr) return '<span class="st bad" title="' + lastErr.replace(/"/g, '') + '">ซิงก์ไม่สำเร็จ</span>';
    if (!ready || pending) return '<span class="st">กำลังซิงก์…</span>';
    return '<span class="st ok">ซิงก์แล้ว</span>';
  }
  function renderAcct() {
    const el = acct(); if (!el) return;
    if (!authKnown) { el.innerHTML = '<span class="st">กำลังเชื่อมต่อ…</span>'; return; }
    if (!user) {
      el.innerHTML = '<button type="button" id="signin">เข้าสู่ระบบด้วย Google</button>';
      el.querySelector('#signin').onclick = signIn;
      return;
    }
    const name = user.displayName || user.email || '';
    el.innerHTML = status() + '<span class="av" title="' + name.replace(/[<>"&]/g, '') + '">' + (name.trim()[0] || '?').toUpperCase().replace(/[<>&]/g, '') + '</span><button type="button" id="signout">ออกจากระบบ</button>';
    el.querySelector('#signout').onclick = signOut;
  }
  window.addEventListener('online', renderAcct);
  window.addEventListener('offline', renderAcct);
  document.addEventListener('DOMContentLoaded', renderAcct);

  // ติดตามการเขียนขึ้นคลาวด์ เพื่อแสดง "กำลังซิงก์" / "ซิงก์แล้ว"
  function track(promise) {
    pending++; renderAcct();
    return promise.then(() => { lastErr = ''; }).catch(e => { lastErr = e.message || String(e); console.error(e); })
      .finally(() => { pending--; renderAcct(); });
  }

  // ---------- ล็อกอิน / ล็อกเอาต์ ----------
  function signIn() {
    auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()).catch(e => {
      const msg = {
        'auth/popup-blocked': 'เบราว์เซอร์บล็อกหน้าต่างล็อกอิน อนุญาตป๊อปอัปแล้วลองใหม่',
        'auth/popup-closed-by-user': 'ปิดหน้าต่างล็อกอินก่อนเสร็จ',
        'auth/unauthorized-domain': 'โดเมนนี้ยังไม่ได้รับอนุญาตใน Firebase (Authorized domains)',
        'auth/operation-not-supported-in-this-environment': 'เปิดจากไฟล์ในเครื่องล็อกอินไม่ได้ ให้เปิดผ่านเว็บ'
      }[e.code] || ('ล็อกอินไม่สำเร็จ: ' + (e.code || e.message));
      toast(msg);
    });
  }
  async function signOut() {
    await auth.signOut();
    // ล้างข้อมูลของบัญชีออกจากเครื่องนี้ (ข้อมูลยังอยู่ครบบนคลาวด์)
    FT.saveLocal(K.plan, null); FT.saveLocal(K.weights, null); FT.saveLocal(K.wdays, null); FT.saveLocal(K.meals, null); FT.saveLocal(K.avatar, null); FT.saveLocal(K.advice, null); FT.saveLocal(K.prefs, null);
    localStorage.removeItem(SYNC_MARK);
    FT.emit();
    toast('ออกจากระบบแล้ว ข้อมูลยังอยู่บนคลาวด์ ล็อกอินอีกครั้งเพื่อดึงกลับมา');
  }

  // ---------- ข้อมูลแบบ "ค่าเดียว" เก็บเป็นฟิลด์ใน users/{uid} ----------
  const FIELDS = { [K.plan]: 'plan', [K.timer]: 'timer', [K.avatar]: 'avatar', [K.advice]: 'advice', [K.prefs]: 'prefs' };
  // ---------- ข้อมูลแบบ "รายการ" เก็บเป็น collection ย่อย (1 รายการ = 1 document) ----------
  const COLLS = {
    [K.weights]: { name: 'weights', id: e => e.week,
      toDoc: e => ({ w: e.w }), fromDoc: (id, d) => ({ week: id, w: d.w }),
      sort: (a, b) => a.week < b.week ? -1 : 1 },
    [K.wdays]: { name: 'wdays', id: e => e.date,
      toDoc: e => ({ w: e.w }), fromDoc: (id, d) => ({ date: id, w: d.w }),
      sort: (a, b) => a.date < b.date ? -1 : 1 },
    [K.meals]: { name: 'meals', id: e => e.id,
      toDoc: e => { const d = Object.assign({}, e); delete d.id; return d; },
      fromDoc: (id, d) => Object.assign({ id }, d, { t: undefined }),
      sort: (a, b) => (a.date + (a.time || '')) < (b.date + (b.time || '')) ? -1 : 1 }
  };
  const col = c => userDoc().collection(c.name);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ---------- ส่งขึ้นคลาวด์ทุกครั้งที่หน้าเว็บบันทึก ----------
  // ถ้าบันทึกตอนระบบยังเชื่อมต่อไม่เสร็จ (เพิ่งเปิดหน้า) → จดไว้ก่อน แล้วส่งขึ้นทีหลัง ไม่ให้ข้อมูลหาย
  const dirty = new Map();            // key → ค่าก่อนแก้ครั้งแรก (ใช้หาว่าอะไรถูกลบ)
  FT.onSave((key, value, prev) => {
    if (!ready) {
      if ((!authKnown || user) && (FIELDS[key] || COLLS[key]) && !dirty.has(key)) dirty.set(key, prev);
      return;
    }
    push(key, value, prev);
  });
  function flushDirty() {
    dirty.forEach((prev, key) => push(key, FT.load(key, null), prev));
    dirty.clear();
  }
  function push(key, value, prev) {
    if (FIELDS[key]) {
      track(userDoc().set({ [FIELDS[key]]: value, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }));
    } else if (COLLS[key]) {
      // เทียบรายการเก่ากับใหม่ ส่งเฉพาะรายการที่เพิ่ม/แก้/ลบ
      const c = COLLS[key];
      const before = new Map((prev || []).map(e => [c.id(e), c.toDoc(e)]));
      const after = new Map((value || []).map(e => [c.id(e), c.toDoc(e)]));
      const batch = db.batch(); let n = 0;
      after.forEach((d, id) => { if (!same(before.get(id), d)) { batch.set(col(c).doc(id), Object.assign({}, d, { t: Date.now() })); n++; } });
      before.forEach((d, id) => { if (!after.has(id)) { batch.delete(col(c).doc(id)); n++; } });
      if (n) track(batch.commit());
    }
  }

  // ---------- ล็อกอินครั้งแรกบนเครื่องนี้: รวมข้อมูลในเครื่องกับบนคลาวด์ ----------
  // ค่าเดียว: ใช้ตัวที่แก้ล่าสุด · รายการ: รวมกัน ถ้า id ซ้ำใช้ค่าบนคลาวด์
  const stamp = o => o ? (o.u || o.savedAt || 0) : -1;
  async function mergeFirstTime() {
    const docSnap = await userDoc().get();
    const cloud = docSnap.exists ? docSnap.data() : {};
    const batch = db.batch();
    const top = { updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    let moved = 0;
    for (const key in FIELDS) {
      const local = FT.load(key, null), remote = cloud[FIELDS[key]] || null;
      const pick = stamp(local) > stamp(remote) ? local : (remote || local);
      if (pick) top[FIELDS[key]] = pick;
      if (pick && pick === local && key === K.plan) moved++;
      FT.saveLocal(key, pick);
    }
    batch.set(userDoc(), top, { merge: true });
    for (const key in COLLS) {
      const c = COLLS[key];
      const snap = await col(c).get();
      const merged = new Map(snap.docs.map(d => [d.id, c.fromDoc(d.id, d.data())]));
      FT.load(key, []).forEach(e => {
        if (!merged.has(c.id(e))) { merged.set(c.id(e), e); batch.set(col(c).doc(c.id(e)), Object.assign({}, c.toDoc(e), { t: Date.now() })); moved++; }
      });
      FT.saveLocal(key, [...merged.values()].sort(c.sort));
    }
    await batch.commit();
    localStorage.setItem(SYNC_MARK, user.uid);
    if (moved) toast('ย้ายข้อมูลในเครื่องนี้ขึ้นคลาวด์แล้ว');
  }

  // ---------- ฟังการเปลี่ยนแปลงจากคลาวด์ (อีกเครื่องบันทึก → เครื่องนี้อัปเดตเอง) ----------
  function listen() {
    const onErr = e => { lastErr = e.message; renderAcct(); };
    unsubs.push(userDoc().onSnapshot(s => {
      const d = s.data() || {};
      for (const key in FIELDS) if (d[FIELDS[key]]) FT.saveLocal(key, d[FIELDS[key]]);
      FT.emit();
    }, onErr));
    for (const key in COLLS) {
      const c = COLLS[key];
      unsubs.push(col(c).onSnapshot(qs => {
        FT.saveLocal(key, qs.docs.map(d => c.fromDoc(d.id, d.data())).sort(c.sort));
        FT.emit();
      }, onErr));
    }
  }

  auth.onAuthStateChanged(async u => {
    unsubs.forEach(f => f()); unsubs = [];
    user = u; ready = false; lastErr = ''; authKnown = true;
    renderAcct();
    if (!u) { dirty.clear(); return; }
    try {
      if (localStorage.getItem(SYNC_MARK) !== u.uid) await mergeFirstTime();
      ready = true;
      flushDirty();                  // ส่งสิ่งที่บันทึกไว้ระหว่างรอเชื่อมต่อ ก่อนเริ่มฟังคลาวด์
      listen();
    } catch (e) {
      lastErr = e.message || String(e);
      console.error(e);
      toast('เชื่อมต่อฐานข้อมูลไม่สำเร็จ: ' + (e.code || e.message));
    }
    renderAcct();
  });
})();
