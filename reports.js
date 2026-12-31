'use strict';
/* FINANS web — raporlar ve ayarlar (kategoriler, kullanıcılar). */

const PALETTE = { '#1F7A5C': 'Yeşil', '#2F6FB0': 'Mavi', '#B8925A': 'Kum', '#7B5EA7': 'Mor', '#C0392B': 'Kırmızı', '#D9822B': 'Turuncu', '#3E8E9E': 'Turkuaz', '#5B6B63': 'Gri' };
const PERIODS = ['Bu ay', 'Geçen ay', 'Son 3 ay', 'Bu yıl', 'Geçen yıl'];

/** Dönemin ayları ("2026-12"). Tüm dönemler tam aylardan oluşur. */
function periodMonths(i) {
  const m0 = monthStart(today()), run = (first, n) => Array.from({ length: n }, (_, k) => addMonths(first, k).slice(0, 7)), year = m0.slice(0, 4);
  return [() => run(m0, 1), () => run(addMonths(m0, -1), 1), () => run(addMonths(m0, -2), 3), () => run(year + '-01-01', 12), () => run(year - 1 + '-01-01', 12)][i]();
}
/** Aylık toplamları birleştirir; kategoriler büyükten küçüğe sıralanır. */
function mergeMonths(parts) {
  const all = {};
  for (const k of ['gelir', 'gider', 'nGelir', 'nGider', 'vatOut', 'vatIn', 'cashIn', 'cashOut']) all[k] = sum(parts, p => p[k]);
  for (const kind of ['gelir', 'gider']) {
    const by = new Map();
    for (const [id, v] of parts.flatMap(p => p.cats[kind])) by.set(id, r2((by.get(id) ?? 0) + v));
    all[kind + 'Cats'] = [...by].map(([id, v]) => ({ name: DB.category(id)?.name ?? 'Kategorisiz', color: DB.category(id)?.color, v })).sort((a, b) => b.v - a.v);
  }
  return all;
}
function breakdown(cats, total, fallback) {
  if (!(total > 0)) return empty('Bu dönemde kayıt yok.');
  const top = cats.slice(0, 10), rest = cats.slice(10);
  if (rest.length) top.push({ name: `Kalan ${rest.length} kategori`, v: sum(rest, c => c.v) });
  // Renk seçilmemiş (varsayılan gri) kategoriler gelir/gider rengini alır
  return h('div.card__pad', null, top.map(c => h('div.bd', null, h('div', null, h('span', null, c.name), h('small', null, '%' + (c.v / total * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })), h('b', null, Fmt.money(c.v))),
    h('i', { style: `width:${Math.max(.5, c.v / Math.max(...top.map(x => x.v)) * 100)}%;background:${/^#[0-9a-f]{6}$/i.test(c.color ?? '') && c.color.toUpperCase() !== '#5B6B63' ? c.color : fallback}` }))));
}
const infoRow = (label, value, bold) => h('div.kv', { class: bold && 'bold' }, h('span', null, label), h('b', null, value));

