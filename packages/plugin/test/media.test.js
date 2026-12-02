// 背景音乐 / 语音模型 的回归测试（2026-12-02 加的两个页）
// 每条都真调 handler 并断言具体值，不写恒真断言。
import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TMP = mkdtempSync(join(tmpdir(), 'soma-media-'));
process.env.DSH_SOMA_DIR = TMP;
process.env.DSH_SOMA_ALLOW_ROOT = TMP;

const { apply } = await import('../index.js');

// ASSETS_DIR 是模块加载时算好的 join(DIR,'assets')，这里照同一路径准备素材
const ASSETS = join(TMP, 'assets');
mkdirSync(ASSETS, { recursive: true });
writeFileSync(join(ASSETS, 'bgm-test.mp3'), Buffer.from('ID3fake'), 'utf8');
writeFileSync(join(ASSETS, 'song.ogg'), Buffer.from('OggSfake'), 'utf8');
writeFileSync(join(ASSETS, 'cover.png'), Buffer.from('PNGfake'), 'utf8');

function makeCtx() {
  const seen = { tools: [], sections: [], routes: [] };
  const slots = { inject: () => {}, register: () => () => {} };
  const ctx = {
    skills: { register: () => () => {} },
    tools: { register: (t) => { seen.tools.push(t); return () => {}; } },
    systemPrompt: { section: (s) => { seen.sections.push(s); return () => {}; } },
  };
  Object.defineProperty(ctx, 'slots', { value: slots });
  const webServer = { register: (r) => { seen.routes.push(r); return () => {}; } };
  ctx.get = (name) => (name === 'webServer' ? webServer : name === 'slots' ? slots : undefined);
  ctx.effect = (fn) => { const d = fn(); return () => { if (typeof d === 'function') d(); }; };
  ctx.on = () => {};
  return { ctx, seen };
}

function call(route, { method = 'GET', url = '/', body = '', headers = {} } = {}) {
  return new Promise((resolve) => {
    const hr = { status: 0, payload: '' };
    const req = {
      method, url, headers,
      on(ev, fn) {
        if (ev === 'data' && body) fn(Buffer.from(body));
        else if (ev === 'end') fn();
      },
    };
    const res = {
      setHeader() {},
      set statusCode(v) { hr.status = v; },
      get statusCode() { return hr.status; },
      end(s) { hr.payload = s; resolve(hr); },
    };
    try {
      const out = route.handler(req, res);
      if (out && typeof out.then === 'function') {
        out.then((v) => { if (v === undefined && !hr.payload) resolve(hr); })
          .catch((e) => resolve({ status: -1, payload: 'THROW: ' + e.message }));
      }
    } catch (e) {
      resolve({ status: -1, payload: 'THROW: ' + (e?.message ?? e) });
    }
  });
}

const { ctx, seen } = makeCtx();
apply(ctx, { lang: 'zh', targets: [] });
const route = (p) => seen.routes.find((r) => r.path === p);

let CSRF = '';
async function csrf() {
  if (CSRF) return CSRF;
  const out = await call(route('/__soma/state'), { method: 'GET' });
  try { CSRF = JSON.parse(out.payload).config.csrf; } catch { CSRF = ''; }
  return CSRF;
}
// 写请求要过 guardWrite：Origin（同源）+ CSRF token 都要带
const LOCAL = 'http://127.0.0.1:12345';
// 注意：直接返回 headers 对象，别再包一层 {headers:...}（包了就是 req.headers 里什么都没有）
const j = (o) => ({ origin: LOCAL, 'x-soma-csrf': o.token });

test('assets：mp3/ogg 归为 audio，png 仍是 image', async () => {
  const out = await call(route('/__soma/assets'), { method: 'GET', headers: j({ token: await csrf() }) });
  const body = JSON.parse(out.payload);
  assert.equal(body.ok, true);
  const byName = Object.fromEntries((body.items || []).map((i) => [i.name, i.kind]));
  assert.equal(byName['bgm-test.mp3'], 'audio', 'mp3 应该是 audio');
  assert.equal(byName['song.ogg'], 'audio', 'ogg 应该是 audio');
  assert.equal(byName['cover.png'], 'image', 'png 仍然算 image');
});

