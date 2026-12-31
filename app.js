'use strict';
/* FINANS web — ekranlar. Metinler her zaman textContent ile yazılır (HTML olarak yorumlanmaz). */

// ---------- Küçük arayüz yardımcıları ----------

function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = (el.className + ' ' + v).trim();
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) { for (const k of [kids].flat(Infinity)) if (k != null && k !== false) el.append(k); return el; }

const btn = (text, onclick, cls = '') => h('button.btn', { type: 'button', class: cls, onclick }, text);
const tone = v => v > 0 ? 'c-income' : v < 0 ? 'c-expense' : 'c-muted';
const stat = (label, value, cls, sub) => h('div.stat', null, h('span', null, label), h('b', { class: cls }, value), sub && h('small', null, sub));
const badge = (text, t) => h('span.badge', { class: 't-' + t }, text);
const infoBox = (text, t = 'info') => h('div.info', { class: 't-' + t }, text);
const empty = text => h('div.empty', null, text);
const mark = (text, t) => h('span.mark', { class: 't-' + t, 'aria-hidden': 'true' }, text);
const initial = s => (s.trim()[0] ?? '?').toLocaleUpperCase('tr');

function card(title, action, ...kids) {
  return h('section.card', null, title && h('div.card__head', null, h('h2', null, title), action), kids);
}
function segmented(labels, index, onChange) {
  const el = h('div.seg', { role: 'group' }, labels.map((l, i) => h('button', {
    type: 'button', 'aria-pressed': String(i === index),
    onclick: () => { [...el.children].forEach((b, j) => b.setAttribute('aria-pressed', String(i === j))); onChange(i); },
  }, l)));
  return el;
}
/** Satır: tıklanınca açılan ana bölüm + (isteğe bağlı) ayrı düğme. */
function listRow({ icon, title, sub, badges, amount, amountClass, amountSub, onOpen, action, off, keepBadges }) {
  return h('div.row', { class: off && 'off' },
    h(onOpen ? 'button.row__open' : 'div.row__open', onOpen && { type: 'button', onclick: onOpen },
      icon, h('span.row__main', null, h('span.row__title', { title }, title), sub && h('span.row__sub', { title: sub }, sub)),
      badges?.length ? h('span.badges', { class: keepBadges && 'keep' }, badges) : null,
      amount != null && h('span.row__amt', { class: amountClass }, amount, amountSub && h('small', null, amountSub))),
    action);
}
/** Uzun listeleri parça parça gösterir. */
function longList(items, render, emptyText) {
  const box = h('section.card'), step = 200;
  if (!items.length) return add(box, empty(emptyText));
  let shown = 0;
  const more = h('div.more', null, btn('Daha fazla göster', () => next(), 'secondary small'));
  function next() {
    more.remove();
    for (const it of items.slice(shown, shown + step)) add(box, render(it));
    shown += step;
    if (shown < items.length) { more.firstChild.textContent = `Daha fazla göster (${items.length - shown} kayıt daha)`; box.append(more); }
  }
  next();
  return box;
}

let toastTimer;
function toast(text, bad = false) {
  const t = document.getElementById('toast');
  t.textContent = text; t.classList.toggle('bad', bad);
  if (t.matches(':popover-open')) t.hidePopover();
  t.showPopover(); // açık pencerenin de üstünde görünür
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidePopover(), bad ? 6000 : 2800);
}
/** İşlemi çalıştırır; hata olursa bildirir. Başarılıysa true döner. */
async function run(action, success, busy) {
  if (busy) busy.disabled = true;
  try { const warn = await action(); if (typeof warn === 'string') toast(warn, true); else if (success) toast(success); return true; }
  catch (e) { if (!(e instanceof DataError)) console.error(e); toast(e instanceof DataError ? e.message : 'Beklenmeyen bir hata oluştu: ' + e.message, true); return false; }
  finally { if (busy) busy.disabled = false; }
}

function modal(title, narrow) {
  const body = h('div.modal__body'), foot = h('div.modal__foot');
  const close = () => { d.close(); };
  const d = h('dialog', { class: narrow && 'narrow', 'aria-label': title },
    h('div.modal__head', null, h('h2', null, title), h('button.modal__x', { type: 'button', 'aria-label': 'Kapat', onclick: close }, '×')), body, foot);
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return { el: d, body, foot, close, action(text, fn, cls) { const b = btn(text, fn, cls); foot.append(b); return b; } };
}
/** Alanlar + Vazgeç / Kaydet. check hata metni ya da null döner; save sunucuya yazar. */
function formModal(title, kids, check, save, done) {
  const m = modal(title), err = h('p.err', { role: 'alert' });
  add(m.body, [kids, err]);
  m.action('Vazgeç', m.close, 'secondary');
  const ok = m.action('Kaydet', async () => {
    err.textContent = check() ?? '';
    if (err.textContent) { err.scrollIntoView({ block: 'nearest' }); return; }
    if (await run(() => save().then(() => {}), done, ok)) { m.close(); reload(); }
  });
  return m;
}
const checkBox = (obj, key, text) => h('label.check', { style: 'margin-top:10px' }, h('input', { type: 'checkbox', checked: obj[key], onchange: e => { obj[key] = e.target.checked; } }), text);
function confirmBox(title, message, okText, onOk) {
  const m = modal(title, true);
  m.body.append(h('p', null, message));
  m.action('Vazgeç', m.close, 'secondary');
  const ok = m.action(okText, async () => { if (await run(onOk, null, ok)) m.close(); }, 'danger');
}

const field = (label, input, { hint, full } = {}) => h('label.field', { class: full && 'full' }, h('span', null, label), input, hint && h('small', null, hint));
const input = (obj, key, attrs) => h('input', { value: obj[key] ?? '', autocomplete: 'off', oninput: e => { obj[key] = e.target.value; }, ...attrs });
function select(options, value, onChange) {
  if (!options.some(o => o[0] === (value ?? ''))) { value = options[0]?.[0] ?? ''; onChange(value || null); }
  const el = h('select', { onchange: e => onChange(e.target.value || null) }, options.map(([v, l]) => h('option', { value: v }, l)));
  el.value = value ?? '';
  return el;
}
const labels = map => Object.entries(map);
/** Seçili kayıt pasif olsa bile listede kalır; düzenlerken sessizce değişmez. */
function pickFrom(list, selected, label, onChange, none) {
  const o = list.filter(x => x.active || x.id === selected).map(x => [x.id, label(x) + (x.active ? '' : ' (pasif)')]);
  if (none) o.unshift(['', none]);
  if (!o.length) o.push(['', '(kayıt yok)']);
  return select(o, selected, onChange);
}
const pickAccount = (id, fn, none) => pickFrom(DB.accounts, id, a => a.name, fn, none);
const pickParty = (id, fn, none) => pickFrom(DB.parties, id, p => `${p.name} (${PARTY_KIND[p.kind]})`, fn, none);
const pickCategory = (kind, id, fn) => pickFrom(DB.categories.filter(c => c.kind === kind), id, c => c.name, fn, 'Kategorisiz');

