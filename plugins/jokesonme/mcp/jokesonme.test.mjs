// 最後更新：2026-12-14 16:45（台北時間）
// 誰幫忙的：看笑小柏 worker（Claude Opus 5.5）
// 修改摘要：自訂分類：list_notes 的 category 不寫死選項、可篩自訂分類；create_note 帶 category（看笑營運、自訂分類）、和 show 同時帶時轉達平台的 400、平台回的分類不符時講清楚。
//
// 看我笑話外掛本機連線程式的測試（spec「Plugin tools」「Note API」）。不連網：平台用假的 fetch。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { API_VERSION, MSG, TOOLS, makeCaller, readLink, serve, writeLink } from './jokesonme.mjs';

const TOKEN = `jk_cl_${'a'.repeat(64)}`;
const CODE = `jk_link_${'b'.repeat(24)}`;
const tmpFile = () => join(mkdtempSync(join(tmpdir(), 'jk-')), 'sub', 'claude.json');

/** 假平台：依路徑回固定資料，並記下收到的請求 */
function fakePlatform(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    calls.push({ path, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const r = routes[`${init.method ?? 'GET'} ${path}`] ?? { status: 404, body: { error: '找不到' } };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, calls };
}

const tool = (name) => TOOLS.find((t) => t.name === name);
const ctxWith = (file, fetchImpl, urlOverride = null) => {
  const cfg = { tokenFile: file, urlOverride };
  return { cfg, call: makeCaller(cfg, fetchImpl) };
};

test('九個工具都在，會寫入平台的三個描述要求先確認', () => {
  assert.deepEqual(TOOLS.map((t) => t.name), ['whoami', 'link_account', 'list_tickets', 'get_ticket', 'create_ticket', 'act_on_ticket', 'list_notes', 'get_note', 'create_note']);
  for (const n of ['create_ticket', 'act_on_ticket', 'create_note']) assert.match(tool(n).description, /呼叫前一定要先把要送出的內容完整列給使用者看/);
  for (const n of ['list_tickets', 'list_notes', 'get_note']) assert.doesNotMatch(tool(n).description, /呼叫前一定要/);
});

test('API 版本 2，要跟平台 platform/lib/claude/tokens.ts 一樣', () => {
  assert.equal(API_VERSION, 2);
});

test('spec 情境：沒連結就請 Claude 開票或看筆記 → 回連結說明，而且沒有打平台', async () => {
  const p = fakePlatform({});
  const ctx = ctxWith(tmpFile(), p.fetchImpl);
  for (const n of ['whoami', 'list_tickets', 'get_ticket', 'create_ticket', 'act_on_ticket', 'list_notes', 'get_note', 'create_note']) {
    const r = await tool(n).run(ctx, { number: 1, title: 't', category: '新功能', description: '', action: 'claim', id: 'x', text: '筆記' });
    assert.deepEqual(r, { ok: false, error: MSG.notLinked }, n);
  }
  assert.equal(p.calls.length, 0);
});

test('link_account：從整句話抓出連結碼、存設定檔且權限 0600', async () => {
  const file = tmpFile();
  const p = fakePlatform({ 'POST /api/claude/link': { status: 200, body: { token: TOKEN, name: '傑哥' } } });
  const ctx = ctxWith(file, p.fetchImpl, 'http://localhost:3107');
  const r = await tool('link_account').run(ctx, { code: `連結看我笑話，代碼 ${CODE}` });
  assert.equal(r.ok, true);
  assert.match(r.text, /已連結為 傑哥/);
  assert.equal(p.calls[0].body.code, CODE);
  assert.equal(p.calls[0].headers.authorization, undefined, '換金鑰時不帶舊金鑰');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readLink(file).token, TOKEN);
  assert.equal(readLink(file).baseUrl, 'http://localhost:3107');
});

