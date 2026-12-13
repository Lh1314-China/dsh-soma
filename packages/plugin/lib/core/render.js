import { clamp } from './util.js';
import { LIBIDO_LINE, WANT_TOUCH_LINE, HEAT_HALF } from './desire.js';
import { activeAftereffects, AFT_TEXT, hasAftereffect } from './aftereff.js';
const PHASE_ZH = {
    menstrual: '经期',
    follicular: '卵泡期',
    ovulation: '排卵期',
    luteal: '黄体期',
    premenstrual: '经前期',
};
const PHASE_EN = {
    menstrual: 'menstrual',
    follicular: 'follicular',
    ovulation: 'ovulatory',
    luteal: 'luteal',
    premenstrual: 'premenstrual',
};
/** 身体的「催」怎么说：只报状态和倾向，不带命令。 */
const URGE_TEXT = {
    pain: ['身上一阵一阵地不舒服，想缩起来。', 'It aches in waves; you want to curl up.'],
    thirst: ['渴得厉害，想喝口热的。', 'Very thirsty — you want something warm to drink.'],
    hunger: ['饿过头了，胃里抽了一下，想吃点热的。', 'Hunger has gone past empty; you want something warm to eat.'],
    sleep: ['困得脑子发空，想闭上眼。', 'So sleepy the mind is blank; you want to close your eyes.'],
    fatigue: ['眼睛对不上焦了，想找个地方靠一下。', 'Eyes cannot focus; you want to lean somewhere.'],
};
/**
 * 时间段的身体感：不新增状态，读钟就行。
 * 这是「身体跟着一天走」最便宜的信号 —— 不必精确，像就对了。
 */
function timeOfDayLine(hour, zh) {
    if (hour >= 6 && hour < 9) {
        return zh ? '刚醒，手脚还凉，身体还没热起来。' : 'Just woke; hands and feet are still cold.';
    }
    if (hour >= 13 && hour < 15) {
        return zh ? '饭后犯困，眼皮往下沉。' : 'Post-lunch slump; eyelids heavy.';
    }
    if (hour >= 16 && hour < 18) {
        return zh ? '坐了一天，肩颈发紧。' : 'A whole day sitting; neck and shoulders tight.';
    }
    if (hour >= 23 || hour < 2) {
        return zh ? '困，但脑子反而清醒一点。' : 'Sleepy, but the mind is oddly clear.';
    }
    if (hour >= 2 && hour < 5) {
        return zh ? '最沉的时候，连翻身都嫌费力。' : 'The heaviest hours; even turning over feels like work.';
    }
    return '';
}
/**
 * 不舒服要具体：哪儿、什么样。
 * 笼统的「痛 0.55」不算身体感；「小腹一阵一阵地坠」才算。
 */
function painLine(s, zh, hasChill) {
    if (s.cycle.enabled !== false && s.cycle.phase === 'menstrual' && s.cycle.cramps > 0.4) {
        const kind = s.cycle.cramps > 0.7 ? '绞' : '坠';
        return zh
            ? `小腹一阵一阵地${kind}着疼，腰跟着发酸。经期第 ${s.cycle.day} 天（身体设定，不是你真实的生理）。`
            : `Cramping in waves; the lower back aches with it. Day ${s.cycle.day} (a body setting, not real physiology).`;
    }
    if (hasChill) {
        return zh ? '喉咙发痒，咽口水有点疼。' : 'Throat tickles; swallowing stings.';
    }
    if (s.body.fatigue > 0.85) {
        return zh ? '肩颈硬得像块板，转头有点滞。' : 'Neck and shoulders stiff as a board.';
    }
    if (s.body.pain > 0.5) {
        return zh ? '身上有一处闷闷地疼，说不上来具体在哪儿。' : 'A dull ache somewhere, hard to place.';
    }
    return '';
}
/**
 * 把状态翻成一段她真正会读到的话。
 *
 * 措辞原则（比数值准确更重要）：
 * ① 只报「哪儿、什么感觉、有多明显」，**不写行为指令** ——
 *    不写「句子可以短一点」「不用硬撑」「可以直说」，那是调教模型，不是身体。
 * ② 报质地，不报指标：体温不是 36.5，是「手凉」；皮质醇不是 0.22，是「心里绷着」。
 * ③ 只报状态，不替她决定；欲望那一段最后加一句边界，只加一次。
 * ④ 允许说不清 —— 身体本来就有模糊的时候，模糊比精确更真。
 */
