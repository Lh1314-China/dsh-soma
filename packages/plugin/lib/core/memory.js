import { computeDensity } from './mood.js';
import { AFFECT_WORDS } from './emotion.js';
/** 密度阈值：低于这个不进记忆（闲聊不记）。 */
export const MEMORY_DENSITY_LINE = 0.25;
/** 工程内容硬过滤：命中任一条 → 不记。 */
const ENGINEERING_PATTERNS = [
    /```[\s\S]*?```/,
    /[A-Za-z]:\\[^\s]+/,
    /(?:^|\s)\/(?:home|usr|var|tmp)\//,
    /\b(?:npm|pnpm|yarn|git|docker|kubectl|npm i|npm run)\b/i,
    /\.(?:ts|js|tsx|json|py|ps1|md|sql|yml|yaml)\b/i,
    /\b(?:TODO|FIXME|stack trace|error code|ENOENT|EPERM|ERR_)\b/,
    // 砚 2026-12-01：上面六条全是 ASCII，`我想先看下代码` 直接放行。
    // 补中文工程词 —— 它防得住贴代码，但防不住「聊工程」。
    /代码|接口|报错|编译|部署|数据库|服务器|函数|变量|仓库|分支|提交|调试|日志|配置|依赖|测试|脚本|终端|命令行|端口|进程|内存|磁盘|网络|协议|框架|插件|安装|升级|回滚|版本号|报错码/,
];
/** 是否工程内容。 */
export function isEngineering(text) {
    return ENGINEERING_PATTERNS.some((re) => re.test(text));
}
/** 是否值得记为情感片段。 */
export function shouldRemember(text, line = MEMORY_DENSITY_LINE) {
    if (!text || text.length < 4)
        return false;
    if (isEngineering(text))
        return false;
    return computeDensity(text) >= line;
}
/** 生成条目（不写存储，只构造）。 */
export function buildEntry(text, kind = 'moment', state) {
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
export class InMemoryAdapter {
    id = 'memory';
    label = 'In-memory';
    readonly = false;
    capabilities = ['search', 'write', 'recent'];
    items = [];
    async search(q) {
        const text = (q.text ?? '').toLowerCase();
        return this.items
            .filter((e) => !q.kind || e.kind === q.kind)
            .filter((e) => !q.from || e.at >= q.from)
            .filter((e) => !q.to || e.at <= q.to)
            .filter((e) => !text || e.text.toLowerCase().includes(text))
            .slice(-(q.limit ?? 20))
            .reverse();
    }
    async write(entry) {
        this.items.push(entry);
        return entry.id;
    }
    async recent(n) {
        return this.items.slice(-n).reverse();
    }
    async health() {
        return { ok: true, detail: `${this.items.length} entries` };
    }
    /** 测试用：清空。 */
    clear() {
        this.items = [];
    }
}