test('link_account：碼格式不對不打平台；平台拒絕時原樣轉達中文原因', async () => {
  const p = fakePlatform({ 'POST /api/claude/link': { status: 400, body: { error: '連結碼已經用過，請到平台重新產生' } } });
  const ctx = ctxWith(tmpFile(), p.fetchImpl);
  assert.deepEqual(await tool('link_account').run(ctx, { code: '代碼 abc' }), { ok: false, error: MSG.badCode });
  assert.equal(p.calls.length, 0);
  assert.deepEqual(await tool('link_account').run(ctx, { code: CODE }), { ok: false, error: '連結碼已經用過，請到平台重新產生' });
  assert.equal(existsSync(ctx.cfg.tokenFile), false, '失敗時不寫設定檔');
});

test('已連結：帶金鑰呼叫，平台 401（被撤銷）轉成連結說明', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '傑哥' });
  const p = fakePlatform({ 'GET /api/claude/tickets': { status: 401, body: { error: 'revoked' } } });
  const r = await tool('list_tickets').run(ctxWith(file, p.fetchImpl), {});
  assert.deepEqual(r, { ok: false, error: MSG.notLinked });
  assert.equal(p.calls[0].headers.authorization, `Bearer ${TOKEN}`);
});

test('壞掉的設定檔、格式不對的金鑰都當沒連結', () => {
  const file = tmpFile();
  writeLink(file, { token: 'jk_cl_short' });
  assert.equal(readLink(file), null);
  writeFileSync(file, '{壞掉');
  assert.equal(readLink(file), null);
});

test('列票、開票、動作：把平台結果寫成中文，分類用中文名稱送出', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '傑哥' });
  const p = fakePlatform({
    'GET /api/claude/tickets?mine=1': { status: 200, body: { tickets: [{ number: 3, title: '首頁倒數', categoryLabel: '新功能', statusLabel: '處理中', reporter: '傑哥', owner: '柏文' }] } },
    'POST /api/claude/tickets': { status: 201, body: { number: 7, url: 'http://x/tickets?t=7' } },
    'POST /api/claude/tickets/3/actions': { status: 400, body: { error: '認領人不能驗收自己做的票，請回報人或管理員驗收' } },
  });
  const ctx = ctxWith(file, p.fetchImpl);
  assert.equal((await tool('list_tickets').run(ctx, { mine: true })).text, 'J-3《首頁倒數》（新功能／處理中）回報：傑哥，認領：柏文');
  const c = await tool('create_ticket').run(ctx, { title: '行事曆週末顏色', category: '修 Bug', description: '現在怎樣：…' });
  assert.equal(c.text, '已開票 J-7：http://x/tickets?t=7');
  assert.deepEqual(p.calls[1].body, { title: '行事曆週末顏色', category: '修 Bug', description: '現在怎樣：…' });
  assert.deepEqual(await tool('act_on_ticket').run(ctx, { number: 3, action: 'accept' }), { ok: false, error: '認領人不能驗收自己做的票，請回報人或管理員驗收' });
});

const NOTE = {
  id: 'n1', author: '柏文', createdAt: '2026-12-01T10:30:00Z', category: '演出筆記',
  show: { id: 's-nov', name: '第 2 季 11 月號', performanceDate: '2026-11-20', series: '看我笑話' }, viaLine: false, excerpt: '開場改快問快答',
};

test('spec 情境：依場次列筆記 → 帶 show 參數，輸出分類、場次、作者、時間、摘要與可篩選的選項', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const p = fakePlatform({
    'GET /api/claude/notes?show=%E7%AC%AC+2+%E5%AD%A3+11+%E6%9C%88%E8%99%9F': {
      status: 200,
      body: {
        notes: [NOTE, { ...NOTE, id: 'n2', show: null, category: '未分類筆記', viaLine: true, excerpt: '讓觀眾投票' }],
        categories: [{ category: '演出筆記', count: 1 }, { category: '看笑營運', count: 0 }, { category: '未分類筆記', count: 1 }],
        shows: [{ id: 's-nov', name: '第 2 季 11 月號', performanceDate: '2026-11-20', series: '看我笑話', count: 1 }],
      },
    },
  });
  const r = await tool('list_notes').run(ctxWith(file, p.fetchImpl), { show: '第 2 季 11 月號' });
  assert.equal(p.calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(
    r.text,
    [
      'n1｜演出筆記｜第 2 季 11 月號｜柏文 2026-12-01 10:30：開場改快問快答',
      'n2｜未分類筆記｜—｜柏文 2026-12-01 10:30（LINE）：讓觀眾投票',
      '',
      '可篩選的分類：演出筆記（1）、未分類筆記（1）',
      '有筆記的場次：第 2 季 11 月號 2026-11-20（1）',
    ].join('\n'),
  );
});

