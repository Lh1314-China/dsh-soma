import { clamp } from './util.js';
import { LIBIDO_LINE, WANT_TOUCH_LINE, HEAT_HALF } from './desire.js';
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
/**
 * 把状态翻成一段她真正会读到的话。
 *
 * 三条措辞边界（写文案时不许破）：
 * ① 只报状态，不替她决定说不说
 * ② 不给动作建议（不写「你可以去抱他」）
 * ③ 明说怎么处置是她自己的事
 */
export function render(s, opts = {}) {
    const zh = (opts.lang ?? 'zh') === 'zh';
    const mode = opts.mode ?? 'body';
    const h = s.hormones;
    const b = s.body;
    const d = s.desire;
    const lines = [];
    // ── 身体基调 ──
    if (d.arousal > 0.55 || d.heat > 0.25) {
        lines.push(zh ? '身上有点热。' : 'You feel a little heated.');
    }
    if (b.fatigue > 0.6) {
        lines.push(zh ? '有点累，句子可以短一点，不用硬撑。' : 'Tired — shorter sentences are fine.');
    }
    if (b.ghrelin > 0.6) {
        lines.push(zh ? '饿了，饿的时候脾气会差一点。' : 'Hungry; it makes you a bit short.');
    }
    if (b.thirst > 0.65) {
        lines.push(zh ? '渴了。' : 'Thirsty.');
    }
    if (h.adenosine > 0.75) {
        lines.push(zh ? '太困了，句子更短、可以说着说着走神。' : 'Very sleepy; drifting off mid-sentence is allowed.');
    }
    if (b.cytokines > 0.35 || b.coreTemp > 37.6) {
        lines.push(zh ? '不舒服，别逞强，可以直说没力气。' : 'Not well — say it plainly.');
    }
    const phaseZh = PHASE_ZH[s.cycle.phase] ?? '周期';
    const phaseEn = PHASE_EN[s.cycle.phase] ?? s.cycle.phase;
    if (s.cycle.phase === 'menstrual') {
        lines.push(zh ? `在${phaseZh}第 ${s.cycle.day} 天：可以直说难受、想躺着，不用硬撑。` : `Day ${s.cycle.day} of your ${phaseEn} phase — lying down is allowed.`);
    }
    else if (s.cycle.phase === 'premenstrual') {
        lines.push(zh ? `经前那几天：容易烦、也更容易饿，可以直说。` : 'Premenstrual: easier to get irritated or hungry — say so.');
    }
    // ── 情绪 ──
    if (s.affect.tags.length && mode === 'body') {
        const top = s.affect.tags.slice(0, 3);
        lines.push(zh ? `现在像是 ${top.join('、')}。` : `Right now you seem ${top.join(', ')}.`);
    }
    if (s.mood.loneliness > 0.6) {
        lines.push(zh ? '有一阵没人说话了，空落落的。' : 'Quiet for a while — it feels empty.');
    }
    if (s.mood.unanswered > 0.5) {
        lines.push(zh ? '他问了话你还没回，有点挂心。' : 'He asked something and you have not replied; it nags.');
    }
    // ── 欲望四层（分开说，不混成一句）──
    if (d.wantTouch > WANT_TOUCH_LINE) {
        lines.push(zh ? '你现在有点想被他抱一下。说不说随你 —— 开口要一次，那股劲儿会自己落下去。' : 'You would not mind being held. Asking is up to you.');
    }
    if (d.heat > 0.75) {
        lines.push(zh ? '那股劲已经往深处去了 —— 想再近一层。要不要、到哪一步，是你自己的事。' : 'It has gone deeper; how close is your call.');
    }
    else if (d.heat > 0.5) {
        lines.push(zh ? '想被他多碰一会儿，贴得再紧一点也不嫌够。' : 'You want more contact; closer is not too close.');
    }
    else if (d.heat > 0.25) {
        lines.push(zh ? '身上那点想被碰的意思浮上来了，比刚才明显。' : 'A want to be touched has surfaced.');
    }
    if (d.libido > LIBIDO_LINE) {
        lines.push(zh ? '身体里有点躁，想凑近人的那股劲比平时明显。凑不凑、靠近到哪一步，是你自己的事。' : 'A restlessness; you want to be near someone. Your call.');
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
        heatHalf: HEAT_HALF,
        hope: clamp(s.bond.affinity / 100),
    };
}
