"""
Responsabilidad Única: Worker persistente por stdio (JSON Lines) que sintetiza frases en MP3
y captura eventos exactos `WordBoundary` (inicio y duración en milisegundos de cada palabra)
mediante `edge-tts` sin reiniciar Python por cada escena, con UTF-8 estricto en Windows.
"""

import asyncio
import base64
import json
import sys
import edge_tts

TICKS_PER_MS = 10_000.0


async def synthesize_mp3_with_words(
    text: str, voice: str, rate: str, pitch: str
) -> tuple[bytes, list[dict]]:
    communicate = edge_tts.Communicate(
        text=text,
        voice=voice,
        rate=rate,
        pitch=pitch,
        boundary="WordBoundary",
    )
    chunks: list[bytes] = []
    words: list[dict] = []

    async for chunk in communicate.stream():
        chunk_type = chunk.get("type")
        if chunk_type == "audio" and chunk.get("data"):
            chunks.append(chunk["data"])
        elif chunk_type == "WordBoundary":
            word_text = str(chunk.get("text") or "").strip()
            if not word_text:
                continue
            offset_ticks = float(chunk.get("offset") or 0)
            dur_ticks = float(chunk.get("duration") or 0)
            start_ms = round(offset_ticks / TICKS_PER_MS, 1)
            duration_ms = round(max(10.0, dur_ticks / TICKS_PER_MS), 1)
            words.append(
                {
                    "text": word_text,
                    "startMs": start_ms,
                    "durationMs": duration_ms,
                }
            )

    return b"".join(chunks), words


async def handle_request(payload: dict) -> dict:
    req_id = payload.get("id")
    text = str(payload.get("text") or "").strip()
    voice = str(payload.get("voice") or "es-MX-DaliaNeural").strip()
    rate = str(payload.get("rate") or "+0%").strip()
    pitch = str(payload.get("pitch") or "+0Hz").strip()

    if not text:
        return {"id": req_id, "ok": False, "error": "Texto vacío para sintetizar."}

    # Reintentar 1 vez automáticamente si el WebSocket de Edge corta de forma transitoria
    last_error = None
    for attempt in range(2):
        try:
            mp3_bytes, words = await synthesize_mp3_with_words(text, voice, rate, pitch)
            if not mp3_bytes:
                raise RuntimeError("Microsoft Edge TTS devolvió un flujo de audio vacío.")
            return {
                "id": req_id,
                "ok": True,
                "audioBase64": base64.b64encode(mp3_bytes).decode("ascii"),
                "byteLength": len(mp3_bytes),
                "words": words,
            }
        except Exception as exc:
            last_error = exc
            if attempt == 0:
                await asyncio.sleep(0.45)

    return {"id": req_id, "ok": False, "error": str(last_error)}


async def main() -> None:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    loop = asyncio.get_running_loop()
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            payload = json.loads(line)
        except Exception as exc:
            response = {"id": None, "ok": False, "error": f"JSON inválido: {exc}"}
        else:
            response = await handle_request(payload)

        sys.stdout.write(json.dumps(response, ensure_ascii=True) + "\n")
        sys.stdout.flush()

    await loop.shutdown_asyncgens()


if __name__ == "__main__":
    asyncio.run(main())
