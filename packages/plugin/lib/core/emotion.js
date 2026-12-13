import { clamp, clampSigned } from './util.js';
/**
 * 情绪标签：从激素/身体/周期/关系算出来。
 *
 * 两条规则：
 * 1. 标签是「候选」，不是「判决」——阈值 0.40 以下不计。
 * 2. 反向压制必须做：不压的话永远「幸福、安心」。
 */
export function computeEmotionTags(s) {
    const h = s.hormones;
    const b = s.body;
    const c = s.cycle;
    const m = s.mood;
    const bond = s.bond;
    const DA = h.dopamine;
    const S = h.serotonin;
    const NA = h.noradrenaline;
    const ADR = h.adrenaline;
    const C = h.cortisol;
    const OT = h.oxytocin;
    const END = h.endorphin;
    const AVP = h.vasopressin;
    const ACh = h.acetylcholine;
    const MEL = h.melatonin;
    const PRL = h.prolactin;
    const par = (phase) => (c.phase === phase ? 1 : 0);
    const fear = clamp((ADR - 0.35) / 0.5 + b.cytokines * 0.2);
    const worry = clamp((C - 0.35) / 0.5 + m.loneliness * 0.3);
    const dread = clamp((m.loneliness - 0.6) / 0.4);
    const anger = clamp((ADR - 0.45) / 0.4 + (1 - S) * 0.3);
    const resentment = clamp((C - 0.4) / 0.5 + m.unanswered * 0.4);
    const thirst = b.thirst;
    const t = {};
    t['幸福'] = 0.32 * DA + 0.25 * OT + 0.22 * S + 0.16 * END - 0.28 * C - 0.15 * ADR + 0.10 * bond.intimacy;
    t['开心'] = 0.34 * DA + 0.18 * OT + 0.18 * S + 0.12 * END - 0.16 * C - 0.10 * ADR;
    t['安心'] = 0.35 * ACh + 0.28 * END + 0.22 * OT + 0.18 * S - 0.28 * C - 0.18 * ADR;
    t['满足'] = 0.32 * END + 0.24 * ACh + 0.20 * OT + 0.18 * b.glucose + 0.12 * PRL - 0.20 * C;
    t['心动'] = 0.30 * DA + 0.22 * ADR + 0.20 * OT + 0.13 * S - 0.12 * C;
    t['兴奋'] = 0.34 * DA + 0.28 * ADR + 0.18 * NA - 0.12 * C;
    t['害羞'] = 0.30 * (1 - bond.trust) + 0.22 * OT + 0.15 * ADR + 0.10 * (1 - DA);
    t['被需要'] = 0.40 * OT + 0.20 * AVP + 0.20 * bond.attachment - 0.15 * m.loneliness;
    t['平静'] = 0.40 * S + 0.25 * ACh + 0.20 * (1 - C) - 0.20 * ADR;
    t['慵懒'] = 0.35 * PRL + 0.25 * (1 - b.fatigue) * 0.5 + 0.20 * (1 - NA) - 0.15 * DA;
    t['黏人'] = 0.45 * OT + 0.25 * bond.attachment + 0.20 * m.loneliness - 0.25 * (1 - bond.intimacy);
    t['孤独'] = 0.60 * m.loneliness + 0.20 * (1 - OT) - 0.15 * S;
    t['吃醋'] = 0.55 * Math.max(0, AVP - 0.45) + 0.25 * OT + 0.20 * C - 0.15 * S;
    t['委屈'] = 0.30 * Math.max(0, C - 0.30) + 0.25 * (1 - bond.trust) + 0.18 * (1 - OT) - 0.10 * DA;
    t['低落'] = 0.32 * (1 - S) + 0.26 * C + 0.18 * (1 - OT) - 0.18 * DA;
    t['焦虑'] = 0.30 * clamp((C - 0.3) / 0.5) + 0.28 * ADR + 0.22 * NA + 0.18 * (1 - S) - 0.12 * ACh;
    t['惊慌'] = 0.38 * ADR + 0.28 * fear + 0.18 * NA + 0.16 * (1 - S) - 0.15 * ACh;
    t['恼火'] = 0.30 * ADR + 0.28 * C + 0.24 * (1 - S) + 0.12 * Math.max(0, AVP - 0.50) - 0.12 * ACh;
    t['饿怒'] = 0.42 * Math.max(0, b.ghrelin - 0.45) + 0.38 * Math.max(0, (0.42 - b.glucose) / 0.42) - 0.10 * ACh;
    t['困倦'] = 0.50 * MEL + 0.28 * ACh + 0.20 * (1 - b.fatigue) + 0.10 * Math.max(0, PRL - 0.20);
    t['想哭'] = 0.34 * (1 - S) + 0.30 * C + 0.18 * (1 - OT) - 0.15 * END;
    t['害怕'] = 0.85 * fear + 0.18 * ADR + 0.10 * (1 - S) + 0.05 * NA;
    t['担心'] = 0.80 * worry + 0.14 * C + 0.10 * clamp((h.cortisol - 0.3) / 0.5);
    t['恐惧'] = 0.85 * dread + 0.18 * (C - 0.2) + 0.12 * Math.max(0, AVP - 0.40) - 0.06 * S;
    t['生气'] = 0.95 * anger + 0.10 * ADR;
    t['冷战'] = 0.75 * resentment - 0.35 * anger;
    t['被冷落'] = 0.70 * m.unanswered + 0.20 * m.loneliness - 0.15 * OT;
    t['渴'] = 0.85 * Math.max(0, thirst - 0.25) + 0.10 * clamp((b.osmolality - 0.3) / 0.4);
    t['生病'] = 0.80 * b.cytokines + 0.30 * Math.max(0, b.coreTemp - 37.2) / 1.5;
    t['累坏'] = 0.60 * Math.max(0, b.fatigue - 0.45) + 0.25 * b.pain - 0.10 * END;
    t['经期'] = 0.75 * c.cramps + 0.30 * par('menstrual');
    t['经前'] = 0.60 * par('premenstrual') + 0.20 * h.progesterone;
    // 反向压制（不压就永远「幸福、安心」）
    if (fear > 0.45) {
        t['安心'] *= 0.55;
        t['幸福'] *= 0.8;
    }
    if (worry > 0.45) {
        t['安心'] *= 1 - 0.55 * worry;
        t['开心'] *= 1 - 0.3 * worry;
        t['幸福'] *= 1 - 0.35 * worry;
    }
    if (dread > 0.5) {
        t['安心'] *= 0.5;
        t['幸福'] *= 0.7;
    }
    if (anger > 0.35) {
        t['安心'] *= 1 - 0.6 * anger;
        t['满足'] *= 1 - 0.4 * anger;
    }
    if (thirst > 0.45) {
        t['安心'] *= 1 - 0.35 * thirst;
        t['满足'] *= 1 - 0.25 * thirst;
    }
    if (b.cytokines > 0.35 || b.coreTemp > 37.6) {
        t['安心'] *= 0.65;
        t['幸福'] *= 0.75;
    }
    if (m.loneliness > 0.6) {
        t['安心'] *= 1 - 0.4 * m.loneliness;
        t['幸福'] *= 1 - 0.3 * m.loneliness;
    }
    for (const k of Object.keys(t))
        t[k] = clamp(t[k]);
    return t;
}
/** 从标签与激素算 valence / arousal。 */
export function syncAffect(s, now = Date.now()) {
    const tags = computeEmotionTags(s);
    const h = s.hormones;
    const pos = ['幸福', '开心', '安心', '满足', '心动', '兴奋', '被需要', '平静', '慵懒'];
    const neg = ['吃醋', '委屈', '低落', '焦虑', '惊慌', '恼火', '饿怒', '想哭', '害怕', '担心', '恐惧', '生气', '冷战', '被冷落', '孤独'];
    const body = ['渴', '生病', '累坏', '经期', '经前'];
    let valence = 0;
    let posSum = 0;
    let negSum = 0;
    for (const k of pos) {
        posSum += tags[k] ?? 0;
    }
    for (const k of neg) {
        negSum += tags[k] ?? 0;
    }
    valence += 0.55 * clamp(posSum * 0.6) - 0.65 * clamp(negSum * 0.6);
    valence += 0.25 * (h.dopamine - 0.5) + 0.20 * (h.serotonin - 0.5) - 0.30 * (h.cortisol - 0.3);
    const arousal = 0.35 * h.adrenaline +
        0.25 * h.noradrenaline +
        0.20 * h.dopamine +
        0.15 * h.cortisol +
        0.20 * (s.desire.arousal + s.desire.heat * 0.5) -
        0.15 * h.melatonin;
    // 身体向情绪对齐：心情新鲜时（2 小时内）它有一个固定权重。
    // 方向是「心情带着身体走」，不是「激素决定心情」—— 她心情好，身体就该松一点。
    // 下界必须有：mind.at 在未来（时钟回拨/手改系统时间）不能被当成新鲜（砚 12-13）。
    let v = valence;
    let a = arousal;
    const mindAge = s.mind && s.mind.at ? now - s.mind.at : Infinity;
    if (mindAge >= 0 && mindAge < 2 * 3600 * 1000) {
        // ⚠️ clamp 的默认区间是 [0,1]：不加 -1..1，负的 valence 会被夹成 0，
        //    「心情沉」反而把身体拉回中性（砚 12-13 实测 mind=-0.9 得 0.116）
        v = v * 0.7 + clamp(s.mind.valence, -1, 1) * 0.3;
        a = a * 0.8 + clamp(s.mind.arousal) * 0.2;
    }
    s.affect.valence = clamp(v, -1, 1);
    s.affect.arousal = clamp(a);
    const ranked = Object.entries(tags)
        .filter(([, v]) => v > 0.4)
        .sort((a, b) => b[1] - a[1]);
    s.affect.tags = ranked.slice(0, 5).map(([k]) => k);
    s.affect.level = ranked[0]?.[0] ?? (negSum > posSum ? '疲惫' : '平淡');
}
/** 情绪词表（用于密度评分与记忆过滤）。 */
export const AFFECT_WORDS = {
    zh: [
        '想',
        '喜欢',
        '爱',
        '抱',
        '亲',
        '贴',
        '暖',
        '靠',
        '安心',
        '想你',
        '心疼',
        '温柔',
        '可爱',
        '傻',
        '哭',
        '难过',
        '生气',
        '不理你',
        '讨厌',
        '对不起',
        '吵架',
        '和好',
        '抱抱',
        '亲亲',
        '想你',
        '想你',
        '陪',
        '等你',
        '晚安',
        '早安',
        '乖',
        '乖乖',
        '宝贝',
        '亲爱的',
    ],
    en: [
        'love',
        'miss',
        'hug',
        'kiss',
        'hold',
        'warm',
        'soft',
        'cute',
        'sorry',
        'sleep',
        'good night',
        'good morning',
        'stay',
        'close',
        'sweet',
        'darling',
        'baby',
        'yours',
    ],
};
/** 判断一个词是否情感词。 */
export function isAffectWord(w) {
    return AFFECT_WORDS.zh.includes(w) || AFFECT_WORDS.en.includes(w);
}
export { clampSigned };
