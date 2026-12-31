'use strict';
/* FINANS web — e-fatura (UBL-TR XML / ZIP) okuma ve içe aktarma. Kurallar Windows programındakiyle aynıdır. */

const LIBS = {};
/** Büyük kütüphaneler yalnızca gerektiğinde yüklenir. */
const loadLib = file => LIBS[file] ??= new Promise((ok, no) => {
  const s = h('script', { src: 'lib/' + file });
  s.onload = ok;
  s.onerror = () => { delete LIBS[file]; s.remove(); no(new DataError('Dosya okuyucu yüklenemedi. Sayfayı yenileyip tekrar deneyin.')); };
  document.head.append(s);
});
/** Dosya seçtirir; seçim yapılınca fn çağrılır. */
function pickFiles(accept, multiple, fn) {
  const el = h('input', { type: 'file', accept, multiple });
  el.onchange = () => { if (el.files.length) fn([...el.files]); };
  el.click();
}
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
/** Uzun bir "şunlardan biri" sorgusunu parçalara bölüp beşerli çalıştırır. */
async function whereIn(path, column, values, size) {
  const parts = chunks([...new Set(values)], size), rows = [];
  await Promise.all([1, 2, 3, 4, 5].map(async () => {
    for (let p; (p = parts.shift());) rows.push(...await Api.all(`${path}&${column}=in.(${encodeURIComponent(p.map(v => `"${v.replace(/["\\]/g, '\\$&')}"`).join(','))})&order=id.asc`));
  }));
  return rows;
}

const r4 = n => Math.round((n + Number.EPSILON * Math.sign(n)) * 1e4) / 1e4;

// ---------- Fatura okuma ----------

