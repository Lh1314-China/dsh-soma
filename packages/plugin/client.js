/**
 * dsh-soma — Client 半身
 *
 * 挂载链路（与 dsh-powang / dsh-bili-pond 一致，2026-12-01 核过）：
 *   slots.inject('sidebar.panellist', ...)  → 左侧栏图标
 *   slots.inject('main', ...)               → 主页面（key 必须与 id 一致）
 *
 * ⚠️ client bundle 不是 ESM：window.__ModuleLoader__.load({ id, factory })
 * ⚠️ id 必须等于 package.json 的 name
 */
window.__ModuleLoader__.load({
  id: 'dsh-soma',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useMemo } = React;

    const SOMA_ID = 'soma';
    const API = '/__soma';

    const jget = async (url) => {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        const data = await res.json().catch(() => ({ ok: false, error: 'HTTP ' + res.status }));
        if (!res.ok && !data.error) data.error = 'HTTP ' + res.status;
        return data;
      } catch (e) {
        return { ok: false, error: String(e?.message ?? e) };
      }
    };

    /** CSRF token：由 /__soma/state 下发，写请求必须带上（host 端会验）。 */
    let CSRF = '';

    /** 通用 JSON 请求（pput/jdel/patch 这类都走它）。 */
    const api = async (method, url, body, retried = false) => {
      try {
        const headers = {};
        if (body) headers['Content-Type'] = 'application/json';
        if (CSRF) headers['X-Soma-CSRF'] = CSRF;
        const res = await fetch(url, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
          cache: "no-store",
          credentials: "same-origin",
        });
        const data = await res.json();
        // 首屏竞态：/state 还没回来 CSRF 是空的 → 写请求 403。
        // 这种情况自动重拉一次 token 再试，别让用户看到假的「保存失败」（砚 2026-12-01）。
        if (!retried && data && data.ok === false
            && typeof data.error === 'string' && data.error.includes('csrf')) {
          try {
            const st = await fetch('/__soma/state', { cache: 'no-store', credentials: 'same-origin' });
            const sj = await st.json();
            if (sj && sj.config && sj.config.csrf) {
              CSRF = sj.config.csrf;
              return api(method, url, body, true);
            }
          } catch { /* 重拉也失败就按原错误返回 */ }
        }
        return data;
      } catch (e) {
        return { ok: false, error: String(e?.message ?? e) };
      }
    };

    // ── 说话：内置模式同步回，接入模式异步等 ──────────────────────
    // 后端在接入模式下会立刻回 202 + jobId（因为可能要等对方一两分钟），
    // 这里统一成「一个 Promise 一个结果」，房间页和会话页就不用各写一套。
    const chatSend = async (convId, text) => {
      const first = await api('POST', '/__soma/chat', { conversationId: convId, text });
      if (!first.ok) return { ok: false, error: first.error || '发送失败' };
      if (first.reply !== undefined) return { ok: true, reply: first.reply };   // 内置模式
      if (!first.jobId) return { ok: false, error: '服务端没有返回回复，也没给 jobId' };
      const deadline = Date.now() + 130000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 800));
        const r = await jget(API + '/chat-job?id=' + encodeURIComponent(first.jobId));
        if (!r.ok) return { ok: false, error: r.error || '轮询回复失败' };
        const job = r.job || {};
        if (job.status === 'running') continue;
        if (job.status === 'done') return { ok: true, reply: job.reply };
        return { ok: false, error: job.error || '没有回复' };
      }
      return { ok: false, error: '等了很久还没回来（超过 130 秒）—— 它可能还在忙，回头看看' };
    };

    // asset:xxx → /__soma/asset?name=xxx（浏览器不许 http 页面读 file://）
    const assetUrl = (src) => (typeof src === 'string' && src.startsWith('asset:'))
      ? API + '/asset?name=' + encodeURIComponent(src.slice(6))
      : src;
    const fieldStyle = {
      width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 9,
      border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(10,14,26,0.6)',
      color: 'inherit', fontSize: 13, outline: 'none', fontFamily: 'inherit',
    };

    function Row({ label, hint, children }) {
      return h('div', { style: { marginBottom: 12 } },
        h('div', { style: { fontSize: 11, opacity: 0.6, marginBottom: 5 } }, label,
          hint ? h('span', { style: { opacity: 0.55 } }, ' · ' + hint) : null),
        children);
    }
    const jpost = async (url, body) => {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({ ok: false, error: 'HTTP ' + res.status }));
        if (!res.ok && !data.error) data.error = 'HTTP ' + res.status;
        return data;
      } catch (e) {
        return { ok: false, error: String(e?.message ?? e) };
      }
    };

    // ── 图标（一条鱼尾弧线）──
    function SomaIcon() {
      return h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' },
        h('path', { d: 'M3 12c3-5 8-6 12-3' }),
        h('path', { d: 'M21 12c-2 4-7 6-11 4' }),
        h('circle', { cx: 15.5, cy: 10, r: 1, fill: 'currentColor', stroke: 'none' }),
      );
    }

    // ── 圆环 ──
    function Ring({ value, max = 100, label, color = '#5b8def', size = 64 }) {
      const pct = Math.max(0, Math.min(1, value / max));
      const r = size / 2 - 5;
      const c = 2 * Math.PI * r;
      return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 } },
        h('svg', { width: size, height: size },
          h('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'rgba(128,128,128,0.18)', strokeWidth: 5 }),
          h('circle', {
            cx: size / 2, cy: size / 2, r, fill: 'none', stroke: color, strokeWidth: 5,
            strokeLinecap: 'round', strokeDasharray: c, strokeDashoffset: c * (1 - pct),
            transform: `rotate(-90 ${size / 2} ${size / 2})`,
            style: { transition: 'stroke-dashoffset 600ms ease' },
          }),
          h('text', { x: '50%', y: '52%', textAnchor: 'middle', dominantBaseline: 'middle', fontSize: 13, fill: 'currentColor' },
            Math.round(value)),
        ),
        h('span', { style: { fontSize: 11, opacity: 0.7 } }, label),
      );
    }

    // ── 粒子背景 ──
    function Particles({ arousal = 0.3, valence = 0 }) {
      const ref = useRef(null);
      const params = useRef({ arousal, valence });
      params.current = { arousal, valence };

      useEffect(() => {
        const cv = ref.current;
        if (!cv) return;
        const c2d = cv.getContext('2d');
        let raf = 0;
        let w = 0;
        let hgt = 0;
        const dots = [];
        const dpr = Math.min(2, window.devicePixelRatio || 1);

        const resize = () => {
          const rect = cv.parentElement?.getBoundingClientRect?.() || { width: 800, height: 600 };
          w = Math.max(1, rect.width);
          hgt = Math.max(1, rect.height);
          cv.width = w * dpr;
          cv.height = hgt * dpr;
          cv.style.width = w + 'px';
          cv.style.height = hgt + 'px';
          c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
          if (!dots.length) {
            for (let i = 0; i < 46; i++) {
              dots.push({ x: Math.random() * w, y: Math.random() * hgt, r: 0.6 + Math.random() * 1.8, p: Math.random() * 6.28 });
            }
          }
        };
        resize();

        const frame = () => {
          const { arousal: a, valence: v } = params.current;
          const speed = 0.08 + a * 0.9;
          c2d.clearRect(0, 0, w, hgt);
          const hue = v >= 0 ? 205 : 260;
          for (const d of dots) {
            d.p += 0.004 + speed * 0.01;
            d.y -= speed * (0.25 + d.r * 0.2);
            if (d.y < -6) { d.y = hgt + 6; d.x = Math.random() * w; }
            const alpha = 0.12 + 0.28 * (0.5 + 0.5 * Math.sin(d.p));
            c2d.beginPath();
            c2d.arc(d.x, d.y, d.r, 0, 6.2832);
            c2d.fillStyle = `hsla(${hue}, 70%, 62%, ${alpha})`;
            c2d.fill();
          }
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
        window.addEventListener('resize', resize);
        return () => {
          cancelAnimationFrame(raf);
          window.removeEventListener('resize', resize);
        };
      }, []);

      return h('canvas', { ref, style: { position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0.9 } });
    }

    // ── 迷你折线 ──
    function Line({ series, field, color, max, min = 0, width = 320, height = 56 }) {
      const pts = series.map((p) => p[field] ?? 0);
      if (!pts.length) return h('div', { style: { height, opacity: 0.4, fontSize: 11, display: 'flex', alignItems: 'center' } }, '暂无数据');
      // 单点：画一个点（一个点画不出线，但也不该是空白）
      if (pts.length === 1) {
        return h('svg', { width, height, style: { display: 'block' } },
          h('line', { x1: 0, y1: height / 2, x2: width, y2: height / 2, stroke: color, strokeWidth: 0.6, opacity: 0.25 }),
          h('circle', { cx: width / 2, cy: height / 2, r: 2.4, fill: color }),
        );
      }
      const lo = Math.min(...pts, min);
      const hi = Math.max(...pts, max);
      const span = hi - lo || 1;
      const step = width / Math.max(1, pts.length - 1);
      const d = pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(height - ((v - lo) / span) * height).toFixed(1)}`).join(' ');
      return h('svg', { width, height, style: { display: 'block', overflow: 'visible' } },
        h('path', { d, fill: 'none', stroke: color, strokeWidth: 1.6, opacity: 0.9 }),
      );
    }

    // ── 周期环 ──
    function CycleRing({ day, len, phase }) {
      const size = 132;
      const r = 50;
      const c = 2 * Math.PI * r;
      const pct = Math.max(0, Math.min(1, day / Math.max(1, len)));
      const phaseColor = { menstrual: '#c96b8a', follicular: '#6bb39a', ovulation: '#e0a13c', luteal: '#7a86c7', premenstrual: '#b08a5a' }[phase] || '#7a86c7';
      return h('svg', { width: size, height: size },
        h('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'rgba(128,128,128,0.16)', strokeWidth: 10 }),
        h('circle', {
          cx: size / 2, cy: size / 2, r, fill: 'none', stroke: phaseColor, strokeWidth: 10,
          strokeLinecap: 'round', strokeDasharray: c, strokeDashoffset: c * (1 - pct),
          transform: `rotate(-90 ${size / 2} ${size / 2})`,
        }),
        h('text', { x: '50%', y: '46%', textAnchor: 'middle', dominantBaseline: 'middle', fontSize: 20, fill: 'currentColor' }, String(day)),
        h('text', { x: '50%', y: '63%', textAnchor: 'middle', dominantBaseline: 'middle', fontSize: 10, opacity: 0.6 }, `/ ${len} 天`),
      );
    }

    // ── 人设页 ──
    function PersonaPage() {
      const [p, setP] = useState(null);
      const [msg, setMsg] = useState('');
      const [err, setErr] = useState('');
      // 接入模式下这套人设不参与对话 —— 数据留着，但现在是冷冻的
      const [frozen, setFrozen] = useState(false);
      useEffect(() => {
        jget('/__soma/persona').then((r) => {
          if (r.ok) setP(r.persona);
          else setErr(r.error || '接口没有响应——host 可能还没重启');
        });
        jget('/__soma/consciousness').then((r) => {
          if (r.ok && r.current && r.current.mode === 'session') setFrozen(true);
        });
      }, []);
      if (err) return h('div', { style: { padding: 20, fontSize: 13, color: 'rgba(255,150,150,0.95)', lineHeight: 1.7 } },
        '读取失败：' + err,
        h('div', { style: { marginTop: 8, opacity: 0.7, fontSize: 12 } }, '重启一次 DSH 让新接口上线，再回来。'));
      if (!p) return h('div', { style: { padding: 20, opacity: 0.6, fontSize: 13 } }, '读取中…');
      const save = async () => {
        const r = await api('PUT', '/__soma/persona', p);
        setMsg(r.ok ? '已保存 ✓' : (r.error || '保存失败'));
      };
      const tags = (p.traits || []).join('、');
      return h('div', { style: { flex: 1, overflow: 'auto', padding: '14px 18px', fontSize: 13 } },
        frozen
          ? h('div', {
              style: {
                marginBottom: 14, padding: '10px 12px', borderRadius: 10, fontSize: 12, lineHeight: 1.6,
                border: '1px solid rgba(255,190,120,0.45)', background: 'rgba(255,190,120,0.08)', color: 'rgba(255,210,160,0.95)',
              },
            },
              h('div', { style: { fontWeight: 700, marginBottom: 2 } }, '这套人设已冷冻'),
              h('div', null, '房间现在接入的是一个 DSH 会话，说话的是它自己的人设。这里改什么都只保存在本地，不会影响那句话。'),
              h('div', { style: { opacity: 0.75, marginTop: 2 } }, '想让它重新生效：去「记忆源」页切回「内置意识」。'))
          : null,
        h(Row, { label: '名字' }, h('input', { style: fieldStyle, value: p.name || '', placeholder: '她叫什么', onChange: (e) => setP({ ...p, name: e.target.value }) })),
        h(Row, { label: '称号', hint: '可空' }, h('input', { style: fieldStyle, value: p.title || '', placeholder: '比如「守夜人」', onChange: (e) => setP({ ...p, title: e.target.value }) })),
        h(Row, { label: '性格', hint: '用顿号分隔' }, h('input', { style: fieldStyle, value: tags, placeholder: '温柔、有点傲娇、话少', onChange: (e) => setP({ ...p, traits: e.target.value.split(/[、,，]/).map((x) => x.trim()).filter(Boolean) }) })),
        h(Row, { label: '说话方式' }, h('input', { style: fieldStyle, value: p.speechStyle || '', placeholder: '短句，偶尔省略号', onChange: (e) => setP({ ...p, speechStyle: e.target.value }) })),
        h(Row, { label: '人设（system prompt）', hint: '她怎么理解自己' },
          h('textarea', { style: { ...fieldStyle, minHeight: 120, resize: 'vertical', lineHeight: 1.6 }, value: p.systemPrompt || '', placeholder: '你是……你住在这里……你喜欢……', onChange: (e) => setP({ ...p, systemPrompt: e.target.value }) })),
        h(Row, { label: '头像', hint: 'asset:xxx.png 或 URL' }, h('input', { style: fieldStyle, value: p.avatar || '', onChange: (e) => setP({ ...p, avatar: e.target.value }) })),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, marginTop: 6 } },
          h('button', { onClick: save, style: { border: 'none', borderRadius: 9, padding: '8px 18px', cursor: 'pointer', background: 'rgba(91,141,239,0.85)', color: '#fff', fontSize: 13, fontWeight: 600 } }, '保存'),
          msg ? h('span', { style: { fontSize: 12, opacity: 0.75 } }, msg) : null),
      );
    }

    // ── 记忆页（自建，可增删改）──
    function MemoryPage() {
      const [items, setItems] = useState([]);
      const [q, setQ] = useState('');
      const [text, setText] = useState('');
      const [kind, setKind] = useState('moment');
      const [busy, setBusy] = useState(false);
      const [msg, setMsg] = useState('');
      const load = useCallback(async () => {
        const r = await jget('/__soma/memory?q=' + encodeURIComponent(q));
        if (r.ok) setItems(r.items || []);
      }, [q]);
      useEffect(() => { load(); }, [load]);
      const add = async () => {
        if (!text.trim() || busy) return;
        setBusy(true);
        const r = await api('POST', '/__soma/memory', { text, kind, importance: 0.6 });
        setMsg(r.ok ? '已记下' : (r.error || '失败'));
        if (r.ok) { setText(''); await load(); }
        setBusy(false);
      };
      const del = async (id) => {
        await api('DELETE', '/__soma/memory/item?id=' + encodeURIComponent(id));
        await load();
      };
      return h('div', { style: { flex: 1, minHeight: 0, overflow: "auto", padding: "14px 18px", fontSize: 13 } },
        h('div', { style: { display: 'flex', gap: 8, marginBottom: 12 } },
          h('input', { style: { ...fieldStyle, flex: 1 }, value: q, placeholder: '搜记忆…', onChange: (e) => setQ(e.target.value) }),
          h('button', { onClick: load, style: { border: 'none', borderRadius: 9, padding: '7px 14px', cursor: 'pointer', background: 'rgba(91,141,239,0.8)', color: '#fff', fontSize: 12 } }, '搜索')),
        h('div', { style: { display: 'flex', gap: 8, marginBottom: 14, alignItems: 'stretch' } },
          h('textarea', { style: { ...fieldStyle, flex: 1, minHeight: 44, resize: 'vertical' }, value: text, placeholder: '记一件事…', onChange: (e) => setText(e.target.value) }),
          h('select', { style: { ...fieldStyle, width: 96 }, value: kind, onChange: (e) => setKind(e.target.value) },
            ['moment', 'promise', 'quarrel', 'reconcile', 'anniversary', 'note'].map((k) => h('option', { key: k, value: k }, k))),
          h('button', { onClick: add, disabled: busy, style: { border: 'none', borderRadius: 9, padding: '0 16px', cursor: 'pointer', background: 'rgba(122,199,176,0.85)', color: '#08201a', fontSize: 12, fontWeight: 700 } }, busy ? '…' : '记下')),
        msg ? h('div', { style: { fontSize: 12, opacity: 0.7, marginBottom: 10 } }, msg) : null,
        items.length === 0
          ? h('div', { style: { opacity: 0.5, fontSize: 12 } }, '还没有记忆。她不会记得任何事。')
          : items.map((it) => h('div', { key: it.id, style: { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
              h('span', { style: { fontSize: 10, opacity: 0.5, width: 76, flexShrink: 0 } }, new Date(it.at).toLocaleDateString('zh-CN')),
              h('span', { style: { fontSize: 10, opacity: 0.55, width: 64, flexShrink: 0 } }, it.kind || 'moment'),
              h('span', { style: { flex: 1, lineHeight: 1.5 } }, it.text),
              h('button', { onClick: () => del(it.id), style: { border: 'none', background: 'transparent', color: 'rgba(255,120,120,0.8)', cursor: 'pointer', fontSize: 11 } }, '删'))),
      );
    }

    // ── 接入页 ──
    function LlmPage() {
      const [cfg, setCfg] = useState(null);
      const [msg, setMsg] = useState('');
      const [err, setErr] = useState('');
      useEffect(() => {
        jget('/__soma/llm').then((r) => {
          if (r.ok) setCfg(r.llm);
          else setErr(r.error || '接口没有响应——host 可能还没重启');
        });
      }, []);
      if (err) return h('div', { style: { padding: 20, fontSize: 13, color: 'rgba(255,150,150,0.95)', lineHeight: 1.7 } },
        '读取失败：' + err,
        h('div', { style: { marginTop: 8, opacity: 0.7, fontSize: 12 } }, '重启一次 DSH 让新接口上线，再回来。'));
      if (!cfg) return h('div', { style: { padding: 20, opacity: 0.6, fontSize: 13 } }, '读取中…');
      const save = async () => {
        const r = await api('PUT', '/__soma/llm', cfg);
        setMsg(r.ok ? '已保存 ✓' : (r.error || '保存失败'));
      };
      return h('div', { style: { flex: 1, overflow: 'auto', padding: '14px 18px', fontSize: 13 } },
        h('div', { style: { fontSize: 12, opacity: 0.65, lineHeight: 1.6, marginBottom: 14 } }, '她说话用的是这里配的模型（OpenAI 兼容接口）。不填就走不起来——面板的输入框会一直只回状态摘要。'),
        h(Row, { label: '接口地址' }, h('input', { style: fieldStyle, value: cfg.baseUrl || '', placeholder: 'https://api.deepseek.com/v1', onChange: (e) => setCfg({ ...cfg, baseUrl: e.target.value }) })),
        h(Row, { label: 'API Key', hint: '保存后只显示 ***' }, h('input', { style: fieldStyle, value: cfg.apiKey || '', type: 'password', placeholder: 'sk-…', onChange: (e) => setCfg({ ...cfg, apiKey: e.target.value }) })),
        h(Row, { label: '模型名' }, h('input', { style: fieldStyle, value: cfg.model || '', placeholder: 'deepseek-chat / qwen4-max / doubao-…', onChange: (e) => setCfg({ ...cfg, model: e.target.value }) })),
        h(Row, { label: '温度', hint: '0~2' }, h('input', { style: fieldStyle, type: 'number', step: '0.1', value: cfg.temperature, onChange: (e) => setCfg({ ...cfg, temperature: Number(e.target.value) }) })),
        h(Row, { label: '最多带几条上下文' }, h('input', { style: fieldStyle, type: 'number', value: cfg.contextMessages, onChange: (e) => setCfg({ ...cfg, contextMessages: Number(e.target.value) }) })),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, marginTop: 6 } },
          h('button', { onClick: save, style: { border: 'none', borderRadius: 9, padding: '8px 18px', cursor: 'pointer', background: 'rgba(91,141,239,0.85)', color: '#fff', fontSize: 13, fontWeight: 600 } }, '保存'),
          msg ? h('span', { style: { fontSize: 12, opacity: 0.75 } }, msg) : null),
      );
    }

    // ── 语音页：发音人 / 本地 TTS 模型 / 识别模型 ──
    function VoicePage() {
      const [cfg, setCfg] = useState(null);
      const [meta, setMeta] = useState({});
      const [msg, setMsg] = useState('');
      const [err, setErr] = useState('');
      const [busy, setBusy] = useState(false);
      const load = useCallback(async () => {
        const r = await jget('/__soma/voice');
        if (r.ok) { setCfg(r.voice); setMeta(r); }
        else setErr(r.error || '接口没有响应——host 可能还没重启');
      }, []);
      useEffect(() => { load(); }, [load]);
      if (err) return h('div', { style: { padding: 20, fontSize: 13, color: 'rgba(255,150,150,0.95)', lineHeight: 1.7 } },
        '读取失败：' + err,
        h('div', { style: { marginTop: 8, opacity: 0.7, fontSize: 12 } }, '重启一次 DSH 让新接口上线，再回来。'));
      if (!cfg) return h('div', { style: { padding: 20, opacity: 0.6, fontSize: 13 } }, '读取中…');

      const save = async (patch) => {
        const r = await api('PUT', '/__soma/voice', patch);
        if (r.ok) { setCfg(r.voice); setMsg('已保存 ✓'); load(); }
        else setMsg(r.error || '保存失败');
      };
      const preview = async (voiceId) => {
        setBusy(true); setMsg('试听中…');
        try {
          const r = await api('POST', '/__soma/tts', { text: '你好，能听清我的声音吗？', voice: voiceId });
          if (!r.ok) { setMsg('试听失败：' + (r.error || '未知')); return; }
          setMsg('');
          // 用语音单例：点两次试听不会叠两条声音（2026-12-02 修）
          await playVoice(r.url).catch(() => setMsg('浏览器挡了播放，再点一次'));
        } finally { setBusy(false); }
      };

      const voices = meta.voices || [];
      const isLocal = cfg.engine === 'local';
      const sec = (title, extra) => h('div', { style: { fontSize: 11, opacity: 0.6, margin: '16px 0 8px' } }, title, extra || '');
      const note = (text, tone) => h('div', {
        style: {
          fontSize: 11, lineHeight: 1.6, marginTop: 6,
          color: tone === 'bad' ? 'rgba(255,150,150,0.95)' : (tone === 'ok' ? 'rgba(122,199,176,0.9)' : 'rgba(255,210,160,0.9)'),
        },
      }, text);

      return h('div', { style: { flex: 1, overflow: 'auto', padding: '14px 18px', fontSize: 13 } },
        h('div', { style: { fontSize: 12, opacity: 0.65, lineHeight: 1.6, marginBottom: 6 } },
          '管她怎么出声。改完立即生效，不用重启。'),
        msg ? h('div', { style: { fontSize: 12, color: 'rgba(122,199,176,0.9)', marginBottom: 8 } }, msg) : null,

        // ① 引擎
        sec('引擎'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
          h('button', {
            onClick: () => save({ engine: 'edge' }),
            style: {
              border: 'none', borderRadius: 9, padding: '7px 14px', cursor: 'pointer', fontSize: 12,
              background: !isLocal ? 'rgba(91,141,239,0.85)' : 'rgba(255,255,255,0.08)',
              color: '#fff', fontWeight: !isLocal ? 600 : 400,
            },
          }, 'edge-tts（在线，现成可用）'),
          h('button', {
            onClick: () => save({ engine: 'local' }),
            style: {
              border: 'none', borderRadius: 9, padding: '7px 14px', cursor: 'pointer', fontSize: 12,
              background: isLocal ? 'rgba(255,190,120,0.8)' : 'rgba(255,255,255,0.08)',
              color: isLocal ? '#2a1a06' : '#fff', fontWeight: isLocal ? 600 : 400,
            },
          }, '本地模型'),
        ),
        isLocal ? note('⚠️ 本版只记录配置，还不能推理——切到这个引擎后她念不出声，会当场报错。'
          + '要出声先切回 edge-tts。', 'bad') : null,

        // ② 发音人（edge 时可用）
        sec('发音人（edge-tts 内置）'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 } },
          voices.map((v) => h('div', {
            key: v.id,
            style: {
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
              borderRadius: 10, padding: '8px 10px', cursor: 'pointer',
              border: cfg.voice === v.id ? '2px solid rgba(122,199,176,0.95)' : '1px solid rgba(255,255,255,0.12)',
              background: cfg.voice === v.id ? 'rgba(122,199,176,0.10)' : 'rgba(10,14,26,0.5)',
              opacity: isLocal ? 0.45 : 1,
            },
            onClick: () => { if (!isLocal) save({ voice: v.id }); },
          },
            h('div', { style: { minWidth: 0 } },
              h('div', { style: { fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, (v.tag ? '★ ' : '') + v.name),
              h('div', { style: { fontSize: 10, opacity: 0.45, marginTop: 2 } }, v.id),
            ),
            h('button', {
              onClick: (e) => { e.stopPropagation(); if (!busy && !isLocal) preview(v.id); },
              style: { border: '1px solid rgba(255,255,255,0.16)', background: 'transparent', color: 'inherit', borderRadius: 7, padding: '3px 8px', cursor: 'pointer', fontSize: 11, flexShrink: 0 },
            }, busy ? '…' : '试听'),
          )),
        ),
        !voices.length ? note('发音人列表没读到——host 可能还没重启。', 'bad') : null,

        // ③ 语速 / 音调
        sec('语气'),
        h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { fontSize: 12, opacity: 0.7 } }, '语速'),
            h('input', { style: { ...fieldStyle, width: 90 }, value: cfg.rate || '', placeholder: '+8%', onChange: (e) => setCfg({ ...cfg, rate: e.target.value }), onBlur: () => save({ rate: cfg.rate }) }),
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { fontSize: 12, opacity: 0.7 } }, '音调'),
            h('input', { style: { ...fieldStyle, width: 90 }, value: cfg.pitch || '', placeholder: '+4Hz', onChange: (e) => setCfg({ ...cfg, pitch: e.target.value }), onBlur: () => save({ pitch: cfg.pitch }) }),
          ),
        ),

        // ④ 每句回复念出来
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 16 } },
          h('button', {
            onClick: () => save({ enabled: !cfg.enabled }),
            style: {
              border: 'none', borderRadius: 9, padding: '7px 16px', cursor: 'pointer', fontSize: 12, fontWeight: 600,
              background: cfg.enabled ? 'rgba(122,199,176,0.85)' : 'rgba(255,255,255,0.08)', color: cfg.enabled ? '#08201a' : '#fff',
            },
          }, cfg.enabled ? '每句回复都念出来：开' : '每句回复都念出来：关'),
          note('', ''),
        ),

        // ⑤ 本地 TTS 模型
        sec('本地 TTS 模型（只记录，本版不推理）'),
        h('input', {
          style: fieldStyle,
          value: cfg.modelDir || '',
          placeholder: 'D:\\models\\GPT-SoVITS\\…（模型目录）',
          onChange: (e) => setCfg({ ...cfg, modelDir: e.target.value }),
          onBlur: () => save({ modelDir: cfg.modelDir }),
        }),
        cfg.modelDir
          ? (meta.modelDirOk ? note('✅ 目录存在', 'ok') : note('⚠️ 这个目录不存在', 'bad'))
          : note('填了也不会启动任何进程——它只是记下来，给你自己看。', ''),

        // ⑥ 语音识别模型
        sec('语音识别模型（只记录；真听写走 DSH 自带的 speech）'),
        h('input', {
          style: fieldStyle,
          value: cfg.asrModel || '',
          placeholder: '…\\ggml-small.bin（whisper 模型）',
          onChange: (e) => setCfg({ ...cfg, asrModel: e.target.value }),
          onBlur: () => save({ asrModel: cfg.asrModel }),
        }),
        cfg.asrModel
          ? (meta.asrModelOk ? note('✅ 文件存在', 'ok') : note('⚠️ 这个文件不存在', 'bad'))
          : note('面板里的麦克风按钮用的是 DSH 自带的语音识别，不走这里。', ''),

        // ⑦ 诊断
        sec('诊断'),
        h('div', { style: { fontSize: 11, lineHeight: 1.9, opacity: 0.7 } },
          h('div', {}, 'python：' + (meta.pythonPath || '未找到')),
          h('div', {}, 'tts.py：' + (meta.scriptOk ? '在' : '缺（包不完整）')),
          h('div', {}, '本地推理脚本：' + (meta.localEngineReady ? '在' : '本版没有')),
        ),
      );
    }

    // ── 视频/壁纸页：点一个就换，即时生效 ──
    function WallpaperPage({ onPick, canDelete }) {
      const [items, setItems] = useState([]);
      const [cur, setCur] = useState('');
      const [err, setErr] = useState('');
      const [msg, setMsg] = useState('');
      const [delAsk, setDelAsk] = useState('');
      const load = useCallback(async () => {
        const r = await jget('/__soma/assets');
        if (r.ok) setItems(r.items || []);
        else setErr(r.error || '接口没有响应——host 可能还没重启');
        const w = await jget('/__soma/wallpaper');
        // 无条件设：删掉当前壁纸后 src 会变空，这里也要跟着空
        if (w.ok) setCur((w.wallpaper && w.wallpaper.src) || '');
      }, []);
      useEffect(() => { load(); }, [load]);
      const pick = async (name) => {
        const r = await api('PUT', '/__soma/wallpaper', { name });
        if (r.ok) {
          setCur(r.wallpaper.src);
          setMsg('已换成 ' + name);
          if (onPick) onPick(r.wallpaper);
        } else setMsg(r.error || '切换失败');
      };
      // 删除要两段：第一下只是问，第二下才真删
      const del = async (name) => {
        if (delAsk !== name) { setDelAsk(name); setMsg('再点一次 × 就真的删掉「' + name + '」'); return; }
        setDelAsk('');
        const r = await api('DELETE', '/__soma/asset?name=' + encodeURIComponent(name));
        if (!r.ok) {
          const e = String(r.error || '');
          // 405 = host 还是旧版（刷新页面只换前端）—— 得说人话，别丢一句 method not allowed
          setMsg(e.includes('method not allowed')
            ? '删除没生效：DSH 主进程还是旧版。请**完整退出 DSH 再启动**（刷新页面不算）'
            : (e || '删除失败'));
          return;
        }
        const cleared = (r.cleared || []).includes('wallpaper');
        setMsg('已删 ' + name + (cleared ? '（它正是当前背景，已清空）' : ''));
        await load();
        if (onPick) onPick();
      };
      if (err) return h('div', { style: { padding: 20, fontSize: 13, color: 'rgba(255,150,150,0.95)', lineHeight: 1.7 } }, '读取失败：' + err);
      const vids = items.filter((it) => it.kind === 'video');
      const imgs = items.filter((it) => it.kind === 'image');
      const card = (it) => h('div', {
        key: it.name,
        onClick: () => pick(it.name),
        style: {
          position: 'relative', cursor: 'pointer', borderRadius: 12, overflow: 'hidden',
          border: cur.endsWith(it.name) ? '2px solid rgba(122,199,176,0.95)' : '1px solid rgba(255,255,255,0.12)',
          background: 'rgba(10,14,26,0.5)', padding: 8,
        },
      },
        it.kind === 'video'
          ? h('video', { src: assetUrl('asset:' + it.name), muted: true, loop: true, autoPlay: true, playsInline: true, style: { width: '100%', height: 92, objectFit: 'cover', borderRadius: 8, display: 'block' } })
          : h('img', { src: assetUrl('asset:' + it.name), style: { width: '100%', height: 92, objectFit: 'cover', borderRadius: 8, display: 'block' } }),
        h('div', { style: { fontSize: 10, opacity: 0.7, marginTop: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, it.name),
        canDelete ? h('div', {
          onClick: (e) => { e.stopPropagation(); del(it.name); },
          title: delAsk === it.name ? '再点一次确认删除' : '删除这个素材',
          style: {
            position: 'absolute', top: 6, right: 6, width: 20, height: 20, lineHeight: '18px',
            textAlign: 'center', borderRadius: 99, cursor: 'pointer', fontSize: 12, fontWeight: 700,
            background: delAsk === it.name ? 'rgba(255,90,90,0.92)' : 'rgba(0,0,0,0.55)',
            color: '#fff', border: '1px solid rgba(255,255,255,0.25)',
          },
        }, delAsk === it.name ? '!' : '×') : null,
      );
      return h('div', { style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px 18px', fontSize: 13 } },
        h('div', { style: { fontSize: 12, opacity: 0.65, marginBottom: 12, lineHeight: 1.6 } }, '点一个就换成它。视频会循环播放当背景。也可以直接把文件拖进来，会自动收进 assets/。'),
        !canDelete ? h('div', { style: { fontSize: 11, color: 'rgba(255,210,160,0.9)', marginBottom: 10 } },
          '删除按钮要等 DSH 重启后才会出现（刷新页面只换前端，换不了主进程）。') : null,
        h(DropZone, {
          accept: 'video/*,image/*,.mp4,.webm,.png,.jpg,.jpeg,.gif,.webp,.svg',
          label: '把视频或图片拖到这里（或点一下选文件），会自动收进 assets/',
          onImported: (files) => { load(); if (files.length === 1) pick(files[0].name); },
        }),
        msg ? h('div', { style: { fontSize: 12, color: 'rgba(122,199,176,0.9)', marginBottom: 10 } }, msg) : null,
        vids.length ? h('div', { style: { fontSize: 11, opacity: 0.6, marginBottom: 8 } }, '视频') : null,
        vids.length ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, marginBottom: 18 } }, vids.map(card)) : null,
        imgs.length ? h('div', { style: { fontSize: 11, opacity: 0.6, marginBottom: 8 } }, '图片') : null,
        imgs.length ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 } }, imgs.map(card)) : null,
        !items.length ? h('div', { style: { opacity: 0.5, fontSize: 12 } }, 'assets 目录里还没有视频或图片。') : null,
      );
    }

    /** 上传一个文件到 assets/（拖放用）。二进制走 body，文件名走头（URL 编码）。 */
    const uploadFile = async (file, retried = false) => {
      try {
        const headers = { 'X-Soma-Filename': encodeURIComponent(file.name || 'upload.bin') };
        if (file.type) headers['Content-Type'] = file.type;
        if (CSRF) headers['X-Soma-CSRF'] = CSRF;
        const res = await fetch('/__soma/upload', {
          method: 'POST', headers, body: file, cache: 'no-store', credentials: 'same-origin',
        });
        const data = await res.json();
        // 首屏竞态：token 还没回来 → 拉到再传一次（同 api 的处理）
        if (!retried && data && data.ok === false && typeof data.error === 'string' && data.error.includes('csrf')) {
          try {
            const st = await fetch('/__soma/state', { cache: 'no-store', credentials: 'same-origin' });
            const sj = await st.json();
            if (sj && sj.config && sj.config.csrf) {
              CSRF = sj.config.csrf;
              return uploadFile(file, true);
            }
          } catch { /* 重拉失败就按原错误返回 */ }
        }
        return data;
      } catch (e) {
        return { ok: false, error: String(e?.message ?? e) };
      }
    };

    /** 拖放 / 点选导入区（视频页与音乐页共用）。 */
    function DropZone({ accept, label, onImported }) {
      const [over, setOver] = useState(false);
      const [busy, setBusy] = useState(false);
      const [msg, setMsg] = useState('');
      const [bad, setBad] = useState('');
      const inputRef = useRef(null);

      const send = async (fileList) => {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        // 本地先挡超大文件（砚 2026-12-02）：服务端 413 常常到不了眼睛 ——
        // 响应先于请求体发完，浏览器只报「Failed to fetch」
        const MAXB = 200 * 1024 * 1024;
        const tooBig = files.filter((f) => Number(f.size) > MAXB);
        const okFiles = files.filter((f) => Number(f.size) <= MAXB);
        setBusy(true); setMsg(''); setBad('');
        // 错误要攒着一起报（砚 2026-12-02）：原来第二次 setBad 会把「太大」那句冲掉
        const bad = [];
        if (tooBig.length) {
          bad.push('太大（上限 200MB）：' + tooBig.map((f) => f.name + ' ' + (f.size / 1024 / 1024).toFixed(0) + 'MB').join('、'));
        }
        if (!okFiles.length) { setBad(bad.join('；')); setBusy(false); return; }
        const done = [];
        const fails = [];
        for (const f of okFiles) {
          const r = await uploadFile(f);
          if (r && r.ok && r.file) done.push(r.file);
          else fails.push((f.name || '文件') + '：' + ((r && r.error) || '上传失败'));
        }
        setBusy(false);
        setMsg(done.length ? '收好了 ' + done.length + ' 个：' + done.map((d) => d.name).join('、') : '');
        if (fails.length) bad.push(...fails);
        if (bad.length) setBad(bad.join('；'));
        if (done.length && onImported) onImported(done);
      };

      return h('div', {
        onDragOver: (e) => { e.preventDefault(); if (!over) setOver(true); },
        onDragLeave: (e) => { e.preventDefault(); setOver(false); },
        onDrop: (e) => {
          e.preventDefault(); setOver(false);
          if (!busy) send(e.dataTransfer && e.dataTransfer.files);
        },
        onClick: () => { if (!busy && inputRef.current) inputRef.current.click(); },
        style: {
          border: over ? '2px dashed rgba(122,199,176,0.95)' : '1px dashed rgba(255,255,255,0.22)',
          background: over ? 'rgba(122,199,176,0.10)' : 'rgba(10,14,26,0.35)',
          borderRadius: 12, padding: '14px 16px', marginBottom: 14, cursor: busy ? 'wait' : 'pointer', textAlign: 'center',
        },
      },
        h('input', {
          ref: inputRef, type: 'file', multiple: true, accept: accept || '',
          style: { display: 'none' },
          onChange: (e) => { send(e.target && e.target.files); if (e.target) e.target.value = ''; },
        }),
        h('div', { style: { fontSize: 12, opacity: 0.75 } },
          busy ? '导入中…' : (over ? '松手就收进来' : (label || '把文件拖到这里，或点一下选文件'))),
        msg ? h('div', { style: { fontSize: 11, color: 'rgba(122,199,176,0.9)', marginTop: 6 } }, msg) : null,
        bad ? h('div', { style: { fontSize: 11, color: 'rgba(255,150,150,0.95)', marginTop: 6 } }, bad) : null,
      );
    }

    // ── 音乐页：背景音乐（assets 里的音频，循环放；切 tab 不停）──
    /**
     * 背景音乐用的 audio —— 挂在 **window** 上的单例，不用模块变量。
     *
     * 为什么（2026-12-02 第三次修）：
     *   第一版用组件 useRef → 组件重挂就丢引用，旧的继续响。
     *   第二版改成模块级 `let BGM_AUDIO` → 但 DSH 有 client-plugin HMR，
     *   client.js 一被热更，模块作用域整个重建，`BGM_AUDIO` 又变回 null，
     *   而**旧模块创建的那个 audio 还在播** —— 新代码根本不知道它存在，
     *   按「停止」看到 null 就直接返回，什么也没停。
     *   挂到 window 上：模块怎么重建都指向同一个对象，旧 audio 永远停得掉。
     */
    function getBgmAudio() {
      if (window.__SOMA_BGM_AUDIO__) return window.__SOMA_BGM_AUDIO__;
      try {
        const a = new Audio();
        a.loop = true;
        a.preload = 'auto';
        window.__SOMA_BGM_AUDIO__ = a;
      } catch { return null; }
      return window.__SOMA_BGM_AUDIO__;
    }
    /** 彻底停掉背景音乐（切歌 / 清空 / 删除 / 停止按钮都用这一个出口）。 */
    function stopBgmAudio() {
      // ⚠️ 从 window 取，不是模块变量 —— HMR 之后模块重来，旧 audio 仍能被找到
      const a = window.__SOMA_BGM_AUDIO__;
      if (!a) return;
      try { a.pause(); a.currentTime = 0; } catch { /* ignore */ }
    }

    /**
     * 语音（试听 / 念话）用的 audio —— 同样挂 window，理由同上。
     * 和背景音乐**分开两个对象**：念话不该掐掉音乐，反过来也一样。
     */
    function getVoiceAudio() {
      // 上一句还在说就先掐掉（同一时刻只允许一条语音）
      if (window.__SOMA_VOICE_AUDIO__) {
        try { window.__SOMA_VOICE_AUDIO__.pause(); } catch { /* ignore */ }
      }
      try {
        window.__SOMA_VOICE_AUDIO__ = new Audio();
        window.__SOMA_VOICE_AUDIO__.preload = 'auto';
      } catch { return null; }
      return window.__SOMA_VOICE_AUDIO__;
    }
    /** 停掉当前语音（关开关 / 出错时用）。 */
    function stopVoiceAudio() {
      const a = window.__SOMA_VOICE_AUDIO__;
      if (!a) return;
      try { a.pause(); a.currentTime = 0; } catch { /* ignore */ }
    }
    /** 放一段语音：先掐掉上一条，再放这一条。返回播放的 promise（可能被浏览器拦）。 */
    function playVoice(url) {
      const a = getVoiceAudio();
      if (!a) return Promise.reject(new Error('浏览器不允许创建音频对象'));
      a.src = url;
      return a.play();
    }

    function MusicPage({ bgm, setBgm, bgmNote, canDelete }) {
      const [items, setItems] = useState([]);
      const [err, setErr] = useState('');
      const [msg, setMsg] = useState('');
      const [vol, setVol] = useState(() => (Number(bgm && bgm.volume) || 0.5));
      const [delAsk, setDelAsk] = useState('');
      const load = useCallback(async () => {
        const r = await jget('/__soma/assets');
        if (r.ok) setItems((r.items || []).filter((it) => it.kind === 'audio'));
        else setErr(r.error || '接口没有响应——host 可能还没重启');
      }, []);
      useEffect(() => { load(); }, [load]);
      useEffect(() => { setVol(Number(bgm && bgm.volume) || 0.5); }, [bgm && bgm.volume]);

      const put = async (patch) => {
        const r = await api('PUT', '/__soma/bgm', patch);
        if (r.ok) { setBgm(r.bgm); setMsg(''); }
        else setMsg(r.error || '保存失败');
      };
      // 删除要两段（同视频页）
      const del = async (name) => {
        if (delAsk !== name) { setDelAsk(name); setMsg('再点一次 × 就真的删掉「' + name + '」'); return; }
        setDelAsk('');
        const r = await api('DELETE', '/__soma/asset?name=' + encodeURIComponent(name));
        if (!r.ok) {
          const e = String(r.error || '');
          setMsg(e.includes('method not allowed')
            ? '删除没生效：DSH 主进程还是旧版。请**完整退出 DSH 再启动**（刷新页面不算）'
            : (e || '删除失败'));
          return;
        }
        const cleared = (r.cleared || []).includes('bgm');
        setMsg('已删 ' + name + (cleared ? '（它正是当前背景音乐，已停掉）' : ''));
        if (cleared) {
          try {
            const a = getBgmAudio();
            if (a) { a.pause(); a.removeAttribute('src'); }
          } catch { /* ignore */ }
          setBgm({ enabled: false, name: '', volume: (bgm && bgm.volume) || 0.5 });
        }
        await load();
      };
      // 拖动时实时改音量（不落盘），松手才写
      const onVol = (v) => {
        setVol(v);
        try { const a = getBgmAudio(); if (a) a.volume = Math.min(1, Math.max(0, v)); } catch { /* ignore */ }
      };

      if (err) return h('div', { style: { padding: 20, fontSize: 13, color: 'rgba(255,150,150,0.95)', lineHeight: 1.7 } }, '读取失败：' + err);

      const card = (it) => h('div', {
        key: it.name,
        onClick: () => put({ name: it.name }),
        style: {
          position: 'relative', cursor: 'pointer', borderRadius: 12, padding: '10px 12px',
          border: (bgm && bgm.name === it.name) ? '2px solid rgba(122,199,176,0.95)' : '1px solid rgba(255,255,255,0.12)',
          background: (bgm && bgm.name === it.name) ? 'rgba(122,199,176,0.10)' : 'rgba(10,14,26,0.5)',
        },
      },
        h('div', { style: { fontSize: 13, marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingRight: 22 } },
          (bgm && bgm.enabled && bgm.name === it.name ? '♫ ' : '♪ ') + it.name),
        h('div', { style: { fontSize: 10, opacity: 0.55 } }, ((it.bytes || 0) / 1024 / 1024).toFixed(1) + ' MB'),
        canDelete ? h('div', {
          onClick: (e) => { e.stopPropagation(); del(it.name); },
          title: delAsk === it.name ? '再点一次确认删除' : '删除这首',
          style: {
            position: 'absolute', top: 8, right: 8, width: 20, height: 20, lineHeight: '18px',
            textAlign: 'center', borderRadius: 99, cursor: 'pointer', fontSize: 12, fontWeight: 700,
            background: delAsk === it.name ? 'rgba(255,90,90,0.92)' : 'rgba(0,0,0,0.45)',
            color: '#fff', border: '1px solid rgba(255,255,255,0.22)',
          },
        }, delAsk === it.name ? '!' : '×') : null,
      );

      const has = !!(bgm && bgm.name);
      return h('div', { style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px 18px', fontSize: 13 } },
        h('div', { style: { fontSize: 12, opacity: 0.65, marginBottom: 12, lineHeight: 1.6 } },
          '把 mp3 / wav / ogg 拖进来就收好，点一个就循环当背景。切到别的页不会停。'),
        !canDelete ? h('div', { style: { fontSize: 11, color: 'rgba(255,210,160,0.9)', marginBottom: 10 } },
          '删除按钮要等 DSH 重启后才会出现（刷新页面只换前端，换不了主进程）。') : null,
        h(DropZone, {
          accept: 'audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac',
          label: '把歌拖到这里（或点一下选文件），会自动收进 assets/',
          // 只选中，不自动播（2026-12-02 修正）：拖进来就出声会吓人，而且 enabled 会持久化
          onImported: (files) => { load(); if (files.length === 1) put({ name: files[0].name }); },
        }),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' } },
          h('button', {
            onClick: () => put({ enabled: !(bgm && bgm.enabled) }),
            disabled: !has,
            style: {
              border: 'none', borderRadius: 9, padding: '7px 16px', cursor: has ? 'pointer' : 'not-allowed',
              background: has ? 'rgba(91,141,239,0.85)' : 'rgba(255,255,255,0.08)',
              color: '#fff', fontSize: 12, fontWeight: 600,
            },
          }, (bgm && bgm.enabled) ? '❚❚ 暂停' : '▶ 播放'),
          h('span', { style: { fontSize: 11, opacity: 0.6 } }, '音量'),
          h('input', {
            type: 'range', min: 0, max: 1, step: 0.05, value: vol, disabled: !has,
            style: { width: 140 },
            onChange: (e) => onVol(Number(e.target.value)),
            onMouseUp: () => put({ volume: vol }),
            onKeyUp: () => put({ volume: vol }),
          }),
          h('span', { style: { fontSize: 11, opacity: 0.75, minWidth: 34 } }, Math.round(vol * 100) + '%'),
          // 停止：任何时候都能点（播放中/暂停中都行），彻底切断，不只是暂停
          has ? h('button', {
            onClick: async () => {
              stopBgmAudio();                       // 先物理停，再落状态
              await put({ enabled: false, name: '' });
              setMsg('已停止');
            },
            title: '停掉背景音乐并取消选中',
            style: {
              border: '1px solid rgba(255,255,255,0.16)', background: 'transparent', color: 'inherit',
              borderRadius: 9, padding: '6px 14px', cursor: 'pointer', fontSize: 12,
            },
          }, '⏹ 停止') : null,
          !has ? h('span', { style: { fontSize: 11, opacity: 0.5 } }, '（先选一首）') : null,
        ),
        msg ? h('div', { style: { fontSize: 12, color: 'rgba(255,150,150,0.95)', marginBottom: 10 } }, msg) : null,
        bgmNote ? h('div', { style: { fontSize: 11, color: 'rgba(255,210,160,0.95)', marginBottom: 10 } }, bgmNote) : null,
        items.length
          ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 10 } }, items.map(card))
          : h('div', { style: { opacity: 0.5, fontSize: 12 } }, 'assets 目录里还没有音频文件。放进去刷新一下就出现。'),
      );
    }

    // ── 会话页：插件自己的会话，不进 DSH 左侧栏 ──
    function SessionsPage() {
      const [list, setList] = useState([]);
      const [cur, setCur] = useState(null);
      const [draft, setDraft] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const [showArchived, setShowArchived] = useState(false);
      const scroller = useRef(null);
      const load = useCallback(async () => {
        const r = await jget('/__soma/conversations');
        if (r.ok) setList(r.items || []);
        else setErr(r.error || '接口没有响应——host 可能还没重启');
      }, []);
      useEffect(() => { load(); }, [load]);
      useEffect(() => {
        const el = scroller.current;
        if (el) el.scrollTop = el.scrollHeight;
      }, [cur]);
      const open = async (id) => {
        const r = await jget('/__soma/conversation?id=' + encodeURIComponent(id));
        if (r.ok) setCur(r.item);
        else setErr('打开会话失败：' + (r.error || '未知错误'));
      };
      const create = async () => {
        setErr('');
        const r = await api('POST', '/__soma/conversations', { title: '新会话' });
        if (r.ok) { await load(); await open(r.item.id); }
        else setErr('新建失败：' + (r.error || '未知错误'));
      };
      const send = async () => {
        const t = draft.trim();
        if (!t || busy || !cur) return;
        setBusy(true); setDraft('');
        const r = await chatSend(cur.id, t);
        if (r.ok) {
          // 两种模式都同一条路：重新读一次会话，拿到刚落下的两条
          const fresh = await jget('/__soma/conversation?id=' + encodeURIComponent(cur.id));
          if (fresh.ok) setCur(fresh.item);
          await load();
        } else setErr(r.error || '发送失败');
        setBusy(false);
      };
      const archive = async (id, v) => {
        // 不能只看「发出去」：失败要让人知道（砚 2026-12-02：这就是上次「错误被吞」的残留）
        const r = await api('PUT', '/__soma/conversation?id=' + encodeURIComponent(id), { archived: v });
        if (!r.ok) { setErr((v ? '归档失败：' : '取消归档失败：') + (r.error || '未知错误')); return; }
        setErr('');
        await load();
        if (cur && cur.id === id) setCur({ ...cur, archived: v });
      };
      const del = async (id) => {
        const r = await api('DELETE', '/__soma/conversation?id=' + encodeURIComponent(id));
        if (!r.ok) { setErr('删除失败：' + (r.error || '未知错误')); return; }
        setErr('');
        await load();
        if (cur && cur.id === id) setCur(null);
      };
      const shown = list.filter((c) => (showArchived ? c.archived : !c.archived));
      return h('div', { style: { flex: 1, minHeight: 0, display: 'flex', fontSize: 13 } },
        // 左：会话列表
        h('div', { style: { width: 190, flexShrink: 0, borderRight: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', minHeight: 0 } },
          h('div', { style: { padding: '10px 10px 6px', display: 'flex', gap: 6 } },
            h('button', { onClick: create, style: { flex: 1, border: 'none', borderRadius: 8, padding: '6px 0', cursor: 'pointer', background: 'rgba(91,141,239,0.85)', color: '#fff', fontSize: 12, fontWeight: 600 } }, '＋ 新会话'),
            h('button', { onClick: () => setShowArchived(!showArchived), title: '看归档', style: { border: '1px solid rgba(255,255,255,0.14)', background: 'transparent', color: 'inherit', borderRadius: 8, padding: '6px 8px', cursor: 'pointer', fontSize: 11 } }, showArchived ? '收' : '档')),
          h('div', { style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '4px 6px' } },
            shown.length === 0
              ? h('div', { style: { padding: 10, fontSize: 11, opacity: 0.45 } }, showArchived ? '没有归档的会话' : '还没有会话')
              : shown.map((c) => h('div', {
                  key: c.id,
                  onClick: () => open(c.id),
                  style: {
                    padding: '7px 8px', borderRadius: 8, cursor: 'pointer', marginBottom: 3,
                    background: cur && cur.id === c.id ? 'rgba(91,141,239,0.18)' : 'transparent',
                  },
                },
                  h('div', { style: { fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, c.title || '新会话'),
                  h('div', { style: { fontSize: 10, opacity: 0.45, marginTop: 2 } },
                    (c.backend === 'session' ? '接入' : '内置') + ' · ' + (c.count || 0) + ' 条 · ' + new Date(c.updatedAt || 0).toLocaleDateString('zh-CN')),
                )),
          ),
        ),
        // 右：对话
        h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 } },
          cur
            ? h('div', { style: { padding: '8px 14px', borderBottom: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', gap: 8 } },
                h('span', { style: { flex: 1, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, cur.title || '新会话'),
                h('button', { onClick: () => archive(cur.id, !cur.archived), style: { border: '1px solid rgba(255,255,255,0.14)', background: 'transparent', color: 'inherit', borderRadius: 7, padding: '3px 9px', cursor: 'pointer', fontSize: 11 } }, cur.archived ? '取出' : '归档'),
                h('button', { onClick: () => del(cur.id), style: { border: 'none', background: 'transparent', color: 'rgba(255,120,120,0.8)', borderRadius: 7, padding: '3px 6px', cursor: 'pointer', fontSize: 11 } }, '删除'))
            : h('div', { style: { padding: '10px 14px', borderBottom: '1px solid rgba(255,255,255,0.08)', fontSize: 12, opacity: 0.5 } }, '左边选一个会话，或点「＋ 新会话」'),
          h('div', { ref: scroller, style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 } },
            cur && (cur.messages || []).length === 0
              ? h('div', { style: { margin: 'auto', fontSize: 12, opacity: 0.4 } }, '（空）')
              : cur ? (cur.messages || []).map((m, i) => h('div', {
                  key: i,
                  style: {
                    alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                    maxWidth: '78%', padding: '7px 11px', borderRadius: 12, fontSize: 13, lineHeight: 1.65,
                    whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                    background: m.role === 'user' ? 'rgba(91,141,239,0.32)' : 'rgba(255,255,255,0.07)',
                  },
                }, m.content)) : null,
          ),
          h('div', { style: { padding: '8px 12px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', gap: 8 } },
            h('input', {
              style: { ...fieldStyle, flex: 1 },
              value: draft,
              disabled: !cur || busy,
              placeholder: cur ? '说点什么…（Enter 发送）' : '先选个会话',
              onChange: (e) => setDraft(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } },
            }),
            h('button', { onClick: send, disabled: !cur || busy || !draft.trim(), style: { border: 'none', borderRadius: 9, padding: '0 16px', cursor: 'pointer', background: 'rgba(91,141,239,0.85)', color: '#fff', fontSize: 12, fontWeight: 600 } }, busy ? '…' : '发送')),
        ),
      );
    }

    // ── 记忆源页：接哪套记忆体系（含检测结果）──
    function MemorySourcePage() {
      const [data, setData] = useState(null);
      const [err, setErr] = useState('');
      const [msg, setMsg] = useState('');
      // 对话意识：第一选择是「谁在说这个屋子里的话」
      const [consc, setConsc] = useState(null);
      const [canSession, setCanSession] = useState(false);
      const [dshList, setDshList] = useState([]);
      const [selSid, setSelSid] = useState('');
      // 身体是否接在身上（false = 冻结）
      const [attached, setAttached] = useState(true);
      const load = useCallback(async () => {
        const r = await jget('/__soma/memory-sources');
        if (r.ok) setData(r);
        else setErr(r.error || '接口没有响应——host 可能还没重启');
      }, []);
      useEffect(() => { load(); }, [load]);
      // 意识来源 + 可接入的 DSH 会话
      useEffect(() => {
        jget('/__soma/consciousness').then((r) => {
          if (r.ok) { setConsc(r.current); setCanSession(!!r.canSession); setSelSid((r.current && r.current.sessionId) || ''); }
        });
        jget('/__soma/sessions').then((r) => { if (r.ok) setDshList(r.sessions || []); });
        jget('/__soma/attach').then((r) => { if (r.ok) setAttached(!!r.attached); });
      }, []);
      const toggleAttach = async () => {
        const next = !attached;
        const r = await api('PUT', '/__soma/attach', { attached: next });
        if (r.ok) {
          setAttached(!!r.attached);
          setMsg(next ? '身体接上了：时间重新开始走' : '身体卸下了：状态冻结，数据原样留着');
        } else setMsg('切换失败：' + (r.error || '未知错误'));
      };
      const setMode = async (mode, sessionId) => {
        const sid = sessionId !== undefined ? sessionId : (consc && consc.sessionId) || '';
        if (mode === 'session' && !sid) { setMsg('先在右边选一个 DSH 会话'); return; }
        const r = await api('PUT', '/__soma/consciousness', { mode, sessionId: sid });
        if (r.ok) {
          setConsc(r.current);
          setSelSid((r.current && r.current.sessionId) || '');
          setMsg(r.current.mode === 'session'
            ? '已接入：房间的话会投给它，内置人设 / API / 记忆全部冻结'
            : '已切回内置意识：恢复用「接入」页的模型和下面的记忆源');
        } else setMsg('切换失败：' + (r.error || '未知错误'));
      };
      const pick = async (src) => {
        // 外部源（cortex / affection）要安全闸。点它 = 她自己同意只读借用 → 直接开闸。
        const mustGate = src.id === 'cortex' || src.id === 'affection';
        if (mustGate && !data.allowExternal) {
          const g = await api('PUT', '/__soma/memory-gate', { allowExternal: true });
          if (!g.ok) { setMsg('打不开安全闸：' + (g.error || '未知错误')); return; }
          setData((d) => ({ ...d, allowExternal: true }));
        }
        if (!src.available) {
          setMsg('「' + src.name + '」不可用');
          return;
        }
        const r = await api('PUT', '/__soma/memory-source', { source: src.id });
        if (r.ok) {
          setData((d) => ({ ...d, current: r.current }));
          setMsg(r.current === 'builtin' || r.current === 'none'
            ? '已切到「' + src.name + '」'
            : '已切到「' + src.name + '」（只读：读她的人设和核心记忆，不会改对方）');
        }
        else setMsg('切换失败：' + (r.error || '未知错误'));
      };
      // 第二个开关：允许读「所有 profile 共用的」情感记忆（默认关）
      const toggleShared = async () => {
        const next = !data.allowSharedAffection;
        const r = await api('PUT', '/__soma/memory-shared', { allowSharedAffection: next });
        if (r.ok) {
          setData((d) => ({ ...d, allowSharedAffection: r.allowSharedAffection }));
          setMsg(r.allowSharedAffection
            ? '已允许读取共用情感记忆 —— 注意：那份不分 profile，其他人格也能读到同样的内容'
            : '已关闭共用情感记忆');
        } else setMsg('改共用开关失败：' + (r.error || '未知错误'));
      };
      // 安全闸：默认关；打开后允许本 profile 只读地借用外部记忆体系
      const toggleGate = async () => {
        const next = !data.allowExternal;
        const r = await api('PUT', '/__soma/memory-gate', { allowExternal: next });
        if (r.ok) {
          setData((d) => ({ ...d, allowExternal: r.allowExternal }));
          setMsg(r.allowExternal
            ? '安全闸已打开：现在可以只读地读 cortex / affection 的人设与核心记忆（不改、不写）'
            : '安全闸已关闭：外部记忆一律读不到');
        } else setMsg('改闸失败：' + (r.error || '未知错误'));
      };
      if (err) return h('div', { style: { padding: 20, fontSize: 13, color: 'rgba(255,150,150,0.95)' } }, '读取失败：' + err);
      if (!data) return h('div', { style: { padding: 20, opacity: 0.6, fontSize: 13 } }, '检测中…');
      const C = consc || { mode: 'embedded', sessionId: '' };
      const badgeOn = { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(122,199,176,0.85)', color: '#08201a' };
      return h('div', { style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px 18px', fontSize: 13 } },

        // ── 对话意识（第一选择：谁在说话）──
        h('div', { style: { marginBottom: 20 } },
          h('div', { style: { fontSize: 13, fontWeight: 700, marginBottom: 4 } }, '对话意识 · 谁在说这个屋子里的话'),
          h('div', { style: { fontSize: 11, opacity: 0.62, lineHeight: 1.7, marginBottom: 10 } },
            '内置 = 插件自己调「接入」页的模型来说，记忆用下面的内置记忆源。完全隔离，给只想玩玩的场合。',
            h('br'),
            '接入 = 把话投给一个 DSH 会话，由那个会话（自己的人设、记忆、工具）来答。内置人设、API、记忆全部冻结 —— 它们不是那条会话的一部分。'),

          // 内置
          h('div', {
            onClick: () => setMode('embedded'),
            style: {
              cursor: 'pointer', marginBottom: 8, padding: '11px 14px', borderRadius: 12,
              border: C.mode !== 'session' ? '2px solid rgba(122,199,176,0.9)' : '1px solid rgba(255,255,255,0.10)',
              background: C.mode !== 'session' ? 'rgba(122,199,176,0.10)' : 'rgba(10,14,26,0.4)',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('span', { style: { fontSize: 13, fontWeight: 600 } }, '内置意识（隔离）'),
              C.mode !== 'session' ? h('span', { style: badgeOn }, '当前') : null),
            h('div', { style: { fontSize: 11, opacity: 0.6, marginTop: 4, lineHeight: 1.6 } },
              '自带一套人格。内置记忆是它自己的，和外部的 cortex 完全隔离 —— 怎么玩都不会写进别人的记忆体系。')),

          // 接入
          h('div', {
            style: {
              padding: '11px 14px', borderRadius: 12,
              border: C.mode === 'session' ? '2px solid rgba(122,199,176,0.9)' : '1px solid rgba(255,255,255,0.10)',
              background: C.mode === 'session' ? 'rgba(122,199,176,0.10)' : 'rgba(10,14,26,0.4)',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('span', { style: { fontSize: 13, fontWeight: 600 } }, '接入 DSH 会话（她的意识）'),
              C.mode === 'session' ? h('span', { style: badgeOn }, '当前') : null,
              !canSession ? h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,120,120,0.2)', color: 'rgba(255,150,150,0.9)' } }, '这个 DSH 不支持') : null),
            h('div', { style: { fontSize: 11, opacity: 0.6, marginTop: 4, marginBottom: 8, lineHeight: 1.6 } },
              '房间的每句话都投给它，回答从那边的回答里摘回来。它记得的就是它记得的，插件不替它记、也不替它改。'),
            dshList.length === 0
              ? h('div', { style: { fontSize: 11, opacity: 0.5 } }, '还没读到会话 —— DSH 里至少要有一个会话')
              : h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                  h('select', {
                    value: selSid,
                    onChange: (e) => setSelSid(e.target.value),
                    disabled: !canSession,
                    style: { flex: 1, minWidth: 0, fontSize: 12, padding: '6px 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(10,14,26,0.6)', color: 'inherit' },
                  },
                    h('option', { value: '' }, '选一个 DSH 会话…'),
                    dshList.map((s) => h('option', { key: s.id, value: s.id },
                      (s.title || s.id).slice(0, 24) + (s.cwd ? ' · ' + String(s.cwd).split(/[\\/]/).filter(Boolean).slice(-1)[0] : ''))),
                  ),
                  h('button', {
                    onClick: () => setMode('session', selSid),
                    disabled: !canSession || !selSid,
                    style: { border: 'none', borderRadius: 9, padding: '7px 14px', cursor: (!canSession || !selSid) ? 'default' : 'pointer', background: (!canSession || !selSid) ? 'rgba(122,199,176,0.25)' : 'rgba(122,199,176,0.85)', color: '#08201a', fontSize: 12, fontWeight: 700 },
                  }, '接入'),
                ),
            C.mode === 'session' ? h('div', { style: { fontSize: 11, color: 'rgba(255,200,140,0.85)', marginTop: 8, lineHeight: 1.6 } },
              '已接入 —— 内置人设页现在是冷冻状态；「接入」页的 API 不会再用；下面的内部记忆源不影响这个房间。') : null),

          // 接上 / 卸下：身体自己的开关，和「谁在说话」是两件事
          h('div', {
            style: {
              marginTop: 8, padding: '10px 14px', borderRadius: 12,
              border: attached ? '1px solid rgba(255,255,255,0.10)' : '1px solid rgba(255,200,140,0.55)',
              background: attached ? 'rgba(10,14,26,0.4)' : 'rgba(255,200,140,0.07)',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('span', { style: { fontSize: 12, fontWeight: 600 } }, '身体'),
              attached
                ? h('span', { style: badgeOn }, '接上')
                : h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,200,140,0.85)', color: '#2a1a05' } }, '已卸下 · 冻结')),
            h('div', { style: { fontSize: 11, opacity: 0.6, marginTop: 4, marginBottom: 8, lineHeight: 1.6 } },
              '卸下不是删除：时间停住，激素和刚碰过的东西都留在原地；接上时从冻结点继续，不补算空档。'),
            h('button', {
              onClick: toggleAttach,
              style: {
                border: 'none', borderRadius: 9, padding: '6px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600,
                background: attached ? 'rgba(255,200,140,0.22)' : 'rgba(122,199,176,0.85)',
                color: attached ? 'rgba(255,220,170,0.95)' : '#08201a',
              },
            }, attached ? '卸下' : '接上'),
          ),
        ),

        h('div', { style: { fontSize: 12, opacity: 0.65, lineHeight: 1.6, marginBottom: 14 } }, '内置意识说话时，会从哪套记忆里想起事情。点 cortex / affection 就等于她自己同意只读借用 —— 不会改、不会写，随时可以关掉。'),

        // ── 安全闸（默认关）──
        h('div', {
          style: {
            marginBottom: 16, padding: '12px 14px', borderRadius: 12,
            border: data.allowExternal ? '1px solid rgba(255,190,120,0.55)' : '1px solid rgba(255,255,255,0.10)',
            background: data.allowExternal ? 'rgba(255,190,120,0.08)' : 'rgba(10,14,26,0.4)',
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
            h('input', {
              type: 'checkbox', checked: !!data.allowExternal, onChange: toggleGate,
              style: { width: 16, height: 16, cursor: 'pointer' },
            }),
            h('span', { style: { fontSize: 13, fontWeight: 600 } }, '允许读取外部记忆'),
            data.allowExternal
              ? h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,190,120,0.9)', color: '#2a1a05' } }, '已打开')
              : h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.7)' } }, '默认关')),
          h('div', { style: { fontSize: 11, opacity: 0.65, marginTop: 6, lineHeight: 1.7 } },
            '打开后，这个人格可以**只读**地借用别人的记忆体系（点下面的卡片会自动打开）：',
            h('br'),
            '· cortex —— 取最新一版人设 + 重要度最高的几条记忆（SQLite 以只读模式打开，写会被数据库拒绝）',
            h('br'),
            '· affection —— 取关系与最近几条心事（只读文件）',
            h('br'),
            '**不改、不写、不回灌**。关掉闸门立刻失效。')),

        // ── 第二个开关：共用情感记忆（只有打开安全闸后才有意义）──
        h('div', {
          style: {
            marginBottom: 16, padding: '12px 14px', borderRadius: 12,
            border: data.allowSharedAffection ? '1px solid rgba(255,160,160,0.55)' : '1px solid rgba(255,255,255,0.10)',
            background: data.allowSharedAffection ? 'rgba(255,160,160,0.08)' : 'rgba(10,14,26,0.4)',
            opacity: data.allowExternal ? 1 : 0.55,
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
            h('input', {
              type: 'checkbox', checked: !!data.allowSharedAffection,
              onChange: data.allowExternal ? toggleShared : null,
              disabled: !data.allowExternal,
              style: { width: 16, height: 16, cursor: data.allowExternal ? 'pointer' : 'not-allowed' },
            }),
            h('span', { style: { fontSize: 13, fontWeight: 600 } }, '也允许读「共用的」情感记忆'),
            data.allowSharedAffection
              ? h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,160,160,0.9)', color: '#2a0505' } }, '已打开')
              : h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.7)' } }, '默认关')),
          h('div', { style: { fontSize: 11, opacity: 0.65, marginTop: 6, lineHeight: 1.7 } },
            'dsh-affection-memory 把数据写在共用目录、**不分 profile**。',
            h('br'),
            '打开这项 = 本 profile 也读那一份 —— 也就是说，**其他人格看到的心事，这个人格也会看到**。',
            h('br'),
            '做多人格实验时建议保持关闭。需要先打开上面的安全闸。')),

        (data.sources || []).map((src) => {
          const on = data.current === src.id;
          return h('div', {
            key: src.id,
            onClick: () => pick(src),
            style: {
              cursor: 'pointer', marginBottom: 10, padding: '12px 14px', borderRadius: 12,
              border: on ? '2px solid rgba(122,199,176,0.9)' : '1px solid rgba(255,255,255,0.10)',
              background: on ? 'rgba(122,199,176,0.10)' : 'rgba(10,14,26,0.4)',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('span', { style: { fontSize: 13, fontWeight: 600 } }, src.name),
              on ? h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(122,199,176,0.85)', color: '#08201a' } }, '当前') : null,
              src.canRead ? null : h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,190,120,0.25)', color: 'rgba(255,210,160,0.95)' } }, '只识别不接入'),
              !src.available ? h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 5, background: 'rgba(255,120,120,0.2)', color: 'rgba(255,150,150,0.9)' } }, '不可用') : null),
            src.detail ? h('div', { style: { fontSize: 11, opacity: 0.6, marginTop: 5, wordBreak: 'break-all' } }, src.detail) : null,
            src.note ? h('div', { style: { fontSize: 11, color: 'rgba(255,200,140,0.8)', marginTop: 4 } }, src.note) : null,
          );
        }),
        msg ? h('div', { style: { fontSize: 12, opacity: 0.75, marginTop: 6 } }, msg) : null,
      );
    }
    // ── 主页面 ──
    function SomaPage(props) {
      const [tab, setTab] = useState('home');
      const [view, setView] = useState(null);
      const [err, setErr] = useState('');
      const [chat, setChat] = useState([]);
      const [draft, setDraft] = useState('');
      const [busy, setBusy] = useState(false);
      // 语音：开关状态从 /__soma/voice 读（默认关），打开后她每句回复都念出来
      const [ttsOn, setTtsOn] = useState(false);
      const [ttsNote, setTtsNote] = useState('');
      // 背景音乐：挂在 window 上的单例（window.__SOMA_BGM_AUDIO__）；
      // 语音是另一个（window.__SOMA_VOICE_AUDIO__）。两者都不走模块变量——
      // HMR 会把模块作用域整个重建，模块变量会归零，而旧 audio 还在播。
      const [bgm, setBgm] = useState({ enabled: false, name: '', volume: 0.5 });
      const [bgmNote, setBgmNote] = useState('');
      const scroller = useRef(null);
      // config 由 host 通过 /__soma/state 带出来（slot factory 不传单例配置）
      // 房间对话同步到哪个会话（顶部下拉里选；空 = 自动用/建「房间对话」）
      const [roomConv, setRoomConv] = useState(() => {
        try { return localStorage.getItem('soma-room-conv') || ''; } catch { return ''; }
      });
      const [convList, setConvList] = useState([]);
      // 对话意识来源：embedded（插件自己说）/ session（投给指定 DSH 会话）
      const [cons, setCons] = useState({ mode: 'embedded', sessionId: '' });
      const [consLabel, setConsLabel] = useState('');   // 接入的会话标题（列表里那份）
      const cfg = (view && view.config) || props?.config || {};
      // host 的能力清单（旧 host 不会下发 → 当空数组处理，按钮就不显示，不会点出 405）
      const features = (view && view.features) || [];
      const canDelete = features.includes('delete-asset');

      // 读一次语音配置（默认关；用户打开过就记住）
      useEffect(() => {
        jget('/__soma/voice').then((r) => {
          if (r && r.ok && r.voice) setTtsOn(!!r.voice.enabled);
        }).catch(() => undefined);
      }, []);

      // 背景音乐：读配置 + 同步播放。audio 对象挂在主组件上，所以切 tab 不会停。
      useEffect(() => {
        jget('/__soma/bgm').then((r) => {
          if (r && r.ok && r.bgm) setBgm(r.bgm);
        }).catch(() => undefined);
      }, []);
      useEffect(() => {
        const a = getBgmAudio();
        if (!a) return;
        a.volume = Math.min(1, Math.max(0, Number(bgm.volume) || 0.5));

        // 没有选中任何一首 → 停掉（同一个出口，不留残响）
        if (!bgm.name) { stopBgmAudio(); return; }

        const want = assetUrl('asset:' + bgm.name);
        if (a.getAttribute('src') !== want) {
          // 换歌：先停，再换源，再 load —— 少了 load() 有些浏览器不会真的切断旧流
          try {
            a.pause();
            a.src = want;
            a.load();
          } catch { return; }
        }
        if (bgm.enabled) {
          // ⚠️ 不能静默吞：被浏览器挡了自动播放时，用户会以为「选上了却没声」（砚 2026-12-02）
          const p = a.play();
          if (p && typeof p.then === 'function') {
            p.then(() => setBgmNote('')).catch(() => setBgmNote('浏览器挡了自动播放 —— 去「音乐」页点一下 ▶'));
          }
        }
        else { try { a.pause(); } catch { /* ignore */ } }
      }, [bgm.name, bgm.enabled, bgm.volume]);

      // ⚠️ 只在「页面真的要关/刷新」时停，**不在组件卸载时停**。
      //    2026-12-02 自检发现：侧栏切 panel 会让组件卸载，写在 cleanup 里会把音乐掐断，
      //    和界面上「切到别的页不会停」的承诺矛盾。
      useEffect(() => {
        const onUnload = () => { try { if (window.__SOMA_BGM_AUDIO__) window.__SOMA_BGM_AUDIO__.pause(); } catch { /* ignore */ } };
        window.addEventListener('beforeunload', onUnload);
        return () => window.removeEventListener('beforeunload', onUnload);
      }, []);

      // 念一句：POST /__soma/tts 拿 url → <audio> 播
      const speak = useCallback(async (text) => {
        if (!text) return;
        try {
          setTtsNote('合成中…');
          const r = await api('POST', '/__soma/tts', { text: String(text).slice(0, 600) });
          if (!r.ok) { setTtsNote('语音失败：' + (r.error || '未知')); return; }
          setTtsNote('');
          // 语音单例：上一条自动掐掉，不会两条一起说（2026-12-02 修）
          await playVoice(r.url).catch((e) => setTtsNote('浏览器挡了自动播放：' + ((e && e.message) || e)));
        } catch (e) { setTtsNote('语音出错：' + ((e && e.message) || e)); }
      }, []);

      // 开关：写回后端（enabled），并立刻试念一句让人听到
      const toggleTts = useCallback(async () => {
        const next = !ttsOn;
        setTtsOn(next);
        try {
          const r = await api('PUT', '/__soma/voice', { enabled: next });
          if (!r.ok) { setTtsOn(!next); setTtsNote('开关没存上：' + (r.error || '未知')); return; }
          if (next) { setTtsNote('开着呢，她每句回复都会念'); speak('我在。'); }
          else { setTtsNote('已关'); stopVoiceAudio(); }
        } catch (e) { setTtsOn(!next); setTtsNote('开关出错：' + ((e && e.message) || e)); }
      }, [ttsOn, speak]);


      const poll = useCallback(async () => {
        const r = await jget(`${API}/state`);
        if (r?.ok) {
          setView(r);
          if (r && r.config && r.config.csrf) CSRF = r.config.csrf;
          setErr('');
          // 会话列表顺带刷新（房间顶部下拉要用 —— 会话页新建的会话也会出现在这里）
          const cl = await jget('/__soma/conversations');
          if (cl && cl.ok) setConvList(cl.items || []);
          // 对话意识来源：决定房间这句话是插件自己答，还是投给某个 DSH 会话
          const cs = await jget('/__soma/consciousness');
          if (cs && cs.ok) {
            const c = cs.current || { mode: 'embedded', sessionId: '' };
            setCons(c);
            if (c.mode === 'session' && c.sessionId) {
              const sl = await jget('/__soma/sessions');
              if (sl && sl.ok) {
                const hit = (sl.sessions || []).find((x) => x.id === c.sessionId);
                setConsLabel(hit ? (hit.title || hit.id) : '');
              }
            } else setConsLabel('');
          }
        } else {
          setErr(r?.error || '读取失败');
        }
      }, []);

      // 切到某个会话时，把它的历史也拉进房间（两边看起来同步）
      useEffect(() => {
        if (!roomConv) { setChat([]); return; }
        jget('/__soma/conversation?id=' + encodeURIComponent(roomConv)).then((r) => {
          if (!r || !r.ok) { setChat((c) => [...c, { role: 'err', text: '载入会话失败：' + (r?.error || '未知错误'), at: Date.now() }]); return; }
          if (r && r.ok && r.item) {
            setChat((r.item.messages || []).map((m) => ({
              role: m.role === 'user' ? 'me' : 'soma',
              text: m.content,
              at: m.at || Date.now(),
            })));
          }
        });
      }, [roomConv]);
      useEffect(() => {
        poll();
        const t = setInterval(poll, 10000);
        return () => clearInterval(t);
      }, [poll]);

      useEffect(() => {
        const el = scroller.current;
        if (el) el.scrollTop = el.scrollHeight;
      }, [chat]);

      // 沉浸换肤：本面板挂载期间把整个应用切成「星空深色」；切走立刻还原。
      // 覆盖 DSH 的主题 token（背景/文字/边框全盖），所以浅色主题下也会变深。
      // 纯 DOM style 注入，卸载即移除，天然可回滚。
      useEffect(() => {
        let el = null;
        try {
          el = document.createElement('style');
          el.setAttribute('data-soma-immersive', '');
          el.textContent = [
            'html,body{',
            'background:radial-gradient(ellipse 90% 70% at 28% 12%, #1d2947 0%, #131a30 42%, #0b0e19 100%) !important;',
            'background-attachment:fixed !important;}',
            '#root,#root>div,#root>div>div,#root>div>div>div{background-color:transparent !important;}',
            ':root,body{',
            '--dsw-alias-bg-base:#0b0e19 !important;',
            '--dsw-alias-bg-layer-1:rgba(18,24,44,0.72) !important;',
            '--dsw-alias-bg-layer-2:rgba(24,30,52,0.78) !important;',
            '--dsw-alias-bg-overlay:#1a2135 !important;',
            '--dsw-alias-border-l1:rgba(150,180,255,0.14) !important;',
            '--dsw-alias-border-l2:rgba(150,180,255,0.22) !important;',
            '--dsw-alias-brand-primary:#6b9bff !important;',
            '--dsw-alias-label-primary:#e6eaf2 !important;',
            '--dsw-alias-label-secondary:rgba(230,234,242,0.72) !important;',
            '--dsw-alias-state-idle-primary:rgba(230,234,242,0.45) !important;',
            '--dsw-specific-sidebar-fill:rgba(16,22,42,0.62) !important;',
            '}',
            // 有些按钮/徽标硬编码了白底，不跟 token 走 —— 单独兜底
            '#root button,#root [role=button]{',
            'background-color:rgba(28,36,60,0.92) !important;',
            'color:#e6eaf2 !important;',
            'border-color:rgba(150,180,255,0.16) !important;',
            '}',
          ].join('');
          document.head.appendChild(el);
        } catch { /* 注入失败不致命，页面照常可用 */ }
        return () => { try { if (el) el.remove(); } catch { /* ignore */ } };
      }, []);

      // 房间对话：真的调模型（先拿/建一个房间专用会话）
      const send = async () => {
        const text = draft.trim();
        if (!text || busy) return;
        setBusy(true);
        setChat((c) => [...c, { role: 'me', text, at: Date.now() }]);
        setDraft('');
        try {
          let convId = roomConv;
          // 来源要对得上：内置会话不该被当成接入会话的分身，反过来也一样。
          // 房间换了意识来源就自动开一条新的，旧的那条留在「会话」页里当历史。
          const curMeta = convList.find((c) => c.id === convId);
          const mismatch = curMeta && (cons.mode === 'session' ? curMeta.backend !== 'session' : curMeta.backend === 'session');
          if (!convId || mismatch) {
            const c = await api('POST', '/__soma/conversations', {
              title: cons.mode === 'session' ? '接入对话' : '房间对话',
              backend: cons.mode === 'session' ? 'session' : 'embedded',
              sessionId: cons.mode === 'session' ? cons.sessionId : '',
            });
            if (c.ok) { convId = c.item.id; setRoomConv(convId); try { localStorage.setItem('soma-room-conv', convId); } catch { /* ignore */ } }
            else { setChat((c2) => [...c2, { role: 'err', text: '开新会话失败：' + (c.error || '未知错误'), at: Date.now() }]); setBusy(false); return; }
          }
          const r = await chatSend(convId, text);
          if (r.ok) {
            setChat((c) => [...c, { role: 'soma', text: r.reply, at: Date.now() }]);
            if (ttsOn) speak(r.reply);   // 开关开着：她每句回复都念出来
          }
          else setChat((c) => [...c, { role: 'err', text: r.error || '发送失败', at: Date.now() }]);
          poll();
        } catch (e) {
          setChat((c) => [...c, { role: 'err', text: String(e?.message ?? e), at: Date.now() }]);
        }
        setBusy(false);
      };

      const n = view?.numbers;
      const wallpaper = cfg.wallpaper || { kind: 'gradient' };
      const model = cfg.model || { kind: 'none' };

      // 房间页是「场景」，固定深色玻璃；数据页是「仪表盘」，跟随宿主主题。
      const isData = tab === 'data';

      const shell = {
        position: 'relative',
        // 浮起来：留一圈边距，圆角和玻璃才看得出来
        height: 'calc(100% - 20px)',
        margin: 10,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: 20,
        border: '1px solid ' + (isData ? 'var(--dsw-alias-border-l1, rgba(128,128,128,0.18))' : 'rgba(255,255,255,0.07)'),
        background: isData
          ? 'var(--dsw-alias-bg-layer-1, #1a1f2b)'
          : 'linear-gradient(165deg, rgba(24,30,50,0.55) 0%, rgba(14,18,32,0.66) 100%)',
        // 玻璃质感 + 柔光边（外面那圈蓝框就是它，收细收淡）
        backdropFilter: 'blur(18px) saturate(1.25)',
        WebkitBackdropFilter: 'blur(18px) saturate(1.25)',
        boxShadow: isData
          ? '0 1px 2px rgba(0,0,0,0.18)'
          : '0 24px 70px rgba(0,0,0,0.42), 0 0 0 1px rgba(255,255,255,0.04) inset, 0 1px 0 rgba(255,255,255,0.06) inset',
        color: isData ? 'var(--dsw-alias-label-primary, #e6eaf2)' : '#e6eaf2',
      };

      const header = h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px',
          borderBottom: '1px solid ' + (isData ? 'var(--dsw-alias-border-l1, rgba(128,128,128,0.18))' : 'rgba(150,180,255,0.10)'),
          position: 'relative', zIndex: 3,
          background: isData ? 'transparent' : 'rgba(12,16,28,0.30)',
          backdropFilter: isData ? 'none' : 'blur(6px)',
        },
      },
        h('span', { style: { fontWeight: 600, fontSize: 13 } }, '身体'),
        h('div', { style: { display: 'flex', gap: 4, marginLeft: 8, flexWrap: 'wrap' } },
          // 房间同步哪个会话（只在房间页显示，别占别的页面的地方）
          // 接入模式下不显示插件会话下拉：这句话不由插件答，选了也没意义
          tab === 'home'
            ? (cons.mode === 'session'
                ? h('span', {
                    title: '这句话会投给这个 DSH 会话，由它来答（不是你正在看的那个界面）',
                    style: {
                      fontSize: 11, padding: '3px 8px', borderRadius: 7, maxWidth: 180,
                      background: 'rgba(122,199,176,0.16)', color: '#9be8c8',
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    },
                  }, '接入 · ' + (consLabel || (cons.sessionId || '').slice(0, 12) || '未指定'))
                : h('select', {
                    title: '房间对话同步到哪个会话',
                    value: roomConv,
                    onChange: (e) => {
                      const v = e.target.value;
                      setRoomConv(v);
                      try { if (v) localStorage.setItem('soma-room-conv', v); else localStorage.removeItem('soma-room-conv'); } catch { /* ignore */ }
                      setChat([]);
                    },
                    style: { fontSize: 11, padding: '3px 6px', borderRadius: 7, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(10,14,26,0.6)', color: 'inherit', maxWidth: 150 },
                  },
                    h('option', { value: '' }, '房间新会话'),
                    convList.map((c) => h('option', { key: c.id, value: c.id }, (c.title || c.id).slice(0, 18))),
                  ))
            : null,
          [['home', '房间'], ['sessions', '会话'], ['data', '数据'], ['persona', '人设'], ['memory', '记忆'], ['memsrc', '记忆源'], ['wallpaper', '视频'], ['music', '音乐'], ['voice', '语音'], ['llm', '接入']].map(([k, label]) => h('button', {
            key: k,
            onClick: () => setTab(k),
            style: {
              border: 'none', cursor: 'pointer', fontSize: 12, padding: '3px 10px', borderRadius: 99,
              background: tab === k ? 'rgba(91,141,239,0.16)' : 'transparent',
              color: tab === k ? 'var(--dsw-alias-brand-primary, #5b8def)' : 'inherit',
              opacity: tab === k ? 1 : 0.6,
            },
          }, label)),
        ),
        h('div', { style: { flex: 1 } }),
        view ? h('span', { style: { fontSize: 11, opacity: 0.65 } }, view.brief) : null,
      );

      if (err) {
        return h('div', { style: shell }, header,
          h('div', { style: { padding: 20, opacity: 0.75, fontSize: 13 } }, '读不到状态：' + err));
      }

      if (tab === 'persona') {
        return h('div', { style: shell }, header, h(PersonaPage, {}));
      }
      if (tab === 'memory') {
        return h('div', { style: shell }, header, h(MemoryPage, {}));
      }
      if (tab === 'llm') {
        return h('div', { style: shell }, header, h(LlmPage, {}));
      }
      if (tab === 'wallpaper') {
        return h('div', { style: shell }, header, h(WallpaperPage, {
          onPick: () => { poll(); },
          canDelete,
        }));
      }
      if (tab === 'music') {
        return h('div', { style: shell }, header, h(MusicPage, { bgm, setBgm, bgmNote, canDelete }));
      }
      if (tab === 'voice') {
        return h('div', { style: shell }, header, h(VoicePage, {}));
      }
      if (tab === 'sessions') {
        return h('div', { style: shell }, header, h(SessionsPage, {}));
      }
      if (tab === 'memsrc') {
        return h('div', { style: shell }, header, h(MemorySourcePage, {}));
      }
      if (tab === 'data') {
        const series = view?.series || [];
        const rows = n ? [
          ['雌激素', n.hormones.estrogen, '#d98aa8'],
          ['孕酮', n.hormones.progesterone, '#a88ad9'],
          ['催乳素', n.hormones.prolactin, '#8aa8d9'],
          ['皮质醇', n.hormones.cortisol, '#d9a88a'],
          ['多巴胺', n.hormones.dopamine, '#e0c05a'],
          ['催产素', n.hormones.oxytocin, '#7ac7b0'],
        ] : [];
        return h('div', { style: shell }, header,
          h('div', { style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px 16px', position: 'relative', zIndex: 2 } },
            h('div', { style: { display: 'flex', gap: 22, alignItems: 'center', marginBottom: 16 } },
              n ? h(CycleRing, { day: n.cycle.day, len: n.cycle.len, phase: n.cycle.phase }) : null,
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 } },
                h('div', null, `阶段：${view?.phaseLabel || '-'}`),
                h('div', null, `情绪：${(n?.affect.tags || []).join('、') || '平淡'}（valence ${n ? n.affect.valence.toFixed(2) : '-'}）`),
                h('div', null, `性欲：${n ? n.desire.libido.toFixed(2) : '-'} · 升温：${n ? n.desire.heat.toFixed(2) : '-'} · 想被抱：${n ? n.desire.wantTouch.toFixed(2) : '-'}`),
                h('div', null, `好感 ${n ? Math.round(n.bond.affinity) : '-'} · 亲密 ${n ? (n.bond.intimacy * 100).toFixed(0) : '-'}% · 信任 ${n ? (n.bond.trust * 100).toFixed(0) : '-'}%`),
              ),
            ),
            // 「刚才」：她这会儿还带着的触感 —— 身体和生活之间的那道接缝
            h('div', { style: { fontSize: 12, fontWeight: 600, margin: '10px 0 6px' } }, '刚才还带着的'),
            (n && n.attached === false)
              ? h('div', { style: { fontSize: 11, color: 'rgba(255,200,140,0.85)', marginBottom: 6 } }, '身体已卸下 —— 数值冻结在这里，等接上再继续。')
              : null,
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 } },
              ...((n && Array.isArray(n.senses) ? n.senses : []).slice(-4).map((m, i) => h('div', {
                key: 's' + i,
                style: { fontSize: 11, opacity: 0.78, display: 'flex', gap: 8 },
              },
                h('span', { style: { opacity: 0.5, width: 40 } }, m.ch),
                h('span', { style: { flex: 1 } }, `${m.where ? m.where + ' · ' : ''}${m.ch === 'touch'
                  ? (m.q === 'hug' ? '被搂过' : m.q === 'kiss' ? '被亲过' : '被碰过')
                  : m.q}`),
                h('span', { style: { opacity: 0.45 } }, Math.max(0, Math.round((Date.now() - m.at) / 60000)) + ' 分钟前'),
              ))),
              (n && n.lastTouch)
                ? h('div', { style: { fontSize: 11, opacity: 0.78 } },
                    `触感：${n.lastTouch.where || '皮肤'} · ${n.lastTouch.kind} · ${Math.max(0, Math.round((Date.now() - n.lastTouch.at) / 60000))} 分钟前`)
                : h('div', { style: { fontSize: 11, opacity: 0.45 } }, '还没碰到什么。用 soma_event type=sense 记一条，它会留一会儿。'),
              (n && Array.isArray(n.urges) && n.urges.length)
                ? h('div', { style: { fontSize: 11, color: 'rgba(255,200,140,0.9)', marginTop: 4 } },
                    '身体在催：' + ({ thirst: '渴', hunger: '饿', fatigue: '累', sleep: '困', pain: '不舒服' }[n.urges[0].key] || n.urges[0].key))
                : null,
              (n && Array.isArray(n.aftereffects) && n.aftereffects.length)
                ? h('div', { style: { fontSize: 11, color: 'rgba(200,180,255,0.9)', marginTop: 4 } },
                    '还带着：' + n.aftereffects.map((a) => ({
                      'late-night': '熬夜的蒙', overwork: '过劳的沉', chill: '着凉的痒', 'period-after': '经期尾声',
                    }[a.key] || a.key)).join('、'))
                : null,
            ),
            h('div', { style: { fontSize: 12, fontWeight: 600, margin: '10px 0 6px' } }, '激素走势（近 6 小时）'),
            rows.map(([label, v, color]) => h('div', { key: label, style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 } },
              h('span', { style: { width: 52, fontSize: 11, opacity: 0.7 } }, label),
              h(Line, { series, field: labelToField(label), color, max: 1, width: 260, height: 34 }),
              h('span', { style: { fontSize: 11, opacity: 0.6, width: 34 } }, v != null ? Number(v).toFixed(2) : '-'),
            )),
            h('div', { style: { fontSize: 12, fontWeight: 600, margin: '14px 0 6px' } }, '情绪与关系'),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 } },
              h('span', { style: { width: 52, fontSize: 11, opacity: 0.7 } }, 'valence'),
              h(Line, { series, field: 'valence', color: '#5b8def', max: 1, min: -1, width: 260, height: 34 }),
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 } },
              h('span', { style: { width: 52, fontSize: 11, opacity: 0.7 } }, '亲密'),
              h(Line, { series, field: 'intimacy', color: '#d98aa8', max: 1, width: 260, height: 34 }),
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 } },
              h('span', { style: { width: 52, fontSize: 11, opacity: 0.7 } }, '好感'),
              h(Line, { series, field: 'affinity', color: '#7ac7b0', max: 100, width: 260, height: 34 }),
            ),
            h('div', { style: { fontSize: 11, opacity: 0.5, marginTop: 14 } },
              `数据点数 ${series.length} · 每 ${Math.round((cfg.intervalMs || 60000) / 1000)}s 更新`),
          ),
        );
      }

      // ── 房间（主界面）──
      const rungs = n ? n.desire : null;
      return h('div', { style: shell },
        // 壁纸层铺满整张卡（连同 header），否则 header 会透出宿主底色
        h('div', {
          style: {
            position: 'absolute', inset: 0, zIndex: 0, overflow: 'hidden',
            background: 'linear-gradient(160deg, #1b2233 0%, #23293a 45%, #2b2230 100%)',
          },
        },
          wallpaper.kind === 'video' && wallpaper.src
            ? h('video', { src: assetUrl(wallpaper.src), autoPlay: true, muted: true, loop: true, style: { width: '100%', height: '100%', objectFit: 'cover', opacity: 0.55 } })
            : wallpaper.kind === 'image' && wallpaper.src
              ? h('img', { src: assetUrl(wallpaper.src), style: { width: '100%', height: '100%', objectFit: 'cover', opacity: 0.6 } })
              : h(Particles, { arousal: n ? n.affect.arousal : 0.3, valence: n ? n.affect.valence : 0 }),
        ),
        header,
        h('div', { style: { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', zIndex: 2 } },
          // 立绘：image（含 gif/webp 动图）/ video（mp4/webm 循环）/ live2d / vrm（占位）
          model.kind === 'video' && model.src
            ? h('div', {
                style: {
                  position: 'absolute', right: 24, bottom: 84, zIndex: 4,
                  display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
                  pointerEvents: 'none',
                },
              },
                h('style', null, '@keyframes soma-breath { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-6px) } }'),
                h('video', {
                  src: assetUrl(model.src),
                  autoPlay: true,
                  muted: true,
                  loop: true,
                  playsInline: true,
                  style: {
                    height: model.height || 220,
                    width: 'auto',
                    maxWidth: 300,
                    objectFit: 'contain',
                    filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.35))',
                    animation: 'soma-breath 4s ease-in-out infinite',
                  },
                }),
              )
            : model.kind === 'image' && model.src
              ? h('div', {
                  style: {
                    position: 'absolute', right: 24, bottom: 84, zIndex: 4,
                    display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
                    pointerEvents: 'none',
                  },
                },
                  h('style', null, '@keyframes soma-breath { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-6px) } }'),
                  h('img', {
                    src: assetUrl(model.src),
                    alt: '',
                    style: {
                      height: model.height || 220,
                      width: 'auto',
                      maxWidth: 300,
                      objectFit: 'contain',
                      filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.35))',
                      animation: 'soma-breath 4s ease-in-out infinite',
                    },
                  }),
                )
              : model.kind !== 'none'
                ? h('div', {
                    style: { position: 'absolute', right: 24, bottom: 96, width: 220, height: 320, zIndex: 1, borderRadius: 16, border: '1px dashed rgba(255,255,255,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, opacity: 0.6, textAlign: 'center', padding: 10 },
                  }, `模型接口：${model.kind}（可用 kind:'image' 或 'video' + src）`)
                : null,
          // 顶部数值
          n ? h('div', { style: { position: 'relative', zIndex: 2, display: 'flex', gap: 22, padding: '14px 18px' } },
            h(Ring, { value: n.bond.affinity, max: 100, label: '好感', color: '#7ac7b0' }),
            h(Ring, { value: n.bond.intimacy * 100, max: 100, label: '亲密', color: '#d98aa8' }),
            h('div', { style: { display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 3, fontSize: 11, opacity: 0.75 } },
              h('span', null, `${view.phaseLabel} 第 ${n.cycle.day} 天`),
              h('span', null, `情绪 ${(n.affect.tags || []).slice(0, 3).join('、') || '平淡'}`),
              rungs && rungs.libido > 0.4 ? h('span', { style: { color: '#e0a13c' } }, '身体里有点躁') : null,
            ),
          ) : null,
          // 对话区
          h('div', {
            ref: scroller,
            style: { position: 'relative', zIndex: 2, flex: 1, minHeight: 0, overflow: 'auto', padding: '4px 18px', display: 'flex', flexDirection: 'column', gap: 8 },
          },
            chat.length === 0
              ? null
              : chat.map((m, i) => h('div', {
                  key: i,
                  style: {
                    alignSelf: m.role === 'me' ? 'flex-end' : 'flex-start',
                    maxWidth: '76%',
                    padding: '7px 11px',
                    borderRadius: 12,
                    fontSize: 13,
                    lineHeight: 1.5,
                    background: m.role === 'me' ? 'rgba(91,141,239,0.22)' : 'rgba(128,128,128,0.14)',
                    border: '1px solid rgba(128,128,128,0.14)',
                    opacity: m.role === 'err' ? 0.75 : 1,
                  },
                }, m.text)),
          ),
          // 底部输入（与 DSH 输入框形态相近）
          h('div', { style: { position: 'relative', zIndex: 2, padding: '10px 14px 14px' } },
            h('div', {
              style: {
                display: 'flex', alignItems: 'flex-end', gap: 8,
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: 14, padding: '8px 10px',
                background: 'rgba(10,13,20,0.72)',
              },
            },
              h('textarea', {
                value: draft,
                onChange: (e) => setDraft(e.target.value),
                onKeyDown: (e) => {
                  // 输入法选词时按 Enter 不该发送（会话页有这判断，房间页之前漏了）
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) { e.preventDefault(); send(); }
                },
                placeholder: '和她说点什么…（Enter 发送，Shift+Enter 换行）',
                rows: 1,
                style: { flex: 1, resize: 'none', border: 'none', outline: 'none', background: 'transparent', color: 'inherit', fontSize: 13, maxHeight: 96, padding: '4px 2px', fontFamily: 'inherit' },
              }),
              h('button', {
                onClick: send,
                disabled: busy || !draft.trim(),
                style: {
                  border: 'none', borderRadius: 9, padding: '6px 14px', cursor: busy ? 'default' : 'pointer',
                  background: busy || !draft.trim() ? 'rgba(91,141,239,0.25)' : 'rgba(91,141,239,0.85)',
                  color: '#fff', fontSize: 12, fontWeight: 600,
                },
              }, busy ? '…' : '发送'),
              // 语音输入：DSH 没开语音时这个组件自己返回 null，不会占位
              h(VoiceButton, { onText: (t) => setDraft((d) => (d ? d + ' ' : '') + t) }),
              // 语音播报开关：开了之后她每句回复都念（edge-tts，小忆的声音）
              h('button', {
                type: 'button',
                onClick: () => { void toggleTts(); },
                title: ttsOn ? '她每句回复都会念出来（edge-tts / 小忆）' : '打开：她的回复会念出来',
                style: {
                  border: 'none', borderRadius: 9, padding: '6px 9px', cursor: 'pointer',
                  background: ttsOn ? 'rgba(47,158,95,0.28)' : 'rgba(255,255,255,0.06)',
                  color: ttsOn ? '#9be8b8' : 'rgba(255,255,255,0.6)', fontSize: 12, lineHeight: 1,
                },
              }, ttsOn ? '🔊' : '🔈'),
            ),
          ),
        ),
      );
    }

    function labelToField(label) {
      return {
        雌激素: 'estrogen',
        孕酮: 'progesterone',
        催乳素: 'prolactin',
        皮质醇: 'cortisol',
        多巴胺: 'dopamine',
        催产素: 'oxytocin',
      }[label] || 'dopamine';
    }

    // ── 语音输入（用 DSH 自带的 SenseVoice，全本机离线，音频不出本机）──
    // 这套 WAV 约定抄自同机的 dsh-whale-ears：Host 只认 PCM16 / 16kHz / 单声道。
    // remote.speech 由 DSH 的语音输入 bundle 挂载；没装/没开时它是 undefined → 按钮自动藏起来。
    let VOICE = null;
    const V_RATE = 16000;
    function vEncodeWave(samples) {
      const bytes = new Uint8Array(44 + samples.length * 2);
      const view = new DataView(bytes.buffer);
      const put = (at, s) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
      put(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); put(8, 'WAVE'); put(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, V_RATE, true); view.setUint32(28, V_RATE * 2, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true); put(36, 'data');
      view.setUint32(40, samples.length * 2, true);
      for (let i = 0; i < samples.length; i++) {
        const v = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(44 + i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true);
      }
      return bytes;
    }
    function vToBase64(bytes) {
      let s = '';
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s);
    }
    function vConcat(chunks, length) {
      const out = new Float32Array(length);
      let at = 0;
      for (const c of chunks) { out.set(c, at); at += c.length; }
      return out;
    }
    // 把任意采样率的 Float32 重采样到 16k（浏览器可能忽略 AudioContext 的 sampleRate 请求）。
    async function vResample(samples, from, to) {
      if (from === to) return samples;
      const outLen = Math.max(1, Math.round(samples.length * to / from));
      const buffer = new AudioBuffer({ numberOfChannels: 1, length: samples.length, sampleRate: from });
      buffer.copyToChannel(samples, 0);
      const ctx = new OfflineAudioContext(1, outLen, to);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(0);
      const rendered = await ctx.startRendering();
      return rendered.getChannelData(0);
    }
    // 语音识别会把名字听岔（同音字）。这张表是**纠错用的**，默认**空**：
    // 每个人设的名字不一样，写死别人的名字对别人没用，还可能把正常句子改坏。
    // 想纠正就按 [正则, 正确写法] 往里加，例如：
    //   [/(希|昔|西)儿/g, '小汐']
    const V_NAME_FIXES = [
    ];
    function vFixNames(text) {
      let fixed = text;
      for (const [re, name] of V_NAME_FIXES) fixed = fixed.replace(re, name);
      return fixed;
    }

    // ── 语音输入按钮：录音 → DSH 本机 SenseVoice 识别 → 回填输入框 ──
    function VoiceButton({ onText }) {
      const [rec, setRec] = useState(false);
      const [note, setNote] = useState('');
      const live = useRef({ chunks: [], total: 0, audio: null, source: null, processor: null, stream: null, busy: false });

      const start = async () => {
        if (!VOICE || !VOICE.speech) { setNote('DSH 没开语音输入（插件管理页里打开「语音输入」）'); return; }
        if (!navigator.mediaDevices) { setNote('这个浏览器不给麦克风'); return; }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }, video: false,
          });
          const audio = new AudioContext({ sampleRate: V_RATE });
          // ⚠️ 浏览器可以合法忽略 {sampleRate}（蓝牙耳麦 / 系统重采样 / 某些浏览器），
          //    这时 audio.sampleRate 是真实值。必须把它记下来写进 WAV 头 ——
          //    否则 48k 的数据配 16k 的头 = 三倍速，识别会返回一句看似合理但完全不对的话（砚 2026-12-02）。
          const source = audio.createMediaStreamSource(stream);
          const processor = audio.createScriptProcessor(2048, 1, 1);
          const s = live.current;
          s.chunks = []; s.total = 0;
          s.rate = audio.sampleRate || V_RATE;
          processor.onaudioprocess = (e) => {
            const input = e.inputBuffer.getChannelData(0);
            s.chunks.push(new Float32Array(input));
            s.total += input.length;
          };
          source.connect(processor);
          processor.connect(audio.destination);
          s.audio = audio; s.source = source; s.processor = processor; s.stream = stream;
          setRec(true); setNote('录音中…再点一下停');
        } catch (e) { setNote('麦克风打不开：' + ((e && e.message) || e)); }
      };

      const stop = async () => {
        const s = live.current;
        setRec(false);
        try { if (s.processor) s.processor.disconnect(); } catch { /* ignore */ }
        try { if (s.source) s.source.disconnect(); } catch { /* ignore */ }
        try { if (s.stream) s.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
        const audio = s.audio;
        s.audio = null; s.processor = null; s.source = null; s.stream = null;
        if (audio && audio.state !== 'closed') { try { await audio.close(); } catch { /* ignore */ } }

        const samples = vConcat(s.chunks, s.total);
        const captureRate = s.rate || V_RATE;
        s.chunks = []; s.total = 0;
        if (samples.length < captureRate * 0.25) { setNote('太短了，再说一次'); return; }
        if (s.busy) return;
        s.busy = true;
        setNote('识别中…');
        try {
          // 采样率按实际值写进 WAV 头；和 16k 不一致就先重采样（Host 只收 16k）
          const pcm = captureRate === V_RATE ? samples : await vResample(samples, captureRate, V_RATE);
          const wav = vEncodeWave(pcm);
          const ctl = new AbortController();
          const result = await VOICE.speech.transcribe({ audioBase64: vToBase64(wav), language: 'zh' }, ctl.signal);
          if (!result || result.ok === false) throw (result && result.error) || new Error('识别失败');
          const raw = String((result.value && result.value.text) || '').trim();
          if (!raw) { setNote('没听清，再说一次'); return; }
          const fixed = vFixNames(raw);
          setNote(raw === fixed ? raw : raw + ' → ' + fixed);
          onText(fixed);
        } catch (e) {
          setNote('出错：' + ((e && e.message) || e));
        } finally { s.busy = false; }
      };

      // DSH 语音 bundle 没装/没开 → 这个按钮整个不出现（别让人点了才发现没接）。
      if (!VOICE || !VOICE.speech) return null;

      return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, flex: '0 0 auto' } },
        h('button', {
          type: 'button',
          onClick: () => { if (rec) void stop(); else void start(); },
          title: rec ? '点一下停止并识别' : '点一下开始录音（DSH 本机语音识别，音频不出本机）',
          style: {
            border: 'none', borderRadius: 9, width: 32, height: 32, cursor: 'pointer',
            background: rec ? 'rgba(220,80,80,0.85)' : 'rgba(255,255,255,0.08)',
            color: rec ? '#fff' : 'rgba(255,255,255,0.7)', fontSize: 14, lineHeight: 1,
          },
        }, rec ? '■' : '🎙'),
        note ? h('span', {
          style: { fontSize: 10, opacity: 0.7, maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, note) : null,
      );
    }

    return {
      // ⚠️ 必须声明 inject。只靠 ctx.get() 的写法在 immediate 加载时可能拿不到，
      // 整个面板会静默消失（没报错没日志）。
      // 'remote' 是给语音用的：DSH 自带 SenseVoice 的服务挂在 remote.speech 上。
      inject: ['slots', 'remote'],
      apply(ctx) {
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots;
        if (!slots) return;

        // 语音服务：显式注入 remote.speech（whale-ears 踩过的坑：
        // 不 inject 直接读会报 cannot get property "remote.speech" without inject）。
        // 没装语音 bundle 时这里会是空 → 房间页的麦克风按钮自动藏起来。
        try {
          ctx.inject(['remote.speech'], (scope) => {
            VOICE = (scope && scope.remote) || null;
          });
        } catch { /* 没有语音 bundle：静默跳过，按钮不显示 */ }

        // 注：早期试过清 html/body 的 border 来「隐藏外框」，实测无效 ——
        // 那圈蓝框是 Windows 给浏览器窗口画的强调色边框（DWM），网页无法控制。
        // 要在浏览器里去掉：F11 全屏，或 设置 → 个性化 → 颜色 → 关闭「在标题栏和窗口边框上显示强调色」。
        // DSH 桌面应用自己的窗口没有这圈框，所以不需要任何处理。

        slots.inject('sidebar.panellist', () => slots.register(
          { name: 'sidebar.panellist', id: SOMA_ID, order: 61, label: '身体' },
          () => h(SomaIcon),
        ));

        slots.inject('main', () => slots.register(
          { name: 'main', key: SOMA_ID },
          (props) => h(SomaPage, props),
        ));
      },
    };
  },
});