test('列筆記：分類（新三分類或舊的演出類別）與已封存的參數；沒有結果時說沒有', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const p = fakePlatform({ 'GET /api/claude/notes?category=%E5%B0%88%E5%A0%B4&archived=1': { status: 200, body: { notes: [], categories: [], shows: [] } } });
  const r = await tool('list_notes').run(ctxWith(file, p.fetchImpl), { category: '專場', archived: true });
  assert.equal(r.text, '沒有符合的筆記。');
  const p2 = fakePlatform({ 'GET /api/claude/notes?category=%E6%9C%AA%E5%88%86%E9%A1%9E%E7%AD%86%E8%A8%98': { status: 200, body: { notes: [], categories: [], shows: [] } } });
  assert.equal((await tool('list_notes').run(ctxWith(file, p2.fetchImpl), { category: '未分類筆記' })).text, '沒有符合的筆記。');
  const cat = tool('list_notes').inputSchema.properties.category;
  assert.equal(cat.enum, undefined, 'category 不能寫死成固定選項（成員可以新增自訂分類）');
  assert.deepEqual(cat.examples.slice(0, 3), ['演出筆記', '看笑營運', '未分類筆記']);
  assert.match(tool('list_notes').description, /自訂分類/);
});

test('列筆記：自訂分類照樣帶在 category；平台不認得的分類轉達平台列出的可用分類', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const p = fakePlatform({
    'GET /api/claude/notes?category=%E5%8B%9F%E8%B3%87': {
      status: 200,
      body: {
        notes: [{ ...NOTE, id: 'n5', show: null, category: '募資', excerpt: '找贊助' }],
        categories: [{ category: '演出筆記', count: 0 }, { category: '看笑營運', count: 0 }, { category: '募資', count: 1 }, { category: '未分類筆記', count: 0 }],
        shows: [],
      },
    },
    'GET /api/claude/notes?category=%E4%BA%82%E5%AF%AB': { status: 400, body: { error: '分類只能是：演出筆記、看笑營運、募資、未分類筆記' } },
  });
  const ctx = ctxWith(file, p.fetchImpl);
  const r = await tool('list_notes').run(ctx, { category: '募資' });
  assert.match(r.text, /n5｜募資｜—｜/);
  assert.match(r.text, /募資（1）/);
  assert.deepEqual(await tool('list_notes').run(ctx, { category: '亂寫' }), { ok: false, error: '分類只能是：演出筆記、看笑營運、募資、未分類筆記' });
});

test('看一則筆記：全文、分類、場次與網址；找不到時轉達平台的中文原因', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const p = fakePlatform({
    'GET /api/claude/notes/n1': { status: 200, body: { note: { ...NOTE, text: '# 開場\n- 快問快答', archived: false, url: 'http://x/ideas?show=s-nov' } } },
    'GET /api/claude/notes/nope': { status: 404, body: { error: '找不到這則筆記' } },
  });
  const ctx = ctxWith(file, p.fetchImpl);
  const r = await tool('get_note').run(ctx, { id: 'n1' });
  assert.match(r.text, /分類：演出筆記　場次：第 2 季 11 月號（2026-11-20）/);
  assert.match(r.text, /網頁：http:\/\/x\/ideas\?show=s-nov/);
  assert.match(r.text, /# 開場\n- 快問快答$/);
  assert.deepEqual(await tool('get_note').run(ctx, { id: 'nope' }), { ok: false, error: '找不到這則筆記' });
});