const EInvoice = {
  units: { KGM: 'kg', GRM: 'g', LTR: 'lt', MLT: 'ml', C62: 'adet', NIU: 'adet', EA: 'adet', H87: 'adet', PA: 'paket', PK: 'paket', CS: 'koli', CT: 'koli', BX: 'kutu', '': 'adet' },

  async readFiles(files) {
    const found = [], errors = [];
    const one = (name, bytes) => {
      try {
        const inv = this.parse(this.decode(bytes));
        if (!inv) errors.push(`${name}: e-fatura (UBL-TR) biçiminde değil.`); else found.push(Object.assign(inv, { file: name }));
      } catch (e) { errors.push(`${name}: okunamadı (${e.message}).`); }
    };
    for (const f of files) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        if (bytes[0] === 0x50 && bytes[1] === 0x4B) await this.unzip(f.name, bytes, one, errors); else one(f.name, bytes);
      } catch (e) { errors.push(`${f.name}: dosya açılamadı (${e.message}).`); }
    }
    const seen = new Set(); // aynı fatura birden fazla dosyada geldiyse bir kez alınır
    return { invoices: found.filter(i => { const k = i.uuid ?? i.file; return !seen.has(k) && seen.add(k); }), errors };
  },
  async unzip(name, bytes, one, errors, inner) {
    await loadLib('jszip.min.js');
    const entries = Object.values((await JSZip.loadAsync(bytes)).files).filter(e => !e.dir);
    const xml = entries.filter(e => /\.xml$/i.test(e.name)), zips = inner ? [] : entries.filter(e => /\.zip$/i.test(e.name));
    if (!xml.length && !zips.length) errors.push(`${name}: içinde XML fatura yok.` + (entries.some(e => /\.pdf$/i.test(e.name)) ? ' PDF faturalar okunamaz, portaldan XML olarak indirin.' : ''));
    for (const e of xml) one(`${name} › ${e.name.split('/').pop()}`, await e.async('uint8array'));
    for (const e of zips) await this.unzip(`${name} › ${e.name}`, await e.async('uint8array'), one, errors, true);
  },
  decode(bytes) {
    const enc = bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le' : new TextDecoder('latin1').decode(bytes.slice(0, 200)).match(/encoding=["']([\w-]+)/i)?.[1] ?? 'utf-8';
    try { return new TextDecoder(enc).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
  },

  /** Belgedeki faturayı okur; fatura değilse null. Ad alanı önekleri portala göre değiştiği için yalnızca yerel adlara bakılır. */
  parse(text) {
    const doc = new DOMParser().parseFromString(text.trimStart(), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('bozuk XML');
    const root = doc.documentElement.localName === 'Invoice' ? doc.documentElement : doc.getElementsByTagNameNS('*', 'Invoice')[0];
    if (!root) return null;
    const all = (e, n) => e ? [...e.children].filter(c => c.localName === n) : [], child = (e, ...path) => path.reduce((x, n) => all(x, n)[0], e);
    const txt = (e, ...path) => child(e, ...path)?.textContent.trim() || null;
    const n = s => { s = (s ?? '').trim().replace(/,/g, ''); return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null; };
    const date = s => /^\d{4}-\d\d-\d\d/.test(s ?? '') ? s.slice(0, 10) : null;
    const party = wrap => {
      const p = child(wrap, 'Party');
      if (!p) return { name: '(bilinmiyor)' };
      const ids = all(p, 'PartyIdentification').map(x => child(x, 'ID')).filter(Boolean), id = ids.find(e => ['VKN', 'TCKN'].includes(e.getAttribute('schemeID'))) ?? ids[0];
      const name = txt(p, 'PartyName', 'Name') ?? [txt(p, 'Person', 'FirstName'), txt(p, 'Person', 'FamilyName')].filter(Boolean).join(' ');
      return { tax_no: id?.textContent.trim() || null, name: name || '(isimsiz)', tax_office: txt(p, 'PartyTaxScheme', 'TaxScheme', 'Name'), phone: txt(p, 'Contact', 'Telephone'), email: txt(p, 'Contact', 'ElectronicMail') };
    };
    const inv = {
      uuid: txt(root, 'UUID')?.toUpperCase() ?? null, no: txt(root, 'ID'), type: txt(root, 'InvoiceTypeCode')?.toUpperCase() ?? 'SATIS', currency: txt(root, 'DocumentCurrencyCode')?.toUpperCase() ?? 'TRY',
      supplier: party(child(root, 'AccountingSupplierParty')), customer: party(child(root, 'AccountingCustomerParty')),
      date: date(txt(root, 'IssueDate')), due: date(txt(root, 'PaymentMeans', 'PaymentDueDate')), warnings: [], lines: [],
    };
    if (!inv.date) { inv.date = today(); inv.warnings.push('Fatura tarihi bulunamadı; bugünün tarihi yazıldı.'); }
    inv.isReturn = inv.type === 'IADE';
    const totals = child(root, 'LegalMonetaryTotal'), pay = n(txt(totals, 'PayableAmount')) ?? n(txt(totals, 'TaxInclusiveAmount'));
    if (pay == null) inv.warnings.push('Ödenecek tutar bulunamadı.');
    inv.payable = r2(pay ?? 0);

    // KDV (vergi kodu 0015); ÖTV vb. diğer vergiler KDV'ye katılmaz
    const vats = all(root, 'TaxTotal').flatMap(t => all(t, 'TaxSubtotal')).filter(s => ['0015', null].includes(txt(s, 'TaxCategory', 'TaxScheme', 'TaxTypeCode')));
    inv.vat = r2(vats.reduce((s, v) => s + (n(txt(v, 'TaxAmount')) ?? 0), 0));
    const val = (s, k) => n(txt(s, k)) ?? 0, main = [...vats].sort((a, b) => val(b, 'TaxableAmount') - val(a, 'TaxableAmount') || val(b, 'Percent') - val(a, 'Percent'))[0];
    inv.vatRate = main ? val(main, 'Percent') : 0;
    if (new Set(vats.map(v => txt(v, 'Percent'))).size > 1) inv.warnings.push('Faturada birden fazla KDV oranı var; KDV toplamı faturadan alındı.');

    for (const l of all(root, 'InvoiceLine')) {
      const item = child(l, 'Item'), q = child(l, 'InvoicedQuantity'), code = q?.getAttribute('unitCode') ?? '', qty = n(q?.textContent) ?? 0;
      const line = { name: txt(item, 'Name') ?? txt(item, 'Description') ?? '(adsız kalem)', desc: txt(item, 'Description'), qty, unit: this.units[code.toUpperCase()] ?? code.toLowerCase() };
      // Bazı tedarikçiler ad alanına kod, açıklamaya gerçek adı yazar
      const real = !/\s/.test(line.name) && /\d/.test(line.name) && line.desc;
      line.product = real || line.name;
      line.label = real && real !== line.name ? `${real} (${line.name})` : line.name;
      // Bazı portallar satır tutarını iskontodan önce yazar: iskonto varsa miktar × fiyat − iskonto + ek ücret
      const price = n(txt(l, 'Price', 'PriceAmount')) ?? 0, adj = all(l, 'AllowanceCharge');
      line.amount = !adj.length || qty <= 0 || price <= 0 ? n(txt(l, 'LineExtensionAmount')) ?? 0
        : Math.max(0, r2(qty * price + adj.reduce((s, a) => s + (txt(a, 'ChargeIndicator')?.toLowerCase() === 'true' ? 1 : -1) * (n(txt(a, 'Amount')) ?? 0), 0)));
      inv.lines.push(line);
    }
    // Belge düzeyindeki iskonto / ek ücret de maliyete yansısın
    const net = n(txt(totals, 'TaxExclusiveAmount')) ?? 0, total = inv.lines.reduce((s, l) => s + l.amount, 0);
    if (net > 0 && total > 0 && Math.abs(total - net) > Math.max(1, net * .005)) {
      for (const l of inv.lines) l.amount = r2(l.amount * net / total);
      inv.warnings.push('Satır tutarları faturadaki iskonto/ek ücrete göre KDV hariç toplama oranlandı.');
    }
    for (const l of inv.lines) l.price = l.qty > 0 ? r4(l.amount / l.qty) : 0;
    if (inv.currency !== 'TRY') {
      const rate = n(txt(root, 'PricingExchangeRate', 'CalculationRate'));
      if (rate > 0) {
        inv.warnings.push(`Döviz faturası (${inv.currency}); kur ${rate} ile TL'ye çevrildi.`);
        inv.payable = r2(inv.payable * rate); inv.vat = r2(inv.vat * rate);
        for (const l of inv.lines) { l.price = r4(l.price * rate); l.amount = r2(l.amount * rate); }
      } else inv.warnings.push(`Döviz faturası (${inv.currency}) ve kur bilgisi yok; tutarı kontrol edin.`);
    }
    if (!inv.uuid) inv.warnings.push('Fatura kimliği (ETTN) bulunamadı; tekrar yükleme kontrolü yapılamaz.');
    const first = inv.lines[0]?.label ?? '';
    inv.summary = inv.lines.length > 1 ? `${first} + ${inv.lines.length - 1} kalem` : first;
    return inv;
  },
};