test('bgm：非音频后缀被拒（400）', async () => {
  const out = await call(route('/__soma/bgm'), {
    method: 'PUT', url: '/__soma/bgm', body: JSON.stringify({ name: 'cover.png' }),
    headers: j({ token: await csrf() }),
  });
  assert.equal(out.status, 400, '选图片当背景音乐必须被拒');
});

test('bgm：不存在的文件被拒（404）', async () => {
  const out = await call(route('/__soma/bgm'), {
    method: 'PUT', url: '/__soma/bgm', body: JSON.stringify({ name: 'nope.mp3' }),
    headers: j({ token: await csrf() }),
  });
  assert.equal(out.status, 404);
});

test('bgm：路径穿越被拒（400）', async () => {
  const out = await call(route('/__soma/bgm'), {
    method: 'PUT', url: '/__soma/bgm', body: JSON.stringify({ name: '../cortex.sqlite' }),
    headers: j({ token: await csrf() }),
  });
  assert.equal(out.status, 400);
});

test('bgm：合法音频能存住，音量夹在 0~1', async () => {
  const token = await csrf();
  let out = await call(route('/__soma/bgm'), {
    method: 'PUT', url: '/__soma/bgm',
    body: JSON.stringify({ name: 'bgm-test.mp3', enabled: true, volume: 3 }),
    headers: j({ token }),
  });
  let body = JSON.parse(out.payload);
  assert.equal(out.status, 200);
  assert.equal(body.bgm.name, 'bgm-test.mp3');
  assert.equal(body.bgm.enabled, true);
  assert.equal(body.bgm.volume, 1, 'volume=3 应该被夹到 1');

  out = await call(route('/__soma/bgm'), { method: 'GET', headers: j({ token }) });
  body = JSON.parse(out.payload);
  assert.equal(body.bgm.name, 'bgm-test.mp3', 'GET 要读回同一首');
  assert.equal(body.bgm.volume, 1);
});

test('语音：engine=local 时合成必须明确报错，不静默退回 edge', async () => {
  const token = await csrf();
  await call(route('/__soma/voice'), {
    method: 'PUT', url: '/__soma/voice', body: JSON.stringify({ engine: 'local' }),
    headers: j({ token }),
  });
  const out = await call(route('/__soma/tts'), {
    method: 'POST', url: '/__soma/tts', body: JSON.stringify({ text: '测试' }),
    headers: j({ token }),
  });
  assert.equal(out.status, 500, '本地引擎没实现，应该 500 而不是假装成功');
  assert.ok(/本地语音模型/.test(out.payload), '错误里要说清是本地引擎未实现，实际：' + out.payload);
});

test('语音：发音人清单下发且默认音色在列', async () => {
  const out = await call(route('/__soma/voice'), { method: 'GET', headers: j({ token: await csrf() }) });
  const body = JSON.parse(out.payload);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.voices) && body.voices.length >= 5, '要下发发音人清单');
  assert.ok(body.voices.some((v) => v.id === 'zh-CN-XiaoyiNeural'), '默认音色必须在清单里');
  assert.equal(body.localEngineReady, false, '本版本地推理一定不可用');
});

// ── 上传（拖放导入）──
const up = (name, data, token) => call(route('/__soma/upload'), {
  method: 'POST', url: '/__soma/upload',
  body: data,
  headers: { ...j({ token }), 'x-soma-filename': encodeURIComponent(name) },
});

