'use strict';
/* FINANS web — stok ve fiyat takibi: hesaplama kuralları ve ekranlar. */

const UNITS = ['kg', 'g', 'lt', 'ml', 'adet', 'paket', 'koli', 'kutu'];
const r1 = n => Math.round(n * 10) / 10;
const r3 = n => Math.round((n + Number.EPSILON * Math.sign(n)) * 1000) / 1000;
const last = list => list[list.length - 1];

const Stock = {
  _nf: new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 }),
  qty(q, unit) { return `${this._nf.format(r3(q) || 0)}${unit ? ' ' + unit : ''}`; },
  pct(p) { return `${p > 0 ? '+' : p < 0 ? '-' : ''}%${Math.abs(p).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`; },
  /** Fatura kalem adlarını karşılaştırmak için: küçük harf, tek boşluk. */
  key: name => lower(name).split(/\s+/).filter(Boolean).join(' '),
  /** 3 katından fazla oynama büyük olasılıkla birim / ambalaj farkıdır, fiyat değişimi sayılmaz. */
  odd: (price, prev) => price > prev * 3 || price * 3 < prev,
  change: (price, prev) => r1((price - prev) / prev * 100),

  /** Bir ürünün sayım ve alışlardan hesaplanan durumu. moves eskiden yeniye sıralı olmalı. */
  compute(product, moves) {
    const total = list => r3(list.reduce((s, m) => s + Number(m.quantity), 0));
    const counts = moves.filter(m => m.kind === 'sayim'), buys = moves.filter(m => m.kind === 'alis'), lastCount = last(counts);
    // Sayım günü yapılan alışlar sayıma dahil kabul edilir
    const bought = total(buys.filter(m => !lastCount || m.move_date > lastCount.move_date));
    // Fiyat yalnızca aynı tedarikçinin aynı fatura kalemiyle karşılaştırılır (ambalaj farkı karışmasın diye)
    const prevByKey = new Map(), prices = buys.filter(m => m.unit_price != null).map(m => {
      const price = Number(m.unit_price), key = `${m.party_id ?? ''}|${m.transaction_id ? this.key(m.note) : 'elle'}`, prev = prevByKey.get(key);
      prevByKey.set(key, price);
      const odd = prev > 0 && this.odd(price, prev), pct = prev > 0 && !odd ? this.change(price, prev) : null;
      return { move: m, date: m.move_date, price, key, prev, odd, pct, changed: pct != null && Math.abs(pct) >= 1 };
    });
    const periods = counts.slice(1).map((b, i) => {
      const a = counts[i], start = Number(a.quantity), end = Number(b.quantity), purchased = total(buys.filter(m => m.move_date > a.move_date && m.move_date <= b.move_date));
      const used = r3(start + purchased - end), days = Math.max(1, dayDiff(b.move_date, a.move_date));
      return { from: a.move_date, to: b.move_date, start, purchased, end, used, days };
    });
    const recent = periods.slice(-3), estimated = r3(Number(lastCount?.quantity ?? 0) + bought), min = Number(product.min_stock);
    return {
      product, moves, prices, periods, lastCount, bought, estimated,
      isLow: !!lastCount && min > 0 && estimated <= min,
      perDay: recent.length ? recent.reduce((s, p) => s + p.used, 0) / recent.reduce((s, p) => s + p.days, 0) : null,
      lastPrice: last(prices)?.price ?? null, pct: last(prices)?.pct ?? null,
    };
  },
  /** Verilen tarihteki fiyat (o güne kadarki son alış; yoksa dönemdeki ilk alış) ile son fiyat. from yoksa son iki alış. */
  since(s, from) {
    const p = last(s.prices);
    if (!p) return { pct: null };
    let base = p.prev;
    if (from) {
      const same = s.prices.filter(x => x.key === p.key), before = last(same.filter(x => x.date <= from));
      base = before === p ? null : before?.price ?? (same.length > 1 ? same[0].price : null); // before === p: dönemde alış yok
    }
    const ok = base > 0 && !this.odd(p.price, base);
    return { from: base, to: p.price, pct: ok ? this.change(p.price, base) : null };
  },
};