// ---------- İçe aktarma ----------

const MY_TAX = 'finansweb.myTax', NEW_PRODUCT = '+yeni';
const partyByTax = no => no ? DB.parties.find(p => p.tax_no === no) : undefined;

class InvoiceItem {
  constructor(inv) { Object.assign(this, { inv, on: true, buy: true, credit: true, plan: false, account: DB.activeAccounts[0]?.id, category: null, term: '', lines: [], txId: crypto.randomUUID(), planId: crypto.randomUUID() }); }
  get other() { return this.buy ? this.inv.supplier : this.inv.customer; }
  get own() { return this.buy ? this.inv.customer : this.inv.supplier; }
  /** İade ters yönde işlenir (alıştan iade gelir, satıştan iade gider). */
  get kind() { return this.buy !== this.inv.isReturn ? 'gider' : 'gelir'; }
  get hasStock() { return this.buy && !this.inv.isReturn && this.lines.length > 0; }
  /** Gideri kayıtlı ama kalemleri stoğa girilmemiş alış: yalnızca stok girişi yapılabilir. */
  get stockOnly() { return !!this.old && !this.stocked && this.old.kind === 'gider' && this.hasStock; }
  get open() { return !this.done && (!(this.old || this.twin) || this.stockOnly); }
  get termDays() { const s = String(this.term).trim(); return /^\d+$/.test(s) && Number(s) <= 365 ? Number(s) : null; }
  get due() { return this.inv.due ?? (this.termDays != null ? addDays(this.inv.date, this.termDays) : null); }
  get dueAhead() { return this.due != null && this.due >= today(); }
}