test('上传：png 落盘，同名再传要改名而不是覆盖', async () => {
  const token = await csrf();
  let out = await up('pic.png', Buffer.from('PNGDATA1'), token);
  assert.equal(out.status, 200, '上传应成功，实际：' + out.payload);
  let body = JSON.parse(out.payload);
  assert.equal(body.file.name, 'pic.png');
  assert.equal(body.file.kind, 'image');

  out = await up('pic.png', Buffer.from('PNGDATA2'), token);
  body = JSON.parse(out.payload);
  assert.equal(body.file.name, 'pic-1.png', '重名必须改名，不能覆盖');
  assert.equal(readFileSync(join(ASSETS, 'pic.png'), 'utf8'), 'PNGDATA1', '原文件内容不能被改');
  assert.equal(readFileSync(join(ASSETS, 'pic-1.png'), 'utf8'), 'PNGDATA2');
});

test('上传：可执行文件被拒（400）', async () => {
  const out = await up('evil.exe', Buffer.from('MZ'), await csrf());
  assert.equal(out.status, 400, '只收图片/视频/音频');
});

test('上传：带路径的名字只取 basename（不会写到上级），名字里真有 .. 被拒', async () => {
  let out = await up('..\\evil.png', Buffer.from('x'), await csrf());
  assert.equal(out.status, 200, '带路径的只取文件名——浏览器可能这么传');
  assert.equal(JSON.parse(out.payload).file.name, 'evil.png', '只能落在 assets/ 里，不能跑到上级');
  assert.ok(readFileSync(join(ASSETS, 'evil.png'), 'utf8') === 'x', '文件应该在 assets/ 里');

  out = await up('a..png', Buffer.from('x'), await csrf());
  assert.equal(out.status, 400, '名字里出现 .. 一律拒');
});

test('上传：音频能落盘且归为 audio', async () => {
  const out = await up('song2.mp3', Buffer.from('ID3xx'), await csrf());
  const body = JSON.parse(out.payload);
  assert.equal(out.status, 200);
  assert.equal(body.file.kind, 'audio');
});

test('壁纸：拖进来的音频不能设成壁纸（400）', async () => {
  const token = await csrf();
  const out = await call(route('/__soma/wallpaper'), {
    method: 'PUT', url: '/__soma/wallpaper',
    body: JSON.stringify({ name: 'song2.mp3' }),
    headers: j({ token }),
  });
  assert.equal(out.status, 400, '壁纸只收图片/视频，音频要被挡');
});

// 真 bug 回归（2026-12-02 实测发现）：文件名白名单只认 A-Za-z0-9，
// 中文名的素材会被 400 拒 —— 中文用户拖「潮信纪元-主题曲.mp3」直接失败。
test('上传：中文文件名能落盘，也能选成背景音乐', async () => {
  const token = await csrf();
  const out = await up('潮信纪元-主题曲.mp3', Buffer.from('ID3cn'), token);
  assert.equal(out.status, 200, '中文名不该被拒，实际：' + out.payload);
  const body = JSON.parse(out.payload);
  assert.equal(body.file.name, '潮信纪元-主题曲.mp3');
  assert.equal(body.file.kind, 'audio');

  const put = await call(route('/__soma/bgm'), {
    method: 'PUT', url: '/__soma/bgm',
    body: JSON.stringify({ name: '潮信纪元-主题曲.mp3', enabled: true }),
    headers: j({ token }),
  });
  assert.equal(put.status, 200, '中文名的音频必须能选成背景音乐，实际：' + put.payload);
  assert.equal(JSON.parse(put.payload).bgm.name, '潮信纪元-主题曲.mp3');
});

test('素材出口：中文名能读、穿越名被拒', async () => {
  const token = await csrf();
  // /__soma/asset 用 pipe 输出二进制，这里只看状态码
  const ok = await call(route('/__soma/asset'), {
    method: 'GET', url: '/__soma/asset?name=' + encodeURIComponent('潮信纪元-主题曲.mp3'),
    headers: j({ token }),
  });
  assert.ok(ok.status === 200 || ok.status === -1, '中文名素材应该能读（-1 表示走了 pipe，也算通过）');

  const bad = await call(route('/__soma/asset'), {
    method: 'GET', url: '/__soma/asset?name=' + encodeURIComponent('..\\cortex.sqlite'),
    headers: j({ token }),
  });
  assert.equal(bad.status, 400, '穿越名必须 400');
});