/** Aramada büyük/küçük harf ve Türkçe karakter farkını yok sayar (Fındık = findik). */
const norm = s => lower(s).replace(/[ışğüöç]/g, c => ({ ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c' })[c]);
const matches = (text, q) => { const t = norm(text); return norm(q).split(/\s+/).every(w => t.includes(w)); };
const pctBadge = pct => badge(Stock.pct(pct), pct > 0 ? 'expense' : 'income');
const backBtn = to => btn('‹ Geri', () => moved ? history.back() : go(to), 'secondary');

function stockRow(s) {
  const p = s.product, u = p.unit;
  return listRow({
    off: !p.active, keepBadges: true, icon: mark(initial(p.name), s.isLow ? 'expense' : 'accent'), title: p.name,
    sub: [s.lastCount ? `Sayım ${Fmt.date(s.lastCount.move_date)}: ${Stock.qty(s.lastCount.quantity, u)}` : null, s.lastCount && s.bought > 0 && `sonra +${Stock.qty(s.bought, u)} alış`,
      s.perDay > 0 && `günde ~${Stock.qty(r2(s.perDay), u)}`, s.lastPrice != null && `son fiyat ${Fmt.money(s.lastPrice)}/${u}`].filter(Boolean).join(' · '),
    badges: [s.isLow && badge('Kritik', 'expense'), s.pct != null && Math.abs(s.pct) >= 1 && pctBadge(s.pct)].filter(Boolean),
    // Sayım yoksa bu miktar stok değil, bugüne kadar alınanların toplamıdır
    amount: s.lastCount || s.bought > 0 ? Stock.qty(s.estimated, u) : '–', amountClass: s.isLow ? 'c-expense' : s.lastCount ? '' : 'c-muted', amountSub: s.lastCount ? 'tahmini stok' : 'toplam alış',
    onOpen: () => go('#/stok/' + p.id),
  });
}

async function pageStock() {
  const [all] = await Promise.all([DB.stock(), DB.refresh()]);
  const act = all.filter(s => s.product.active), counted = act.filter(s => s.lastCount), low = act.filter(s => s.isLow);
  const lastDate = counted.map(s => s.lastCount.move_date).sort().pop(), up = act.filter(s => s.pct >= 1).length, down = act.filter(s => s.pct <= -1).length;
  const byName = (a, b) => a.product.name.localeCompare(b.product.name, 'tr'), box = h('div');
  const draw = () => {
    const list = (State.stockInactive ? all : act).filter(s => matches(s.product.name, State.stockQ));
    box.replaceChildren(longList([
      l => l.sort((a, b) => b.isLow - a.isLow || byName(a, b)), l => l.filter(s => s.isLow).sort(byName), l => l.filter(s => s.pct >= 1).sort((a, b) => b.pct - a.pct),
      l => l.filter(s => s.pct <= -1).sort((a, b) => a.pct - b.pct), l => l.filter(s => !s.lastCount).sort(byName)][State.stockFilter](list), stockRow, 'Bu listede ürün yok.'));
  };
  draw();
  return {
    title: 'Stok', sub: 'Faturadan gelen alışlar ve sayımlarınızla stok, tüketim ve fiyat takibi.',
    actions: [btn('Fiyat takibi', () => go('#/fiyat'), 'secondary'), ...writeOnly([btn('+ Ürün', () => productForm(), 'secondary'), btn('Sayım gir', () => countForm(all))])],
    body: [
      !act.length ? infoBox("Henüz ürün yok. '+ Ürün' ile ürünleri tanımlayın, sonra 'Sayım gir' ile mevcut stoğu girin.")
        : !counted.length && infoBox("Henüz hiç sayım girilmemiş. Bu yüzden listede stok yerine bugüne kadar alınan toplam miktar görünür. Gerçek stoğu görmek için 'Sayım gir' ile elinizdeki miktarları yazın."),
      h('div.stats', null, stat('İzlenen ürün', act.length, 'c-primary'), stat('Kritik seviyede', low.length, low.length ? 'c-expense' : 'c-muted'),
        stat('Son sayım', lastDate ? Fmt.date(lastDate) : 'Yok', 'c-accent', lastDate && `${dayDiff(today(), lastDate)} gün önce`), stat('Son alışta fiyatı artan', up, up ? 'c-expense' : 'c-muted', `düşen: ${down}`)),
      h('div.toolbar', null, segmented(['Tümü', 'Kritik', 'Fiyatı artanlar', 'Fiyatı düşenler', 'Sayılmamış'], State.stockFilter, i => { State.stockFilter = i; draw(); }), searchBox('stockQ', 'Ara: ürün adı', draw),
        h('label.check', null, h('input', { type: 'checkbox', checked: State.stockInactive, onchange: e => { State.stockInactive = e.target.checked; draw(); } }), 'Pasifleri göster')), box],
  };
}

/** Tek alışın fiyat satırı: eski → yeni fiyat ve değişim. */
function priceRow(p, unit, product) {
  return listRow({
    keepBadges: true, title: product?.name ?? Fmt.date(p.date),
    sub: [product && Fmt.date(p.date), DB.party(p.move.party_id)?.name, `${Stock.qty(p.move.quantity, unit)} alındı`].filter(Boolean).join(' · '),
    badges: p.changed ? [pctBadge(p.pct)] : p.odd ? [badge('Birim farkı olabilir', 'neutral')] : [],
    amount: `${Fmt.money(p.price)}/${unit}`, amountSub: p.prev != null && `önceki ${Fmt.money(p.prev)}`, onOpen: product && (() => go('#/stok/' + product.id)),
  });
}

async function pageProduct(id) {
  const [all] = await Promise.all([DB.stock(), DB.refresh()]), s = all.find(x => x.product.id === id);
  if (!s) return { title: 'Ürün bulunamadı', actions: [backBtn('#/stok')], body: [empty('Bu ürün silinmiş olabilir.')] };
  const p = s.product, u = p.unit, month = s.moves.filter(m => m.kind === 'alis' && m.move_date >= monthStart(today())), y = Stock.since(s, today().slice(0, 4) + '-01-01');
  const sumBy = f => month.reduce((t, m) => t + f(m), 0), vals = s.prices.map(x => x.price), points = s.prices.slice(-30);
  return {
    title: p.name, sub: `Birim: ${u}` + (p.min_stock > 0 ? ` · kritik seviye ${Stock.qty(p.min_stock, u)}` : '') + (p.active ? '' : ' · Pasif'),
    actions: [backBtn('#/stok'), ...writeOnly([btn('Düzenle', () => productForm(p), 'secondary'), btn('Elle giriş', () => purchaseForm(p), 'secondary'), btn('Sayım gir', () => countForm([s], true))])],
    body: [
      h('div.stats', null,
        stat(s.lastCount ? 'Tahmini stok' : 'Toplam alış', Stock.qty(s.estimated, u), s.isLow ? 'c-expense' : 'c-primary', s.lastCount ? `Son sayım ${Fmt.date(s.lastCount.move_date)}` : 'Henüz sayım yok'),
        stat('Günlük ortalama kullanım', s.perDay == null ? '–' : Stock.qty(r2(s.perDay), u), 'c-accent', s.perDay > 0 ? `Stok ~${Math.floor(s.estimated / s.perDay)} gün yeter` : 'En az iki sayım gerekir'),
        stat('Son alış fiyatı', s.lastPrice == null ? '–' : `${Fmt.money(s.lastPrice)}/${u}`, 'c-info', s.pct != null && `Önceki alışa göre ${Stock.pct(s.pct)}`),
        stat('Bu ay alınan', Stock.qty(sumBy(m => Number(m.quantity)), u), 'c-income', `${Fmt.money(r2(sumBy(m => m.quantity * (m.unit_price ?? 0))))} (KDV hariç)`)),
      h('div.stack', null,
        card('Fiyat geçmişi', null, h('div.card__pad', null, h('p.note', null, `Faturadaki KDV hariç birim fiyat (${u} başına). Değişim, aynı tedarikçinin aynı kaleminin bir önceki alışına göredir.`),
          vals.length ? [h('div.mini', null, h('div', null, h('span', null, 'En düşük'), h('b', null, Fmt.money(Math.min(...vals)))), h('div', null, h('span', null, 'En yüksek'), h('b', null, Fmt.money(Math.max(...vals)))),
            h('div', null, h('span', null, 'Yılbaşından beri'), h('b', { class: y.pct > 0 ? 'c-expense' : y.pct < 0 ? 'c-income' : 'c-muted' }, y.pct == null ? '–' : Stock.pct(y.pct)))),
          points.length > 1 && priceChart(points.map(x => ({ label: x.date.slice(8) + '.' + x.date.slice(5, 7), v: x.price, tip: `${Fmt.date(x.date)}: ${Fmt.money(x.price)}` })))] : null),
        vals.length ? [...s.prices].reverse().slice(0, 60).map(x => priceRow(x, u)) : empty('Fiyatlı alış yok.')),
        card('Kullanım (sayımlar arası)', null, h('div.card__pad', null, h('p.note', null, 'Önceki sayım + aradaki alışlar − yeni sayım. Fire ve kayıplar da kullanıma dahildir.')),
          s.periods.length ? [...s.periods].reverse().map(x => listRow({
            title: `${Fmt.date(x.from)} – ${Fmt.date(x.to)} (${x.days} gün)`, sub: `Başlangıç ${Stock.qty(x.start, u)} + alış ${Stock.qty(x.purchased, u)} − kalan ${Stock.qty(x.end, u)}`,
            amount: Stock.qty(x.used, u), amountClass: x.used < 0 ? 'c-warning' : '', amountSub: x.used < 0 ? 'eksi: alış kaydı eksik olabilir' : `günde ${Stock.qty(r2(x.used / x.days), u)}`,
          })) : empty('Kullanımı hesaplamak için en az iki sayım gerekir.')),
        h('div', null, h('h2.section', null, 'Hareketler'), longList([...s.moves].reverse(), m => {
          const count = m.kind === 'sayim';
          return listRow({
            title: count ? 'Sayım' : m.transaction_id ? 'Alış (e-fatura)' : 'Alış (elle)',
            sub: [Fmt.date(m.move_date), DB.party(m.party_id)?.name, m.unit_price != null && `${Fmt.money(Number(m.unit_price))}/${u}`, m.note].filter(Boolean).join(' · '),
            amount: (count ? '= ' : '+ ') + Stock.qty(m.quantity, u), amountClass: count ? '' : 'c-income',
            action: DB.canWrite && !m.transaction_id && btn('Sil', () => confirmBox('Hareketi sil', 'Bu stok hareketi silinecek. Emin misiniz?', 'Sil', async () => { await Api.remove('stock_moves', m.id); toast('Hareket silindi'); reload(); }), 'ghost small'),
          });
        }, 'Henüz hareket yok.'),
        s.moves.some(m => m.transaction_id) && h('p.note', { style: 'margin-top:8px' }, 'E-faturadan gelen alışlar, ilgili fatura kaydı silinince kendiliğinden kaldırılır.')))],
  };
}

async function pagePrices() {
  const [all] = await Promise.all([DB.stock(), DB.refresh()]), list = all.filter(s => s.product.active && s.prices.length), box = h('div');
  const draw = () => {
    const t0 = today(), from = [null, addMonths(t0, -1), addMonths(t0, -3), t0.slice(0, 4) + '-01-01'][State.pricePeriod], dir = State.priceDir;
    const rows = list.map(s => ({ s, c: Stock.since(s, from) })).filter(x => x.c.pct != null), ups = rows.filter(x => x.c.pct >= 1), downs = rows.filter(x => x.c.pct <= -1);
    const avg = l => Stock.pct(r1(l.reduce((t, x) => t + x.c.pct, 0) / l.length)), hit = s => matches(s.product.name, State.priceQ);
    const items = (dir === 1 ? ups : dir === 2 ? downs : [...ups, ...downs]).filter(x => hit(x.s)).sort((a, b) => Math.abs(b.c.pct) - Math.abs(a.c.pct));
    const events = list.filter(hit).flatMap(s => s.prices.filter(p => p.changed && (!from || p.date > from) && (!dir || (dir === 1) === p.pct > 0)).map(p => ({ s, p }))).sort((a, b) => a.p.date < b.p.date ? 1 : a.p.date > b.p.date ? -1 : 0).slice(0, 100);
    box.replaceChildren(
      h('div.stats', null, stat('Fiyatı artan', ups.length, ups.length ? 'c-expense' : 'c-muted', ups.length > 0 && 'ortalama ' + avg(ups)), stat('Fiyatı düşen', downs.length, downs.length ? 'c-income' : 'c-muted', downs.length > 0 && 'ortalama ' + avg(downs)),
        stat('Karşılaştırılan ürün', rows.length, 'c-primary', `fiyatlı ürün: ${list.length}`)),
      h('h2.section', null, 'Ürünler'), h('p.note', { style: 'margin:-4px 0 10px' }, from ? `${Fmt.date(from)} tarihindeki fiyat (o güne kadarki son alış) son alış fiyatıyla karşılaştırılır.` : 'Son alış fiyatı, bir önceki alışla karşılaştırılır.'),
      longList(items, ({ s, c }) => listRow({
        keepBadges: true, icon: mark(initial(s.product.name), c.pct > 0 ? 'expense' : 'income'), title: s.product.name, sub: [`son alış ${Fmt.date(last(s.prices).date)}`, DB.party(last(s.prices).move.party_id)?.name].filter(Boolean).join(' · '),
        badges: [pctBadge(c.pct)], amount: `${Fmt.money(c.to)}/${s.product.unit}`, amountSub: `önce ${Fmt.money(c.from)}`, onOpen: () => go('#/stok/' + s.product.id),
      }), 'Bu dönemde fiyatı değişen ürün yok.'),
      h('h2.section', { style: 'margin-top:22px' }, 'Son fiyat değişiklikleri'), h('p.note', { style: 'margin:-4px 0 10px' }, "Bir önceki alışa göre fiyatı %1 veya daha fazla değişen son alışlar, yeniden eskiye."),
      longList(events, ({ s, p }) => priceRow(p, s.product.unit, s.product), 'Değişiklik yok.'));
  };
  draw();
  return {
    title: 'Fiyat takibi', sub: 'E-faturalardaki KDV hariç birim fiyatlara göre ürün fiyatlarının artış ve düşüşleri.',
    body: [h('div.toolbar', null, segmented(['Son alışa göre', 'Son 1 ay', 'Son 3 ay', 'Yılbaşından'], State.pricePeriod, i => { State.pricePeriod = i; draw(); }),
      segmented(['Hepsi', 'Artanlar', 'Düşenler'], State.priceDir, i => { State.priceDir = i; draw(); }), searchBox('priceQ', 'Ara: ürün adı', draw)), box],
  };
}

// ---------- Pencereler ----------

function productForm(source = { unit: 'adet', active: true }) {
  const p = { ...source }, isNew = !p.id, newId = crypto.randomUUID(), f = { min: p.min_stock > 0 ? Stock.qty(p.min_stock) : '' };
  formModal(isNew ? 'Yeni ürün' : 'Ürünü düzenle', [h('div.grid', null,
    field('Ürün adı', input(p, 'name', { placeholder: 'örn. Un (Tip 550)' }), { full: true }),
    field('Birim', select([...new Set([...UNITS, p.unit])].map(u => [u, u]), p.unit, v => { p.unit = v; }), { hint: !isNew && 'Birimi değiştirirseniz eski sayım ve alış miktarları çevrilmez.' }),
    field('Kritik seviye', input(f, 'min', { inputmode: 'decimal', placeholder: 'örn. 20' }), { hint: 'Tahmini stok bu miktara inince uyarı verilir.' })),
  !isNew && checkBox(p, 'active', 'Aktif (sayım listesinde görünsün)')], () => {
    const min = String(f.min).trim() ? Fmt.parse(f.min, 3) : 0;
    p.name = p.name?.trim(); p.min_stock = min;
    return !p.name ? 'Ürün adı girin.' : min == null || min < 0 ? 'Kritik seviye geçersiz.' : null;
  }, () => DB.save('products', ['name', 'unit', 'min_stock', 'active'], p, newId), 'Ürün kaydedildi');
}

/** Sayım: her ürün için o gün sayılan miktar. Boş bırakılan ürünler atlanır. */
function countForm(statuses, single) {
  const f = { date: today(), q: '' }, rows = (single ? statuses : statuses.filter(s => s.product.active)).map(s => {
    const u = s.product.unit, x = { s, id: crypto.randomUUID(), value: '' };
    x.el = h('label.row', null, h('span.row__main', null, h('span.row__title', null, s.product.name),
      h('span.row__sub', null, s.lastCount ? `Tahmini: ${Stock.qty(s.estimated, u)} · son sayım ${Fmt.date(s.lastCount.move_date)}` : `İlk sayım · toplam alış: ${Stock.qty(s.bought, u)}`)),
    h('span.count', null, input(x, 'value', { inputmode: 'decimal' }), u));
    return x;
  }).sort((a, b) => a.s.product.name.localeCompare(b.s.product.name, 'tr'));
  let moves;
  const m = formModal(single ? 'Sayım: ' + rows[0].s.product.name : 'Stok sayımı', [
    field('Sayım tarihi', input(f, 'date', { type: 'date', max: today() }), { hint: 'Sayım gün sonunda yapılmış kabul edilir: o günün alışları sayıma dahildir.' }),
    !single && infoBox('Sadece saydığınız ürünleri doldurun; boş bırakılanlar değişmez. Küsurat için virgül kullanın (2,5).'),
    !single && h('input', { type: 'search', placeholder: 'Ara: ürün adı', 'aria-label': 'Ürün ara', oninput: e => rows.forEach(x => { x.el.hidden = !matches(x.s.product.name, e.target.value); }) }),
    rows.length ? h('div', null, rows.map(x => x.el)) : empty('Sayılacak ürün yok. Önce ürün ekleyin.')], () => {
    moves = [];
    if (!f.date) return 'Sayım tarihini girin.';
    if (f.date > today()) return 'Sayım tarihi ileri bir tarih olamaz.';
    for (const x of rows) {
      if (!String(x.value).trim()) continue;
      const q = Fmt.parse(x.value, 3);
      if (q == null || q < 0) return `'${x.s.product.name}' miktarı geçersiz.`;
      moves.push({ id: x.id, product_id: x.s.product.id, move_date: f.date, kind: 'sayim', quantity: q });
    }
    return moves.length ? null : 'En az bir ürünün miktarını girin.';
  }, () => Api.send('POST', 'stock_moves', moves, 'return=minimal'), 'Sayım kaydedildi');
  // Uzun sayım yanlışlıkla Esc ile kaybolmasın
  m.el.addEventListener('cancel', e => { if (rows.some(x => String(x.value).trim())) { e.preventDefault(); toast('Girdiğiniz sayımlar var. Kapatmak için Vazgeç’e basın.', true); } });
}

/** Faturasız alış (market, pazar …) için elle stok girişi. */
function purchaseForm(product) {
  const id = crypto.randomUUID(), u = product.unit, x = { date: today(), qty: '', price: '', party_id: null, note: '' };
  let row;
  formModal('Elle stok girişi: ' + product.name, [infoBox("E-faturası olmayan alışlar için. Bu kayıt yalnızca stoğa girer; ödemeyi 'Hareketler' sayfasından ayrıca işleyin."), h('div.grid', null,
    field('Tarih', input(x, 'date', { type: 'date', max: today() })), field(`Miktar (${u})`, input(x, 'qty', { inputmode: 'decimal' })),
    field(`Birim fiyat (TL / ${u}, KDV hariç)`, input(x, 'price', { inputmode: 'decimal', placeholder: 'isteğe bağlı' })), field('Tedarikçi', pickParty(null, v => { x.party_id = v; }, 'Belirtilmedi')),
    field('Not', input(x, 'note'), { full: true }))], () => {
    const q = Fmt.parse(x.qty, 3), price = x.price.trim() ? Fmt.parse(x.price, 4) : null;
    row = { id, product_id: product.id, move_date: x.date, kind: 'alis', quantity: q, unit_price: price, party_id: x.party_id, note: x.note.trim() || null };
    return !x.date ? 'Tarih girin.' : x.date > today() ? 'Tarih ileri bir tarih olamaz.' : !(q > 0) ? 'Miktar girin.' : x.price.trim() && (price == null || price < 0) ? 'Birim fiyat geçersiz.' : null;
  }, () => Api.send('POST', 'stock_moves', row, 'return=minimal'), 'Stok girişi kaydedildi');
}
