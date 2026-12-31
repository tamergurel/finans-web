'use strict';
/* FINANS web — banka / kart ekstresi okuma, eşleştirme ve içe aktarma. Parmak izi Windows programıyla aynı hesaplanır. */

// ---------- Dosyayı tabloya çevirme ----------

const Table = {
  /** Dosyadaki tabloları (satır dizileri) döner; Excel'de her sayfa ayrı tablodur. */
  async read(file) {
    const b = new Uint8Array(await file.arrayBuffer());
    if (b[0] === 0x50 && b[1] === 0x4B) return this.xlsx(b);
    if (b[0] === 0xD0 && b[1] === 0xCF) return this.xls(b);
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44) throw new DataError('PDF ekstre okunamaz. İnternet bankacılığından Excel ya da CSV olarak indirin.');
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { text = new TextDecoder('windows-1254').decode(b); }
    const head = text.trimStart().slice(0, 3000).toLowerCase();
    if (head.startsWith('<') && head.includes('urn:schemas-microsoft-com:office:spreadsheet')) return [this.sheetMl(text)];
    if (head.startsWith('<') && /<table|<html/.test(head)) return [this.html(text)];
    return [this.csv(text)];
  },
  async xls(b) { // eski Excel biçimi
    await loadLib('xlsx.full.min.js');
    const wb = XLSX.read(b, { type: 'array', cellDates: false, codepage: 1254 });
    return wb.SheetNames.map(n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }).map(r => Array.from(r, c => String(c ?? '').trim())));
  },
  async xlsx(b) {
    await loadLib('jszip.min.js');
    const files = Object.values((await JSZip.loadAsync(b)).files).map(f => [f.name.replace(/\\/g, '/').toLowerCase(), f]);
    const load = async name => { const f = files.find(x => x[0] === name)?.[1]; return f && new DOMParser().parseFromString(await f.async('string'), 'application/xml'); };
    const els = (n, tag) => [...n.getElementsByTagNameNS('*', tag)], joined = n => els(n, 't').map(t => t.textContent).join('');
    const sst = await load('xl/sharedstrings.xml'), shared = sst ? els(sst, 'si').map(joined) : [];
    const names = files.map(f => f[0]).filter(n => /^xl\/worksheets\/sheet.*\.xml$/.test(n)).sort((a, c) => a.length - c.length || (a < c ? -1 : 1));
    if (!names.length) throw new DataError('Excel dosyasında çalışma sayfası bulunamadı.');
    const col = ref => { const s = ref?.match(/^[A-Za-z]+/)?.[0]; return s ? [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : null; };
    const sheets = [];
    for (const name of names) {
      const rows = [];
      for (const r of els(await load(name), 'row')) {
        const cells = [];
        for (const c of [...r.children].filter(x => x.localName === 'c')) {
          const type = c.getAttribute('t'), v = els(c, 'v')[0]?.textContent ?? '';
          cells[col(c.getAttribute('r')) ?? cells.length] = (type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? joined(c) : v).trim();
        }
        if (cells.length) rows.push(Array.from(cells, c => c ?? ''));
      }
      sheets.push(rows);
    }
    return sheets;
  },
  sheetMl(xml) {
    const doc = new DOMParser().parseFromString(xml.trimStart(), 'application/xml'), of = (e, n) => [...e.children].filter(c => c.localName === n), table = doc.getElementsByTagNameNS('*', 'Table')[0];
    return (table ? of(table, 'Row') : []).map(r => {
      const cells = [];
      for (const c of of(r, 'Cell')) {
        const ix = Number([...c.attributes].find(a => a.localName === 'Index')?.value);
        while (ix && cells.length < ix - 1) cells.push('');
        cells.push(of(c, 'Data')[0]?.textContent.trim() ?? '');
      }
      return cells;
    }).filter(r => r.length);
  },
  html(text) { // bankaların .xls adıyla verdiği HTML tablo
    const doc = new DOMParser().parseFromString(text, 'text/html');
    return [...doc.querySelectorAll('tr')].filter(r => !r.querySelector('tr')).map(r => [...r.children].map(c => { c.innerHTML = c.innerHTML.replace(/<[^>]+>/g, ' '); return c.textContent.replace(/\s+/g, ' ').trim(); })).filter(r => r.length);
  },
  csv(text) {
    const lines = text.split(/\r\n|\r|\n/).filter(l => l.trim()), sample = lines.slice(0, 30);
    const split = (line, d) => {
      const out = [];
      let s = '', q = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') { if (q && line[i + 1] === '"') { s += '"'; i++; } else q = !q; } else if (c === d && !q) { out.push(s.trim()); s = ''; } else s += c;
      }
      return [...out, s.trim()];
    };
    const score = d => [sample.filter(l => split(l, d).length > 2).length, sample.reduce((n, l) => n + l.split(d).length - 1, 0)];
    const d = [';', '\t', ',', '|'].map(x => [x, ...score(x)]).sort((a, b) => b[1] - a[1] || b[2] - a[2])[0][0];
    return lines.map(l => split(l, d));
  },
};