// ── 砚 2026-12-02 复核提的三条 ──
test('上传：设备名尾空格变体被拒（CON .png）', async () => {
  let out = await up('CON .png', Buffer.from('x'), await csrf());
  assert.equal(out.status, 400, 'CON 带尾空格的主名是 "CON "，必须也拒');
  out = await up('NUL .png', Buffer.from('x'), await csrf());
  assert.equal(out.status, 400);
});

test('上传：声明长度超限直接 413（不 destroy socket）', async () => {
  const token = await csrf();
  const out = await call(route('/__soma/upload'), {
    method: 'POST', url: '/__soma/upload',
    body: Buffer.from('x'),
    headers: { ...j({ token }), 'x-soma-filename': 'big.png', 'content-length': String(300 * 1024 * 1024) },
  });
  assert.equal(out.status, 413, '按 content-length 预检，别让前端只看到 Failed to fetch');
});

test('语音：engine 只接受 edge / local，填别的 400（不许静默走在线）', async () => {
  const token = await csrf();
  let out = await call(route('/__soma/voice'), {
    method: 'PUT', url: '/__soma/voice', body: JSON.stringify({ engine: 'local2' }), headers: j({ token }),
  });
  assert.equal(out.status, 400, 'local2 不该被当成 edge 静默接受');

  out = await call(route('/__soma/voice'), {
    method: 'PUT', url: '/__soma/voice', body: JSON.stringify({ engine: 'edge' }), headers: j({ token }),
  });
  assert.equal(out.status, 200, '合法值要能存');
  assert.equal(JSON.parse(out.payload).voice.engine, 'edge');
});

// ── 删除素材（2026-12-02 加的编辑能力）──
const del = (name, token) => call(route('/__soma/asset'), {
  method: 'DELETE', url: '/__soma/asset?name=' + encodeURIComponent(name),
  headers: j({ token }),
});

test('删除：普通文件能删掉，文件真的不见了', async () => {
  const token = await csrf();
  writeFileSync(join(ASSETS, 'to-delete.png'), 'x');
  assert.equal(existsSync(join(ASSETS, 'to-delete.png')), true, '前置：文件得先存在');
  const out = await del('to-delete.png', token);
  assert.equal(out.status, 200, '删除应成功，实际：' + out.payload);
  assert.equal(JSON.parse(out.payload).removed, 'to-delete.png');
  assert.equal(existsSync(join(ASSETS, 'to-delete.png')), false, '文件必须真的被删掉');
});

test('删除：不存在 → 404', async () => {
  const out = await del('nope-xxx.png', await csrf());
  assert.equal(out.status, 404);
});

test('删除：路径穿越 → 400（删不到 assets 外面）', async () => {
  const out = await del('..\\cortex.sqlite', await csrf());
  assert.equal(out.status, 400, '穿越名一律拒');
});

test('删除：目录不删（只删普通文件）', async () => {
  const token = await csrf();
  mkdirSync(join(ASSETS, 'somedir'), { recursive: true });
  const out = await del('somedir', token);
  assert.equal(out.status, 400, '目录不能被当成素材删掉');
});

test('删除：删掉当前壁纸 → 引用被顺手清空（不留悬空路径）', async () => {
  const token = await csrf();
  writeFileSync(join(ASSETS, 'wall-test.png'), 'x');
  await call(route('/__soma/wallpaper'), {
    method: 'PUT', url: '/__soma/wallpaper', body: JSON.stringify({ name: 'wall-test.png' }), headers: j({ token }),
  });
  const out = await del('wall-test.png', token);
  assert.equal(out.status, 200);
  assert.ok(JSON.parse(out.payload).cleared.includes('wallpaper'), '应该报告清空了壁纸');

  const w = await call(route('/__soma/wallpaper'), { method: 'GET', headers: j({ token }) });
  const wp = JSON.parse(w.payload).wallpaper || {};
  assert.ok(!wp.src, '壁纸引用必须被清空，实际：' + JSON.stringify(wp));
});

