/* ระบบซิงก์ข้อมูลกับ Firebase
   หลักการ: localStorage ยังเป็นที่เก็บหลักของหน้าเว็บ (เร็ว ใช้ได้แม้ออฟไลน์)
   ไฟล์นี้คอย "ส่งขึ้น" เมื่อมีการบันทึก และ "ดึงลง" เมื่อคลาวด์เปลี่ยน
   โครงสร้างบน Firestore:
     users/{uid}                 → { plan, timer, updatedAt }
     users/{uid}/weights/{week}  → { w, t }                                      */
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
  let user = null, ready = false, unsubs = [], pending = 0, lastErr = '';

  const userDoc = () => db.collection('users').doc(user.uid);
  const weightsCol = () => userDoc().collection('weights');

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
    FT.saveLocal(K.plan, null); FT.saveLocal(K.weights, null);
    localStorage.removeItem(SYNC_MARK);
    FT.emit();
    toast('ออกจากระบบแล้ว ข้อมูลยังอยู่บนคลาวด์ ล็อกอินอีกครั้งเพื่อดึงกลับมา');
  }

  // ---------- ส่งขึ้นคลาวด์ทุกครั้งที่หน้าเว็บบันทึก ----------
  FT.onSave((key, value, prev) => {
    if (!user || !ready) return;
    if (key === K.plan || key === K.timer) {
      const field = key === K.plan ? 'plan' : 'timer';
      track(userDoc().set({ [field]: value, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }));
    } else if (key === K.weights) {
      // เทียบรายการเก่ากับใหม่ ส่งเฉพาะสัปดาห์ที่เพิ่ม/แก้/ลบ
      const before = new Map((prev || []).map(e => [e.week, e.w]));
      const after = new Map((value || []).map(e => [e.week, e.w]));
      const batch = db.batch(); let n = 0;
      after.forEach((w, week) => { if (before.get(week) !== w) { batch.set(weightsCol().doc(week), { w, t: Date.now() }); n++; } });
      before.forEach((w, week) => { if (!after.has(week)) { batch.delete(weightsCol().doc(week)); n++; } });
      if (n) track(batch.commit());
    }
  });

  // ---------- ล็อกอินครั้งแรกบนเครื่องนี้: รวมข้อมูลในเครื่องกับบนคลาวด์ ----------
  const stamp = o => o ? (o.u || o.savedAt || 0) : -1;
  async function mergeFirstTime() {
    const [docSnap, wSnap] = await Promise.all([userDoc().get(), weightsCol().get()]);
    const cloud = docSnap.exists ? docSnap.data() : {};
    const cloudW = new Map(wSnap.docs.map(d => [d.id, d.data().w]));
    const localPlan = FT.load(K.plan, null), localTimer = FT.load(K.timer, null), localW = FT.load(K.weights, []);

    const plan = stamp(localPlan) > stamp(cloud.plan) ? localPlan : (cloud.plan || null);
    const timer = stamp(localTimer) > stamp(cloud.timer) ? localTimer : (cloud.timer || localTimer || null);
    const merged = new Map(cloudW);                         // ถ้าสัปดาห์ซ้ำกัน ใช้ค่าบนคลาวด์
    let added = 0;
    localW.forEach(e => { if (!merged.has(e.week)) { merged.set(e.week, e.w); added++; } });

    const batch = db.batch();
    const top = { updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    if (plan) top.plan = plan;
    if (timer) top.timer = timer;
    batch.set(userDoc(), top, { merge: true });
    localW.forEach(e => { if (!cloudW.has(e.week)) batch.set(weightsCol().doc(e.week), { w: e.w, t: Date.now() }); });
    await batch.commit();

    FT.saveLocal(K.plan, plan); FT.saveLocal(K.timer, timer);
    FT.saveLocal(K.weights, [...merged].map(([week, w]) => ({ week, w })).sort((a, b) => a.week < b.week ? -1 : 1));
    localStorage.setItem(SYNC_MARK, user.uid);
    if (added || (localPlan && plan === localPlan)) toast('ย้ายข้อมูลในเครื่องนี้ขึ้นคลาวด์แล้ว');
  }

  // ---------- ฟังการเปลี่ยนแปลงจากคลาวด์ (อีกเครื่องบันทึก → เครื่องนี้อัปเดตเอง) ----------
  function listen() {
    unsubs.push(userDoc().onSnapshot(s => {
      const d = s.data() || {};
      if (d.plan) FT.saveLocal(K.plan, d.plan);
      if (d.timer) FT.saveLocal(K.timer, d.timer);
      FT.emit();
    }, e => { lastErr = e.message; renderAcct(); }));
    unsubs.push(weightsCol().onSnapshot(qs => {
      const list = qs.docs.map(d => ({ week: d.id, w: d.data().w })).sort((a, b) => a.week < b.week ? -1 : 1);
      FT.saveLocal(K.weights, list);
      FT.emit();
    }, e => { lastErr = e.message; renderAcct(); }));
  }

  auth.onAuthStateChanged(async u => {
    unsubs.forEach(f => f()); unsubs = [];
    user = u; ready = false; lastErr = '';
    renderAcct();
    if (!u) return;
    try {
      if (localStorage.getItem(SYNC_MARK) !== u.uid) await mergeFirstTime();
      ready = true;
      listen();
    } catch (e) {
      lastErr = e.message || String(e);
      console.error(e);
      toast('เชื่อมต่อฐานข้อมูลไม่สำเร็จ: ' + (e.code || e.message));
    }
    renderAcct();
  });
})();
