'use strict';
/* FINANS web — biçimlendirme, sunucu bağlantısı ve veri işlemleri (ekranlar app.js içinde). */

// ---------- Etiketler ----------

const ROLE = { admin: 'Yönetici', editor: 'Kayıt girebilir', viewer: 'Sadece görüntüler' };
const ACC_KIND = { kasa: 'Kasa', banka: 'Banka hesabı', kredi_karti: 'Kredi kartı', pos: 'POS / Sanal POS' };
const PARTY_KIND = { musteri: 'Müşteri', tedarikci: 'Tedarikçi', diger: 'Diğer' };
const TX_KIND = { gelir: 'Gelir', gider: 'Gider', tahsilat: 'Tahsilat', odeme: 'Ödeme', transfer: 'Transfer' };
const RECUR = { yok: 'Tekrarlanmaz', haftalik: 'Her hafta', aylik: 'Her ay', yillik: 'Her yıl' };

const cashSign = k => (k === 'gelir' || k === 'tahsilat') ? 1 : (k === 'gider' || k === 'odeme') ? -1 : 0;
const onCredit = t => (t.kind === 'gelir' || t.kind === 'gider') && !t.account_id;
const vatAmount = t => t.vat_amount ?? (t.vat_rate > 0 ? r2(t.amount - t.amount / (1 + t.vat_rate / 100)) : 0);

// ---------- Para ve tarih ----------

const r2 = n => Math.round((n + Number.EPSILON * Math.sign(n)) * 100) / 100;
/** Kuruş üzerinden toplar; ondalık kayması olmaz. */
const sum = (list, f) => list.reduce((s, x) => s + Math.round(f(x) * 100), 0) / 100;

const Fmt = {
  months: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'],
  days: ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'],
  _nf: new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  money(v) { return this._nf.format(v === 0 ? 0 : v) + ' TL'; },
  signed(v) { return (v > 0 ? '+' : '') + this.money(v); },
  short(v) {
    const a = Math.abs(v), f = (n, d) => n.toLocaleString('tr-TR', { maximumFractionDigits: d });
    return a >= 1e6 ? f(v / 1e6, 2) + ' M' : a >= 1e3 ? f(v / 1e3, 0) + ' B' : f(v, 0);
  },
  input(v) { return v ? Number(v).toFixed(2).replace('.', ',') : ''; },
  /** "1.234,56", "1234,56", "1234.56", "1.500" gibi girişleri kabul eder; geçersizse null. */
  parse(s, digits = 2) {
    s = String(s ?? '').replace(/\s|TL|₺/g, '');
    if (!s) return null;
    const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
    if (dot >= 0 && comma >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (comma >= 0) s = s.replace(',', '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return /^-?\d+(\.\d*)?$/.test(s) ? Number(Number(s).toFixed(digits)) : null;
  },
  iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; },
  from(iso) { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); },
  date(iso) { return iso ? iso.slice(0, 10).split('-').reverse().join('.') : ''; },
  dayMonth(iso) { const d = this.from(iso); return `${d.getDate()} ${this.months[d.getMonth()]}`; },
  monthYear(iso) { const d = this.from(iso); return `${this.months[d.getMonth()]} ${d.getFullYear()}`; },
  monthShort(iso) { return this.months[this.from(iso).getMonth()].slice(0, 3); },
  due(iso) {
    const n = dayDiff(iso, today());
    return n === 0 ? 'Bugün' : n === 1 ? 'Yarın' : n > 1 ? `${n} gün sonra` : `${-n} gün gecikti`;
  },
};

const today = () => Fmt.iso(new Date());
const addDays = (iso, n) => { const d = Fmt.from(iso); d.setDate(d.getDate() + n); return Fmt.iso(d); };
/** Ayın son gününü aşmaz: 31 Ocak + 1 ay = 28 Şubat. */
const addMonths = (iso, n) => {
  const d = Fmt.from(iso), day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return Fmt.iso(d);
};
const monthStart = iso => iso.slice(0, 8) + '01';
const monthEnd = iso => addDays(addMonths(monthStart(iso), 1), -1);
const dayDiff = (a, b) => Math.round((Fmt.from(a) - Fmt.from(b)) / 864e5);
const nextDue = (iso, r) => r === 'haftalik' ? addDays(iso, 7) : r === 'aylik' ? addMonths(iso, 1) : r === 'yillik' ? addMonths(iso, 12) : iso;
const lower = s => String(s ?? '').toLocaleLowerCase('tr');

