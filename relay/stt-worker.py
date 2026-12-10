#!/usr/bin/env python3
import json
import os
import sys

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "missing wav path"}, ensure_ascii=False))
        sys.exit(1)
    wav_path = sys.argv[1]
    model_size = os.environ.get("TALKTALK_STT_MODEL", "base")
    cache_dir = os.environ.get("TALKTALK_STT_CACHE", "/home/ubuntu/talktalk-relay/stt-models")
    os.makedirs(cache_dir, exist_ok=True)
    try:
        from faster_whisper import WhisperModel
        model = WhisperModel(model_size, device="cpu", compute_type="int8", download_root=cache_dir)
        segments, _info = model.transcribe(
            wav_path,
            language="zh",
            beam_size=3,
            vad_filter=True,
            initial_prompt="以下是普通话日常对话，请使用简体中文并加上合适标点。",
        )
        text = "".join((seg.text or "") for seg in segments).strip()
        print(json.dumps({"ok": True, "text": text}, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        sys.exit(1)

if __name__ == "__main__":
    main()