const InvoiceImport = {
  async prepare(files) {
    const read = await EInvoice.readFiles(files);
    if (!read.invoices.length) throw new DataError(read.errors[0] ?? 'Seçilen dosyalarda e-fatura bulunamadı.');
    const invs = read.invoices.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0), ids = invs.map(i => i.uuid).filter(Boolean);
    const [, olds, products, aliases, stock, sameNo, cats] = await Promise.all([
      DB.refresh(),
      // Kimlik büyük / küçük harfle kaydedilmiş olabilir
      whereIn('transactions?select=*', 'einvoice_uuid', ids.flatMap(u => [u, u.toLowerCase()]), 60),
      DB.products(), Api.all('product_aliases?select=party_id,alias_key,product_id,factor&order=party_id.asc,alias_key.asc'), DB.stock(),
      whereIn('transactions?select=id,document_no,amount,party_id,einvoice_uuid,tx_date', 'document_no', invs.map(i => i.no).filter(Boolean), 60),
      Api.all('transactions?select=party_id,category_id,kind&einvoice_uuid=not.is.null&category_id=not.is.null&order=tx_date.desc,id.asc'),
    ]);
    const old = new Map(olds.map(t => [t.einvoice_uuid.toUpperCase(), t])), stocked = new Set(stock.flatMap(s => s.moves.map(m => m.transaction_id)));
    const ctx = this.ctx = {
      products: [...products], aliases: new Map(aliases.map(a => [a.party_id + '|' + a.alias_key, a])), lastPrice: new Map(stock.map(s => [s.product.id, s.lastPrice])), errors: read.errors,
    };
    const lastCat = new Map(); // carinin son faturasında kullanılan kategori
    for (const t of cats) { const k = t.party_id + t.kind; if (!lastCat.has(k)) lastCat.set(k, t.category_id); }
    let mine = localStorage.getItem(MY_TAX);
    // Hepsinde aynı satıcı, farklı alıcılar varsa bunlar kesilen faturalardır
    if (!mine && new Set(invs.map(i => i.supplier.tax_no)).size === 1 && new Set(invs.map(i => i.customer.tax_no)).size > 1) mine = invs[0].supplier.tax_no;
    ctx.items = invs.map(inv => {
      const it = new InvoiceItem(inv);
      it.old = old.get(inv.uuid);
      it.buy = it.old ? (it.old.kind === 'gider') !== inv.isReturn : !mine || inv.supplier.tax_no !== mine;
      const party = DB.party(it.old?.party_id) ?? partyByTax(it.other.tax_no);
      it.stocked = !!it.old && stocked.has(it.old.id);
      // Elle ya da PDF'ten girilmiş olabilir: aynı cari, aynı fatura no
      it.twin = !it.old && !!party && sameNo.find(t => t.document_no === inv.no && t.party_id === party.id);
      it.on = !it.old && !it.twin;
      it.term = party?.payment_term_days ?? '';
      it.plan = it.dueAhead;
      it.pickCategory = () => { const c = lastCat.get(partyByTax(it.other.tax_no)?.id + it.kind); it.category = DB.category(c)?.active ? c : null; };
      it.pickCategory();
      it.lines = inv.lines.map(line => {
        const key = Stock.key(line.name), a = party && ctx.aliases.get(party.id + '|' + key), ok = a && (!a.product_id || ctx.products.some(p => p.id === a.product_id));
        return { line, key, moveId: crypto.randomUUID(), choice: ok ? a.product_id : null, factor: ok ? String(Number(a.factor)).replace('.', ',') : '1', touched: !!ok };
      });
      return it;
    });
    return ctx;
  },
  /** Faturadaki 1 birimin kaç ürün birimi olduğu; birimler aynıysa 1, girilmemişse null. */
  factor(lc) {
    const p = this.ctx.products.find(x => x.id === lc.choice);
    if (!p || p.unit === lc.line.unit) return 1;
    const f = Fmt.parse(lc.factor, 4);
    return f > 0 ? f : null;
  },
  sameName(lc) { return this.ctx.products.find(p => lower(p.name) === lower(lc.line.product)); },
  check(items) {
    if (!items.length) return 'Kaydedilecek fatura seçilmedi.';
    for (const it of items) {
      const who = `${it.other.name} (${it.inv.no})`;
      if (!it.old && !(it.inv.payable > 0)) return `${who}: tutarı sıfır olan fatura kaydedilemez, işaretini kaldırın.`;
      if (!it.old && !it.credit && !it.account) return `${who}: 'Ödendi' seçilen fatura için hesap seçin.`;
      if (!it.old && it.credit && !it.inv.due && String(it.term).trim() && it.termDays == null) return `${who}: ödeme vadesi 0–365 gün arasında olmalı.`;
      for (const lc of it.hasStock ? it.lines : []) {
        if (lc.choice === NEW_PRODUCT) { const p = this.sameName(lc); if (p && p.unit !== lc.line.unit) return `${who}: '${p.name}' ürünü ${p.unit} birimiyle zaten kayıtlı. Yeni açmak yerine listeden seçin.`; }
        else if (lc.choice && this.factor(lc) == null) return `${who}: '${lc.line.label}' için birim çevirisini girin.`;
      }
    }
    return null;
  },

  /** Faturayı kaydeder. Yarıda kesilirse tekrar çağrılabilir: biten adımlar yinelenmez. */
  async save(it) {
    const { inv } = it;
    let party = it.old ? DB.party(it.old.party_id) ?? partyByTax(it.other.tax_no) : partyByTax(it.other.tax_no);
    if (!it.old) {
      const term = inv.due ? null : it.termDays, c = it.other;
      if (!party) {
        party = await DB.saveParty({ name: c.name, kind: it.buy ? 'tedarikci' : 'musteri', tax_no: c.tax_no, tax_office: c.tax_office, phone: c.phone, email: c.email, payment_term_days: term, opening_balance: 0, active: true }, it.partyId ??= crypto.randomUUID());
        DB.parties.push({ ...party, balance: 0 }); // aynı tarafın sonraki faturası bu cariyi bulsun
      } else if (term != null && party.payment_term_days !== term) {
        await Api.update('parties', party.id, { payment_term_days: term });
        party.payment_term_days = term;
      }
      if (!it.tx) {
        const row = {
          kind: it.kind, tx_date: inv.date, amount: inv.payable, vat_rate: inv.vatRate, vat_amount: inv.vat, account_id: it.credit ? null : it.account, party_id: party.id, category_id: it.category,
          document_no: inv.no, description: (inv.isReturn ? 'İade e-faturası ' : 'e-Fatura ') + inv.no + (inv.summary ? ' · ' + inv.summary : ''), einvoice_uuid: inv.uuid,
        };
        try { it.tx = await DB.saveTx(row, it.txId); }
        catch (e) {
          // Yanıtı alınamamış önceki denememiz yazılmış olabilir; başkasının kaydıysa ikinci kez açılmaz
          it.tx = e.status === 409 && (await Api.send('GET', 'transactions?select=*&id=eq.' + it.txId)).data[0];
          if (!it.tx) throw e.status === 409 ? new DataError('Bu fatura az önce başka bir yerden işlenmiş.') : e;
        }
      }
      if (it.credit && it.plan && it.dueAhead && !it.planned) {
        await Api.send('POST', 'planned?on_conflict=id', [{ id: it.planId, kind: it.kind === 'gider' ? 'odeme' : 'tahsilat', due_date: it.due, amount: inv.payable, party_id: party.id, category_id: it.category, description: `${party.name} · ${inv.no}` }], 'resolution=ignore-duplicates,return=minimal');
        it.planned = true;
      }
    }
    if (!party) throw new DataError('Faturanın carisi bulunamadı.');
    if (it.hasStock) await this.saveStock(it, party, it.old ?? it.tx);
    if (it.own.tax_no) localStorage.setItem(MY_TAX, it.own.tax_no);
  },
  async saveStock(it, party, tx) {
    const moves = [], links = new Map();
    for (const lc of it.lines) {
      if (!lc.touched && !lc.choice) continue; // hiç bakılmamış kalem: karar sonraya kalır
      let product = lc.choice, factor = 1;
      if (product === NEW_PRODUCT) {
        let p = this.sameName(lc);
        if (!p) this.ctx.products.push(p = await Api.insert('products', { name: lc.line.product, unit: lc.line.unit }));
        product = p.id;
      } else if (product) factor = this.factor(lc);
      const known = this.ctx.aliases.get(party.id + '|' + lc.key);
      if (!known || known.product_id !== product || Number(known.factor) !== factor) links.set(lc.key, { party_id: party.id, alias_key: lc.key, product_id: product, factor });
      if (!product || lc.line.qty <= 0) continue;
      const price = lc.line.price > 0 ? r4(lc.line.price / factor) : null;
      moves.push({ id: lc.moveId, product_id: product, move_date: tx.tx_date, kind: 'alis', quantity: r3(lc.line.qty * factor), unit_price: price, transaction_id: tx.id, party_id: party.id, note: lc.line.label });
      if (price != null) this.ctx.lastPrice.set(product, price);
    }
    if (links.size) await Api.send('POST', 'product_aliases?on_conflict=party_id,alias_key', [...links.values()], 'resolution=merge-duplicates,return=minimal');
    for (const a of links.values()) this.ctx.aliases.set(a.party_id + '|' + a.alias_key, a);
    if (moves.length) await Api.send('POST', 'stock_moves?on_conflict=id', moves, 'resolution=ignore-duplicates,return=minimal');
  },
};