test('看一則筆記：id 為空或只有空白時直接回找不到，不誤打列表端點', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const p = fakePlatform({
    'GET /api/claude/notes/': { status: 200, body: { notes: [], categories: [], shows: [] } },
  });
  const ctx = ctxWith(file, p.fetchImpl);
  assert.deepEqual(await tool('get_note').run(ctx, { id: '' }), { ok: false, error: '找不到這則筆記' });
  assert.deepEqual(await tool('get_note').run(ctx, { id: '   ' }), { ok: false, error: '找不到這則筆記' });
  assert.equal(p.calls.length, 0);
});

test('新增筆記：送出內容與場次，回分類與網址；不帶場次就不送 show；平台拒絕時轉達原因', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const p = fakePlatform({
    'POST /api/claude/notes': { status: 201, body: { id: 'n9', url: 'http://x/ideas?show=s-nov', category: '演出筆記', show: { id: 's-nov', name: '第 2 季 11 月號', performanceDate: '2026-11-20', series: '看我笑話' } } },
  });
  const ctx = ctxWith(file, p.fetchImpl);
  const r = await tool('create_note').run(ctx, { text: '開場改快問快答', show: '第 2 季 11 月號' });
  assert.equal(r.text, '已新增筆記（演出筆記／第 2 季 11 月號）：http://x/ideas?show=s-nov');
  assert.deepEqual(p.calls[0].body, { text: '開場改快問快答', show: '第 2 季 11 月號' });
  await tool('create_note').run(ctx, { text: '讓觀眾投票' });
  assert.deepEqual(p.calls[1].body, { text: '讓觀眾投票' });

  const bad = fakePlatform({ 'POST /api/claude/notes': { status: 400, body: { error: '找不到這場演出：亂寫' } } });
  assert.deepEqual(await tool('create_note').run(ctxWith(file, bad.fetchImpl), { text: 'x', show: '亂寫' }), { ok: false, error: '找不到這場演出：亂寫' });
});

test('已撤銷或沒有筆記權限：401 轉連結說明、403 轉達平台原因', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const revoked = fakePlatform({ 'GET /api/claude/notes': { status: 401, body: { error: 'revoked' } } });
  assert.deepEqual(await tool('list_notes').run(ctxWith(file, revoked.fetchImpl), {}), { ok: false, error: MSG.notLinked });
  const denied = fakePlatform({ 'POST /api/claude/notes': { status: 403, body: { error: '你沒有筆記頁的權限' } } });
  assert.deepEqual(await tool('create_note').run(ctxWith(file, denied.fetchImpl), { text: 'x' }), { ok: false, error: '你沒有筆記頁的權限' });
});

test('平台還沒部署筆記端點（404 而且沒有中文原因）→ 回「平台還沒更新」', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const ctx = ctxWith(file, async () => new Response('<html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } }));
  assert.deepEqual(await tool('list_notes').run(ctx, {}), { ok: false, error: MSG.platformOld });
});

test('連不到平台：回固定的離線說明', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '傑哥' });
  const ctx = ctxWith(file, async () => { throw new TypeError('fetch failed'); });
  assert.deepEqual(await tool('whoami').run(ctx, {}), { ok: false, error: MSG.offline });
});