// ---------- Ekstre satırları ----------

const COLS = { date: 'Tarih *', desc: 'Açıklama', amount: 'Tutar (çıkışlar eksi)', debit: 'Borç / çıkan', credit: 'Alacak / giren', sign: 'B/A işareti', balance: 'Bakiye', ref: 'Dekont / referans' };

const Statement = {
  valid: m => m.date >= 0 && (m.amount >= 0 || m.debit >= 0 || m.credit >= 0),
  /** Başlık satırını ve sütunları tahmin eder. */
  detect(rows) {
    for (let r = 0; r < Math.min(40, rows.length); r++) {
      const hd = rows[r].map(c => norm(c).trim()), find = f => hd.findIndex(c => c && c.length < 40 && f(c)), has = (c, ...w) => w.some(x => c.includes(x)), m = { header: r };
      m.date = find(c => has(c, 'tarih') && !has(c, 'valor'));
      if (m.date < 0) m.date = find(c => has(c, 'tarih') || c === 'date');
      m.balance = find(c => has(c, 'bakiye', 'balance'));
      m.sign = find(c => ['b/a', '(b/a)', 'borc/alacak', 'ba'].includes(c));
      m.debit = find(c => (c.startsWith('borc') || has(c, 'cikan', 'giden') || c === 'debit') && !has(c, '/'));
      m.credit = find(c => (c.startsWith('alacak') || has(c, 'giren', 'gelen') || c === 'credit') && !has(c, '/'));
      m.amount = find(c => has(c, 'tutar', 'amount') && !has(c, 'bakiye'));
      m.desc = find(c => has(c, 'aciklama', 'detay', 'description', 'explanation'));
      if (m.desc < 0) m.desc = find(c => has(c, 'islem') && !has(c, 'tarih', 'tutar', 'no'));
      m.ref = find(c => has(c, 'dekont', 'referans', 'fis no', 'reference') || c === 'ref');
      if ((m.debit >= 0 || m.credit >= 0) && (m.amount === m.debit || m.amount === m.credit)) m.amount = -1;
      if (this.valid(m)) return m;
    }
    return { header: -1, date: -1, desc: -1, amount: -1, debit: -1, credit: -1, sign: -1, balance: -1, ref: -1 };
  },
  money(s) {
    s = String(s ?? '').replace(/\s|TL|₺/g, '');
    const trail = /^[^-+].*[-+]$/.test(s); // "1.234,56-"
    if (trail) s = last(s) + s.slice(0, -1);
    const plus = s.startsWith('+');
    return Fmt.parse(plus ? s.slice(1) : s, 6);
  },
  day(s) {
    s = String(s ?? '').trim();
    if (/^\d+(\.\d+)?$/.test(s) && Number(s) > 20000 && Number(s) < 80000) return new Date((Math.floor(Number(s)) - 25569) * 864e5).toISOString().slice(0, 10); // Excel gün sayısı
    const p = s.split(/[ T]/)[0];
    let m = p.match(/^(\d{4})[-.](\d\d)[-.](\d\d)$/) ?? p.match(/^(\d{4})(\d\d)(\d\d)$/), y, mo, d;
    if (m) [, y, mo, d] = m;
    else if ((m = p.match(/^(\d\d?)([./-])(\d\d?)\2(\d{4}|\d\d)$/))) { [, d, , mo, y] = m; if (y.length === 2) y = '20' + y; } else return null;
    const t = new Date(+y, mo - 1, +d);
    return t.getMonth() === mo - 1 && t.getDate() === +d ? Fmt.iso(t) : null;
  },
  /** Tarihi ya da tutarı olmayan satırlar (ara toplam vb.) atlanır. flip: harcamaları artı yazan kart ekstreleri için işareti çevirir. */
  async parse(rows, m, accountId, flip) {
    const out = [];
    if (!this.valid(m)) return out;
    for (let r = m.header + 1; r < rows.length; r++) {
      const cell = i => i >= 0 ? rows[r][i] ?? '' : '', date = this.day(cell(m.date));
      if (!date) continue;
      let amount;
      if (m.debit >= 0 || m.credit >= 0) {
        amount = Math.abs(this.money(cell(m.credit)) ?? 0) - Math.abs(this.money(cell(m.debit)) ?? 0);
        if (!amount && m.amount >= 0) amount = this.money(cell(m.amount));
      } else amount = this.money(cell(m.amount));
      if (amount == null) continue;
      const s = m.sign >= 0 ? norm(cell(m.sign)).trim() : '';
      if (s[0] === 'b') amount = -Math.abs(amount); else if (s[0] === 'a') amount = Math.abs(amount);
      amount = r2(amount);
      if (!amount) continue;
      // Bu tür dosyalarda karta yapılan ödeme "+" ile yazılır, onun yönü zaten doğrudur
      out.push({ line: r + 1, date, raw: amount, amount: flip && !String(cell(m.amount)).startsWith('+') ? -amount : amount, desc: cell(m.desc).split(' ').filter(Boolean).join(' '), balance: m.balance >= 0 ? this.money(cell(m.balance)) : null, ref: cell(m.ref) });
    }
    // Aynı gün, aynı tutar ve açıklamalı satırlar sıra numarasıyla ayrılır
    const nth = (map, k) => { const n = map.get(k) ?? 0; map.set(k, n + 1); return n; }, seen = new Map(), seenOld = new Map(), enc = new TextEncoder();
    const dec = v => { const t = v.toFixed(2); return t === '-0.00' ? '0.00' : t; };
    await Promise.all(out.map(async r => {
      const key = [accountId, r.date, dec(r.raw), norm(r.desc).trim(), r.balance == null ? '' : dec(r2(r.balance)), r.ref].join('|'), text = key + '#' + nth(seen, key);
      const old = `${r.date}|${r.desc.replace(/\s+/g, ' ').trim()}|${dec(r.amount)}`;
      r.old = `${old}#${nth(seenOld, old) + 1}`; // TAMER TAKİP'ten aktarılan kayıtların anahtarı
      r.hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', enc.encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
    }));
    return out;
  },

  noise: new Set('eft havale fast gonderen gonderilen alici alan ref no tr iban aciklama islem odeme virman hesap hesabi hesabina hesabindan tarihli nolu ile icin pos kart kredi banka subesi sube giden gelen otomatik'.split(' ')),
  corp: new Set('ltd sti sanayi ticaret limited sirketi anonim gida insaat'.split(' ')),
  /** "EFT GİDEN ENERJISA ISTANBUL 1234567" → "enerjisa istanbul" */
  ruleKey(d) { return norm(d).replace(/[^\p{L}]/gu, ' ').split(' ').filter(w => w.length >= 3 && !this.noise.has(w)).slice(0, 3).join(' '); },
  words: s => norm(s).replace(/[^\p{L}\p{Nd}]/gu, ' ').split(' ').filter(Boolean),
  /** Ünvanın ilk iki anlamlı kelimesi açıklamada geçiyor mu? */
  mentions(words, name) {
    const w = this.words(name).filter(x => x.length >= 3 && !this.corp.has(x)).slice(0, 2);
    return w.length > 0 && w.every(x => words.some(y => y.startsWith(x)));
  },
  /** POS satırındaki komisyon: "Tutar : 1000 Komisyon : 37,3" (Ziraat), "PK… K: 64,10" (Garanti). */
  commission(r) {
    if (r.amount <= 0) return 0;
    const s = r.desc.match(/Komisyon\s*:\s*(\d[\d.]*(?:,\d+)?)/i) ?? r.desc.match(/^PK\d+.*\bK:\s*(\d[\d.]*(?:,\d+)?)/);
    return s ? Fmt.parse(s[1]) ?? 0 : 0;
  },
  /** "(1.500,00 TL İşlemin 2/3 Taksidi)" → toplam ve kaçıncı taksit. */
  instalment(d) {
    const s = norm(d).match(/([\d.,]+)\s*tl\S*\s+islemin\s+(\d+)\/\d+\s+taksi/);
    return s && { total: Fmt.parse(s[1]), no: Number(s[2]) };
  },
};