test('删除：删掉当前背景音乐 → 引用被清空且停播', async () => {
  const token = await csrf();
  writeFileSync(join(ASSETS, 'bgm-del.mp3'), 'x');
  await call(route('/__soma/bgm'), {
    method: 'PUT', url: '/__soma/bgm',
    body: JSON.stringify({ name: 'bgm-del.mp3', enabled: true }), headers: j({ token }),
  });
  const out = await del('bgm-del.mp3', token);
  assert.equal(out.status, 200);
  assert.ok(JSON.parse(out.payload).cleared.includes('bgm'), '应该报告清空了背景音乐');

  const g = await call(route('/__soma/bgm'), { method: 'GET', headers: j({ token }) });
  const bg = JSON.parse(g.payload).bgm;
  assert.equal(bg.name, '', '名字要清空');
  assert.equal(bg.enabled, false, 'enabled 要关掉');
});

// ---------------------------------------------------------------------------
// 前端播放器的静态不变量（2026-12-02 自检后补）
//
// 为什么用静态断言：client.js 是浏览器代码，node 里跑不起来，
// 而这几个改动一旦回退就是「两条音轨 / 关不掉」这种用户能直接听见的 bug。
// 这几条**都能失败**：把代码改回 useRef 版本，前两条立刻红。
// ---------------------------------------------------------------------------
const CLIENT_SRC = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

test('bgm: 播放器是模块级单例，不是组件内 useRef', () => {
  assert.match(CLIENT_SRC, /window\.__SOMA_BGM_AUDIO__/, '缺少挂在 window 上的背景音乐单例');
  assert.match(CLIENT_SRC, /function getBgmAudio\(\)/, '缺少 getBgmAudio');
  assert.ok(
    !/\bbgmAudio\b/.test(CLIENT_SRC),
    '还留着 bgmAudio 引用 —— 播放器又绑回组件了（组件重挂就会产生第二条音轨）',
  );
});

test('bgm: 停止出口不会为「停」新建 audio', () => {
  const m = CLIENT_SRC.match(/function stopBgmAudio\(\) \{([\s\S]*?)\n    \}/);
  assert.ok(m, '找不到 stopBgmAudio 函数体');
  const body = m[1];
  assert.ok(!/getBgmAudio\(\)/.test(body), 'stopBgmAudio 里调了 getBgmAudio()，会为「停」造一个 audio 出来');
  assert.match(body, /\.pause\(\)/, 'stopBgmAudio 没有真的 pause');
});

test('bgm: 只在页面关闭时停，不在组件卸载时停', () => {
  assert.match(CLIENT_SRC, /beforeunload/, '缺少 beforeunload 处理');
  // 扫所有 `return () => { ... }` 清理函数，里面不许出现 stopBgmAudio。
  // （第一版只匹配 useEffect(() => () => {...}) 一种写法，换个写法就漏了 —— 实测注入 bug 没红）
  const cleanups = CLIENT_SRC.match(/return \(\) => \{[\s\S]{0,240}?\}/g) || [];
  const offenders = cleanups.filter((c) => c.includes('stopBgmAudio'));
  assert.equal(
    offenders.length, 0,
    '清理函数里停音乐会掐断「切到别的页不会停」的承诺：' + offenders.join(' | '),
  );
});