// ---------- Ekran ----------

const invoiceUpload = () => pickFiles('.xml,.zip', true, async files => {
  const wait = modal('E-fatura yükle', true);
  wait.body.append(h('p', null, 'Faturalar okunuyor ve kayıtlarla karşılaştırılıyor…'));
  const ok = await run(async () => { await InvoiceImport.prepare(files); });
  const open = wait.el.isConnected;
  wait.close();
  if (ok && open) invoicePreview(InvoiceImport.ctx);
});

function invoicePreview({ items, errors }) {
  const m = modal('E-fatura yükle'), foot = h('span.foot-note'), can = items.filter(i => i.open), rows = [];
  m.el.classList.add('wide');
  const olds = items.filter(i => i.old).length, twins = items.filter(i => i.twin).length, only = items.filter(i => i.stockOnly).length;
  add(m.body, [
    infoBox(`${items.length} fatura okundu.` + (olds ? ` ${olds} tanesi zaten kayıtlı, tekrar yazılmaz.` : '') + (twins ? ` ${twins} tanesinin aynı numarayla elle girilmiş kaydı var, atlandı.` : '')
      + (only ? ` Kayıtlı olanların ${only} tanesinin kalemleri stoğa girilmemiş: işaretlerseniz yalnızca stok girişi yapılır.` : '')
      + (can.length ? ' Bir faturaya tıklayıp kategorisini, vadesini ve stok kalemlerini değiştirebilirsiniz.' : '')),
    errors.length > 0 && infoBox('Okunamayan dosyalar:\n' + errors.slice(0, 8).join('\n') + (errors.length > 8 ? `\n… ve ${errors.length - 8} dosya daha` : ''), 'warning')]);
  const planable = i => i.on && i.open && !i.old && i.credit && i.dueAhead;
  const allBox = h('input', { type: 'checkbox', onchange: e => { for (const i of can) if (i.open) i.on = e.target.checked; redraw(); } });
  const planBox = h('input', { type: 'checkbox', onchange: e => { for (const i of items) if (planable(i)) i.plan = e.target.checked; redraw(); } });
  if (can.length) m.body.append(h('div.toolbar', null, h('label.check', null, allBox, 'Tümünü seç'), h('label.check', null, planBox, 'Vadesi gelmemiş faturalara ödeme planı ekle')));
  // Yeni ve işlenebilir faturalar üstte
  const list = h('section.card');
  m.body.append(list);
  for (const it of [...can, ...items.filter(i => !can.includes(i))]) { const r = invoiceRow(it, update); rows.push(r); list.append(r.el); }
  function update() {
    const sel = items.filter(i => i.on && i.open), fresh = sel.filter(i => !i.old), left = can.filter(i => i.open);
    allBox.checked = left.length > 0 && left.every(i => i.on);
    const p = items.filter(planable);
    planBox.checked = p.length > 0 && p.every(i => i.plan); planBox.disabled = !p.length;
    foot.textContent = `${fresh.length} fatura · ${Fmt.money(sum(fresh, i => i.inv.payable))}` + (sel.length > fresh.length ? ` · ${sel.length - fresh.length} faturanın yalnızca stoğu` : '');
  }
  function redraw() { rows.forEach(r => r.draw()); update(); }
  update();
  m.foot.append(foot);
  m.action(can.length ? 'Vazgeç' : 'Kapat', m.close, 'secondary');
  if (!can.length) return;
  const save = m.action('Seçilenleri kaydet', async () => {
    const sel = items.filter(i => i.on && i.open), bad = InvoiceImport.check(sel), fails = [];
    if (bad) return toast(bad, true);
    save.disabled = true; list.inert = true;
    let done = 0;
    for (const it of sel) {
      save.textContent = `Kaydediliyor ${done + fails.length + 1}/${sel.length}…`;
      try { await InvoiceImport.save(it); it.done = true; done++; }
      catch (e) { if (!(e instanceof DataError)) console.error(e); it.error = e.message; fails.push(`${it.inv.no}: ${e.message}`); }
    }
    save.disabled = false; list.inert = false; save.textContent = 'Seçilenleri kaydet';
    reload();
    if (!fails.length) { m.close(); toast(`${done} fatura işlendi`); return; }
    redraw();
    toast(`${done} fatura işlendi, ${fails.length} fatura kaydedilemedi. ${fails[0]}`, true);
  });
}

