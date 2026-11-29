"""One-off speech-to-speech test of gemini-3.8-live. Real call on your key; the app is not changed.

    cd backend
    # put GEMINI_API_KEY=... in backend/.env, then:
    .venv\\Scripts\\python scripts\\try_gemini_live.py
    .venv\\Scripts\\python scripts\\try_gemini_live.py --text "How much does Gupta owe?"
    .venv\\Scripts\\python scripts\\try_gemini_live.py --wav my-recording.wav     # 16 kHz, mono, 16-bit

It speaks the sentence with a Windows voice (or sends your recording), then saves Gemini's spoken
answer to live-reply.wav. Only two made-up customer names are sent, not your shop data.

Protocol: https://ai.google.dev/gemini-api/docs/live-api/get-started-websocket
"""

import argparse
import asyncio
import base64
import json
import os
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

from dotenv import load_dotenv
from websockets.asyncio.client import connect

BACKEND = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND / ".env")
sys.stdout.reconfigure(encoding="utf-8")

MODEL = os.getenv("GEMINI_LIVE_MODEL") or "gemini-3.8-live"
URL = ("wss://generativelanguage.googleapis.com/ws/"
       "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=")
SETUP = {
    "model": f"models/{MODEL}",
    "generationConfig": {"responseModalities": ["AUDIO"]},
    "systemInstruction": {"parts": [{"text": (
        "You are the voice assistant of a small grocery shop. Customers: Ramesh Kumar, Gupta ji. When the owner "
        "wants to record credit or a payment, or asks a balance, call the function shop_action, then answer in one "
        "short sentence in the owner's language. Nothing is saved until the owner confirms.")}]},
    "tools": [{"functionDeclarations": [{
        "name": "shop_action",
        "description": "What the owner wants done.",
        "parameters": {"type": "OBJECT", "properties": {
            "type": {"type": "STRING", "enum": ["add_credit", "record_payment", "check_balance"]},
            "customer": {"type": "STRING"},
            "amount": {"type": "NUMBER"}}, "required": ["type", "customer"]},
    }]}],
    "inputAudioTranscription": {},
    "outputAudioTranscription": {},
}


def synthesize(text: str) -> Path:
    """Make a 16 kHz mono WAV of `text` with the built-in Windows voice."""
    path = Path(tempfile.mkdtemp()) / "question.wav"
    script = (
        "Add-Type -AssemblyName System.Speech;"
        "$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,"
        "[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono);"
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;"
        "$s.SetOutputToWaveFile($env:OUT, $f); $s.Speak($env:SAY); $s.Dispose()"
    )
    subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True,
                   env={**os.environ, "OUT": str(path), "SAY": text})
    return path


def read_pcm(path: Path) -> bytes:
    with wave.open(str(path), "rb") as audio:
        if (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) != (16000, 1, 2):
            raise SystemExit("The recording must be 16 kHz, mono, 16-bit WAV.")
        return audio.readframes(audio.getnframes())


async def talk(key: str, pcm: bytes, output: Path) -> int:
    started = time.perf_counter()
    async with connect(URL + key, max_size=None, open_timeout=15) as socket:
        await socket.send(json.dumps({"setup": SETUP}))
        first = json.loads(await asyncio.wait_for(socket.recv(), 20))
        if "setupComplete" not in first:
            print("Unexpected first message:", json.dumps(first)[:500])
            return 1
        print(f"Connected to {MODEL} in {time.perf_counter() - started:.1f}s")

        # The speech, then silence so Gemini notices the sentence has ended.
        data = pcm + b"\x00" * 16000 * 2 * 2
        for start in range(0, len(data), 3200):  # 100 ms pieces
            await socket.send(json.dumps({"realtimeInput": {"audio": {
                "data": base64.b64encode(data[start:start + 3200]).decode(), "mimeType": "audio/pcm;rate=16000"}}}))
            await asyncio.sleep(0.05)
        sent = time.perf_counter()

        audio, heard, said, actions, first_audio = bytearray(), "", "", [], None
        while True:
            message = json.loads(await asyncio.wait_for(socket.recv(), 30))
            for call in message.get("toolCall", {}).get("functionCalls", []):
                actions.append((call.get("name"), call.get("args")))
                await socket.send(json.dumps({"toolResponse": {"functionResponses": [{
                    "id": call.get("id"), "name": call.get("name"),
                    "response": {"result": "Shown to the owner. Waiting for confirmation, not saved yet."}}]}}))
            content = message.get("serverContent", {})
            heard += content.get("inputTranscription", {}).get("text", "")
            said += content.get("outputTranscription", {}).get("text", "")
            for part in content.get("modelTurn", {}).get("parts", []):
                if "inlineData" in part:
                    first_audio = first_audio or time.perf_counter() - sent
                    audio += base64.b64decode(part["inlineData"]["data"])
            if content.get("turnComplete") and audio:
                break

    with wave.open(str(output), "wb") as reply:
        reply.setnchannels(1)
        reply.setsampwidth(2)
        reply.setframerate(24000)
        reply.writeframes(bytes(audio))
    print("Gemini heard :", heard.strip() or "(no transcript)")
    print("Action       :", actions or "(none)")
    print("Gemini said  :", said.strip() or "(no transcript)")
    print(f"First sound after {first_audio:.1f}s. Spoken reply: {output} ({len(audio) / 48000:.1f}s)")
    return 0


def main() -> int:
    options = argparse.ArgumentParser()
    options.add_argument("--text", default="Add five hundred rupees credit to Ramesh")
    options.add_argument("--wav", type=Path)
    args = options.parse_args()
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key:
        print("No key. Put GEMINI_API_KEY=your-key in backend/.env (do not paste it into a chat).")
        return 2
    pcm = read_pcm(args.wav or synthesize(args.text))
    try:
        return asyncio.run(talk(key, pcm, BACKEND / "live-reply.wav"))
    except Exception as error:  # never print the URL: it contains the key
        print("The test failed:", type(error).__name__, str(error).replace(key, "***")[:400])
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