async function pageReports() {
  await DB.refresh();
  const mine = seq, box = h('div'), trend = h('div.card__pad', null, h('p.note', null, 'Son 12 ay hesaplanıyor…')), sub = h('span');
  let turn = 0, cur = null;
  const csv = btn("Excel'e aktar", () => {
    const { a, months } = cur, rows = ['gelir', 'gider'].flatMap(k => [...a[k + 'Cats'].map(c => [TX_KIND[k], c.name, num(c.v)]), [TX_KIND[k], 'TOPLAM', num(a[k])]]);
    downloadCsv(`rapor-${months[0]}-${last(months)}`, ['Tür', 'Kategori', 'Tutar'], [...rows, ['Net', '', num(r2(a.gelir - a.gider))]]);
  }, 'secondary');
  const draw = async () => {
    const my = ++turn, months = periodMonths(State.period);
    sub.textContent = `${Fmt.date(months[0] + '-01')} – ${Fmt.date(monthEnd(last(months) + '-01'))}`;
    csv.disabled = true;
    box.replaceChildren(h('section.card', null, empty('Hesaplanıyor…')));
    let a;
    try { a = mergeMonths(await DB.months(months)); }
    catch (e) { if (my === turn) box.replaceChildren(infoBox('Rapor yüklenemedi: ' + e.message, 'expense'), btn('Tekrar dene', draw, 'secondary')); return; }
    if (my !== turn || mine !== seq) return;
    cur = { a, months }; csv.disabled = false;
    const net = r2(a.gelir - a.gider), cash = r2(a.cashIn - a.cashOut), vat = r2(a.vatOut - a.vatIn);
    const top = DB.activeParties.filter(p => p.balance).sort((x, y) => Math.abs(y.balance) - Math.abs(x.balance)).slice(0, 8);
    box.replaceChildren(
      h('div.stats', null, stat('Toplam gelir', Fmt.money(a.gelir), 'c-income', a.nGelir + ' kayıt'), stat('Toplam gider', Fmt.money(a.gider), 'c-expense', a.nGider + ' kayıt'),
        stat('Net kâr / zarar', Fmt.signed(net), tone(net), a.gelir > 0 && 'Kâr marjı ' + (net < 0 ? '-' : '') + '%' + Math.abs(Math.round(net / a.gelir * 100))), stat('Nakit giriş / çıkış', `${Fmt.short(a.cashIn)} / ${Fmt.short(a.cashOut)}`, 'c-primary', 'Net ' + Fmt.signed(cash))),
      h('div.columns.even', null,
        h('div', null, card('Gelir dağılımı', null, breakdown(a.gelirCats, a.gelir, 'var(--income)')),
          card('KDV özeti', null, h('div.card__pad', null, h('p.note', null, 'Girilen KDV oranlarına göre tahmini hesaplama; resmi beyan için muhasebecinizle kontrol edin.'),
            infoRow('Hesaplanan KDV (satışlar)', Fmt.money(a.vatOut)), infoRow('İndirilecek KDV (alışlar)', Fmt.money(a.vatIn)), infoRow(vat >= 0 ? 'Ödenecek KDV' : 'Devreden KDV', Fmt.money(Math.abs(vat)), true),
            !a.vatOut && a.gelir > 0 && infoBox('Gelir kayıtlarında KDV oranı girilmemiş, bu yüzden satış KDV’si 0 görünüyor. Bu özet şu haliyle gerçek KDV durumunuzu göstermez.', 'warning'))),
          card('En yüksek cari bakiyeler', null, top.length ? top.map(p => listRow({ title: p.name, sub: p.balance > 0 ? 'Alacağımız' : 'Borcumuz', amount: Fmt.money(Math.abs(p.balance)), amountClass: p.balance > 0 ? 'c-info' : 'c-warning', onOpen: () => go('#/cari/' + p.id) })) : empty('Açık cari bakiye yok.'))),
        h('div', null, card('Gider dağılımı', null, breakdown(a.giderCats, a.gider, 'var(--expense)')))));
  };
  // Önce seçilen dönem, sonra 12 aylık grafik: ikisi aynı ay toplamlarını paylaşır
  draw().then(async () => {
    if (mine !== seq) return;
    const months = Array.from({ length: 12 }, (_, i) => addMonths(monthStart(today()), i - 11)), parts = await DB.months(months.map(m => m.slice(0, 7)));
    const data = parts.map((p, i) => ({ label: Fmt.monthShort(months[i]), a: p.gelir, b: p.gider, net: r2(p.gelir - p.gider) }));
    trend.replaceChildren(...barChart(data), h('h3.sub', null, 'Aylık net kâr / zarar'), ...barChart(data, [['net', v => v < 0 ? 'var(--expense)' : 'var(--income)', 'Net']], 'Aylara göre net kâr veya zarar'));
  }).catch(e => trend.replaceChildren(h('p.note', null, 'Grafik yüklenemedi: ' + e.message)));
  return {
    title: 'Raporlar', sub, actions: [csv],
    body: [h('div.toolbar', null, segmented(PERIODS, State.period, i => { State.period = i; draw(); })), box, h('div', { style: 'margin-top:18px' }, card('Son 12 ay gelir / gider', null, trend))],
  };
}

// ---------- Ayarlar ----------