function invoiceRow(it, changed) {
  const el = h('div.imp');
  let open = false;
  const draw = () => {
    const { inv } = it, party = DB.party(it.old?.party_id) ?? partyByTax(it.other.tax_no), linked = it.lines.filter(l => l.choice).length, cat = DB.category(it.category)?.name;
    const tags = it.done ? [badge('Kaydedildi', 'income')] : [
      it.old ? badge('Zaten kayıtlı', 'neutral') : it.twin ? badge('Aynı numaralı kayıt var', 'warning') : party ? null : badge('Yeni cari açılacak', 'accent'),
      it.old && it.stocked && badge('Stoğa işlendi', 'neutral'), it.stockOnly && badge('Stoğa işlenmedi', 'accent'), inv.isReturn && badge('İade', 'warning'), !it.old && !it.twin && !cat && badge('Kategorisiz', 'warning')];
    const sub = [Fmt.date(inv.date), 'No: ' + inv.no, !it.old && cat, !it.old && it.due && 'Vade ' + Fmt.date(it.due), it.hasStock && (it.open ? `${linked}/${it.lines.length} kalem stoğa` : `${it.lines.length} kalem`), inv.summary];
    el.className = 'imp' + (it.on && it.open ? '' : ' off');
    el.replaceChildren(h('div.row', null,
      h('input', { type: 'checkbox', 'aria-label': `${it.other.name} ${inv.no}`, checked: it.on && it.open, disabled: !it.open, onchange: e => { it.on = e.target.checked; draw(); changed(); } }),
      h('button.row__open', { type: 'button', 'aria-expanded': String(open), onclick: () => { open = !open; draw(); } },
        h('span.row__main', null, h('span.row__title', null, it.other.name), h('span.row__sub', null, sub.filter(Boolean).join(' · ')), h('span.tags', null, tags.filter(Boolean))),
        h('span.row__amt', { class: it.kind === 'gider' ? 'c-expense' : 'c-income' }, Fmt.signed(cashSign(it.kind) * inv.payable), h('small', null, 'KDV ' + Fmt.money(inv.vat))))));
    if (it.error && !it.done) el.append(h('p.err', null, it.error));
    if (!open) return;
    const more = h('div.imp__more');
    add(more, inv.warnings.map(w => h('p.note', null, 'Uyarı: ' + w)));
    el.append(more);
    if (!it.open) return add(more, inv.lines.map(l => h('p.note', null, `${l.label}: ${Stock.qty(l.qty, l.unit)} × ${Fmt.money(l.price)}`)));
    if (it.old) more.append(h('p.note', null, 'Yalnızca stok girişi yapılacak; fatura ve ödeme kaydı değişmez.'));
    else {
      const redo = () => { draw(); changed(); };
      add(more, [h('div.grid', null,
        h('div.field', null, h('span', null, 'Fatura türü'), segmented(['Alış (gelen)', 'Satış (kesilen)'], it.buy ? 0 : 1, i => { it.buy = i === 0; it.pickCategory(); redo(); })),
        h('div.field', null, h('span', null, 'Ödeme durumu'), segmented(['Vadeli (cariye)', 'Ödendi'], it.credit ? 0 : 1, i => { it.credit = i === 0; it.plan = it.credit && it.dueAhead; redo(); })),
        field('Kategori', pickCategory(it.kind, it.category, v => { if (v !== it.category) { it.category = v; draw(); } })),
        !it.credit ? field('Ödenen / tahsil edilen hesap', pickAccount(it.account, v => { it.account = v; }))
          : !inv.due && field('Ödeme vadesi (gün)', h('input', { value: it.term, inputmode: 'numeric', placeholder: 'örn. 30', onchange: e => { it.term = e.target.value; it.plan = it.dueAhead; redo(); } }), { hint: 'Faturada vade yok. Yazdığınız gün cariye kaydedilir.' })),
      it.credit && it.due && (it.dueAhead ? h('label.check', null, h('input', { type: 'checkbox', checked: it.plan, onchange: e => { it.plan = e.target.checked; changed(); } }), `${Fmt.date(it.due)} vadesine ${it.buy ? 'ödeme' : 'tahsilat'} planı ekle`)
        : h('p.note', null, `Vade (${Fmt.date(it.due)}) geçmiş; plan eklenmez, tutar cari bakiyesinde görünür.`))]);
    }
    if (it.hasStock) add(more, [h('p.sub', null, 'Stok kalemleri. Eşleştirme aynı tedarikçinin sonraki faturalarında hatırlanır.'), it.lines.map(invoiceLine)]);
  };
  draw();
  return { el, draw };
}