// ---------- Sunucu ----------

class DataError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

const SESSION_KEY = 'finansweb.session';

const Api = {
  url: window.FINANS_CONFIG.url, key: window.FINANS_CONFIG.anonKey,
  session: null, remember: true, _refreshing: null,
  onExpired: null,

  store() { return this.remember ? localStorage : sessionStorage; },
  readStored() {
    for (const s of [localStorage, sessionStorage]) {
      try { const v = JSON.parse(s.getItem(SESSION_KEY)); if (v?.refresh) { this.remember = s === localStorage; return v; } } catch { /* bozuk kayıt yok sayılır */ }
    }
    return null;
  },
  apply(j) {
    if (!j?.access_token) throw new DataError('Oturum açılamadı.');
    this.session = { access: j.access_token, refresh: j.refresh_token, uid: j.user?.id, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
    this.store().setItem(SESSION_KEY, JSON.stringify(this.session));
  },
  forget() { this.session = null; localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); },

  async signIn(username, password, remember) {
    const j = await this.raw('POST', '/auth/v1/token?grant_type=password', { email: toEmail(username), password }, {}, false);
    this.forget();
    this.remember = remember;
    this.apply(j.data);
  },
  /** Aynı anda gelen istekler tek yenilemeyi paylaşır. */
  refresh() {
    return this._refreshing ??= (async () => {
      try {
        // Başka bir sekme oturumu yenilemiş olabilir
        const stored = this.readStored();
        if (stored && stored.access !== this.session?.access && stored.exp - Date.now() > 60e3) { this.session = stored; return; }
        const token = (stored ?? this.session)?.refresh;
        if (!token) throw new DataError('Oturum süresi doldu, lütfen tekrar giriş yapın.', 401);
        this.apply((await this.raw('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: token }, {}, false)).data);
      } catch (e) {
        if (e.status >= 400 && e.status < 500) { this.forget(); this.onExpired?.(); }
        throw e;
      } finally { this._refreshing = null; }
    })();
  },
  signOut() {
    // Yalnızca bu cihazdaki oturum kapanır; diğer uygulamalardaki oturumlar açık kalır
    if (this.session) this.raw('POST', '/auth/v1/logout?scope=local', {}, {}, true).catch(() => {});
    this.forget();
  },

  async send(method, path, body, prefer) {
    const headers = { 'Accept-Profile': 'finans', 'Content-Profile': 'finans' };
    if (prefer) headers.Prefer = prefer;
    try {
      if (!this.session || Date.now() > this.session.exp - 60e3) await this.refresh();
      try { return await this.raw(method, '/rest/v1/' + path, body, headers, true); }
      catch (e) {
        if (e.status !== 401) throw e;
        await this.refresh();
        return await this.raw(method, '/rest/v1/' + path, body, headers, true);
      }
    } finally { if (method !== 'GET') DB.changes++; } // yazma sırasında okunanlar da eskimiş sayılır; hata alınsa bile
  },
  async raw(method, path, body, headers, auth) {
    let res;
    try {
      res = await fetch(this.url + path, {
        method, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000),
        headers: { apikey: this.key, Authorization: 'Bearer ' + (auth && this.session ? this.session.access : this.key), 'Content-Type': 'application/json', ...headers },
      });
    } catch { throw new DataError('Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edin.'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* gövde JSON değil */ }
    if (!res.ok) throw new DataError(errorText(data, res.status), res.status);
    return { data };
  },

  /** Sunucunun 1000 satır sınırına takılmamak için sayfa sayfa okur. Sıralama benzersiz bir alanla bitmelidir. */
  async all(path, onFirst) {
    // Toplam satırı saydırmak sunucuda saniyeler sürüyor; onun yerine sayfalar beşerli istenir, eksik sayfa gelince durulur
    const size = 1000, page = async o => (await this.send('GET', `${path}&limit=${size}&offset=${o}`)).data;
    let rows = await page(0), last = rows.length;
    if (last === size) onFirst?.(rows);
    for (let o = size; last === size; o += 5 * size) {
      const pages = await Promise.all([0, 1, 2, 3, 4].map(i => page(o + i * size)));
      rows = rows.concat(...pages);
      last = pages[4].length;
    }
    return rows;
  },
  async insert(table, row) { return (await this.send('POST', table, row, 'return=representation')).data[0]; },
  async update(table, id, row) {
    const list = (await this.send('PATCH', `${table}?id=eq.${id}`, row, 'return=representation')).data;
    if (!list?.length) throw new DataError('Kayıt güncellenemedi (kayıt bulunamadı veya yetkiniz yok).');
    return list[0];
  },
  async remove(table, id) {
    const list = (await this.send('DELETE', `${table}?id=eq.${id}`, undefined, 'return=representation')).data;
    if (!list?.length) throw new DataError('Kayıt silinemedi (kayıt bulunamadı veya yetkiniz yok).');
  },
};

function toUsername(u) {
  u = String(u ?? '').trim();
  const map = { ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u', ' ': '.' };
  return [...u].map(c => map[c] ?? c.toLowerCase()).join('').replace(/[^\p{L}\p{N}._-]/gu, '');
}
const toEmail = u => String(u ?? '').includes('@') ? u.trim().toLowerCase() : toUsername(u) + '@matters.app';

function errorText(j, status) {
  const msg = j?.message ?? j?.msg ?? j?.error_description ?? j?.error ?? '', m = String(msg).toLowerCase(), code = String(j?.error_code ?? j?.code ?? '');
  if (m.includes('invalid login credentials') || code === 'invalid_credentials') return 'Kullanıcı adı veya şifre hatalı.';
  if (m.includes('already registered') || code === 'user_already_exists') return 'Bu kullanıcı adı zaten kullanılıyor.';
  if (m.includes('refresh token')) return 'Oturum süresi doldu, lütfen tekrar giriş yapın.';
  if (status === 429) return 'Çok fazla deneme yapıldı. Biraz bekleyip tekrar deneyin.';
  if (code === '23505') return 'Bu kayıt zaten mevcut.';
  if (code === '23503') return 'Bu kayıt başka kayıtlarda kullanıldığı için silinemez. Bunun yerine pasif yapabilirsiniz.';
  if (code === '23514') return 'Girilen bilgiler eksik veya tutarsız.';
  if (code === '42501' || status === 403) return 'Bu işlem için yetkiniz yok.';
  return msg ? String(msg) : `Sunucu hatası (${status}).`;
}

// ---------- Veri ----------

const pickKeys = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k] === undefined || o[k] === '' ? null : o[k]]));