test('JSON-RPC：initialize、tools/list、tools/call、通知不回、未知方法回錯', async () => {
  const input = new PassThrough();
  const out = [];
  serve({ tokenFile: tmpFile(), urlOverride: null }, { input, write: (s) => out.push(JSON.parse(s)) }, { fetchImpl: async () => { throw new Error('不該連網'); } });
  const send = (m) => input.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  send({ id: 3, method: 'tools/call', params: { name: 'list_tickets', arguments: {} } });
  send({ id: 4, method: 'nope' });
  send({ id: 5, method: 'tools/call', params: { name: 'list_notes', arguments: {} } });
  await new Promise((r) => setTimeout(r, 50));
  const byId = Object.fromEntries(out.map((m) => [m.id, m]));
  assert.equal(out.length, 5, '通知不回應');
  assert.equal(byId[1].result.serverInfo.name, 'jokesonme');
  assert.equal(byId[2].result.tools.length, 9);
  assert.equal(byId[1].result.serverInfo.version, '1.2.0');
  assert.deepEqual(byId[3].result, { content: [{ type: 'text', text: MSG.notLinked }], isError: true });
  assert.equal(byId[4].error.code, -32601);
  assert.deepEqual(byId[5].result, { content: [{ type: 'text', text: MSG.notLinked }], isError: true });
});

test('新增筆記：帶 category（看笑營運或自訂分類）就送出 category、不送 show；回傳分類與網址', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const p = fakePlatform({
    'POST /api/claude/notes': { status: 201, body: { id: 'n10', url: 'http://x/ideas?cat=%E7%9C%8B%E7%AC%91%E7%87%9F%E9%81%8B', category: '看笑營運', show: null } },
  });
  const ctx = ctxWith(file, p.fetchImpl);
  const r = await tool('create_note').run(ctx, { text: '下週對帳', category: '看笑營運' });
  assert.equal(r.text, '已新增筆記（看笑營運）：http://x/ideas?cat=%E7%9C%8B%E7%AC%91%E7%87%9F%E9%81%8B');
  assert.deepEqual(p.calls[0].body, { text: '下週對帳', category: '看笑營運' });
  const schema = tool('create_note').inputSchema.properties.category;
  assert.equal(schema.type, 'string');
  assert.equal(schema.enum, undefined, '自訂分類不能被 enum 擋掉');
  assert.match(tool('create_note').description, /category/);
  assert.match(tool('create_note').description, /擇一/);

  const custom = fakePlatform({ 'POST /api/claude/notes': { status: 201, body: { id: 'n11', url: 'http://x/ideas?cat=%E5%8B%9F%E8%B3%87', category: '募資', show: null } } });
  assert.equal((await tool('create_note').run(ctxWith(file, custom.fetchImpl), { text: '找贊助', category: '募資' })).text, '已新增筆記（募資）：http://x/ideas?cat=%E5%8B%9F%E8%B3%87');
});

test('新增筆記：show 和 category 同時帶、或分類不存在時轉達平台的 400；平台回的分類不符時講清楚', async () => {
  const file = tmpFile();
  writeLink(file, { baseUrl: 'http://x', token: TOKEN, name: '柏文' });
  const both = fakePlatform({ 'POST /api/claude/notes': { status: 400, body: { error: 'show 和 category 只能擇一：演出筆記用 show 指定場次；看笑營運或自訂分類用 category，不要同時帶 show' } } });
  const r = await tool('create_note').run(ctxWith(file, both.fetchImpl), { text: 'x', show: '第 2 季 11 月號', category: '看笑營運' });
  assert.equal(r.ok, false);
  assert.match(r.error, /只能擇一/);
  assert.deepEqual(both.calls[0].body, { text: 'x', show: '第 2 季 11 月號', category: '看笑營運' });

  const unknown = fakePlatform({ 'POST /api/claude/notes': { status: 400, body: { error: '找不到分類「廠商」。分類只能是：演出筆記、看笑營運、未分類筆記' } } });
  assert.deepEqual(await tool('create_note').run(ctxWith(file, unknown.fetchImpl), { text: 'x', category: '廠商' }), { ok: false, error: '找不到分類「廠商」。分類只能是：演出筆記、看笑營運、未分類筆記' });

  const old = fakePlatform({ 'POST /api/claude/notes': { status: 201, body: { id: 'n12', url: 'http://x/ideas?cat=x', category: '未分類筆記', show: null } } });
  const o = await tool('create_note').run(ctxWith(file, old.fetchImpl), { text: 'x', category: '看笑營運' });
  assert.match(o.text, /分類是「未分類筆記」不是「看笑營運」/);
});