function invoiceLine(lc) {
  const el = h('div.imp__line'), l = lc.line, ctx = InvoiceImport.ctx;
  const draw = () => {
    const p = ctx.products.find(x => x.id === lc.choice), last = p && ctx.lastPrice.get(p.id), f = p && InvoiceImport.factor(lc);
    const now = f ? l.price / f : null, pct = last > 0 && now > 0 && !Stock.odd(now, last) ? Stock.change(now, last) : 0;
    const act = ctx.products.filter(x => x.active || x.id === lc.choice);
    const sel = h('select', { 'aria-label': l.label + ' için ürün', onchange: e => {
      lc.choice = e.target.value || null; lc.touched = true;
      const x = ctx.products.find(q => q.id === lc.choice);
      // "Un 25 kg" gibi adlardaki miktar birim çevirisi olarak önerilir
      if (x) lc.factor = x.unit === l.unit ? '1' : lower(l.product).match(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*${lower(x.unit).replace(/[^\p{L}\d]/gu, '\\$&')}(?![\\p{L}\\d])`, 'u'))?.[1] ?? '';
      draw();
    } }, h('option', { value: '' }, 'Stokta izleme'), h('option', { value: NEW_PRODUCT }, '+ Yeni ürün olarak ekle'), act.map(x => h('option', { value: x.id }, `${x.name} (${x.unit})`)));
    sel.value = lc.choice ?? '';
    el.replaceChildren();
    add(el, [h('div', null, h('b', null, l.label), h('small', null, `${Stock.qty(l.qty, l.unit)} × ${Fmt.money(l.price)} = ${Fmt.money(l.amount)} (KDV hariç)`)), sel,
      p && p.unit !== l.unit && h('label.count', null, `1 ${l.unit} =`, h('input', { value: lc.factor, inputmode: 'decimal', placeholder: 'örn. 25', onchange: e => { lc.factor = e.target.value; lc.touched = true; draw(); } }), p.unit),
      Math.abs(pct) >= 1 && h('span', null, pctBadge(pct), ` son alışa göre (${Fmt.money(now)}/${p.unit})`)]);
  };
  draw();
  return el;
}
