/* ตัวเชื่อม Gemini API สำหรับประเมินโภชนาการจากรูป/ข้อความ
   - API key ของแต่ละคนเก็บใน localStorage ของเครื่องนั้นเท่านั้น (ไม่ซิงก์ ไม่อยู่ในไฟล์สำรอง)
   - เรียก API ตรงจากเบราว์เซอร์ ไม่ผ่านเซิร์ฟเวอร์ของเรา
   - ชื่อโมเดลและรูปแบบคำสั่งของ Google เปลี่ยนบ่อย จึงถามรายชื่อโมเดลจาก key จริง
     และลองรูปแบบคำสั่งหลายแบบจนกว่าจะใช้ได้                                        */
window.Gemini = (function () {
  const BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const LS = { key: 'ft-gemini-key', model: 'ft-gemini-model', mode: 'ft-gemini-mode', list: 'ft-gemini-models', auto: 'ft-gemini-auto' };
  const get = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };

  // ---------- ข้อผิดพลาดที่อ่านเข้าใจ ----------
  class GeminiError extends Error { constructor(msg, code) { super(msg); this.code = code; } }
  function explain(status, body) {
    const m = (body && body.error && (body.error.message || body.error.status)) || '';
    if (/API key not valid|API_KEY_INVALID/i.test(m)) return new GeminiError('API key ไม่ถูกต้อง ลองคัดลอกใหม่จาก Google AI Studio', 'key');
    if (status === 401) return new GeminiError('Google ไม่รับ key นี้ (401) ลองคัดลอก key ใหม่ทั้งหมด หรือลบแล้วสร้าง key ใหม่ใน AI Studio', 'key');
    if (status === 403) return new GeminiError('key นี้ไม่มีสิทธิ์ใช้ Gemini API (403) ลองสร้าง key ใหม่ใน AI Studio', 'forbidden');
    if (status === 429) return new GeminiError('ใช้ครบโควตาแล้ว รอสักพัก (โควตารายวันรีเซ็ตทุกวัน) หรือกรอกเองไปก่อน', 'quota');
    if (status >= 500) return new GeminiError('ระบบ Gemini ไม่ว่างชั่วคราว ลองใหม่อีกครั้ง', 'busy');
    if (status === 404) return new GeminiError('ไม่พบโมเดลนี้ ลองกด "ทดสอบ key" ในตั้งค่า AI เพื่อเลือกโมเดลใหม่', 'model');
    return new GeminiError('เรียก AI ไม่สำเร็จ (' + status + ') ' + m, 'other');
  }
  // ทุกคำขอมีเวลารอสูงสุด ถ้า Google ไม่ตอบ จะได้ไม่ค้างเงียบ ๆ
  async function call(path, key, body, timeoutMs = 30000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res, data = null;
    try {
      res = await fetch(BASE + path, {
        method: body ? 'POST' : 'GET',
        headers: Object.assign({ 'x-goog-api-key': key }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl.signal
      });
      try { data = await res.json(); } catch (e) {}
    } catch (e) {
      clearTimeout(timer);
      if (e.name === 'AbortError') throw new GeminiError('Google ไม่ตอบกลับภายใน ' + Math.round(timeoutMs / 1000) + ' วินาที อาจเป็นเพราะเน็ตช้า หรือมีส่วนเสริม/โปรแกรมป้องกันไวรัสบล็อก googleapis.com', 'timeout');
      throw new GeminiError('เชื่อมต่อ Gemini ไม่ได้ อาจไม่มีเน็ต หรือมีส่วนเสริม/โปรแกรมป้องกันไวรัสบล็อก googleapis.com', 'network');
    }
    clearTimeout(timer);
    if (!res.ok) { const err = explain(res.status, data); err.status = res.status; err.raw = data; throw err; }
    return data;
  }

  // ---------- รายชื่อโมเดล: เลือก Flash รุ่นล่าสุดที่เป็นรุ่นเสถียร ----------
  async function listModels(key) {
    const data = await call('/models?pageSize=1000', key, null, 20000);
    return (data.models || [])
      .filter(m => (m.supportedGenerationMethods || ['generateContent']).includes('generateContent'))
      .map(m => m.name.replace(/^models\//, ''));
  }
  const SKIP = /lite|image|tts|live|audio|embed|transcribe|translate|omni|veo|lyria|imagen|robotics|computer|learnlm|gemma|aqa|exp/i;
  const ver = n => { const m = n.match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
  // ลำดับโมเดลที่จะลอง: Flash รุ่นเสถียร (ใหม่→เก่า) → Flash-Lite (โควตาฟรีมักเยอะกว่า) → รุ่น preview
  const SKIP_LITE = new RegExp(SKIP.source.replace('lite|', ''), 'i');
  function candidates(names) {
    const by = arr => arr.sort((a, b) => ver(b) - ver(a) || a.length - b.length);
    const ok = names.filter(n => /flash/i.test(n) && !SKIP_LITE.test(n));
    const flash = by(ok.filter(n => !/lite/i.test(n) && !/preview/i.test(n)));
    const lite = by(ok.filter(n => /lite/i.test(n) && !/preview/i.test(n)));
    const prev = by(ok.filter(n => /preview/i.test(n)));
    return flash.slice(0, 3).concat(lite.slice(0, 2), prev.slice(0, 1));
  }
  const pickDefault = names => candidates(names)[0] || names[0] || '';

  // ---------- รูป: ย่อให้ยาวสุด 1024px แล้วสร้าง JPEG ใหม่ (ข้อมูลแฝงอย่าง GPS หายไปด้วย) ----------
  function shrinkImage(file, max = 1024) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        const dataUrl = c.toDataURL('image/jpeg', 0.82);
        resolve({ dataUrl, mime: 'image/jpeg', b64: dataUrl.split(',')[1] });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new GeminiError('เปิดรูปนี้ไม่ได้ ลองถ่ายใหม่ หรือใช้ไฟล์ JPG/PNG', 'image')); };
      img.src = url;
    });
  }

  // ---------- คำสั่งและรูปแบบคำตอบ ----------
  const SYSTEM = [
    'คุณเป็นผู้ช่วยประเมินค่าโภชนาการของอาหาร (เน้นอาหารไทย) จากรูปภาพและ/หรือคำอธิบายของผู้ใช้',
    'แยกอาหารเป็นส่วนประกอบหลักทีละรายการ ระบุปริมาณโดยประมาณไว้ในชื่อ เช่น "ข้าวสวย (~155 g)"',
    'ประมาณพลังงาน (kcal) โปรตีน ไขมัน คาร์โบไฮเดรต (กรัม) และโซเดียม (มิลลิกรัม) ของแต่ละรายการ ด้วยค่าที่สมเหตุสมผล',
    'ให้น้ำหนักกับคำอธิบายของผู้ใช้มากกว่าการเดาจากรูป ถ้ามีฉลากโภชนาการในรูป ให้ใช้ตัวเลขจากฉลาก',
    'ถ้ารูปหรือข้อความไม่ใช่อาหาร เครื่องดื่ม หรือฉลากอาหาร ให้ is_food = false และ items เป็นรายการว่าง',
    'comment: ภาษาไทย 1–2 ประโยค สรุปสิ่งที่เห็นหรือสมมติฐานที่ใช้ (เช่น ปริมาณน้ำมัน) ห้ามให้คำแนะนำทางการแพทย์',
    'เมื่อผู้ใช้ส่งข้อความแก้ไขเพิ่มเติม ให้ตอบรายการทั้งหมดของมื้อนี้ใหม่ทั้งชุด ไม่ใช่เฉพาะส่วนที่แก้',
    'ถ้าข้อความเดียวมีหลายรูป: ถ้าเป็นอาหารชุดเดียวกันถ่ายก่อนและหลังกิน (รูปแรก = ก่อนกิน รูปถัดไป = ที่เหลือ) ให้ประเมินเฉพาะส่วนที่กินไปจริง = ก่อนกิน − ที่เหลือ ใส่สัดส่วนที่กินในชื่อ เช่น "ข้าวผัดหมู (กินไป ~2/3 จาน)" และบอกใน comment ว่าเหลืออะไรบ้าง ถ้าเป็นอาหารคนละจาน ให้รวมทุกจาน ถ้าผู้ใช้บอกเองว่ากินไปเท่าไร ให้เชื่อผู้ใช้',
    'ตอบเป็น JSON ตาม schema เท่านั้น'
  ].join('\n');
  const numS = d => ({ type: 'number', description: d });
  const SCHEMA = {
    type: 'object',
    properties: {
      is_food: { type: 'boolean' },
      comment: { type: 'string' },
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'ชื่ออาหารภาษาไทยพร้อมปริมาณโดยประมาณ' },
            kcal: numS('พลังงาน kcal'), protein: numS('โปรตีน g'), fat: numS('ไขมัน g'),
            carb: numS('คาร์โบไฮเดรต g'), sodium: numS('โซเดียม mg')
          },
          required: ['name', 'kcal', 'protein', 'fat', 'carb', 'sodium']
        }
      }
    },
    required: ['is_food', 'comment', 'items']
  };

  // รูปแบบคำสั่งที่ลองตามลำดับ (แบบใหม่ → แบบเก่า → ไม่บังคับ schema)
  const MODES = {
    format: (b, t) => { b.generationConfig = { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: t.schema } } }; },
    jsonSchema: (b, t) => { b.generationConfig = { responseMimeType: 'application/json', responseJsonSchema: t.schema }; },
    mime: (b) => { b.generationConfig = { responseMimeType: 'application/json' }; },
    plain: (b, t) => {
      delete b.systemInstruction;
      b.contents[0].parts.unshift({ text: t.system + '\nรูปแบบ JSON: ' + JSON.stringify(t.schema) });
    }
  };
  const ORDER = ['format', 'jsonSchema', 'mime', 'plain'];

  // ดึงข้อความ JSON ออกจากคำตอบของ Gemini
  function jsonOf(data) {
    const cand = data && data.candidates && data.candidates[0];
    if (!cand) {
      const why = data && data.promptFeedback && data.promptFeedback.blockReason;
      throw new GeminiError(why ? 'AI ไม่ตอบคำขอนี้ (' + why + ')' : 'AI ไม่ได้ตอบกลับ ลองใหม่', 'empty');
    }
    const text = ((cand.content && cand.content.parts) || []).filter(p => p.text && !p.thought).map(p => p.text).join('');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new GeminiError('อ่านคำตอบของ AI ไม่ได้ ลองใหม่', 'parse');
    try { return { j: JSON.parse(m[0]), raw: m[0] }; } catch (e) { throw new GeminiError('อ่านคำตอบของ AI ไม่ได้ ลองใหม่', 'parse'); }
  }
  // แก้คำที่ AI สะกดผิดบ่อย (เฉพาะรูปที่ไม่มีทางเป็นคำถูก) + ลบคำลงท้ายซ้ำติดกัน
  const TYPO = [[/ควรับ/g, 'ควรรับ'], [/(ครับ|ค่ะ)(\s*\1)+/g, '$1']];
  const fixTh = t => TYPO.reduce((a, [re, to]) => a.replace(re, to), String(t || ''));
  const num = v => { const x = parseFloat(v); return isFinite(x) && x >= 0 ? Math.round(x * 10) / 10 : 0; };

  // งานที่ 1: ประเมินอาหาร
  const FOOD = {
    system: SYSTEM, schema: SCHEMA,
    parse: ({ j, raw }) => ({
      isFood: j.is_food !== false,
      comment: fixTh(j.comment).slice(0, 400),
      items: (Array.isArray(j.items) ? j.items : []).slice(0, 30).map(i => ({
        name: String(i.name || 'ไม่ระบุ').slice(0, 120),
        kcal: num(i.kcal), p: num(i.protein), f: num(i.fat), c: num(i.carb), na: num(i.sodium)
      })),
      raw
    })
  };
  // งานที่ 2: คำแนะนำประจำวันจากสรุปที่กินทั้งวัน
  const ADVICE = {
    system: [
      'คุณเป็นผู้ช่วยด้านโภชนาการที่เป็นมิตร ให้คำแนะนำสั้น ๆ ภาษาไทย จากสรุปอาหารที่ผู้ใช้กินในวันนั้นเทียบกับเป้าหมาย',
      'headline: ประโยคสรุปภาพรวมของวัน 1 ประโยค น้ำเสียงให้กำลังใจ ไม่ตำหนิ',
      'tips: 2–3 ข้อ แต่ละข้อสั้น ทำได้จริงในมื้อถัดไปหรือพรุ่งนี้ อ้างอิงตัวเลขจริง เช่น โปรตีนขาดไปเท่าไร โซเดียมเกินเท่าไร',
      'ถ้าพลังงานต่ำกว่าเป้ามาก ให้แนะนำให้กินให้พอ ห้ามแนะนำให้อดอาหาร งดมื้อ หรือกินต่ำกว่าเป้า',
      'ไม่วินิจฉัยโรค ไม่ให้คำแนะนำทางการแพทย์ ไม่แนะนำยาหรืออาหารเสริม',
      'ตอบเป็น JSON ตาม schema เท่านั้น'
    ].join('\n'),
    schema: {
      type: 'object',
      properties: { headline: { type: 'string' }, tips: { type: 'array', items: { type: 'string' } } },
      required: ['headline', 'tips']
    },
    parse: ({ j }) => ({
      headline: fixTh(j.headline).slice(0, 200),
      tips: (Array.isArray(j.tips) ? j.tips : []).slice(0, 4).map(t => fixTh(t).slice(0, 240))
    })
  };

  // คำลงท้ายตามที่ผู้ใช้ตั้งไว้ (ครับ/ค่ะ) ให้เหมือนกันทุกคำตอบ
  function tone() {
    let p = 'ครับ';
    try { p = ((window.FT && FT.load(FT.KEYS.prefs, {})) || {}).polite || 'ครับ'; } catch (e) {}
    const end = p === 'ค่ะ'
      ? 'ผู้พูดเป็นผู้หญิง: ใส่ "ค่ะ" ครั้งเดียวท้ายข้อความ (ถ้าเป็นคำถามใช้ "คะ") ห้ามใช้ "ครับ"'
      : 'ผู้พูดเป็นผู้ชาย: ใส่ "ครับ" ครั้งเดียวท้ายข้อความ ห้ามใช้ "ค่ะ" "คะ" หรือ "นะคะ"';
    return end + '\nไม่ต้องใส่คำลงท้ายทุกประโยค ใส่แค่ท้ายสุดของแต่ละข้อความ (headline และ tips แต่ละข้อนับเป็นข้อความแยกกัน)' +
      '\nเขียนภาษาไทยให้สะกดถูกต้องตามพจนานุกรม เป็นธรรมชาติแบบคนไทยพูด ระวังคำที่มีตัวอักษรซ้อน เช่น "ควรรับประทาน" (ร สองตัว)';
  }

  // ส่งคำขอ: เลือกโมเดล (อัตโนมัติสลับรุ่นเมื่อโควตาเต็ม) + ลองรูปแบบคำสั่งหลายแบบ
  async function generate(contents, task, onStep = () => {}) {
    const key = get(LS.key);
    if (!key) throw new GeminiError('ยังไม่ได้ใส่ API key (ดูส่วน "ตั้งค่า AI" ด้านล่าง)', 'nokey');
    const chosen = get(LS.model);                     // '' = อัตโนมัติ
    let list = [];
    try { list = JSON.parse(get(LS.list) || '[]'); } catch (e) {}
    if (!chosen && !list.length) { onStep('กำลังหาโมเดลที่ใช้ได้'); list = candidates(await listModels(key)); set(LS.list, JSON.stringify(list)); }
    const auto = get(LS.auto);
    const models = chosen ? [chosen] : (auto ? [auto] : []).concat(list.filter(m => m !== auto));
    if (!models.length) throw new GeminiError('ไม่พบโมเดล Gemini ที่ใช้ได้ ลองกด "ทดสอบ key" ใหม่', 'model');
    const known = get(LS.mode);
    const order = known ? [known].concat(ORDER.filter(x => x !== known)) : ORDER;
    let lastErr;
    for (const [n, model] of models.entries()) {
      if (n) onStep('รุ่นก่อนหน้าไม่ว่าง กำลังลอง ' + model);
      for (const mode of order) {
        const sys = task.system + '\n' + tone();
        const body = { systemInstruction: { parts: [{ text: sys }] }, contents: JSON.parse(JSON.stringify(contents)) };
        MODES[mode](body, Object.assign({}, task, { system: sys }));
        body.generationConfig = Object.assign({ temperature: 0.4 }, body.generationConfig); // ต่ำลง = ภาษานิ่งขึ้น สะกดเพี้ยนน้อยลง
        try {
          const out = task.parse(jsonOf(await call('/models/' + encodeURIComponent(model) + ':generateContent', key, body)));
          set(LS.mode, mode);
          if (!chosen) set(LS.auto, model);
          out.model = model;
          return out;
        } catch (e) {
          lastErr = e;
          // ลองรูปแบบถัดไปเฉพาะกรณีที่ Google ไม่รับรูปแบบคำขอ (400) หรืออ่านคำตอบไม่ได้
          if (!(e.status === 400 && e.code !== 'key') && e.code !== 'parse') break;
        }
      }
      // โหมดอัตโนมัติ: โควตาเต็ม / ไม่มีแบบฟรี / ไม่มีสิทธิ์ / ไม่พบโมเดล / ไม่ตอบ → ลองรุ่นถัดไป
      if (chosen || !['quota', 'model', 'forbidden', 'busy', 'timeout'].includes(lastErr && lastErr.code)) throw lastErr;
    }
    throw lastErr;
  }

  // history: [{ role: 'user', text, img: {mime,b64} } | { role: 'model', raw }]
  function analyze(history, onStep) {
    const contents = history.map(h => h.role === 'model'
      ? { role: 'model', parts: [{ text: h.raw }] }
      : { role: 'user', parts: [].concat((h.imgs || (h.img ? [h.img] : [])).map(i => ({ inlineData: { mimeType: i.mime, data: i.b64 } })), [{ text: h.text || 'ประเมินอาหารในรูปนี้' }]) });
    return generate(contents, FOOD, onStep);
  }
  // งานที่ 3: คำแนะนำเรื่องน้ำหนัก เทียบผลจริงกับแผนที่ผู้ใช้เลือก
  const WEIGHT = {
    system: [
      'คุณเป็นโค้ชด้านน้ำหนักและโภชนาการที่เป็นมิตร ภาษาไทย อ่านข้อมูลแผนและน้ำหนักจริงรายสัปดาห์ของผู้ใช้ แล้วแนะนำว่าควรปรับอย่างไร',
      'ตัวเลขทุกตัวในข้อมูลคำนวณมาแล้ว ให้ใช้ตามนั้น ห้ามคำนวณใหม่หรือแต่งตัวเลขขึ้นเอง โดยเฉพาะเป้าแคลที่แนะนำ ใช้ค่า "เป้าแคลที่ระบบแนะนำ" เท่านั้น ถ้าไม่มีค่านี้ ห้ามเสนอตัวเลขเป้าแคลใหม่',
      'headline: 1 ประโยค บอกว่าตอนนี้เป็นไปตามแผนไหม (เร็วไป ช้าไป สวนทาง หรือตรงแผน) น้ำเสียงให้กำลังใจ ไม่ตำหนิ',
      'tips: 2–4 ข้อ สั้น ทำได้จริง เช่น ถ้าน้ำหนักสวนทางกับแผน ให้ดูก่อนว่ากินได้ตามเป้าจริงไหม (ใช้ข้อมูลอาหารที่บันทึกถ้ามี) แล้วค่อยปรับเป้า',
      'ถ้าบันทึกอาหารน้อยวัน ให้บอกว่าข้อมูลอาหารยังไม่พอสรุป และแนะนำให้บันทึกให้ครบขึ้น',
      'ถ้าข้อมูลน้ำหนักยังน้อยกว่า 3 สัปดาห์ ให้บอกว่าน้ำหนัก 1–2 สัปดาห์แรกแกว่งจากน้ำได้มาก ยังไม่ควรรีบปรับเป้า',
      'ห้ามแนะนำให้อดอาหาร งดมื้อ หรือกินต่ำกว่าขั้นต่ำที่ปลอดภัย ห้ามแนะนำยา อาหารเสริม หรือวินิจฉัยโรค ถ้าน้ำหนักลดเร็วผิดปกติหรือลดทั้งที่ตั้งใจเพิ่มต่อเนื่องหลายสัปดาห์ ให้แนะนำให้ปรึกษาแพทย์ได้',
      'ตอบเป็น JSON ตาม schema เท่านั้น'
    ].join('\n'),
    schema: ADVICE.schema,
    parse: ADVICE.parse
  };
  // งานที่ 4: โค้ชไลฟ์สไตล์ (แชตต่อเนื่อง) · กิจกรรม ทริป งานเลี้ยง การดื่ม ให้สอดคล้องกับแผน
  const COACH = {
    system: [
      'คุณเป็นโค้ชไลฟ์สไตล์และสุขภาพที่เป็นมิตร คุยภาษาไทยแบบเป็นกันเอง ช่วยวางแผนชีวิตประจำวัน กิจกรรม ทริปเที่ยว งานเลี้ยง ให้สอดคล้องกับแผนน้ำหนักของผู้ใช้',
      'ข้อความแรกมี "ข้อมูลของผู้ใช้" (แผน เป้าแคล อาหารและน้ำหนักช่วงนี้) ที่ระบบคำนวณมาแล้ว ใช้ตัวเลขตามนั้น ห้ามแต่งตัวเลขของผู้ใช้ขึ้นเอง',
      'reply: ตอบตรงคำถามก่อน 2–5 ประโยค อ้างอิงแผนของผู้ใช้ เช่น เป้าเพิ่มน้ำหนักควรกินให้ถึงเป้าแม้วันเที่ยว เป้าลดน้ำหนักให้เลือกทางที่เบากว่า',
      'ideas: 0–5 ข้อ ไอเดียที่ทำได้จริง เช่น กิจกรรมหรือทริปที่ได้ขยับตัว (เดินป่า ปั่นจักรยาน ว่ายน้ำ เดินเที่ยวเมือง) วิธีเลือกเมนูในงานเลี้ยง การกินมื้อถัดไป ถ้าคำถามไม่ต้องการไอเดีย ให้ส่งอาร์เรย์ว่าง',
      'ถ้าแนะนำสถานที่ ให้เป็นประเภทกิจกรรมหรือย่านที่รู้จักกันทั่วไป และบอกให้เช็กเวลาเปิดหรือรายละเอียดล่าสุดเอง ห้ามแต่งชื่อร้าน ราคา หรือเวลาเปิด',
      'เรื่องแอลกอฮอล์: ให้ข้อมูลตามจริงว่าแคลอรีสูงและกระทบการนอนและการฟื้นตัว แนะนำแบบลดผลกระทบ (ดื่มน้ำสลับ กินก่อนดื่ม นับแคลเครื่องดื่ม) ไม่ส่งเสริมให้ดื่ม ไม่ตำหนิ',
      'ห้ามแนะนำให้อดอาหาร งดมื้อ หรือออกกำลังหักโหมเพื่อ "ชดเชย" มื้อที่กินเยอะ ให้กลับมากินตามแผนมื้อถัดไปแทน',
      'ไม่วินิจฉัยโรค ไม่แนะนำยาหรืออาหารเสริม ถ้าผู้ใช้เล่าอาการผิดปกติ ให้แนะนำพบแพทย์',
      'ตอบเป็น JSON ตาม schema เท่านั้น'
    ].join('\n'),
    schema: {
      type: 'object',
      properties: { reply: { type: 'string' }, ideas: { type: 'array', items: { type: 'string' } } },
      required: ['reply', 'ideas']
    },
    parse: ({ j }) => ({
      reply: fixTh(j.reply).slice(0, 1200),
      ideas: (Array.isArray(j.ideas) ? j.ideas : []).slice(0, 6).map(t => fixTh(t).slice(0, 300))
    })
  };
  // history = [{role:'user'|'model', text}] · context = สรุปข้อมูลผู้ใช้ (ใส่ไว้หน้าข้อความแรก)
  function coach(history, context, onStep) {
    const contents = history.map((h, i) => ({ role: h.role === 'model' ? 'model' : 'user',
      parts: [{ text: (i === 0 ? 'ข้อมูลของผู้ใช้ (ระบบคำนวณ):\n' + context + '\n\nข้อความ: ' : '') + h.text }] }));
    return generate(contents, COACH, onStep);
  }

  function weightAdvise(summary, onStep) {
    return generate([{ role: 'user', parts: [{ text: summary }] }], WEIGHT, onStep);
  }

  // summary: ข้อความสรุปของวัน (ตัวเลข + รายการอาหาร) ที่หน้าเว็บเตรียมไว้
  function advise(summary, onStep) {
    return generate([{ role: 'user', parts: [{ text: summary }] }], ADVICE, onStep);
  }

  // ทดสอบ key: ดึงรายชื่อโมเดล แล้วลองส่งข้อความสั้น ๆ ทีละรุ่น จนเจอรุ่นที่ใช้ได้จริง (ฟรีตามโควตา)
  async function testKey(key, onStep = () => {}) {
    onStep('กำลังตรวจ key และดึงรายชื่อโมเดล…');
    const names = await listModels(key);
    if (!names.length) throw new GeminiError('key ใช้ได้ แต่ไม่พบโมเดลที่ใช้งานได้', 'model');
    const list = candidates(names);
    let lastErr = null;
    for (const [n, m] of list.entries()) {
      onStep('key ใช้ได้ ✓ กำลังลองโมเดล ' + m + ' (' + (n + 1) + '/' + list.length + ')…');
      try {
        await call('/models/' + encodeURIComponent(m) + ':generateContent', key, { contents: [{ role: 'user', parts: [{ text: 'ตอบคำว่า ok' }] }] }, 25000);
        return { names, list, pick: m };
      } catch (e) {
        lastErr = e;
        if (!['quota', 'model', 'forbidden', 'busy', 'timeout'].includes(e.code)) throw e;
      }
    }
    throw lastErr || new GeminiError('ไม่มีโมเดลไหนใช้ได้ตอนนี้', 'model');
  }

  return {
    get key() { return get(LS.key); },
    setKey: v => { set(LS.key, v); set(LS.mode, ''); set(LS.auto, ''); set(LS.list, ''); },
    get model() { return get(LS.model); }, setModel: v => set(LS.model, v),          // '' = อัตโนมัติ
    get autoModel() { return get(LS.auto); },
    remember: (list, pick) => { set(LS.list, JSON.stringify(list || [])); set(LS.auto, pick || ''); },
    get models() { try { return JSON.parse(get(LS.list) || '[]'); } catch (e) { return []; } },
    testKey, analyze, advise, weightAdvise, coach, shrinkImage, pickDefault, GeminiError
  };
})();