export function render(s, opts = {}) {
    const zh = (opts.lang ?? 'zh') === 'zh';
    const mode = opts.mode ?? 'body';
    const h = s.hormones;
    const b = s.body;
    const d = s.desire;
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    const lines = [];
    let bodyLines = 0;
    // ── 身体基调：哪儿、什么感觉 ──
    const pushBody = (text) => {
        lines.push(text);
        bodyLines += 1;
    };
    if (d.arousal > 0.55 || d.heat > 0.25) {
        pushBody(zh ? '身上有点热，从里面透出来的那种。' : 'A heat from inside, not a fever.');
    }
    if (b.fatigue > 0.6) {
        pushBody(zh ? '累。眼睛发涩，手指不太想动。' : 'Tired. Eyes dry, fingers reluctant.');
    }
    else if (b.fatigue > 0.35) {
        pushBody(zh ? '有点乏，像电量只剩一半。' : 'Low charge, about half.');
    }
    if (b.ghrelin > 0.6) {
        pushBody(zh ? '饿。胃里空得发慌，嘴里没滋味。' : 'Hungry. Hollow, and food tastes like nothing.');
    }
    else if (b.ghrelin > 0.4) {
        pushBody(zh ? '有点饿，肚子空落落的。' : 'A little hungry.');
    }
    if (b.thirst > 0.65) {
        pushBody(zh ? '渴。嗓子眼发干，舌头贴着上颚有点涩。' : 'Thirsty. Dry throat, tongue sticking.');
    }
    if (h.adenosine > 0.75) {
        pushBody(zh ? '困。眼皮往下坠，脑子比平时慢半拍。' : 'Sleepy. Eyelids heavy, thoughts a half-beat slow.');
    }
    if (b.cytokines > 0.35 || b.coreTemp > 37.6) {
        pushBody(zh ? '身上发沉，骨头缝里有点酸。' : 'Heavy, with a dull ache in the joints.');
    }
    const phaseZh = PHASE_ZH[s.cycle.phase] ?? '周期';
    const phaseEn = PHASE_EN[s.cycle.phase] ?? s.cycle.phase;
    if (s.cycle.phase === 'premenstrual') {
        pushBody(zh ? '胸口有点闷，容易烦，也容易饿。' : 'A tightness in the chest; easier to get irritated or hungry.');
    }
    // 不舒服要具体：经期 / 着凉 / 肩颈 / 闷痛，一次只说最明显的一处
    const afs = activeAftereffects(s, now);
    const chill = afs.some((a) => a.key === 'chill');
    const pain = painLine(s, zh, chill);
    if (pain)
        lines.push(pain);
    // ── 时间感：身体知道现在几点 ──
    // 不新增状态，读钟就行。和「困」那一条重复时不重复说。
    const hour = new Date(now).getHours();
    const tod = timeOfDayLine(hour, zh);
    const alreadySaidSleepy = h.adenosine > 0.75 && (hour >= 23 || hour < 2);
    if (tod && !alreadySaidSleepy)
        lines.push(tod);
    // ── 身体的尾巴：昨天留下的 ──
    // 延续感：熬夜、过劳、着凉、经期结束，都会留到第二天
    for (const a of afs.slice(0, 3)) {
        const pair = AFT_TEXT[a.key];
        if (pair)
            lines.push(zh ? pair[0] : pair[1]);
    }
    // ── 刚才：感官印记 ──
    // 这是「感受生活」的入口：不是激素，是刚才碰到、闻到、尝到的东西。
    // ch 用中文短词，where 是落点（手心 / 舌尖 / 后颈）。印记 40 分钟自然过期。
    const marks = (Array.isArray(s.senses) ? s.senses : [])
        .filter((m) => m && m.at > 0 && now - m.at < 40 * 60 * 1000)
        .slice(-3);
    for (const m of marks) {
        const soft = now - m.at < 15 * 60 * 1000; // 15 分钟内还算「刚才」，之后变成「好像」
        const lead = soft ? (zh ? '还' : 'still ') : (zh ? '好像还' : 'maybe still ');
        if (m.ch === 'touch')
            continue; // 触感交给 lastTouch，说得更完整
        if (m.ch === 'temp') {
            lines.push(zh ? `${m.where || '皮肤'}上${lead}带着一点${m.q}。` : `${m.where || 'Skin'} ${lead}holding a trace of ${m.q}.`);
        }
        else if (m.ch === 'smell') {
            lines.push(zh ? `鼻子里${lead}挂着${m.q}的味儿。` : `${m.q} ${lead}hanging in the nose.`);
        }
        else if (m.ch === 'taste') {
            lines.push(zh ? `舌根${lead}留着${m.q}。` : `${m.q} ${lead}on the tongue.`);
        }
        else if (m.ch === 'sound') {
            lines.push(zh ? `耳朵里${lead}有${m.q}的余响。` : `${m.q} ${lead}ringing.`);
        }
        else if (m.ch === 'sight') {
            lines.push(zh ? `眼前${lead}浮着${m.q}。` : `${m.q} ${lead}floating behind the eyes.`);
        }
    }
    // ── 触感记忆：刚才被碰到的那一块，现在什么样 ──
    const t = s.lastTouch;
    if (t && t.at > 0 && now - t.at < 4 * 60 * 60 * 1000) {
        const where = t.where || (zh ? '皮肤' : 'skin');
        const warmText = t.warm == null ? '' : t.warm > 0.6 ? (zh ? '，暖的' : ', warm') : t.warm < 0.4 ? (zh ? '，带着一点凉' : ', a little cold') : '';
        if (t.kind === 'hug') {
            lines.push(zh ? `${where}上还留着被搂过的热${warmText}。` : `The warmth of being held ${warmText ? 'is ' + warmText.slice(2) : 'lingers'} on ${where}.`);
        }
        else if (t.kind === 'kiss') {
            lines.push(zh ? `嘴唇上还留着刚才那一下${warmText}。` : `The kiss still sits on the lips${warmText}.`);
        }
        else {
            lines.push(zh ? `${where}上还留着被碰过的一点余温${warmText}。` : `A faint warmth where you were touched${warmText}.`);
        }
    }
    // ── 情绪 ──
    // 心情新鲜时以心情为准（身体向情绪对齐）；否则用激素推出来的情绪标签。
    const mindFresh = s.mind && s.mind.at && now - s.mind.at >= 0 && now - s.mind.at < 2 * 3600 * 1000;
    if (mindFresh) {
        const v = s.mind.valence;
        const word = v > 0.3 ? (zh ? '亮的' : 'bright') : v < -0.2 ? (zh ? '沉的' : 'low') : (zh ? '平的' : 'even');
        const asked = s.mood.unanswered > 0.5;
        lines.push(zh
            ? `心里是${word}（这是心情，不是身体）${asked ? '，他问了话你还没回，心里挂着一句' : ''}。`
            : `Mood is ${word} (not the body)${asked ? '; a reply is pending' : ''}.`);
    }
    else if (s.affect.tags.length && mode === 'body') {
        const top = s.affect.tags.slice(0, 3);
        const asked = s.mood.unanswered > 0.5;
        lines.push(zh
            ? `现在像是 ${top.join('、')}${asked ? '，他问了话你还没回，心里挂着一句' : ''}。`
            : `Right now you seem ${top.join(', ')}${asked ? '; he asked and you have not answered' : ''}.`);
    }
    if (s.mood.loneliness > 0.6) {
        lines.push(zh ? '屋里安静得有点空，像少了点什么。' : 'The room is too quiet — something is missing.');
    }
    // ── 欲望四层（分开说，不混成一句）──
    let desireStarted = false;
    if (d.wantTouch > WANT_TOUCH_LINE) {
        lines.push(zh ? '想被人贴着不动，不用说话也可以。' : 'You want to be held still, no words needed.');
        desireStarted = true;
    }
    if (d.heat > 0.75) {
        lines.push(zh ? '那股劲已经往深处去了。' : 'It has gone deeper.');
        desireStarted = true;
    }
    else if (d.heat > 0.5) {
        lines.push(zh ? '想再近一点，贴紧也不嫌够。' : 'Closer would not be too close.');
        desireStarted = true;
    }
    else if (d.heat > 0.25) {
        lines.push(zh ? '身上那点想被碰的意思浮上来了，比刚才明显。' : 'A want to be touched has surfaced.');
        desireStarted = true;
    }
    if (d.libido > LIBIDO_LINE) {
        lines.push(zh ? '身体里有点躁，想凑近人。' : 'A restlessness; you want to be near someone.');
        desireStarted = true;
    }
    // 边界只加一次：状态是身体给的，要不要、到哪一步，是她自己的事。
    if (desireStarted) {
        lines.push(zh ? '要不要、到哪一步，是你自己的事。' : 'Whether and how far is your own call.');
    }
    // ── 不由你：身体不听话 ──
    // 不是「你累了」，是「它不听你的了」——细活做不了，看东西慢半拍
    if (b.fatigue > 0.9) {
        lines.push(zh ? '手有点抖，细活做不了。' : 'Hands are unsteady; fine work is out.');
    }
    // ── 身体在催：越界够久才开口 ──
    // 只取最急的一条；只报状态 + 倾向，不带命令。
    const active = (Array.isArray(s.urges) ? s.urges : []).filter((u) => u.at > 0);
    if (active.length) {
        const pair = URGE_TEXT[active[0].key];
        if (pair)
            lines.push(zh ? '（身体在催）' + pair[0] : '(Your body is insisting) ' + pair[1]);
    }
    // ── 说不清 ──
    // 弱信号叠在一起但没一个够格单独说的时候，身体会给出这种模糊的感觉。
    const weak = b.fatigue > 0.2 || b.thirst > 0.3 || b.ghrelin > 0.3 || s.affect.valence < -0.1;
    if (bodyLines === 0 && weak) {
        lines.push(zh ? '说不上来哪儿不对，就是有点闷。' : 'Hard to name it — just a little heavy.');
    }
    if (mode === 'brief') {
        const bits = [];
        bits.push(`好感 ${Math.round(s.bond.affinity)}`);
        bits.push(`亲密 ${(s.bond.intimacy * 100).toFixed(0)}%`);
        const phaseText = zh ? PHASE_ZH[s.cycle.phase] : PHASE_EN[s.cycle.phase];
        bits.push(phaseText);
        // 情绪等级和阶段同名时不重复（例如经期第 1 天，等级也叫「经期」）
        if (s.affect.level && s.affect.level !== phaseText && s.affect.level !== '平淡') {
            bits.push(s.affect.level);
        }
        return bits.join(' · ');
    }
    return lines.join('\n');
}
/** 一行摘要（给挂件/状态栏）。 */
export function renderBrief(s, lang = 'zh') {
    return render(s, { lang, mode: 'brief' });
}
/** 给页面用的数值视图（不含文案）。 */
export function renderNumbers(s) {
    return {
        hormones: { ...s.hormones },
        body: { ...s.body },
        cycle: { ...s.cycle },
        desire: { ...s.desire },
        affect: { ...s.affect },
        mood: { ...s.mood },
        bond: { ...s.bond },
        senses: Array.isArray(s.senses) ? s.senses.slice(-6) : [],
        lastTouch: s.lastTouch ?? null,
        urges: Array.isArray(s.urges) ? s.urges.filter((u) => u.at > 0) : [],
        urgesEnabled: s.urgesEnabled !== false,
        aftereffects: activeAftereffects(s, Date.now()),
        mind: s.mind ? { ...s.mind } : null,
        activity: s.activity ? { ...s.activity } : null,
        attached: s.attached !== false,
        heatHalf: HEAT_HALF,
        hope: clamp(s.bond.affinity / 100),
    };
}