/** Oturum ve sık kullanılan listeler (bakiyelerle birlikte). */
const DB = {
  me: null, accounts: [], categories: [], parties: [],
  get canWrite() { return this.me?.role === 'admin' || this.me?.role === 'editor'; },
  account(id) { return this.accounts.find(a => a.id === id); },
  category(id) { return this.categories.find(c => c.id === id); },
  party(id) { return this.parties.find(p => p.id === id); },
  get activeAccounts() { return this.accounts.filter(a => a.active); },
  get activeParties() { return this.parties.filter(p => p.active); },
  get totalCash() { return sum(this.activeAccounts, a => a.balance); },

  async loadMe() {
    const me = (await Api.send('GET', `members?select=*&user_id=eq.${Api.session.uid}`)).data[0];
    if (!me?.active) { Api.signOut(); throw new DataError('Bu hesabın FINANS uygulamasına erişim izni yok. Yöneticinize başvurun.'); }
    this.me = me;
  },
  changes: 0, _seen: -1, _at: 0, _loading: null,
  /** Listeleri ve bakiyeleri okur. Son okumadan beri bu cihazda kayıt değişmediyse 1 dakika boyunca eldekini kullanır. */
  refresh() {
    if (this._seen === this.changes && Date.now() - this._at < 60e3) return this._loading;
    const seen = this._seen = this.changes;
    this._at = Date.now();
    return this._loading = this._load().catch(e => { if (this._seen === seen) this._seen = -1; throw e; });
  },
  async _load() {
    const my = this._run = (this._run ?? 0) + 1;
    const [acc, accB, cat, par, parB] = await Promise.all([
      Api.all('accounts?select=*&order=active.desc,name.asc,id.asc'),
      Api.all('account_balances?select=account_id,balance&order=account_id.asc'),
      Api.all('categories?select=*&order=kind.asc,name.asc,id.asc'),
      Api.all('parties?select=*&order=name.asc,id.asc'),
      Api.all('party_balances?select=party_id,balance&order=party_id.asc'),
    ]);
    if (my !== this._run) return this._loading; // daha yeni bir okuma başladı, onun sonucu geçerli
    const ab = new Map(accB.map(b => [b.account_id, b.balance])), pb = new Map(parB.map(b => [b.party_id, b.balance]));
    for (const a of acc) a.balance = Number(ab.get(a.id) ?? a.opening_balance);
    for (const p of par) p.balance = Number(pb.get(p.id) ?? p.opening_balance);
    par.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    this.accounts = acc; this.categories = cat; this.parties = par;
  },

  transactions({ from, to, account, party, onFirst } = {}) {
    let q = 'transactions?select=*';
    if (from) q += '&tx_date=gte.' + from;
    if (to) q += '&tx_date=lte.' + to;
    if (account) q += `&or=(account_id.eq.${account},to_account_id.eq.${account})`;
    if (party) q += '&party_id=eq.' + party;
    return Api.all(q + '&order=tx_date.desc,created_at.desc,id.asc', onFirst);
  },
  _cache: new Map(),
  /** Sonucu, bu cihazda kayıt değişmedikçe ms süresince hatırlar. */
  cached(key, ms, load) {
    const hit = this._cache.get(key);
    if (hit && hit.changes === this.changes && Date.now() - hit.at < ms) return hit.result;
    const entry = { changes: this.changes, at: Date.now() };
    this._cache.set(key, entry);
    return entry.result = load().catch(e => { if (this._cache.get(key) === entry) this._cache.delete(key); throw e; });
  },
  /** Bir ayın ("2026-12") toplamları: gelir, gider, KDV, nakit ve kategoriler. Raporlar bunları birleştirir. */
  monthTotals(month) {
    return this.cached('ay-' + month, month === today().slice(0, 7) ? 60e3 : 600e3, async () => {
      const first = month + '-01', rows = await Api.all(`transactions?select=kind,amount,vat_rate,vat_amount,account_id,category_id&kind=neq.transfer&tx_date=gte.${first}&tx_date=lte.${monthEnd(first)}&order=id.asc`);
      const res = { cats: {} }, cash = rows.filter(t => t.account_id);
      for (const [kind, n, vat] of [['gelir', 'nGelir', 'vatOut'], ['gider', 'nGider', 'vatIn']]) {
        const list = rows.filter(t => t.kind === kind), by = new Map();
        for (const t of list) by.set(t.category_id, (by.get(t.category_id) ?? 0) + Math.round(t.amount * 100));
        res[kind] = sum(list, t => t.amount); res[n] = list.length; res[vat] = sum(list, vatAmount); res.cats[kind] = [...by].map(([id, v]) => [id, v / 100]);
      }
      res.cashIn = sum(cash.filter(t => cashSign(t.kind) > 0), t => t.amount); res.cashOut = sum(cash.filter(t => cashSign(t.kind) < 0), t => t.amount);
      return res;
    });
  },
  /** Birden çok ayı, sunucuyu yormadan üçer üçer okur. */
  async months(list) {
    const res = [], queue = list.map((m, i) => [m, i]);
    await Promise.all([1, 2, 3].map(async () => { for (let x; (x = queue.shift());) res[x[1]] = await this.monthTotals(x[0]); }));
    return res;
  },
  products() { return this.cached('urun', 60e3, () => Api.all('products?select=*&order=name.asc,id.asc')); },
  /** Tüm ürünlerin stok ve fiyat durumu. */
  stock() {
    return this.cached('stok', 60e3, async () => {
      const [products, moves] = await Promise.all([this.products(), Api.all('stock_moves?select=*&order=move_date.asc,created_at.asc,id.asc')]), by = new Map(products.map(p => [p.id, []]));
      for (const m of moves) by.get(m.product_id)?.push(m);
      return products.map(p => Stock.compute(p, by.get(p.id)));
    });
  },
  async createMember(m, password) {
    const username = toUsername(m.username);
    if ((await Api.send('GET', `members?select=user_id&username=eq.${encodeURIComponent(username)}`)).data.length) throw new DataError('Bu kullanıcı adı zaten kullanılıyor.');
    if (!m.user_id) { // giriş hesabı açılıp üyelik kaydı yarım kaldıysa tekrar denemede yeniden açılmaz
      const j = (await Api.raw('POST', '/auth/v1/signup', { email: username + '@matters.app', password }, {}, false)).data;
      m.user_id = j?.user?.id ?? j?.id;
      if (!m.user_id) throw new DataError('Kullanıcı hesabı oluşturulamadı.');
    }
    await Api.send('POST', 'members', { user_id: m.user_id, username, full_name: m.full_name, role: m.role, active: true }, 'return=minimal');
  },
  async updateMember(m) {
    const list = (await Api.send('PATCH', `members?user_id=eq.${m.user_id}`, pickKeys(m, ['full_name', 'role', 'active']), 'return=representation')).data;
    if (!list?.length) throw new DataError('Kullanıcı güncellenemedi (yetkiniz olmayabilir).');
  },
  planned({ openOnly, until } = {}) {
    return Api.all('planned?select=*' + (openOnly ? '&status=eq.bekliyor' : '') + (until ? '&due_date=lte.' + until : '') + '&order=due_date.asc,id.asc');
  },

  // Yalnızca formda düzenlenen alanlar gönderilir; e-fatura ve banka bağlantılarına dokunulmaz.
  _tx: ['tx_date', 'kind', 'amount', 'vat_rate', 'vat_amount', 'account_id', 'to_account_id', 'party_id', 'category_id', 'document_no', 'description'],
  _plan: ['kind', 'due_date', 'amount', 'party_id', 'category_id', 'account_id', 'description', 'recurrence'],
  _acc: ['name', 'kind', 'bank_name', 'iban', 'opening_balance', 'active'],
  _party: ['name', 'kind', 'tax_no', 'tax_office', 'phone', 'email', 'note', 'opening_balance', 'payment_term_days', 'active'],

  save(table, keys, row, newId) {
    const body = pickKeys(row, keys);
    // Yeni kaydın kimliği formda üretilir: bağlantı koparsa tekrar denemek ikinci kayıt açmaz
    return row.id ? Api.update(table, row.id, body) : Api.insert(table, { id: newId, ...body });
  },
  /** E-fatura ve banka bağlantısı yalnızca içe aktarılan yeni kayıtta yazılır. */
  saveTx(t, newId) { return this.save('transactions', t.id ? this._tx : [...this._tx, 'einvoice_uuid', 'bank_hash'], t, newId); },
  savePlan(p, newId) { return this.save('planned', this._plan, p, newId); },
  saveAccount(a, newId) { return this.save('accounts', this._acc, a, newId); },
  saveParty(p, newId) { return this.save('parties', this._party, p, newId); },

  async deleteTx(id) {
    // Bu harekete bağlı vade varsa yeniden "bekliyor" durumuna döner
    await Api.send('PATCH', `planned?done_tx_id=eq.${id}`, { status: 'bekliyor', done_tx_id: null }, 'return=minimal');
    await Api.remove('transactions', id);
  },
  /** Vadeyi hareketle kapatır; tekrarlıysa bir sonraki vadeyi oluşturur. */
  async completePlan(p, t, newId) {
    // Başka bir cihazda kapatılmış olabilir: ikinci kez ödeme kaydı açılmasın
    const now = (await Api.send('GET', `planned?select=status&id=eq.${p.id}`)).data[0];
    if (now?.status !== 'bekliyor') throw new DataError('Bu vade zaten kapatılmış. Sayfayı yenileyin.');
    const tx = await this.saveTx(t, newId);
    try { await Api.update('planned', p.id, { status: 'tamamlandi', done_tx_id: tx.id }); }
    catch (e) { await Api.remove('transactions', tx.id).catch(() => {}); throw e; }
    if (p.recurrence === 'yok') return;
    try { await Api.insert('planned', { ...pickKeys(p, this._plan), due_date: nextDue(p.due_date, p.recurrence) }); }
    catch { return 'Ödeme kaydedildi ama sonraki vade oluşturulamadı. Lütfen elle ekleyin.'; }
  },
};