function downloadCsv(name, head, rows) {
  const cell = v => { let s = String(v ?? ''); if (/^[=@\t]/.test(s)) s = "'" + s; return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(['\ufeff' + [head, ...rows].map(r => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: name + '.csv' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const num = v => Number(v ?? 0).toFixed(2).replace('.', ',');

// ---------- Grafikler ----------

function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return add(el, kids);
}
function axis(max, min) {
  const span = (max - min) || 1, pow = 10 ** Math.floor(Math.log10(span / 4)), step = [1, 2, 5, 10].map(m => m * pow).find(s => span / s <= 5);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step || step, ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return { lo, hi, ticks };
}
const chartWidth = () => innerWidth < 600 ? 360 : 620; // dar ekranda yazılar okunur kalsın
function frame(a, W, H, L, B, T, y, text = v => Fmt.short(v)) {
  return a.ticks.map(v => svg('g', {}, svg('line', { x1: L, x2: W, y1: y(v), y2: y(v), stroke: v === 0 ? '#8C97A5' : '#E3E8EE' }), svg('text', { x: L - 7, y: y(v) + 4, 'text-anchor': 'end' }, text(v))));
}
/** series: [alan, renk (ya da değere göre renk veren işlev), ad] */
function barChart(data, series = [['a', 'var(--income)', 'Gelir'], ['b', 'var(--expense)', 'Gider']], title = 'Aylara göre gelir ve gider') {
  const vals = data.flatMap(d => series.map(s => d[s[0]])), W = chartWidth(), H = 230, L = 56, B = 24, T = 8, a = axis(Math.max(1, ...vals), Math.min(0, ...vals));
  const y = v => T + (H - T - B) * (1 - (v - a.lo) / (a.hi - a.lo)), w = (W - L) / data.length, bw = Math.min(30, w * .6 / series.length), all = series.length * (bw + 2);
  return [series.length > 1 && h('div.legend', null, series.map(([, c, n]) => h('span', null, h('i', { style: 'background:' + c }), n))),
    svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': title }, frame(a, W, H, L, B, T, y),
      data.map((d, i) => {
        const cx = L + w * (i + .5);
        return [series.map(([k, c, n], j) => svg('rect', { x: cx - all / 2 + 1 + j * (bw + 2), y: y(Math.max(0, d[k])), width: bw, height: Math.abs(y(0) - y(d[k])), rx: 3, fill: typeof c === 'function' ? c(d[k]) : c }, svg('title', {}, `${d.label} ${n}: ${Fmt.money(d[k])}`))),
          svg('text', { x: cx, y: H - 6, 'text-anchor': 'middle' }, d.label)];
      }))].filter(Boolean);
}
function stepLine(points, a, title, every, text) {
  const W = chartWidth(), H = 210, L = 56, B = 24, T = 8;
  const y = v => T + (H - T - B) * (1 - (v - a.lo) / (a.hi - a.lo)), step = (W - L - 22) / Math.max(1, points.length - 1), x = i => L + 8 + step * i;
  // Değer bir sonraki güne / alışa kadar sabit: basamaklı çizgi
  const path = points.map((p, i) => i ? `H${x(i)}V${y(p.v)}` : `M${x(0)} ${y(p.v)}`).join('');
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': title }, frame(a, W, H, L, B, T, y, text),
    svg('path', { d: path, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2.5 }),
    points.map((p, i) => [i % every === 0 && svg('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, p.label), svg('rect', { x: x(i) - step / 2, y: T, width: step, height: H - T - B, fill: 'transparent' }, svg('title', {}, p.tip))]));
}
function lineChart(points) {
  const vals = points.map(p => p.v);
  return stepLine(points.map(p => ({ v: p.v, label: `${Number(p.d.slice(8))}.${p.d.slice(5, 7)}`, tip: `${Fmt.dayMonth(p.d)}: ${Fmt.money(p.v)}` })), axis(Math.max(0, ...vals), Math.min(0, ...vals)), '30 günlük nakit tahmini', 5);
}
function priceChart(points) {
  const vals = points.map(p => p.v), max = Math.max(...vals), min = Math.min(...vals), pad = (max - min) * .1 || max * .1 || 1;
  return stepLine(points, axis(max + pad, Math.max(0, min - pad)), 'Alışlara göre birim fiyat', Math.ceil(points.length / 6), v => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 }));
}

// ---------- Kayıt pencereleri ----------

const TX_HINT = {
  gelir: ['Kasaya / bankaya giren gelir (satış, hizmet vb.).', 'Satış yapıldı ama para henüz alınmadı: tutar carinin borcuna eklenir.'],
  gider: ['Kasadan / bankadan çıkan gider (kira, fatura, malzeme vb.).', 'Alış yapıldı ama henüz ödenmedi: tutar tedarikçiye olan borcunuza eklenir.'],
  tahsilat: ['Bir cariden alacağınızı tahsil ettiniz: carinin borcu azalır, hesabınıza para girer.'],
  odeme: ['Bir cariye borcunuzu ödediniz: borcunuz azalır, hesabınızdan para çıkar.'],
  transfer: ['Kendi hesaplarınız arasında para aktarımı (ör. kasadan bankaya yatırma).'],
};

function txForm(source, plan) {
  const isNew = !source.id, newId = crypto.randomUUID(), t = { tx_date: today(), vat_rate: 0, ...source };
  const f = { amount: Fmt.input(t.amount) };
  let credit = onCredit(t);
  const m = modal(plan ? 'Vadeyi kapat: ' + plan.description : isNew ? 'Yeni kayıt' : TX_KIND[t.kind] + ' kaydı');
  const form = h('div'), err = h('p.err', { role: 'alert' });
  m.body.append(form, err);

  function draw() {
    const inc = t.kind === 'gelir', main = inc || t.kind === 'gider', kinds = Object.keys(TX_KIND);
    const grid = h('div.grid', null,
      field('Tarih', input(t, 'tx_date', { type: 'date' })),
      field('Tutar (TL)' + (main ? ', KDV dahil' : ''), input(f, 'amount', { inputmode: 'decimal', placeholder: '0,00' })));
    if (main) {
      const rates = [...new Set(['0', '1', '10', '20', String(Number(t.vat_rate))])].sort((a, b) => a - b);
      add(grid, [
        h('div.field.full', null, h('span', null, inc ? 'Tahsil durumu' : 'Ödeme durumu'), segmented(['Peşin (kasa / banka)', 'Vadeli (cariye işle)'], credit ? 1 : 0, i => { credit = i === 1; draw(); })),
        !credit && field(inc ? 'Giren hesap' : 'Çıkan hesap', pickAccount(t.account_id, v => { t.account_id = v; })),
        field(credit ? 'Cari hesap' : 'Cari hesap (isteğe bağlı)', pickParty(t.party_id, v => { t.party_id = v; }, credit ? 'Cari seçin' : 'Cari yok')),
        field('Kategori', pickCategory(t.kind, t.category_id, v => { t.category_id = v; })),
        field('KDV oranı', select(rates.map(r => [r, '%' + r]), String(Number(t.vat_rate)), v => { t.vat_rate = Number(v); })),
        field('Belge no', input(t, 'document_no', { placeholder: 'Fatura / fiş no' })),
      ]);
    } else if (t.kind === 'transfer') {
      add(grid, [field('Çıkan hesap', pickAccount(t.account_id, v => { t.account_id = v; }, 'Hesap seçin')), field('Giren hesap', pickAccount(t.to_account_id, v => { t.to_account_id = v; }, 'Hesap seçin'))]);
    } else {
      add(grid, [field('Cari hesap', pickParty(t.party_id, v => { t.party_id = v; }, 'Cari seçin')), field(t.kind === 'tahsilat' ? 'Giren hesap' : 'Çıkan hesap', pickAccount(t.account_id, v => { t.account_id = v; }))]);
    }
    grid.append(field('Açıklama', input(t, 'description', { placeholder: 'Açıklama' }), { full: true }));
    form.replaceChildren();
    add(form, [
      !DB.activeAccounts.length && infoBox("Henüz kasa/banka hesabı yok. Önce 'Kasa & Banka' sayfasından hesap ekleyin.", 'warning'),
      isNew && !plan && segmented(Object.values(TX_KIND), kinds.indexOf(t.kind), i => { t.kind = kinds[i]; draw(); }),
      h('p.hint', null, TX_HINT[t.kind][main && credit ? 1 : 0]), grid]);
    if (!DB.canWrite) form.querySelectorAll('input,select,button').forEach(e => { e.disabled = true; });
  }

  function validate() {
    if (!t.tx_date) return 'Tarih girin.';
    const a = Fmt.parse(f.amount);
    if (!(a > 0)) return 'Geçerli bir tutar girin.';
    t.amount = a;
    // E-faturadaki KDV toplamı yalnızca tutar ve oran aynı kaldıkça geçerlidir
    if (a !== Number(source.amount) || Number(t.vat_rate) !== Number(source.vat_rate ?? 0)) t.vat_amount = null;
    if (t.kind === 'transfer') {
      Object.assign(t, { party_id: null, category_id: null, vat_rate: 0 });
      if (!t.account_id || !t.to_account_id) return 'İki hesabı da seçin.';
      return t.account_id === t.to_account_id ? 'Çıkan ve giren hesap aynı olamaz.' : null;
    }
    t.to_account_id = null;
    if (t.kind === 'tahsilat' || t.kind === 'odeme') {
      t.vat_rate = 0;
      return !t.party_id ? 'Cari hesap seçin.' : !t.account_id ? 'Hesap seçin.' : null;
    }
    if (credit) { t.account_id = null; return t.party_id ? null : 'Vadeli kayıt için cari hesap seçin.'; }
    return t.account_id ? null : 'Hesap seçin.';
  }

  draw();
  if (!DB.canWrite) { m.action('Kapat', m.close, 'secondary'); return; }
  if (!isNew) m.action('Sil', () => confirmBox('Kaydı sil', 'Bu kayıt kalıcı olarak silinecek. Emin misiniz?', 'Sil', async () => {
    await DB.deleteTx(t.id); m.close(); toast('Kayıt silindi'); reload();
  }), 'danger left');
  m.action('Vazgeç', m.close, 'secondary');
  const save = m.action('Kaydet', async () => {
    err.textContent = validate() ?? '';
    if (err.textContent) return;
    if (await run(() => plan ? DB.completePlan(plan, t, newId) : DB.saveTx(t, newId).then(() => {}), 'Kaydedildi', save)) { m.close(); reload(); }
  });
}
const newTx = kind => txForm({ kind, account_id: DB.activeAccounts[0]?.id });

function planForm(source = {}) {
  const isNew = !source.id, newId = crypto.randomUUID();
  const p = { kind: 'odeme', due_date: addDays(today(), 7), recurrence: 'yok', ...source }, f = { amount: Fmt.input(p.amount) };
  const m = modal(isNew ? 'Yeni ödeme / tahsilat planı' : 'Planı düzenle');
  const form = h('div'), err = h('p.err', { role: 'alert' });
  m.body.append(form, err);
  function draw() {
    form.replaceChildren(segmented(['Yapılacak ödeme', 'Beklenen tahsilat'], p.kind === 'odeme' ? 0 : 1, i => {
      const k = i ? 'tahsilat' : 'odeme';
      if (p.kind !== k) p.category_id = null;
      p.kind = k; draw();
    }), h('div.grid', { style: 'margin-top:14px' },
      field('Açıklama', input(p, 'description', { placeholder: p.kind === 'odeme' ? 'örn. Kasım kirası' : 'örn. Etkinlik ödemesi' }), { full: true }),
      field('Vade tarihi', input(p, 'due_date', { type: 'date' })),
      field('Tutar (TL)', input(f, 'amount', { inputmode: 'decimal', placeholder: '0,00' })),
      field('Cari hesap', pickParty(p.party_id, v => { p.party_id = v; }, 'Cari yok')),
      field('Kategori', pickCategory(p.kind === 'odeme' ? 'gider' : 'gelir', p.category_id, v => { p.category_id = v; })),
      field('Hesap', pickAccount(p.account_id, v => { p.account_id = v; }, 'Öderken seçilecek')),
      field('Tekrar', select(labels(RECUR), p.recurrence, v => { p.recurrence = v; }))),
    h('p.hint', null, 'Tekrarlı planlarda vade kapatıldığında bir sonraki vade otomatik oluşturulur.'));
    if (!DB.canWrite) form.querySelectorAll('input,select,button').forEach(e => { e.disabled = true; });
  }
  draw();
  if (!DB.canWrite) { m.action('Kapat', m.close, 'secondary'); return; }
  if (!isNew) m.action('Sil', () => confirmBox('Planı sil', 'Bu ödeme/tahsilat planı silinecek. Emin misiniz?', 'Sil', async () => {
    await Api.remove('planned', p.id); m.close(); toast('Plan silindi'); reload();
  }), 'danger left');
  m.action('Vazgeç', m.close, 'secondary');
  const save = m.action('Kaydet', async () => {
    const a = Fmt.parse(f.amount);
    err.textContent = !p.description?.trim() ? 'Açıklama girin.' : !p.due_date ? 'Vade tarihini girin.' : !(a > 0) ? 'Geçerli bir tutar girin.' : '';
    if (err.textContent) return;
    p.amount = a; p.description = p.description.trim();
    if (await run(() => DB.savePlan(p, newId).then(() => {}), 'Kaydedildi', save)) { m.close(); reload(); }
  });
}
/** Vadeyi kapatmak için önceden doldurulmuş kayıt. */
const payPlan = p => txForm({
  kind: p.party_id ? p.kind : p.kind === 'tahsilat' ? 'gelir' : 'gider', amount: p.amount, party_id: p.party_id, category_id: p.category_id,
  account_id: p.account_id ?? DB.activeAccounts[0]?.id, description: p.description,
}, p);

/** Hesap ve cari pencerelerinin ortak iskeleti. */
function recordForm(title, source, build, validate, saveFn, remove) {
  const newId = crypto.randomUUID(), o = { ...source }, f = { opening: Fmt.input(o.opening_balance), term: o.payment_term_days ?? '' };
  const m = modal(title), err = h('p.err', { role: 'alert' });
  add(m.body, [build(o, f), o.id && h('label.check', { style: 'margin-top:10px' }, h('input', { type: 'checkbox', checked: o.active, onchange: e => { o.active = e.target.checked; } }), 'Aktif (listelerde görünsün)'), err]);
  if (o.id && remove) m.action('Sil', () => remove(o, m), 'danger left');
  m.action('Vazgeç', m.close, 'secondary');
  const save = m.action('Kaydet', async () => {
    const ob = String(f.opening).trim() ? Fmt.parse(f.opening) : 0;
    o.name = o.name?.trim();
    err.textContent = !o.name ? 'Ad girin.' : ob == null ? 'Açılış bakiyesi geçersiz.' : validate(o, f) ?? '';
    if (err.textContent) return;
    o.opening_balance = ob;
    for (const k in o) if (typeof o[k] === 'string') o[k] = o[k].trim();
    if (await run(() => saveFn(o, newId).then(() => {}), 'Kaydedildi', save)) { m.close(); reload(); }
  });
}
const accountForm = (a = { kind: 'banka', active: true }) => recordForm(a.id ? 'Hesabı düzenle' : 'Yeni hesap', a, (o, f) => h('div.grid', null,
  field('Hesap adı', input(o, 'name', { placeholder: 'örn. Ziraat Bankası, Kasa' })),
  field('Tür', select(labels(ACC_KIND), o.kind, v => { o.kind = v; })),
  field('Banka', input(o, 'bank_name', { placeholder: 'Banka adı' })),
  field('IBAN / kart no (son 4 hane)', input(o, 'iban', { placeholder: 'TR..' })),
  field('Açılış bakiyesi (TL)', input(f, 'opening', { placeholder: '0,00' }), { hint: 'Kredi kartı borcu için eksi girin (örn. -2500).', full: true })),
() => null, (o, id) => DB.saveAccount(o, id));

const partyForm = (p = { kind: 'tedarikci', active: true }) => recordForm(p.id ? 'Cariyi düzenle' : 'Yeni cari hesap', p, (o, f) => h('div.grid', null,
  field('Ünvan / ad', input(o, 'name', { placeholder: 'örn. ABC Gıda Ltd. Şti.' }), { full: true }),
  field('Tür', select(labels(PARTY_KIND), o.kind, v => { o.kind = v; })),
  field('Telefon', input(o, 'phone', { type: 'tel', placeholder: '05xx xxx xx xx' })),
  field('Vergi / TC kimlik no', input(o, 'tax_no', { inputmode: 'numeric' })),
  field('Vergi dairesi', input(o, 'tax_office')),
  field('E-posta', input(o, 'email', { type: 'email' })),
  field('Ödeme vadesi (gün)', input(f, 'term', { inputmode: 'numeric', placeholder: 'örn. 30' })),
  field('Açılış bakiyesi (TL)', input(f, 'opening', { placeholder: '0,00' }), { hint: 'Cari size borçluysa artı, siz borçluysanız eksi girin (örn. -1500).', full: true }),
  field('Not', h('textarea', { value: o.note ?? '', oninput: e => { o.note = e.target.value; } }), { full: true })),
(o, f) => {
  const s = String(f.term).trim();
  if (s && !(/^\d+$/.test(s) && Number(s) <= 365)) return 'Ödeme vadesi 0–365 gün arasında olmalı.';
  o.payment_term_days = s ? Number(s) : null;
}, (o, id) => DB.saveParty(o, id), (o, m) => confirmBox('Cariyi sil', `'${o.name}' silinecek. Hareketi olan cariler silinemez; bunun yerine pasif yapabilirsiniz.`, 'Sil', async () => {
  await Api.remove('parties', o.id); m.close(); toast('Cari silindi');
  if (location.hash.endsWith(o.id)) location.hash = '#/cari'; else reload();
}));

// ---------- Ortak satırlar ----------

const TX_TONE = { gelir: 'income', gider: 'expense', tahsilat: 'info', odeme: 'warning', transfer: 'neutral' };

function txRow(t, running) {
  const cat = DB.category(t.category_id)?.name, party = DB.party(t.party_id)?.name, acc = DB.account(t.account_id)?.name, sign = cashSign(t.kind);
  const title = t.description?.trim() || cat || party || TX_KIND[t.kind];
  const sub = [running != null && Fmt.date(t.tx_date), TX_KIND[t.kind], cat !== title && cat, party !== title && party,
    t.kind === 'transfer' ? `${acc ?? ''} → ${DB.account(t.to_account_id)?.name ?? ''}` : acc, t.document_no && 'No: ' + t.document_no];
  return listRow({
    icon: mark(sign > 0 ? '+' : sign < 0 ? '–' : '↔', TX_TONE[t.kind]), title, sub: sub.filter(Boolean).join(' · '),
    badges: [t.einvoice_uuid && badge('e-Fatura', 'info'), onCredit(t) && badge('Vadeli', 'warning'), t.vat_rate > 0 && badge('KDV %' + Number(t.vat_rate), 'neutral')].filter(Boolean),
    amount: sign ? Fmt.signed(sign * t.amount) : Fmt.money(t.amount), amountClass: sign > 0 ? 'c-income' : sign < 0 ? 'c-expense' : 'c-muted',
    amountSub: running != null && 'Bakiye: ' + Fmt.money(running), onOpen: () => txForm(t),
  });
}
const isLate = p => p.status === 'bekliyor' && p.due_date < today();
const planEffect = p => p.kind === 'tahsilat' ? p.amount : -p.amount;

function planRow(p, before = () => {}) {
  const inc = p.kind === 'tahsilat', open = p.status === 'bekliyor';
  const act = fn => () => { before(); fn(p); };
  return listRow({
    off: !open, icon: h('span.chip', { class: isLate(p) ? 't-expense' : 't-neutral' }, h('b', null, Number(p.due_date.slice(8))), Fmt.monthShort(p.due_date)),
    title: p.description,
    sub: [inc ? 'Tahsilat' : 'Ödeme', DB.party(p.party_id)?.name, p.recurrence !== 'yok' && RECUR[p.recurrence], open ? Fmt.due(p.due_date) : p.status === 'iptal' ? 'İptal' : 'Tamamlandı'].filter(Boolean).join(' · '),
    amount: Fmt.signed(planEffect(p)), amountClass: inc ? 'c-income' : 'c-expense', onOpen: act(planForm),
    action: open && DB.canWrite && btn(inc ? 'Tahsil et' : 'Öde', act(payPlan), 'secondary small'),
  });
}

// ---------- Sayfalar ----------
// Her sayfa { title, sub, actions, body } döner. Filtreler State içinde kalır; geri dönünce korunur.

const State = { month: monthStart(today()), kind: 0, q: '', partyFilter: 0, partyQ: '', inactive: false, planFilter: 0,
  stockFilter: 0, stockQ: '', stockInactive: false, pricePeriod: 3, priceDir: 0, priceQ: '', period: 0 };
const go = hash => { location.hash = hash; };
const writeOnly = list => DB.canWrite ? list : [];

async function pageHome() {
  const my = seq, t0 = today(), from = addMonths(monthStart(t0), -5);
  const [, now, plans] = await Promise.all([DB.refresh(), DB.monthTotals(t0.slice(0, 7)), DB.planned({ openOnly: true, until: addDays(t0, 30) })]);
  const inc = now.gelir, exp = now.gider, name = Fmt.months[Number(t0.slice(5, 7)) - 1];
  const soon = plans.filter(p => p.due_date <= addDays(t0, 14));

  let bal = DB.totalCash, low = { v: bal, d: t0 };
  const points = [];
  for (let i = 0; i <= 30; i++) {
    const d = addDays(t0, i);
    bal = r2(bal + sum(plans.filter(p => i ? p.due_date === d : p.due_date <= d), planEffect));
    if (bal < low.v) low = { v: bal, d };
    points.push({ d, v: bal });
  }
  // Grafik arkadan gelir: önceki ayların binlerce satırı ekranı bekletmesin
  const chart = h('div.card__pad', null, h('p.note', null, 'Önceki aylar yükleniyor…')), lowBox = h('div');
  (async () => {
    const data = [];
    for (let i = 5; i >= 0; i--) {
      const m = addMonths(from, i), t = i === 5 ? now : await DB.monthTotals(m.slice(0, 7));
      if (my !== seq) return; // başka sayfaya geçildi
      data.unshift({ label: Fmt.monthShort(m), a: t.gelir, b: t.gider });
    }
    chart.replaceChildren(...barChart(data));
    if (!(await DB.products()).some(p => p.active && p.min_stock > 0)) return; // kritik seviye tanımlı değilse stok hareketleri hiç okunmaz
    const low = (await DB.stock()).filter(s => s.product.active && s.isLow);
    if (my === seq && low.length) lowBox.append(card(`Kritik stok, ${low.length} ürün`, link('Stok', '#/stok'), low.slice(0, 6).map(stockRow)));
  })().catch(e => { if (!chart.querySelector('svg')) chart.replaceChildren(h('p.note', null, 'Grafik yüklenemedi: ' + e.message)); });
  const mini = (l, v) => h('div', null, h('span', null, l), h('b', { class: v < 0 ? 'c-expense' : '' }, Fmt.money(v)));
  const link = (text, to) => btn(text, () => go(to), 'ghost small');

  return {
    title: 'Genel Bakış', sub: `${Fmt.dayMonth(t0)} ${t0.slice(0, 4)} itibarıyla finansal durumunuz`,
    actions: writeOnly([btn('+ Gelir', () => newTx('gelir'), 'success'), btn('+ Gider', () => newTx('gider'), 'danger')]),
    body: [
      h('div.stats', null,
        stat('Toplam nakit (kasa + banka)', Fmt.money(DB.totalCash), 'c-primary'), stat(name + ' geliri', Fmt.money(inc), 'c-income'), stat(name + ' gideri', Fmt.money(exp), 'c-expense'),
        stat('Bu ay net', Fmt.signed(r2(inc - exp)), tone(inc - exp)),
        stat('Alacaklar (carilerden)', Fmt.money(sum(DB.activeParties.filter(p => p.balance > 0), p => p.balance)), 'c-info'),
        stat('Borçlar (carilere)', Fmt.money(-sum(DB.activeParties.filter(p => p.balance < 0), p => p.balance)), 'c-warning')),
      h('div.columns', null,
        h('div', null,
          card('Nakit akışı tahmini, 30 gün', null, h('div.card__pad', null,
            h('p.note', null, 'Bugünkü toplam nakit + bekleyen tahsilatlar − bekleyen ödemeler. Gecikmiş vadeler bugüne sayılır.'),
            h('div.mini', null, mini('Bugün', DB.totalCash), mini('30 gün sonra', bal), mini(`En düşük (${Fmt.dayMonth(low.d)})`, low.v)),
            low.v < 0 && infoBox(`Dikkat: ${Fmt.dayMonth(low.d)} tarihinde nakit ${Fmt.money(low.v)} seviyesine düşüyor.`, 'warning'), lineChart(points))),
          card('Son 6 ay gelir / gider', null, chart)),
        h('div', null,
          card('Yaklaşan ödemeler ve tahsilatlar', link('Tümü', '#/vade'), soon.length ? soon.map(p => planRow(p)) : empty('Önümüzdeki 14 günde planlı ödeme veya tahsilat yok.')),
          lowBox, card('Kasa ve banka hesapları', link('Tümü', '#/hesap'), DB.activeAccounts.length ? DB.activeAccounts.map(a => accountRow(a)) : empty('Henüz hesap eklenmedi.'))))],
  };
}

async function pageTx() {
  const [txs] = await Promise.all([DB.transactions({ from: State.month, to: monthEnd(State.month) }), DB.parties.length ? null : DB.refresh()]);
  DB.refresh().catch(() => {}); // sonraki ekranlar için arka planda
  const kinds = Object.keys(TX_KIND), inc = sum(txs.filter(t => t.kind === 'gelir'), t => t.amount), exp = sum(txs.filter(t => t.kind === 'gider'), t => t.amount);
  const net = sum(txs.filter(t => !onCredit(t)), t => cashSign(t.kind) * t.amount);
  const filtered = () => {
    const q = lower(State.q.trim());
    return txs.filter(t => (!State.kind || t.kind === kinds[State.kind - 1]) && (!q || lower([t.description, t.document_no, DB.party(t.party_id)?.name, DB.category(t.category_id)?.name].join(' ')).includes(q)));
  };
  const box = h('div');
  const draw = () => {
    let last;
    box.replaceChildren(longList(filtered(), t => {
      const head = t.tx_date !== last && h('div.label', null, `${Fmt.dayMonth(t.tx_date)} ${Fmt.days[Fmt.from(t.tx_date).getDay()]}`);
      last = t.tx_date;
      return [head, txRow(t)];
    }, 'Bu dönemde kayıt yok.'));
  };
  draw();
  const move = m => { State.month = m; reload(); }, cur = monthStart(today());
  return {
    title: 'Gelir ve Gider', sub: 'Tüm para hareketleri. Bir kayda tıklayarak düzenleyebilirsiniz.',
    actions: writeOnly([btn('+ Gelir', () => newTx('gelir'), 'success'), btn('+ Gider', () => newTx('gider'), 'danger'), btn('Diğer işlem', () => newTx('tahsilat'), 'secondary'), btn('E-fatura yükle', invoiceUpload, 'secondary')]),
    body: [
      h('div.stats', null, stat('Gelir', Fmt.money(inc), 'c-income'), stat('Gider', Fmt.money(exp), 'c-expense'), stat('Net', Fmt.signed(r2(inc - exp)), tone(inc - exp)), stat('Hesaplara net giriş', Fmt.signed(net), 'c-primary')),
      h('div.toolbar', null,
        h('button.btn.secondary.small', { type: 'button', 'aria-label': 'Önceki ay', onclick: () => move(addMonths(State.month, -1)) }, '‹'), h('span.month', null, Fmt.monthYear(State.month)),
        h('button.btn.secondary.small', { type: 'button', 'aria-label': 'Sonraki ay', onclick: () => move(addMonths(State.month, 1)) }, '›'), State.month !== cur && btn('Bu ay', () => move(cur), 'ghost small'),
        segmented(['Tümü', ...Object.values(TX_KIND)], State.kind, i => { State.kind = i; draw(); }), searchBox('q', 'Ara: açıklama, cari, belge no', draw),
        btn("Excel'e aktar", () => downloadCsv('hareketler-' + State.month.slice(0, 7),
          ['Tarih', 'Tür', 'Açıklama', 'Kategori', 'Cari', 'Hesap', 'Hedef hesap', 'Durum', 'Tutar', 'KDV %', 'KDV tutarı', 'Belge no'],
          filtered().reverse().map(t => [Fmt.date(t.tx_date), TX_KIND[t.kind], t.description, DB.category(t.category_id)?.name, DB.party(t.party_id)?.name, DB.account(t.account_id)?.name,
            DB.account(t.to_account_id)?.name, onCredit(t) ? 'Vadeli' : 'Peşin', num((cashSign(t.kind) || 1) * t.amount), num(t.vat_rate), num(vatAmount(t)), t.document_no])), 'ghost small')), box],
  };
}
const searchBox = (key, placeholder, draw) => h('input', { type: 'search', placeholder, 'aria-label': placeholder, value: State[key], oninput: e => { State[key] = e.target.value; draw(); } });

function accountRow(a, edit) {
  return listRow({
    off: !a.active, icon: mark(initial(a.name), a.kind === 'kasa' ? 'accent' : a.kind === 'kredi_karti' ? 'expense' : 'info'), title: a.name,
    sub: [ACC_KIND[a.kind], edit && a.bank_name, edit && a.iban, !a.active && 'Pasif'].filter(Boolean).join(' · '),
    amount: Fmt.money(a.balance), amountClass: tone(a.balance), onOpen: () => go('#/hesap/' + a.id), action: edit && DB.canWrite && btn('Düzenle', () => accountForm(a), 'ghost small'),
  });
}
async function pageAccounts() {
  await DB.refresh();
  const of = (...k) => sum(DB.activeAccounts.filter(a => k.includes(a.kind)), a => a.balance), act = DB.activeAccounts;
  return {
    title: 'Kasa ve Banka', sub: 'Hesaplarınızın güncel bakiyeleri. Ekstre için bir hesaba tıklayın.',
    actions: writeOnly([btn('Ekstre yükle', () => bankUpload(), 'secondary'), btn('Transfer', () => txForm({ kind: 'transfer', account_id: act[0]?.id, to_account_id: act[1]?.id }), 'secondary'), btn('+ Yeni hesap', () => accountForm())]),
    body: [h('div.stats', null, stat('Toplam nakit', Fmt.money(DB.totalCash), 'c-primary'), stat('Kasa', Fmt.money(of('kasa')), 'c-accent'), stat('Banka + POS', Fmt.money(of('banka', 'pos')), 'c-info'), stat('Kredi kartları', Fmt.money(of('kredi_karti')), 'c-expense')),
      longList(DB.accounts, a => accountRow(a, true), "Henüz hesap yok. '+ Yeni hesap' ile kasa veya banka hesabı ekleyin.")],
  };
}

async function pageParties() {
  await DB.refresh();
  const act = DB.activeParties, pos = act.filter(p => p.balance > 0), neg = act.filter(p => p.balance < 0), net = sum(act, p => p.balance);
  const box = h('div');
  const draw = () => {
    const q = lower(State.partyQ.trim());
    let list = (State.inactive ? DB.parties : act).filter(p => !q || lower([p.name, p.tax_no, p.phone].join(' ')).includes(q));
    list = [x => x, x => x.filter(p => p.kind === 'musteri'), x => x.filter(p => p.kind === 'tedarikci'), x => x.filter(p => p.balance > 0).sort((a, b) => b.balance - a.balance), x => x.filter(p => p.balance < 0).sort((a, b) => a.balance - b.balance)][State.partyFilter](list);
    box.replaceChildren(longList(list, p => listRow({
      off: !p.active, icon: mark(initial(p.name), p.kind === 'musteri' ? 'info' : p.kind === 'tedarikci' ? 'accent' : 'neutral'), title: p.name,
      sub: [PARTY_KIND[p.kind], p.phone, p.tax_no && 'VKN ' + p.tax_no].filter(Boolean).join(' · '),
      amount: Fmt.money(Math.abs(p.balance)), amountClass: p.balance > 0 ? 'c-info' : p.balance < 0 ? 'c-warning' : 'c-muted', amountSub: p.balance > 0 ? 'alacağımız' : p.balance < 0 ? 'borcumuz' : 'kapalı',
      onOpen: () => go('#/cari/' + p.id), action: DB.canWrite && btn('Düzenle', () => partyForm(p), 'ghost small'),
    }), DB.parties.length ? 'Bu listede cari yok.' : "Henüz cari yok. '+ Yeni cari' ile ekleyin."));
  };
  draw();
  return {
    title: 'Cari Hesaplar', sub: 'Müşteri ve tedarikçilerinizle olan borç / alacak durumu. Ekstre için tıklayın.', actions: writeOnly([btn('+ Yeni cari', () => partyForm())]),
    body: [h('div.stats', null, stat('Toplam alacak', Fmt.money(sum(pos, p => p.balance)), 'c-info', pos.length + ' cari'), stat('Toplam borç', Fmt.money(-sum(neg, p => p.balance)), 'c-warning', neg.length + ' cari'), stat('Net cari pozisyon', Fmt.signed(net), tone(net))),
      h('div.toolbar', null, segmented(['Tümü', 'Müşteriler', 'Tedarikçiler', 'Alacaklarımız', 'Borçlarımız'], State.partyFilter, i => { State.partyFilter = i; draw(); }), searchBox('partyQ', 'Ara: ad, vergi no, telefon', draw),
        h('label.check', null, h('input', { type: 'checkbox', checked: State.inactive, onchange: e => { State.inactive = e.target.checked; draw(); } }), 'Pasifleri göster')), box],
  };
}

/** Bir hesabın ya da carinin ekstresi: tüm hareketler ve yürüyen bakiye. */
async function pageLedger(isAcc, id) {
  // Büyük ekstrelerde önce son 1000 hareket gösterilir, eskiler arkadan tamamlanır
  const my = seq;
  let gotFirst;
  const first = new Promise(ok => { gotFirst = ok; });
  const full = DB.transactions({ ...(isAcc ? { account: id } : { party: id }), onFirst: rows => gotFirst({ rows, partial: true }) });
  const [, start] = await Promise.all([DB.refresh(), Promise.race([full.then(rows => ({ rows })), first])]);
  const o = isAcc ? DB.account(id) : DB.party(id), back = btn('‹ Geri', () => moved ? history.back() : go(isAcc ? '#/hesap' : '#/cari'), 'secondary');
  if (!o) { full.catch(() => {}); return { title: 'Kayıt bulunamadı', actions: [back], body: [empty('Bu kayıt silinmiş olabilir.')] }; }
  const effect = t => isAcc
    ? (t.kind === 'transfer' ? (t.to_account_id === id ? t.amount : -t.amount) : cashSign(t.kind) * t.amount)
    : t.kind === 'tahsilat' ? -t.amount : t.kind === 'odeme' ? t.amount : t.account_id ? 0 : t.kind === 'gelir' ? t.amount : t.kind === 'gider' ? -t.amount : 0;
  const opening = Number(o.opening_balance), stats = h('div.stats'), listBox = h('div'), note = h('p.note', { style: 'margin-top:10px' });
  let b, all;
  const draw = (txs, partial) => {
    // Tamamı eldeyse bakiye açılıştan hesaplanır; değilse sunucunun güncel bakiyesinden geriye doğru gidilir
    b = partial ? o.balance : txs.reduce((v, t) => r2(v + effect(t)), opening);
    const run = new Map(), eff = txs.map(effect), total = k => partial ? '…' : Fmt.money(sum(txs.filter(t => t.kind === k), t => t.amount));
    let bal = b;
    txs.forEach((t, i) => { run.set(t, bal); bal = r2(bal - eff[i]); });
    const flow = sign => partial ? '…' : Fmt.money(Math.abs(sum(eff.filter(v => v * sign > 0), v => v)));
    stats.replaceChildren(...(isAcc
      ? [stat('Güncel bakiye', Fmt.money(b), tone(b)), stat('Toplam giriş', flow(1), 'c-income'), stat('Toplam çıkış', flow(-1), 'c-expense')]
      : [stat(b >= 0 ? 'Alacağımız' : 'Borcumuz', Fmt.money(Math.abs(b)), b > 0 ? 'c-info' : b < 0 ? 'c-warning' : 'c-muted', b > 0 ? 'Cari size borçlu' : b < 0 ? 'Siz cariye borçlusunuz' : 'Hesap kapalı'),
        stat('Toplam satış / gelir', total('gelir'), 'c-income'), stat('Toplam alış / gider', total('gider'), 'c-expense')]));
    listBox.replaceChildren(longList(txs, t => txRow(t, run.get(t)), 'Henüz hareket yok.'));
    note.textContent = partial ? 'Eski hareketler yükleniyor…' : opening ? 'Açılış bakiyesi: ' + Fmt.money(opening) : '';
    csv.disabled = !!partial;
    if (!partial) all = txs;
  };
  const csv = btn("Excel'e aktar", () => {
    let r = opening;
    downloadCsv('ekstre-' + o.name.replace(/[\\/:*?"<>|]/g, ''), ['Tarih', 'Tür', 'Açıklama', 'Tutar', 'Bakiye'],
      [['', 'Açılış bakiyesi', '', '', num(r)], ...[...all].reverse().map(t => { r = r2(r + effect(t)); return [Fmt.date(t.tx_date), TX_KIND[t.kind], t.description, num(effect(t)), num(r)]; })]);
  }, 'ghost');
  const quick = kind => txForm({ kind, party_id: id, account_id: DB.activeAccounts[0]?.id, amount: kind === 'tahsilat' && b > 0 ? b : kind === 'odeme' && b < 0 ? -b : 0 });
  draw(start.rows, start.partial);
  if (start.partial) full.then(rows => { if (my === seq) draw(rows); }).catch(e => { note.textContent = 'Eski hareketler yüklenemedi: ' + e.message; });
  return {
    title: o.name, sub: isAcc ? ACC_KIND[o.kind] + ' ekstresi' : [PARTY_KIND[o.kind] + ' ekstresi', o.phone].filter(Boolean).join(' · '),
    actions: [back, ...(isAcc ? writeOnly([o.kind !== 'kasa' && btn('Ekstre yükle', () => bankUpload(o), 'secondary')]) : writeOnly([btn('Tahsilat al', () => quick('tahsilat'), 'success'), btn('Ödeme yap', () => quick('odeme'), 'danger')])), csv],
    body: [stats, !isAcc && o.note && infoBox(o.note), listBox, note],
  };
}

async function pagePlanned() {
  const [all] = await Promise.all([DB.planned(), DB.refresh()]);
  const t0 = today(), open = all.filter(p => p.status === 'bekliyor'), late = open.filter(isLate), week = open.filter(p => p.due_date >= t0 && p.due_date <= addDays(t0, 7));
  const box = h('div');
  const group = p => { const n = dayDiff(p.due_date, t0); return n < 0 ? 'Gecikmiş' : n === 0 ? 'Bugün' : n <= 7 ? '7 gün içinde' : n <= 30 ? '30 gün içinde' : 'Daha sonra'; };
  const draw = () => {
    let last;
    const list = [open, late, all.filter(p => p.status === 'tamamlandi').reverse(), all][State.planFilter];
    box.replaceChildren(longList(list, p => { const g = State.planFilter === 0 && group(p), head = g && g !== last && h('div.label', null, g); last = g; return [head, planRow(p)]; }, 'Bu listede kayıt yok.'));
  };
  draw();
  return {
    title: 'Ödemeler ve Tahsilatlar', sub: 'Vadesi gelen ödemeleri ve beklenen tahsilatları takip edin.', actions: writeOnly([btn('+ Yeni plan', () => planForm())]),
    body: [h('div.stats', null, stat('Geciken', Fmt.money(sum(late, planEffect)), 'c-expense', late.length + ' kayıt'),
      stat('7 gün içinde ödenecek', Fmt.money(sum(week.filter(p => p.kind === 'odeme'), p => p.amount)), 'c-warning'), stat('7 gün içinde tahsil edilecek', Fmt.money(sum(week.filter(p => p.kind === 'tahsilat'), p => p.amount)), 'c-income'),
      stat('30 günlük net etki', Fmt.signed(sum(open.filter(p => p.due_date <= addDays(t0, 30)), planEffect)), 'c-primary')),
    h('div.toolbar', null, segmented(['Bekleyenler', 'Gecikenler', 'Tamamlananlar', 'Tümü'], State.planFilter, i => { State.planFilter = i; draw(); })), box],
  };
}

// ---------- Kabuk ve gezinme ----------

const NAV = [
  ['ozet', 'Özet', pageHome, 'M4 11l8-7 8 7v9h-5v-6H9v6H4z'],
  ['hareket', 'Hareketler', pageTx, 'M7 4v14m0 0l-3-3m3 3l3-3M17 20V6m0 0l-3 3m3-3l3 3'],
  ['hesap', 'Hesaplar', pageAccounts, 'M3 9l9-5 9 5zM5 9v9M10 9v9M14 9v9M19 9v9M3 20h18'],
  ['cari', 'Cari', pageParties, 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 20c0-4 2.500-6 6-6s6 2 6 6M16 4.500a3.500 3.500 0 010 6.500M18 14.500c2 .8 3 2.700 3 5.500'],
  ['vade', 'Vadeler', pagePlanned, 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5'],
  ['stok', 'Stok', pageStock, 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8'],
  ['fiyat', 'Fiyat takibi', pagePrices, 'M4 17l5-5 4 4 7-8M15 8h5v5'],
  ['rapor', 'Raporlar', pageReports, 'M4 20h16M7 20v-7M12 20V5M17 20v-10'],
  ['ayar', 'Ayarlar', pageSettings, 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5'],
];
const ON_PHONE = ['ozet', 'hareket', 'cari', 'vade']; // telefonda alt çubukta görünenler; diğerleri "Menü" altında
const root = document.getElementById('app');
let main, seq = 0, current = null, moved = false;
const scrolls = new Map();

function showShell() {
  main = h('main.main');
  const out = () => { Api.signOut(); showLogin(); };
  const icon = d => svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'aria-hidden': 'true' }, svg('path', { d }));
  const more = h('button.nav__more', { type: 'button', onclick: () => {
    const m = modal('Menü', true), here = (location.hash || '#/ozet').split('/')[1];
    add(m.body, h('div.menu', null, NAV.filter(n => !ON_PHONE.includes(n[0])).map(([k, label, , d]) => h('a', { href: '#/' + k, class: k === here && 'on', onclick: m.close }, icon(d), label))));
  } }, icon('M4 7h16M4 12h16M4 17h16'), 'Menü');
  const nav = h('nav.nav', { 'aria-label': 'Menü' }, h('div.nav__brand', null, 'FINANS'),
    h('div.nav__items', null, NAV.map(([k, label, , d]) => h('a', { href: '#/' + k, 'data-k': k, class: !ON_PHONE.includes(k) && 'extra' }, icon(d), label)), more),
    h('div.nav__me', null, DB.me.full_name, h('small', null, ROLE[DB.me.role]), h('button', { type: 'button', onclick: out }, 'Çıkış yap')));
  root.replaceChildren(h('div.shell', null, nav, h('div.main', { style: 'padding-bottom:0' , class: 'top-me' }, h('span', null, DB.me.full_name), h('button', { type: 'button', onclick: out }, 'Çıkış yap')), main));
}

async function route(keepScroll) {
  if (!DB.me) return;
  const hash = location.hash || '#/ozet', [, key, id] = hash.split('/');
  const item = NAV.find(n => n[0] === key) ?? NAV[0], my = ++seq;
  if (current && current !== hash) scrolls.set(current, scrollY);
  const y = keepScroll === true ? scrollY : scrolls.get(hash) ?? 0;
  root.querySelectorAll('.nav a').forEach(a => { const on = a.dataset.k === item[0]; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  root.querySelector('.nav__more').classList.toggle('on', !ON_PHONE.includes(item[0]));
  main.classList.add('loading');
  if (!main.childElementCount) main.append(empty('Yükleniyor…'));
  let p;
  try {
    const one = /^[0-9a-f-]{36}$/.test(id ?? '') && { hesap: () => pageLedger(true, id), cari: () => pageLedger(false, id), stok: () => pageProduct(id) }[key];
    p = await (one || item[2])();
  } catch (e) {
    if (!(e instanceof DataError)) console.error(e);
    p = { title: 'Yüklenemedi', body: [infoBox(e.message, 'expense'), btn('Tekrar dene', () => reload(), 'secondary')] };
  }
  if (my !== seq || !DB.me) return; // bu arada başka sayfaya geçildi
  current = hash;
  document.title = p.title + ' · FINANS';
  main.classList.remove('loading');
  main.replaceChildren(h('header.head', null, h('div', null, h('h1', null, p.title), p.sub && h('p', null, p.sub)), p.actions?.length ? h('div.actions', null, p.actions) : null));
  add(main, p.body);
  scrollTo(0, y);
}
const reload = () => route(true);
history.scrollRestoration = 'manual';
addEventListener('hashchange', () => { moved = true; document.querySelectorAll('dialog').forEach(d => d.close()); route(); });

async function enter() {
  await DB.loadMe();
  showShell();
  await route();
  dueReminder().catch(e => console.warn('Vade hatırlatması yüklenemedi:', e.message));
}

/** Günün ilk açılışında bugün vadesi gelen ve geciken kayıtları gösterir. */
async function dueReminder() {
  const KEY = 'finansweb.reminder';
  if (localStorage.getItem(KEY) === today()) return;
  const due = await DB.planned({ openOnly: true, until: today() });
  if (!DB.me) return;
  localStorage.setItem(KEY, today());
  if (!due.length || document.querySelector('dialog[open]')) return;
  const pay = sum(due.filter(p => p.kind === 'odeme'), p => p.amount), get = sum(due.filter(p => p.kind === 'tahsilat'), p => p.amount), late = due.filter(isLate).length;
  const m = modal('Bugünün ödemeleri ve tahsilatları');
  add(m.body, [infoBox(`Bugün vadesi gelen veya geciken ${due.length} kayıt var: ${[pay && 'ödenecek ' + Fmt.money(pay), get && 'tahsil edilecek ' + Fmt.money(get)].filter(Boolean).join(', ')}.` + (late ? ` ${late} tanesi gecikmiş.` : ''), late ? 'warning' : 'info'),
    due.map(p => planRow(p, m.close))]);
  m.action('Kapat', m.close, 'secondary');
  m.action('Tümünü gör', () => { m.close(); go('#/vade'); });
}

function showLogin(message = '') {
  seq++; DB.changes++; DB.me = null; DB.accounts = DB.parties = DB.categories = []; current = null; scrolls.clear();
  document.querySelectorAll('dialog').forEach(d => d.close());
  document.title = 'FINANS';
  const user = h('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', required: true }), pass = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const keep = h('input', { type: 'checkbox', checked: true }), err = h('p.err', { role: 'alert', style: 'margin:0' }, message), ok = h('button.btn', { type: 'submit' }, 'Giriş yap');
  root.replaceChildren(h('div.login', null, h('form', {
    onsubmit: async e => {
      e.preventDefault(); err.textContent = ''; ok.disabled = true;
      try { await Api.signIn(user.value, pass.value, keep.checked); await enter(); }
      catch (x) { if (!(x instanceof DataError)) console.error(x); err.textContent = x.message; }
      ok.disabled = false;
    },
  }, h('h1', null, 'FINANS'), field('Kullanıcı adı', user), field('Şifre', pass), h('label.check', null, keep, 'Beni hatırla'), err, ok)));
  user.focus();
}

Api.onExpired = () => { if (DB.me) showLogin('Oturum süresi doldu, lütfen tekrar giriş yapın.'); };
(async () => {
  Api.session = Api.readStored();
  if (!Api.session) return showLogin();
  root.replaceChildren(h('div.splash', null, 'Yükleniyor…'));
  try { await enter(); } catch (e) { showLogin(e.message); }
})();
