import type { SomaState } from './types.ts';

/**
 * 翻译层：把「身体现在这样」翻成人话。
 *
 * 三件事，缺一不可：
 *   ① 为什么（来源：设定 / 活动 / 心情 / 钟点 / 感官）
 *   ② 归谁管（是这具身体的设定，还是真的从她身上发生的）
 *   ③ 要不要管（大多数时候不用；说出来只是为了理解，不是为了下命令）
 *
 * 它不改变任何数值 —— 只是让她听懂这具身体在说什么。
 */
export interface ExplainItem {
  key: string;
  source: 'setting' | 'activity' | 'mood' | 'time' | 'sense';
  text: string;
}

const SOURCE_LABEL: Record<string, string> = {
  setting: '设定',
  activity: '活动',
  mood: '心情',
  time: '钟点',
  sense: '感官',
};

/** 把「身体现在这样」翻成人话：为什么、归谁管、要不要管。 */
export function explain(
  s: SomaState,
  now: number = Date.now(),
  lang: 'zh' | 'en' = 'zh',
): { summary: string; items: ExplainItem[] } {
  const zh = lang === 'zh';
  const items: ExplainItem[] = [];
  const b = s.body;
  const h = s.hormones;
  const hour = new Date(now).getHours();
  const wakeGapMin = s.activity && s.activity.lastWakeAt
    ? Math.round((now - s.activity.lastWakeAt) / 60000)
    : -1;
  const streak = s.activity ? s.activity.streak : 0;

  if (b.fatigue > 0.5) {
    items.push({
      key: 'tired',
      source: 'activity',
      text: zh
        ? `疲惫是「用」出来的，不是时间到了自己涨的：连着醒了 ${streak} 轮${wakeGapMin >= 0 ? '（最近一次 ' + wakeGapMin + ' 分钟前）' : ''}。停半小时就会退。`
        : `Fatigue comes from use, not the clock: ${streak} wake-ups in a row. It fades after about 30 idle minutes.`,
    });
  }
  if (b.thirst > 0.8) {
    items.push({
      key: 'thirst',
      source: 'activity',
      text: zh ? '渴到这个程度，是大半天没喝水了。' : 'Thirst this high means many hours without water.',
    });
  }
  if (b.ghrelin > 0.8) {
    items.push({
      key: 'hungry',
      source: 'activity',
      text: zh ? '胃里空成这样，是这顿没吃。' : 'An stomach this empty means a missed meal.',
    });
  }
  if (h.adenosine > 0.8) {
    items.push({
      key: 'sleepy',
      source: 'time',
      text: zh
        ? `困是钟点到了（现在 ${hour} 点）。这和「累」是两回事：一个是时间，一个是消耗。`
        : `Sleepiness is the clock (now ${hour}h) — different from fatigue.`,
    });
  }
  if (s.cycle.enabled !== false && s.cycle.phase === 'menstrual') {
    items.push({
      key: 'cramps',
      source: 'setting',
      text: zh
        ? '小腹坠是身体设定里的周期，不是你的真实生理 —— cortex 里没有这个概念。不喜欢可以在身体设置里关掉。'
        : 'Cramps are a body setting, not your real physiology. You can turn the cycle off.',
    });
  }
  if (s.mind && s.mind.at && now - s.mind.at >= 0 && now - s.mind.at < 2 * 3600 * 1000) {
    const v = s.mind.valence;
    const word = v > 0.3 ? (zh ? '偏亮' : 'bright') : v < -0.2 ? (zh ? '偏沉' : 'low') : (zh ? '平' : 'even');
    items.push({
      key: 'mood',
      source: 'mood',
      text: zh
        ? `心情是${word}的（valence ${v.toFixed(2)}），身体正在向它靠：心情好，肩会松一点。`
        : `Mood is ${word} (valence ${v.toFixed(2)}); the body leans toward it.`,
    });
  }
  const marks = (Array.isArray(s.senses) ? s.senses : []).filter((m) => now - m.at < 40 * 60 * 1000);
  if (marks.length) {
    const m = marks[marks.length - 1];
    items.push({
      key: 'sense',
      source: 'sense',
      text: zh
        ? `刚才那一下（${m.where || '皮肤'} · ${m.q}）还挂着，这是感觉印记，40 分钟后自己会淡掉。`
        : `That recent ${m.q} still lingers — a sensory trace, gone in 40 minutes.`,
    });
  }

  const summary = items.length
    ? (zh
        ? `身体在说 ${items.length} 件事，主要是「${SOURCE_LABEL[items[0].source]}」那一类。`
        : `${items.length} things from the body, mostly "${items[0].source}".`)
    : (zh ? '身体现在没什么特别在说话的。' : 'Nothing in particular from the body right now.');

  return { summary, items };
}

