import type { AffectionEntry, MemoryAdapter, MemoryHit, MemoryQuery } from './types.ts';
import { computeDensity } from './mood.ts';
import { AFFECT_WORDS } from './emotion.ts';

/** 密度阈值：低于这个不进记忆（闲聊不记）。 */
export const MEMORY_DENSITY_LINE = 0.5;

/** 工程内容硬过滤：命中任一条 → 不记。 */
const ENGINEERING_PATTERNS = [
  /```[\s\S]*?```/,
  /[A-Za-z]:\\[^\s]+/,
  /(?:^|\s)\/(?:home|usr|var|tmp)\//,
  /\b(?:npm|pnpm|yarn|git|docker|kubectl|npm i|npm run)\b/i,
  /\.(?:ts|js|tsx|json|py|ps1|md|sql|yml|yaml)\b/i,
  /\b(?:TODO|FIXME|stack trace|error code|EOENT|EPERM|ERR_)\b/,
];

/** 是否工程内容。 */
export function isEngineering(text: string): boolean {
  return ENGINEERING_PATTERNS.some((re) => re.test(text));
}

/** 是否值得记为情感片段。 */
export function shouldRemember(text: string, line: number = MEMORY_DENSITY_LINE): boolean {
  if (!text || text.length < 4) return false;
  if (isEngineering(text)) return false;
  return computeDensity(text) >= line;
}

/** 生成条目（不写存储，只构造）。 */
export function buildEntry(
  text: string,
  kind: AffectionEntry['kind'] = 'moment',
  state?: AffectionEntry['state']
): AffectionEntry {
  return {
    id: `aff-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    at: Date.now(),
    kind,
    text,
    state,
    density: computeDensity(text),
    tags: AFFECT_WORDS.zh.filter((w) => text.includes(w)).slice(0, 6),
  };
}

/** 内存适配器（默认、零依赖、可单测）。 */
export class InMemoryAdapter implements MemoryAdapter {
  readonly id = 'memory';
  readonly label = 'In-memory';
  readonly readonly = false;
  readonly capabilities: Array<'search' | 'write' | 'recent'> = ['search', 'write', 'recent'];
  private items: AffectionEntry[] = [];

  async search(q: MemoryQuery): Promise<MemoryHit[]> {
    const text = (q.text ?? '').toLowerCase();
    return this.items
      .filter((e) => !q.kind || e.kind === q.kind)
      .filter((e) => !q.from || e.at >= q.from)
      .filter((e) => !q.to || e.at <= q.to)
      .filter((e) => !text || e.text.toLowerCase().includes(text))
      .slice(-(q.limit ?? 20))
      .reverse();
  }

  async write(entry: AffectionEntry): Promise<string> {
    this.items.push(entry);
    return entry.id;
  }

  async recent(n: number): Promise<AffectionEntry[]> {
    return this.items.slice(-n).reverse();
  }

  async health(): Promise<{ ok: boolean; detail: string }> {
    return { ok: true, detail: `${this.items.length} entries` };
  }

  /** 测试用：清空。 */
  clear(): void {
    this.items = [];
  }
}
