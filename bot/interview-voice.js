"use strict";

const { Readable } = require("node:stream");
const WebSocket = require("ws");
const {
  joinVoiceChannel, entersState, VoiceConnectionStatus, createAudioPlayer,
  AudioPlayerStatus, createAudioResource, StreamType, EndBehaviorType,
  NoSubscriberBehavior
} = require("@discordjs/voice");
const prism = require("prism-media");

function wavFromPcm(pcm, sampleRate = 48000, channels = 2) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8); header.write("fmt ", 12); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function pcm24MonoTo48Stereo(pcm) {
  if (pcm.length % 2) throw new Error("Realtime TTS returned an invalid PCM16 buffer.");
  const output = Buffer.allocUnsafe(pcm.length * 4);
  let out = 0;
  for (let i = 0; i < pcm.length; i += 2) {
    const sample = pcm.readInt16LE(i);
    for (let repeat = 0; repeat < 2; repeat++) {
      output.writeInt16LE(sample, out); output.writeInt16LE(sample, out + 2); out += 4;
    }
  }
  return output;
}

async function transcribePcm(pcm, apiKey, model = process.env.INTERVIEW_STT_MODEL || "gpt-transcribe") {
  const form = new FormData();
  form.append("file", new Blob([wavFromPcm(pcm)], { type: "audio/wav" }), "answer.wav");
  form.append("model", model);
  form.append("languages[]", "ru");
  form.append("prompt", "Русская речь на собеседовании для GTIphoneXTools. Названия: XenoCore, Assistant, Media, GTIphoneXTools.");
  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST", headers: { Authorization: "Bearer " + apiKey }, body: form, signal: AbortSignal.timeout(60000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("Speech transcription failed (" + response.status + "): " + String(payload.error?.message || "unknown error").slice(0, 250));
  return String(payload.text || "").trim();
}