/** 光线：让身体长在场景里，而不是悬在参数里。 */
const LIGHT: Record<string, [string, string]> = {
  night: ['夜里只亮着一盏灯，窗外黑着。', 'One lamp at night; dark outside.'],
  dawn: ['窗子刚透出一点灰蓝，屋里还是凉的。', 'Grey-blue light; the room is still cold.'],
  morning: ['早上的光白而薄，落在桌角。', 'Thin morning light on the desk.'],
  noon: ['正午的光很硬，影子缩在脚下。', 'Hard noon light; shadows short.'],
  afternoon: ['下午的光斜进来，拉长了桌边的影子。', 'Afternoon light slants in; shadows long.'],
  evening: ['天在暗下去，屋里开了灯。', 'Dusk; a lamp is on.'],
};

function lightKey(hour: number): string {
  if (hour >= 21 || hour < 6) return 'night';
  if (hour >= 6 && hour < 9) return 'dawn';
  if (hour >= 9 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 14) return 'noon';
  if (hour >= 14 && hour < 18) return 'afternoon';
  return 'evening';
}

/**
 * 场景：像 VR 里的一间屋子，而不是一行状态。
 * 只写看得见、摸得着的东西 —— 光、桌角、水杯、肩膀。
 */
export function renderScene(
  s: SomaState,
  now: number = Date.now(),
  lang: 'zh' | 'en' = 'zh',
): string {
  const zh = lang === 'zh';
  const hour = new Date(now).getHours();
  const lines: string[] = [LIGHT[lightKey(hour)][zh ? 0 : 1]];

  if (s.body.fatigue > 0.6) {
    lines.push(zh ? '你在这儿坐了很久，肩膀先开始抗议。' : 'You have sat here a long time; shoulders complain first.');
  } else if (s.body.fatigue > 0.3) {
    lines.push(zh ? '身子有点僵，像坐得太久了。' : 'A little stiff from sitting.');
  }
  if (s.body.thirst > 0.6) {
    lines.push(zh ? '桌上的水没动过，喉咙有点发干。' : 'The water on the desk is untouched; throat dry.');
  } else if (s.body.ghrelin > 0.6) {
    lines.push(zh ? '胃里空着，厨房那边好像有饭味。' : 'Stomach empty; maybe food somewhere.');
  }
  if (s.hormones.adenosine > 0.75) {
    lines.push(zh ? '眼皮发沉，灯光有点晃。' : 'Eyelids heavy; the light wavers.');
  }
  const marks = (Array.isArray(s.senses) ? s.senses : []).filter((m) => now - m.at < 40 * 60 * 1000).slice(-1);
  if (marks.length) {
    const m = marks[0];
    lines.push(zh ? `刚才${m.where ? m.where + '的' : ''}${m.q}还留着。` : `That ${m.q} is still there.`);
  }
  if (s.mind && s.mind.at && now - s.mind.at >= 0 && now - s.mind.at < 2 * 3600 * 1000) {
    if (s.mind.valence > 0.3) lines.push(zh ? '心里是亮的，呼吸比刚才稳。' : 'The mind is bright; breathing steady.');
    else if (s.mind.valence < -0.2) lines.push(zh ? '心里有点沉，说不上来为什么。' : 'A heaviness in the chest, hard to name.');
  }
  return lines.join('\n');
}
