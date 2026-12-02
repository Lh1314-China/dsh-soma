# -*- coding: utf-8 -*-
"""dsh-soma 的语音合成：一句话 → mp3。

只做合成，不播放（面板里由浏览器 <audio> 播）。
用的音色和鲸鱼直播插件（dsh-whale-live）是同一个：zh-CN-XiaoyiNeural。

用法（由插件调用）：
  python tts.py <out.mp3> <voice> <rate> <pitch> <text>

输出最后一行是 JSON：{"ok": true, "path": "...", "ms": 1234}
失败时：{"ok": false, "error": "..."}
"""
import asyncio
import json
import os
import sys
import time


async def synth(out_path, voice, rate, pitch, text):
    import edge_tts

    started = time.time()
    comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
    await comm.save(out_path)
    if not os.path.exists(out_path) or os.path.getsize(out_path) < 128:
        raise RuntimeError("合成出来的文件是空的（多半是 edge-tts 握手被拒，见 README）")
    return int((time.time() - started) * 1000)


def main():
    # ⚠️ 正文优先从 stdin 读：Windows 上中文走命令行 argv 会被转成 ANSI 的 '????'，
    #    于是 edge-tts 收到四个问号、服务端直接拒绝（表现为 NoAudioReceived）。
    #    实测过：argv 里 "测试诊断" → "????"。argv 只留 5 个纯 ASCII 参数。
    out_path = sys.argv[1] if len(sys.argv) > 1 else ''
    voice = sys.argv[2] if len(sys.argv) > 2 else 'zh-CN-XiaoyiNeural'
    rate = sys.argv[3] if len(sys.argv) > 3 else '+8%'
    pitch = sys.argv[4] if len(sys.argv) > 4 else '+4Hz'
    if not out_path:
        print(json.dumps({"ok": False, "error": "usage: tts.py <out> <voice> <rate> <pitch>  (text via stdin)"}, ensure_ascii=False))
        return 2

    if len(sys.argv) > 5:
        text = sys.argv[5]
    else:
        try:
            text = sys.stdin.read()
        except Exception as exc:  # noqa: BLE001
            print(json.dumps({"ok": False, "error": "read stdin failed: %s" % exc}, ensure_ascii=False))
            return 2
    text = (text or "").strip()
    if not text:
        print(json.dumps({"ok": False, "error": "empty text"}, ensure_ascii=False))
        return 2
    # edge-tts 对超长文本会自己分块，这里先截一下免得一次念三分钟
    if len(text) > 800:
        text = text[:800]

    last_error = ""
    for attempt in range(3):
        try:
            ms = asyncio.run(synth(out_path, voice, rate, pitch, text))
            print(json.dumps({"ok": True, "path": out_path, "ms": ms}, ensure_ascii=False))
            return 0
        except Exception as exc:  # noqa: BLE001 —— 三种失败都要把原因带给调用方，不能静默
            last_error = "%s: %s" % (type(exc).__name__, exc)
            time.sleep(0.6 * (attempt + 1))
    try:
        if os.path.exists(out_path):
            os.remove(out_path)
    except OSError:
        pass
    print(json.dumps({"ok": False, "error": last_error, "argv": sys.argv[1:], "text_len": len(text or "")}, ensure_ascii=False))
    return 1


if __name__ == "__main__":
    sys.exit(main())