// ---------- Eşleştirme ----------

const BANK_ACT = { atla: 'Atla', eslestir: 'Mevcut kayıtla eşleştir', vade: 'Vadeyi kapat', gelir: 'Gelir', gider: 'Gider', tahsilat: 'Tahsilat (cariden)', odeme: 'Ödeme (cariye)', transfer: 'Transfer (kendi hesabım)' };
const creates = s => s.act !== 'atla' && s.act !== 'eslestir';

const Bank = {
  effect: (t, id) => t.kind === 'transfer' ? (t.to_account_id === id ? t.amount : t.account_id === id ? -t.amount : 0) : t.account_id === id ? cashSign(t.kind) * t.amount : 0,
  /** Aktarılmış ekstre satırı mı? TAMER TAKİP'te elle girilenler ("TT:elle") ekstreyle henüz karşılaşmamıştır. */
  imported: t => !!t.bank_hash && !t.bank_hash.startsWith('TT:elle|'),

  async context(parsed, accountId) {
    const dates = parsed.map(r => r.date).sort(), from = dates[0], to = last(dates);
    const [, near, before, planned, rules] = await Promise.all([
      DB.refresh(), DB.transactions({ from: addDays(from, -3), to: addDays(to, 3), account: accountId }),
      // Benzer satırların daha önce nasıl işlendiği (son 3 ay) ve taksitli alışverişler
      DB.transactions({ from: addDays(from, -95), to: addDays(from, -4), account: accountId }),
      DB.planned({ openOnly: true, until: addDays(to, 15) }), Api.all('bank_rules?select=*&order=rule_key.asc'),
    ]);
    const hashes = new Set(near.concat(before).map(t => t.bank_hash).filter(Boolean)), olds = new Set();
    for (const x of hashes) if (x.startsWith('TT:') && x.includes('|')) olds.add(x.slice(x.indexOf('|') + 1));
    // Kaydın tarihi sonradan değiştirilmiş olabilir: kalanlar parmak iziyle ayrıca aranır
    const rest = parsed.filter(r => !hashes.has(r.hash) && !olds.has(r.old));
    for (const t of await whereIn('transactions?select=id,bank_hash', 'bank_hash', rest.map(r => r.hash), 80)) hashes.add(t.bank_hash);
    const totals = rest.map(r => Statement.instalment(r.desc)).filter(x => x?.no > 1 && x.total).map(x => String(x.total));
    const bought = totals.length ? await whereIn(`transactions?select=id,amount&account_id=eq.${accountId}&tx_date=gte.${addDays(from, -730)}`, 'amount', totals, 60) : [];
    return { accountId, hashes, olds, near, planned, rules: new Map(rules.map(r => [r.rule_key, r])), history: this.history(near.concat(before), accountId), bought: new Set(bought.map(t => Number(t.amount))) };
  },
  /** Aynı açıklamalı eski kayıtların en sık işleniş biçimi (en az %60'ı aynıysa). */
  history(txs, id) {
    const by = new Map();
    for (const t of txs) {
      if (!this.imported(t) || t.bank_hash.endsWith(':kom')) continue;
      const key = Statement.ruleKey(t.description), sign = Math.sign(this.effect(t, id));
      if (!key || !sign) continue;
      const other = t.kind === 'transfer' ? (sign > 0 ? t.account_id : t.to_account_id) : null, k = key + sign, v = [t.kind, t.category_id ?? '', t.party_id ?? '', other ?? ''].join('|');
      const m = by.get(k) ?? by.set(k, new Map()).get(k);
      m.set(v, (m.get(v) ?? 0) + 1);
    }
    const res = new Map();
    for (const [k, m] of by) {
      const [v, n] = [...m].sort((a, b) => b[1] - a[1])[0];
      if (n / [...m.values()].reduce((a, b) => a + b) < .6) continue;
      const [kind, category, party, other] = v.split('|').map(x => x || null);
      res.set(k, { kind, category, party, other });
    }
    return res;
  },
  suggest(parsed, ctx) {
    const byEffect = new Map(), usedTx = new Set(), usedPlan = new Set(), id = ctx.accountId;
    for (const t of ctx.near) if (!this.imported(t) || t.kind === 'transfer') { const k = Math.round(this.effect(t, id) * 100); (byEffect.get(k) ?? byEffect.set(k, []).get(k)).push(t); }
    const parties = DB.activeParties, own = DB.activeAccounts.filter(a => a.id !== id), card = DB.account(id)?.kind === 'kredi_karti';
    const nearest = (list, date, f, max) => list.map(x => [x, Math.abs(dayDiff(f(x), date))]).filter(x => x[1] <= max).sort((a, b) => a[1] - b[1])[0]?.[0];
    return parsed.map(row => {
      const s = { row, key: Statement.ruleKey(row.desc), newId: crypto.randomUUID(), feeId: crypto.randomUUID(), fee: Statement.commission(row) }, inc = row.amount > 0;
      if (ctx.hashes.has(row.hash) || ctx.olds.has(row.old)) return Object.assign(s, { dup: true, act: 'atla' });
      // 1) Elle girilmiş aynı tutarlı kayıt ya da diğer hesabın ekstresinden gelmiş transfer (±3 gün)
      const tx = nearest((byEffect.get(Math.round(row.amount * 100)) ?? []).filter(t => !usedTx.has(t.id)), row.date, t => t.tx_date, 3);
      if (tx) { usedTx.add(tx.id); return Object.assign(s, { act: 'eslestir', tx, why: `FINANS'ta ${Fmt.date(tx.tx_date)} tarihli aynı tutarlı kayıt var` }); }
      const part = Statement.instalment(row.desc);
      if (part?.no > 1 && ctx.bought.has(part.total)) return Object.assign(s, { act: 'atla', why: `Taksitli alışverişin tamamı (${Fmt.money(part.total)}) daha önce kaydedilmiş` });
      // 2) Aynı tutarlı bekleyen vade (±15 gün)
      const plan = nearest(ctx.planned.filter(p => !usedPlan.has(p.id) && (p.kind === 'tahsilat') === inc && Number(p.amount) === Math.abs(row.amount)), row.date, p => p.due_date, 15);
      if (plan) { usedPlan.add(plan.id); return Object.assign(s, { act: 'vade', plan, party: plan.party_id, category: plan.category_id, why: `Vade: ${plan.description} (${Fmt.date(plan.due_date)})` }); }
      // Kart borcu ödemesi gider değildir (harcamalar kart ekstresinden gelir): "1234 **** **** 5678" kendi kartımızsa transferdir
      const mine = own.find(x => last4(x) && new RegExp(`\\*{2,}\\s*${last4(x)}(?!\\d)`).test(row.desc));
      if (mine) return Object.assign(s, { act: 'transfer', other: mine.id, why: 'Açıklamada kartınızın numarası geçiyor' });
      if (inc && card && /odeme/.test(norm(row.desc))) return Object.assign(s, { act: 'transfer', why: 'Karta yapılan ödeme: hangi hesaptan ödendiğini seçin' });
      // 3) Öğrenilmiş kural, sonra eski kayıtlardaki alışkanlık
      const rule = s.key && ctx.rules.get(s.key), past = s.key && ctx.history.get(s.key + (inc ? 1 : -1));
      if (rule && (cashSign(rule.kind) > 0) === inc) return Object.assign(s, { act: rule.kind, category: rule.category_id, party: rule.party_id, why: 'Hatırlanan seçim: ' + s.key });
      if (past) return Object.assign(s, { act: past.kind, category: past.category, party: past.party, other: past.other, why: 'Önceki benzer kayıtlar gibi' });
      // 4) Açıklamada kendi hesabımızın ya da bir carinin adı geçiyor
      const words = Statement.words(row.desc), acc = own.find(a => Statement.mentions(words, a.name));
      if (acc) return Object.assign(s, { act: 'transfer', other: acc.id, why: 'Açıklamada hesabınız geçiyor: ' + acc.name });
      const party = parties.find(p => Statement.mentions(words, p.name));
      if (party) return Object.assign(s, { act: inc ? 'tahsilat' : 'odeme', party: party.id, why: 'Açıklamada cari adı geçiyor: ' + party.name });
      return Object.assign(s, { act: inc ? 'gelir' : 'gider' });
    });
  },
  options: s => ['atla', s.tx && 'eslestir', s.plan && 'vade', ...(s.row.amount > 0 ? ['gelir', 'tahsilat'] : ['gider', 'odeme']), 'transfer'].filter(Boolean),
  missing: s => (s.act === 'tahsilat' || s.act === 'odeme') && !s.party ? 'cari seçin' : s.act === 'transfer' && !s.other ? 'karşı hesabı seçin' : null,

  /** Satırın oluşturacağı kayıtlar (komisyon ayrılırsa iki tane; ikisinin toplamı bankadaki net tutardır). */
  records(s, accountId, fee) {
    const { row, plan } = s, out = row.amount < 0;
    const t = { id: s.newId, tx_date: row.date, amount: Math.abs(row.amount), vat_rate: 0, vat_amount: null, description: row.desc || null, document_no: row.ref || null, bank_hash: row.hash, kind: s.act, account_id: accountId, to_account_id: null, party_id: s.party ?? null, category_id: s.category ?? null };
    if (s.act === 'transfer') Object.assign(t, { account_id: out ? accountId : s.other, to_account_id: out ? s.other : accountId, party_id: null, category_id: null });
    else if (s.act === 'tahsilat' || s.act === 'odeme') t.category_id = null;
    else if (s.act === 'vade') Object.assign(t, { kind: plan.party_id ? plan.kind : out ? 'gider' : 'gelir', party_id: plan.party_id, category_id: plan.category_id, description: `${plan.description} · ${row.desc}` });
    if (!fee || s.act !== 'gelir' || !(s.fee > 0)) return [t];
    t.amount = r2(t.amount + s.fee);
    return [t, { ...t, id: s.feeId, amount: s.fee, kind: 'gider', party_id: null, category_id: fee.category, description: 'POS komisyonu – ' + row.desc, bank_hash: row.hash + ':kom' }];
  },
  /** Seçilenleri yazar. Yarıda kesilirse tekrar çağrılabilir; yazılmış satırlar yinelenmez. */
  async save(list, accountId, fee, progress) {
    const fresh = list.filter(s => creates(s) && s.act !== 'vade' && !s.done);
    for (const part of chunks(fresh, 50)) {
      await Api.send('POST', 'transactions?on_conflict=bank_hash', part.flatMap(s => this.records(s, accountId, fee)), 'resolution=ignore-duplicates,return=minimal');
      for (const s of part) s.done = true;
      progress();
    }
    for (const s of list.filter(x => x.act === 'eslestir' && !x.done)) {
      if (!this.imported(s.tx)) await Api.update('transactions', s.tx.id, { bank_hash: s.row.hash });
      s.done = true; progress();
    }
    for (const s of list.filter(x => x.act === 'vade' && !x.done)) { await DB.completePlan(s.plan, { ...this.records(s, accountId)[0], id: undefined }, s.newId); s.done = true; progress(); }
    // Yalnızca elle yapılan seçimler hatırlanır; aynı açıklama için sonuncusu geçerli
    const rules = new Map();
    for (const s of list) if (s.touched && s.key && TX_KIND[s.act] && s.act !== 'transfer' && (s.category || s.party)) rules.set(s.key, { rule_key: s.key, kind: s.act, category_id: s.category ?? null, party_id: s.party ?? null });
    if (rules.size) await Api.send('POST', 'bank_rules?on_conflict=rule_key', [...rules.values()], 'resolution=merge-duplicates,return=minimal');
  },
};