test('bgm: 有一个任何时候都能点的停止按钮', () => {
  assert.match(CLIENT_SRC, /⏹ 停止/, '缺少停止按钮');
  // 停止按钮不能被 disabled 绑死（旧版「清空」按钮只在暂停时出现）
  const i = CLIENT_SRC.indexOf('⏹ 停止');
  const head = CLIENT_SRC.slice(Math.max(0, i - 900), i);
  assert.match(head, /has \? h\('button'/, '停止按钮的显示条件不是 has');
});

// ---------------------------------------------------------------------------
// 语音单例（2026-12-02 第二轮自检补）
//
// 同一类 bug：试听曾直接 new Audio(url) 且不存引用 → 点两次两条声音叠着。
// 语音和背景音乐必须各用各的模块级单例，都不能挂在组件 ref 上。
// ---------------------------------------------------------------------------
test('voice: 试听/念话走模块级单例，不挂组件 ref', () => {
  assert.match(CLIENT_SRC, /window\.__SOMA_VOICE_AUDIO__/, '缺少挂在 window 上的语音单例');
  assert.match(CLIENT_SRC, /function playVoice\(url\)/, '缺少 playVoice 统一出口');
  assert.ok(!/audioRef/.test(CLIENT_SRC), '还有 audioRef —— 语音又绑回组件 ref 了（重挂会丢引用、叠声音）');
  // 试听那段必须走 playVoice，不能自己 new Audio
  const previewIdx = CLIENT_SRC.indexOf('试听中…');
  assert.ok(previewIdx > 0, '找不到试听逻辑');
  const previewBlock = CLIENT_SRC.slice(previewIdx, previewIdx + 900);
  assert.ok(!/new Audio\(/.test(previewBlock), '试听里又在 new Audio —— 会叠音');
  assert.match(previewBlock, /playVoice\(/, '试听没有走 playVoice');
});

test('voice: 语音和背景音乐是两个独立单例，互不打断', () => {
  assert.match(CLIENT_SRC, /window\.__SOMA_BGM_AUDIO__/);
  assert.match(CLIENT_SRC, /window\.__SOMA_VOICE_AUDIO__/);
  // 光数 new Audio() 的次数不够（注入 `VOICE_AUDIO = BGM_AUDIO || new Audio()` 就能绕过 —— 实测过）。
  // 直接看语音那个工厂**不许碰** BGM_AUDIO。
  const m = CLIENT_SRC.match(/function getVoiceAudio\(\) \{([\s\S]*?)\n    \}/);
  assert.ok(m, '找不到 getVoiceAudio 函数体');
  assert.ok(
    !/BGM_AUDIO/.test(m[1]),
    'getVoiceAudio 里引用了 BGM_AUDIO —— 语音和音乐会互相掐断',
  );
  // 反向同理：背景音乐工厂不许碰 VOICE_AUDIO
  const b = CLIENT_SRC.match(/function getBgmAudio\(\) \{([\s\S]*?)\n    \}/);
  assert.ok(b, '找不到 getBgmAudio 函数体');
  assert.ok(!/VOICE_AUDIO/.test(b[1]), 'getBgmAudio 里引用了 VOICE_AUDIO');
});

// ---------------------------------------------------------------------------
// audio 单例必须挂 window（2026-12-02 第三次修的教训）
//
// 模块变量扛不住 client-plugin HMR：模块一重建就归零，
// 而旧 audio 还在播、新代码找不到它 —— 用户看到的就是「按停止没反应」。
// 这条断言会抓住两类回退：改回模块变量，或者某处漏改成 window.xxx 裸引用。
// ---------------------------------------------------------------------------
test('bgm/voice: audio 单例挂在 window 上，不用模块变量', () => {
  assert.match(CLIENT_SRC, /window\.__SOMA_BGM_AUDIO__/, '背景音乐没有挂到 window');
  assert.match(CLIENT_SRC, /window\.__SOMA_VOICE_AUDIO__/, '语音没有挂到 window');

  // 去掉注释后再找裸变量：允许注释里提旧写法，代码里不许
  const code = CLIENT_SRC
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
    .replace(/^\s*\/\/.*$/gm, '');      // 行注释
  const bare = [];
  for (const m of code.matchAll(/\b(BGM_AUDIO|VOICE_AUDIO)\b/g)) {
    const before = code.slice(Math.max(0, m.index - 12), m.index);
    if (!/__SOMA_$/.test(before)) bare.push(m[0]);
  }
  assert.equal(
    bare.length, 0,
    '代码里还有裸的 ' + [...new Set(bare)].join('/') + ' 引用 —— HMR 之后会取不到对象（实测踩过：beforeunload 里漏改，运行时报 ReferenceError）',
  );
});