async function pageSettings() {
  const admin = DB.me.role === 'admin', [members] = await Promise.all([admin ? Api.all('members?select=*&order=full_name.asc,user_id.asc') : [], DB.refresh()]);
  const cats = kind => card(kind === 'gelir' ? 'Gelir kategorileri' : 'Gider kategorileri', DB.canWrite && btn('+ Ekle', () => categoryForm({ kind, color: '#5B6B63', active: true }), 'ghost small'),
    DB.categories.filter(c => c.kind === kind).sort((a, b) => b.active - a.active || a.name.localeCompare(b.name, 'tr')).map(c => listRow({
      off: !c.active, icon: h('i.dot', { style: 'background:' + (/^#[0-9a-f]{6}$/i.test(c.color ?? '') ? c.color : 'var(--neutral)') }), title: c.name + (c.active ? '' : ' (pasif)'), onOpen: DB.canWrite && (() => categoryForm(c)),
    })));
  return {
    title: 'Ayarlar', sub: 'Gelir / gider kategorileri' + (admin ? ' ve kullanıcılar' : ''),
    body: [admin && h('div', { style: 'margin-bottom:18px' }, card('Kullanıcılar', btn('+ Kullanıcı ekle', () => memberForm(), 'ghost small'), h('div.card__pad', null, h('p.note', null, 'Muhasebeci veya ortağınız için giriş hesabı açın.')), members.map(m => listRow({
      off: !m.active, icon: mark(initial(m.full_name), m.role === 'admin' ? 'info' : 'accent'), title: m.full_name, sub: [m.username, ROLE[m.role], !m.active && 'Pasif'].filter(Boolean).join(' · '), onOpen: () => memberForm(m),
    })))), h('div.columns.even', null, h('div', null, cats('gider')), h('div', null, cats('gelir')))],
  };
}

function categoryForm(source) {
  const c = { ...source }, isNew = !c.id, newId = crypto.randomUUID();
  const colors = h('div.swatches', { role: 'group', 'aria-label': 'Renk' }, Object.entries(PALETTE).map(([hex, name]) => h('button', {
    type: 'button', style: 'background:' + hex, title: name, 'aria-label': name, 'aria-pressed': String(hex === c.color), onclick: e => { c.color = hex; for (const b of colors.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); },
  })));
  formModal(isNew ? `Yeni ${TX_KIND[c.kind].toLocaleLowerCase('tr')} kategorisi` : 'Kategoriyi düzenle', [field('Ad', input(c, 'name', { placeholder: 'Kategori adı' })), h('div.field', { style: 'margin-top:14px' }, h('span', null, 'Renk'), colors),
    !isNew && checkBox(c, 'active', 'Aktif (kayıt girerken listelensin)')], () => { c.name = c.name?.trim(); return c.name ? null : 'Kategori adı girin.'; },
  () => DB.save('categories', isNew ? ['name', 'kind', 'color', 'active'] : ['name', 'color', 'active'], c, newId), 'Kategori kaydedildi');
}

function memberForm(source) {
  const isNew = !source, m = { role: 'editor', active: true, ...source }, f = { password: '' }, self = m.user_id === DB.me.user_id;
  formModal(isNew ? 'Yeni kullanıcı' : 'Kullanıcıyı düzenle', [h('div.grid', null,
    field('Ad Soyad', input(m, 'full_name')), field('Kullanıcı adı', input(m, 'username', { placeholder: 'örn. muhasebe', autocapitalize: 'none', disabled: !isNew })),
    field('Yetki', select(labels(ROLE), m.role, v => { m.role = v; })),
    field(isNew ? 'Şifre' : 'Yeni şifre (isteğe bağlı)', input(f, 'password', { type: 'password', autocomplete: 'new-password', placeholder: 'En az 6 karakter' }))),
  !isNew && !self && checkBox(m, 'active', 'Aktif (giriş yapabilir)'),
  isNew && infoBox("Kullanıcı bu kullanıcı adı ve şifreyle FINANS'a giriş yapar. MATTERS personel uygulamasına erişimi olmaz.")], () => {
    m.full_name = m.full_name?.trim();
    return !m.full_name ? 'Ad Soyad girin.' : isNew && !toUsername(m.username) ? 'Kullanıcı adı girin.' : (isNew || f.password) && f.password.length < 6 ? 'Şifre en az 6 karakter olmalı.'
      : self && m.role !== 'admin' ? 'Kendi yönetici yetkinizi kaldıramazsınız.' : null;
  }, async () => {
    if (isNew) return DB.createMember(m, f.password);
    await DB.updateMember(m);
    if (f.password) await Api.send('POST', 'rpc/admin_set_password', { p_user_id: m.user_id, p_password: f.password });
    if (self) DB.me.full_name = m.full_name;
  }, 'Kullanıcı kaydedildi');
}