// ---------- Ekran ----------

/** Hesabın adındaki ya da IBAN'ındaki son 4 hane. */
const last4 = a => (a.name.match(/(\d{4})\D*$/) ?? a.iban?.replace(/\s/g, '').match(/(\d{4})$/))?.[1];
/** Ekstrenin üst bilgisindeki IBAN / kart / hesap no ile hesabı bulur. */
function accountOf(rows, header) {
  const text = rows.slice(0, Math.max(header, 0)).map(r => r.join(' ')).join(' \n '), ends = new Set();
  for (const m of text.matchAll(/TR\d{2}[\d ]{20,30}/g)) ends.add(m[0].replace(/\s/g, '').slice(0, 26).slice(-4));
  for (const m of text.matchAll(/\d{4}[\s\d*#xX-]{6,16}\d{4}(?!\d)/g)) ends.add(m[0].slice(-4));
  const hit = DB.activeAccounts.filter(a => a.kind !== 'kasa' && ends.has(last4(a)));
  return hit.length === 1 ? hit[0] : null;
}

const bankUpload = account => pickFiles('.xlsx,.xls,.csv,.txt', false, ([file]) => run(async () => {
  const tables = (await Table.read(file)).filter(t => t.length);
  if (!tables.length) throw new DataError('Dosyada tablo bulunamadı.');
  const rows = tables.find(t => Statement.valid(Statement.detect(t))) ?? tables[0], map = Statement.detect(rows);
  if (!DB.accounts.length) await DB.refresh();
  bankSetup({ file: file.name, rows, map, account });
}));

/** Hesap, işaret ve (gerekirse) sütun seçimi. */
function bankSetup(job) {
  const accounts = DB.activeAccounts.filter(a => a.kind !== 'kasa'), found = accountOf(job.rows, job.map.header);
  if (!accounts.length) return toast('Önce bir banka hesabı ekleyin.', true);
  const m = modal('Ekstre yükle'), box = h('div'), err = h('p.err', { role: 'alert' }), map = job.map = { ...job.map };
  let columns = !Statement.valid(map);
  job.account ??= found ?? undefined;
  m.body.append(box, err);
  /** Kart ekstresinde hiç eksi tutar yoksa harcamalar artı yazılmıştır. */
  const guessFlip = () => job.account?.kind === 'kredi_karti' && map.amount >= 0 && map.sign < 0 && !job.rows.slice(map.header + 1).some(r => Statement.day(r[map.date]) && Statement.money(r[map.amount]) < 0);
  if (job.flip == null) job.flip = guessFlip();
  function draw() {
    box.replaceChildren(h('p.note', null, job.file), h('div.grid', null, field('Hesap', pickFrom(accounts, job.account?.id, a => a.name, v => { job.account = DB.account(v); job.flip = guessFlip(); draw(); }, 'Hesap seçin'), { full: true })));
    if (found && job.account && found.id !== job.account.id) box.append(infoBox(`Dikkat: dosyadaki hesap numarası '${found.name}' hesabına benziyor. Yanlış hesaba yüklerseniz hareketler iki kez yazılır.`, 'expense'));
    if (job.account?.kind === 'kredi_karti') box.append(checkBox(job, 'flip', 'Bu dosyada harcamalar artı yazılmış (işaretleri çevir)'));
    if (!columns) return void box.append(btn('Sütunları göster', () => { columns = true; draw(); }, 'ghost small'));
    if (map.header < 0) map.header = 0;
    const head = job.rows[map.header], ex = job.rows[map.header + 1] ?? [], cut = s => s.length > 18 ? s.slice(0, 18) + '…' : s;
    const opts = [['-1', '(yok)'], ...head.map((t, i) => [String(i), `${i + 1}. sütun: ${t || '(boş)'}` + (ex[i] ? `, örn. ${cut(ex[i])}` : '')])];
    add(box, [infoBox(Statement.valid(map) ? 'Yanlış olan sütunu düzeltin.' : 'Sütunlar tanınamadı. Başlık satırını ve sütunları seçin. Tutar ya tek sütunda ya da Borç / Alacak olarak iki sütunda olabilir.'),
      h('div.grid', null, field('Başlık satırı', select(job.rows.slice(0, 40).map((r, i) => [String(i), `${i + 1}. satır: ${r.filter(Boolean).slice(0, 4).join(' | ')}`]), String(map.header), v => { if (Number(v) !== map.header) { map.header = Number(v); draw(); } }), { full: true }),
        Object.entries(COLS).map(([k, l]) => field(l, select(opts, String(map[k]), v => { map[k] = Number(v); }))))]);
  }
  draw();
  m.action('Vazgeç', m.close, 'secondary');
  const next = m.action('Devam', async () => {
    err.textContent = !job.account ? 'Ekstrenin ait olduğu hesabı seçin.' : !Statement.valid(map) ? 'En az Tarih ve bir tutar sütunu seçin.' : '';
    if (err.textContent) return;
    next.textContent = 'Karşılaştırılıyor…';
    const ok = await run(async () => {
      const parsed = await Statement.parse(job.rows, map, job.account.id, job.flip);
      if (!parsed.length) throw new DataError('Tarih ve tutarı okunabilen hareket bulunamadı. Sütunları kontrol edin.');
      const ctx = await Bank.context(parsed, job.account.id);
      job.parsed = parsed;
      job.list = Bank.suggest([...parsed].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line), ctx);
    }, null, next);
    next.textContent = 'Devam';
    if (ok && m.el.isConnected) { m.close(); bankPreview(job); }
  });
}

function bankPreview(job) {
  const { account, parsed } = job, active = job.list.filter(s => !s.dup), dups = job.list.length - active.length, m = modal('Ekstre: ' + account.name), foot = h('span.foot-note');
  m.el.classList.add('wide');
  const dates = parsed.map(r => r.date).sort(), fees = active.some(s => s.fee > 0);
  const feeCat = DB.categories.find(c => c.kind === 'gider' && c.active && /pos/.test(norm(c.name)) && /masraf|komisyon/.test(norm(c.name)))?.id ?? null, st = { fee: fees, view: 0 };
  // Ekstrenin son bakiyesi: dosya yeniden eskiye sıralıysa son günün ilk satırı
  const desc = parsed[0].date > last(parsed).date, withBal = parsed.filter(r => r.balance != null), lastDay = withBal.map(r => r.date).sort().pop(), dayRows = withBal.filter(r => r.date === lastDay), end = desc ? dayRows[0] : last(dayRows);
  const balance = h('p.note'), box = h('div');
  const unclear = s => s.act !== 'atla' && (Bank.missing(s) || ((s.act === 'gelir' || s.act === 'gider') && !s.category));
  add(m.body, [infoBox(`${job.file}: ${Fmt.date(dates[0])} – ${Fmt.date(last(dates))} arası ${parsed.length} hareket.` + (dups ? ` ${dups} tanesi zaten kayıtlı, tekrar yazılmaz.` : '') + (active.length ? ' Bir satıra tıklayıp nasıl işleneceğini değiştirebilirsiniz; seçiminiz sonraki ekstrelerde hatırlanır.' : '')), balance,
    active.length > 0 && h('div.toolbar', null, segmented(['Tümü', 'Kontrol edilecekler', 'Atlanacaklar'], 0, i => { st.view = i; draw(); }), fees && h('label.check', null, h('input', { type: 'checkbox', checked: true, onchange: e => { st.fee = e.target.checked; draw(); } }), 'POS komisyonunu ayrı gider yaz')), box]);
  const rows = new Map();
  function update() {
    const n = f => active.filter(f).length, un = n(s => !s.done && unclear(s));
    foot.textContent = `${n(creates)} yeni kayıt · ${n(s => s.act === 'eslestir')} eşleştirme · ${n(s => s.act === 'atla')} atlanacak` + (un ? ` · ${un} kontrol edilecek` : '');
    if (!end) return;
    const after = r2((job.start ??= DB.account(account.id)?.balance ?? 0) + sum(active.filter(creates), s => s.row.amount)), diff = r2(end.balance - after);
    balance.className = 'note ' + (diff ? 'c-warning' : 'c-income');
    balance.textContent = diff ? `Bakiye kontrolü: ekstrede ${Fmt.money(end.balance)}, kaydettikten sonra FINANS'ta ${Fmt.money(after)} olacak (fark ${Fmt.signed(diff)}). Fark atlanan satırlardan, eksik dönemlerden ya da bu ekstreden sonraki hareketlerden olabilir.` : `Bakiye kontrolü: ekstrede ve kaydettikten sonra FINANS'ta ${Fmt.money(end.balance)}, aynı.`;
  }
  /** Aynı açıklamalı, henüz elle değiştirilmemiş satırlara da uygular. */
  function spread(s) {
    if (!s.key || !TX_KIND[s.act] || Bank.missing(s)) return;
    const same = active.filter(x => x !== s && x.key === s.key && !x.touched && !x.done && x.row.amount * s.row.amount > 0 && x.act !== 'eslestir' && x.act !== 'vade' && !x.why?.startsWith('Taksitli'));
    for (const x of same) { Object.assign(x, { act: s.act, category: s.category, party: s.party, other: s.other, why: 'Aynı açıklamalı satır gibi' }); rows.get(x)?.(); }
    if (same.length) toast(`Aynı açıklamalı ${same.length} satıra da uygulandı`);
  }
  function rowOf(s) {
    const el = h('div.imp');
    let open = false;
    const paint = () => {
      const { row } = s, what = [BANK_ACT[s.act], (s.act === 'gelir' || s.act === 'gider') && (DB.category(s.category)?.name ?? 'Kategorisiz'), !['atla', 'eslestir', 'transfer'].includes(s.act) && DB.party(s.party)?.name, s.act === 'transfer' && DB.account(s.other)?.name, s.act === 'gelir' && st.fee && s.fee > 0 && `komisyon ${Fmt.money(s.fee)} ayrı`, s.why];
      el.className = 'imp' + (s.act === 'atla' || s.done ? ' off' : '');
      el.replaceChildren(h('div.row', null, h('button.row__open', { type: 'button', 'aria-expanded': String(open), onclick: () => { open = !open; paint(); } },
        h('span.chip.t-neutral', null, h('b', null, Number(row.date.slice(8))), Fmt.monthShort(row.date)),
        h('span.row__main', null, h('span.row__title', { title: row.desc }, row.desc || '(açıklama yok)'), h('span.row__sub', { class: unclear(s) && 'c-warning' }, [s.done && 'Kaydedildi', ...what].filter(Boolean).join(' · '))),
        h('span.row__amt', { class: tone(row.amount) }, Fmt.signed(row.amount)))));
      if (!open || s.done) return;
      const set = (k, v) => { if ((s[k] ?? null) === v) return; s[k] = v; s.touched = true; s.why = null; paint(); spread(s); update(); };
      const more = h('div.imp__more.grid', null, field('İşlem', select(Bank.options(s).map(a => [a, BANK_ACT[a]]), s.act, v => { if (v !== s.act) { if (v === 'gelir' || v === 'gider') s.category = null; set('act', v); } })));
      add(more, [
        (s.act === 'gelir' || s.act === 'gider') && field('Kategori', pickCategory(s.act, s.category, v => set('category', v))),
        ['gelir', 'gider', 'tahsilat', 'odeme'].includes(s.act) && field('Cari', pickParty(s.party, v => set('party', v), s.act === 'gelir' || s.act === 'gider' ? 'Cari yok' : 'Cari seçin')),
        s.act === 'transfer' && field(row.amount < 0 ? 'Paranın gittiği hesap' : 'Paranın geldiği hesap', pickFrom(DB.accounts.filter(a => a.id !== account.id), s.other, a => a.name, v => set('other', v), 'Hesap seçin')),
        s.act === 'eslestir' && h('p.note', null, `${Fmt.date(s.tx.tx_date)} · ${TX_KIND[s.tx.kind]} · ${s.tx.description ?? DB.party(s.tx.party_id)?.name ?? ''}: yeni kayıt açılmaz.`),
        s.act === 'vade' && h('p.note', null, `'${s.plan.description}' vadesi kapatılır.`)]);
      el.append(more);
    };
    rows.set(s, paint); paint();
    return el;
  }
  function draw() {
    rows.clear();
    box.replaceChildren(longList(active.filter(s => st.view === 0 || (st.view === 1 ? !s.done && unclear(s) : s.act === 'atla')), rowOf, active.length ? 'Bu listede satır yok.' : 'Bu ekstredeki tüm hareketler zaten kayıtlı.'));
    update();
  }
  draw();
  m.foot.append(foot);
  m.action('‹ Hesap ve sütunlar', () => { m.close(); bankSetup(job); }, 'ghost').hidden = !!job.started;
  const backB = last([...m.foot.children]);
  m.action(active.length ? 'Vazgeç' : 'Kapat', m.close, 'secondary');
  if (!active.length) return;
  const save = m.action('Kaydet', async () => {
    const list = active.filter(s => s.act !== 'atla' && !s.done), bad = list.find(Bank.missing);
    if (bad) return toast(`${Fmt.date(bad.row.date)} · ${Fmt.money(bad.row.amount)}: ${Bank.missing(bad)}.`, true);
    if (!list.length) return toast('İşlenecek hareket yok.', true);
    job.started = true; backB.hidden = true; box.inert = true;
    const ok = await run(() => Bank.save(active.filter(s => s.act !== 'atla'), account.id, st.fee && { category: feeCat }, () => { save.textContent = `Kaydediliyor ${list.filter(s => s.done).length}/${list.length}…`; }), `${list.length} hareket işlendi`, save);
    save.textContent = 'Kaydet'; box.inert = false;
    reload();
    if (ok) m.close(); else draw();
  });
}