function createVoiceService({ apiKey = process.env.OPENAI_API_KEY } = {}) {
  let connection = null, player = null, receiver = null, activeUserId = null, ttsSocket = null;
  let ttsReadyPromise = null;

  function sendTtsEvent(event) {
    if (!ttsSocket || ttsSocket.readyState !== WebSocket.OPEN) throw new Error("Realtime TTS connection is not open.");
    ttsSocket.send(JSON.stringify(event));
  }

  async function waitForTtsEvent(types, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error("Realtime TTS timed out waiting for " + types.join("/"))); }, timeoutMs);
      const onMessage = raw => {
        let event;
        try { event = JSON.parse(raw.toString()); } catch { return; }
        if (event.type === "error") { cleanup(); reject(new Error(event.error?.message || "Realtime TTS API error.")); return; }
        if (types.includes(event.type)) { cleanup(); resolve(event); }
      };
      const onError = error => { cleanup(); reject(error); };
      const onClose = () => { cleanup(); reject(new Error("Realtime TTS connection closed unexpectedly.")); };
      const cleanup = () => { clearTimeout(timer); ttsSocket?.off("message", onMessage); ttsSocket?.off("error", onError); ttsSocket?.off("close", onClose); };
      ttsSocket.on("message", onMessage); ttsSocket.on("error", onError); ttsSocket.on("close", onClose);
    });
  }

  async function ensureTtsConnection() {
    if (ttsSocket?.readyState === WebSocket.OPEN) return;
    if (ttsReadyPromise) return ttsReadyPromise;
    ttsReadyPromise = (async () => {
      if (!apiKey) throw new Error("OPENAI_API_KEY is missing.");
      ttsSocket = new WebSocket("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini", {
        headers: { Authorization: "Bearer " + apiKey }
      });
      const created = waitForTtsEvent(["session.created"]);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Realtime TTS connection timed out.")), 20000);
        ttsSocket.once("open", () => { clearTimeout(timer); resolve(); });
        ttsSocket.once("error", error => { clearTimeout(timer); reject(error); });
      });
      await created;
      const updated = waitForTtsEvent(["session.updated"]);
      sendTtsEvent({
        type: "session.update",
        session: {
          type: "realtime",
          output_modalities: ["audio"],
          audio: { output: { format: { type: "audio/pcm", rate: 24000 }, voice: process.env.INTERVIEW_TTS_VOICE || "cedar" } },
          instructions: "Ты — ИИ-голос администратора XenoCore | HQ. Говори на русском языке дружелюбным, уверенным мужским голосом администратора: тепло, спокойно, чётко и естественно, без роботизированной монотонности. Зачитывай только переданный текст дословно, не добавляй вопросы, комментарии или новые сведения. Не торопись; делай короткие естественные паузы между предложениями."
        }
      });
      await updated;
    })();
    try { await ttsReadyPromise; } finally { ttsReadyPromise = null; }
  }

  async function generateSpeechPcm(text) {
    await ensureTtsConnection();
    return new Promise((resolve, reject) => {
      const chunks = [];
      let spokenTranscript = "";
      let settled = false;
      const timer = setTimeout(() => finish(new Error("Realtime speech generation timed out.")), 60000);
      const finish = error => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        ttsSocket?.off("message", onMessage);
        ttsSocket?.off("error", onError);
        if (error) reject(error);
        else if (!chunks.length) reject(new Error("Realtime TTS returned no audio."));
        else {
          const normalize = value => String(value || "").toLocaleLowerCase("ru-RU").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean);
          const left = normalize(spokenTranscript), right = normalize(text);
          const row = Array.from({ length: left.length + 1 }, (_, i) => { const r = new Array(right.length + 1); r[0] = i; return r; });
          for (let j = 0; j <= right.length; j++) row[0][j] = j;
          for (let i = 1; i <= left.length; i++) for (let j = 1; j <= right.length; j++) row[i][j] = Math.min(row[i - 1][j] + 1, row[i][j - 1] + 1, row[i - 1][j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
          const similarity = 1 - row[left.length][right.length] / Math.max(1, left.length, right.length);
          if (!spokenTranscript || similarity < 0.88) reject(new Error("Realtime TTS changed too much of the prompt; interview paused to avoid asking a different question."));
          else resolve(pcm24MonoTo48Stereo(Buffer.concat(chunks)));
        }
      };
      const onError = error => finish(error);
      const onMessage = raw => {
        let event;
        try { event = JSON.parse(raw.toString()); } catch { return; }
        if (event.type === "response.output_audio.delta" && event.delta) chunks.push(Buffer.from(event.delta, "base64"));
        if (event.type === "response.output_audio_transcript.delta" && event.delta) spokenTranscript += event.delta;
        if (event.type === "response.output_audio_transcript.done" && event.transcript) spokenTranscript = event.transcript;
        if (event.type === "error") finish(new Error(event.error?.message || "Realtime TTS API error."));
        if (event.type === "response.done") {
          if (event.response?.status !== "completed") finish(new Error("Realtime TTS response did not complete."));
          else finish(null);
        }
      };
      ttsSocket.on("message", onMessage);
      ttsSocket.once("error", onError);
      try {
        sendTtsEvent({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: String(text).slice(0, 4000) }] } });
        sendTtsEvent({ type: "response.create", response: { output_modalities: ["audio"] } });
      } catch (error) { finish(error); }
    });
  }

  async function connect(channel) {
    if (!apiKey) throw new Error("OPENAI_API_KEY is missing.");
    if (!channel || !channel.guild || channel.type !== 2) throw new Error("Interview voice channel is unavailable.");
    if (connection) await disconnect();
    connection = joinVoiceChannel({ channelId: channel.id, guildId: channel.guild.id, adapterCreator: channel.guild.voiceAdapterCreator, selfDeaf: false, selfMute: false });
    await entersState(connection, VoiceConnectionStatus.Ready, 20000);
    player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    connection.subscribe(player);
    receiver = connection.receiver;
    await ensureTtsConnection();
    return connection;
  }

  async function speak(text) {
    if (!connection || !player) throw new Error("Voice connection is not ready.");
    const pcm = await generateSpeechPcm(text);
    const resource = createAudioResource(Readable.from([pcm]), { inputType: StreamType.Raw });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error("Discord voice playback timed out.")); }, 60000);
      const onIdle = () => { cleanup(); resolve(); };
      const onError = error => { cleanup(); reject(error); };
      const cleanup = () => { clearTimeout(timer); player.off(AudioPlayerStatus.Idle, onIdle); player.off("error", onError); };
      player.once(AudioPlayerStatus.Idle, onIdle); player.once("error", onError);
      player.play(resource);
    });
  }

  async function capturePcm(userId, { startTimeoutMs = 10000, maxDurationMs = 90000, silenceMs = 4500 } = {}) {
    if (!receiver) throw new Error("Voice receiver is not ready.");
    if (activeUserId) throw new Error("Another candidate is already being captured.");
    activeUserId = userId;
    const opusStream = receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: silenceMs } });
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    const chunks = []; let size = 0, started = false, settled = false, startTimer, maxTimer;
    return new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(startTimer); clearTimeout(maxTimer); opusStream.unpipe(decoder); opusStream.destroy(); decoder.destroy(); activeUserId = null; };
      const finish = error => {
        if (settled) return;
        settled = true; cleanup();
        if (error) reject(error); else resolve(size ? Buffer.concat(chunks, size) : null);
      };
      startTimer = setTimeout(() => finish(null), startTimeoutMs);
      maxTimer = setTimeout(() => finish(new Error("Candidate speech exceeded the 90-second safety limit.")), maxDurationMs);
      decoder.on("data", chunk => {
        if (!started) { started = true; clearTimeout(startTimer); }
        size += chunk.length;
        if (size > 48_000 * 2 * 2 * 90) return finish(new Error("Audio buffer exceeded the safety limit."));
        chunks.push(Buffer.from(chunk));
      });
      decoder.once("end", () => finish(null));
      decoder.once("error", finish);
      opusStream.once("error", finish);
      opusStream.pipe(decoder);
    });
  }

  async function answer(userId) {
    const pcm = await capturePcm(userId);
    if (!pcm) return "";
    return transcribePcm(pcm, apiKey);
  }

  async function disconnect() {
    try { player?.stop(true); } catch {}
    try { connection?.destroy(); } catch {}
    try { if (ttsSocket && ttsSocket.readyState === WebSocket.OPEN) ttsSocket.close(); } catch {}
    connection = null; player = null; receiver = null; activeUserId = null; ttsSocket = null; ttsReadyPromise = null;
  }

  return { connect, speak, capturePcm, answer, disconnect, get connected() { return Boolean(connection && connection.state.status === VoiceConnectionStatus.Ready); } };
}

module.exports = { wavFromPcm, pcm24MonoTo48Stereo, transcribePcm, createVoiceService };
