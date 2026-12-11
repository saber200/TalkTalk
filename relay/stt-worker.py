#!/usr/bin/env python3
import json
import os
import sys
import wave
import numpy as np

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")


def load_wav_as_float32(wav_path: str) -> np.ndarray:
    """Decode standard PCM WAV directly with stdlib wave + numpy, bypassing PyAV metadata_errors incompatibility."""
    with wave.open(wav_path, "rb") as wf:
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        framerate = wf.getframerate()
        raw = wf.readframes(wf.getnframes())

    if sampwidth == 2:
        audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        audio = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth}")

    if n_channels > 1:
        audio = audio.reshape(-1, n_channels).mean(axis=1)

    if framerate != 16000 and len(audio) > 0:
        duration = len(audio) / float(framerate)
        target_len = max(1, int(round(duration * 16000)))
        x_old = np.linspace(0.0, duration, num=len(audio), endpoint=False)
        x_new = np.linspace(0.0, duration, num=target_len, endpoint=False)
        audio = np.interp(x_new, x_old, audio).astype(np.float32)

    return audio


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "missing wav path"}, ensure_ascii=False))
        sys.exit(1)
    wav_path = sys.argv[1]
    model_size = os.environ.get("TALKTALK_STT_MODEL", "base")
    cache_dir = os.environ.get("TALKTALK_STT_CACHE", "/home/ubuntu/talktalk-relay/stt-models")
    os.makedirs(cache_dir, exist_ok=True)
    try:
        audio = load_wav_as_float32(wav_path)
        if audio.size < 1600:
            print(json.dumps({"ok": True, "text": ""}, ensure_ascii=False))
            return

        from faster_whisper import WhisperModel

        model = WhisperModel(model_size, device="cpu", compute_type="int8", download_root=cache_dir)
        segments, _info = model.transcribe(
            audio,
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
