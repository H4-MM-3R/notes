// Speech recognition with tinyasr, in WebAssembly. One worker serves one recording: it loads the
// model, listens until "stop", and is then thrown away, which also frees its 120 MB of memory.
// The calls are the C API of tinyasr.h; strings and audio are passed as pointers into its memory.
import type { FromWorker, ToWorker, Word } from "./protocol";
import relaxedWasm from "./tinyasr/tinyasr-relaxed.wasm?url";
import plainWasm from "./tinyasr/tinyasr.wasm?url";

const LANGUAGE = "en";
const SOURCE = "https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/";
const MODEL = { file: "en-ru-uk.tzf.gz", size: 33_400_935, sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53" };
const VOICE = { file: "silero_vad.onnx.gz", size: 1_936_861, sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13" };
type ModelFile = typeof MODEL;
const CACHE = "notes-speech-model";
const ERROR_SIZE = 512;

interface Tinyasr {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(pointer: number, size: number): void;
  tinyasr_clock(): number;
  tinyasr_load(model: number, modelSize: number, voice: number, voiceSize: number, error: number, errorSize: number): number;
  tinyasr_session_new(models: number, language: number, clock: number, beam: number, lowCpu: number, error: number, errorSize: number): number;
  tinyasr_session_push(session: number, samples: number, count: number): number;
  tinyasr_session_finish(session: number): number;
}
type SpeechEvent = { type: "commit" | "replace"; words: Word[] } | { type: "partial"; open: Word[]; tail: Word[] } | { type: "eou" };

const send = (message: FromWorker) => postMessage(message);

// ---------- model files ----------

async function download({ file, size }: ModelFile, onBytes: (count: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(SOURCE + file);
  if (!response.ok || !response.body) throw new Error(`The speech model could not be downloaded (${response.status}).`);
  const bytes = new Uint8Array(size);
  let at = 0;
  const reader = response.body.getReader();
  for (let part; !(part = await reader.read()).done; ) {
    if (at + part.value.length > size) throw new Error("The downloaded speech model is damaged.");
    bytes.set(part.value, at);
    at += part.value.length;
    onBytes(part.value.length);
  }
  return bytes;
}

async function getFile(model: ModelFile, onBytes: (count: number) => void): Promise<Uint8Array> {
  // Browsers can refuse the cache, for example when the disk is full. Then it is downloaded each time.
  const cache = await caches.open(CACHE).catch(() => null);
  const cached = await cache?.match(SOURCE + model.file).catch(() => undefined);
  let bytes: Uint8Array<ArrayBuffer>;
  if (cached) bytes = new Uint8Array(await cached.arrayBuffer());
  else {
    bytes = await download(model, onBytes);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if ([...hash].map((b) => b.toString(16).padStart(2, "0")).join("") !== model.sha256) throw new Error("The downloaded speech model is damaged.");
    await cache?.put(SOURCE + model.file, new Response(bytes)).catch(() => {});
  }
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

async function getModel(): Promise<Uint8Array[]> {
  let received = 0;
  let shown = -1;
  const onBytes = (count: number) => {
    received += count;
    const percent = Math.floor((100 * received) / (MODEL.size + VOICE.size));
    if (percent !== shown) send({ type: "progress", percent: (shown = percent) });
  };
  return Promise.all([getFile(MODEL, onBytes), getFile(VOICE, onBytes)]);
}

// ---------- tinyasr ----------

async function instantiate(): Promise<Tinyasr> {
  const bytes = async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Speech recognition could not be loaded (${response.status}).`);
    return response.arrayBuffer();
  };
  // Relaxed SIMD is faster with the same results, but not every browser has it.
  let code = await bytes(relaxedWasm);
  if (!WebAssembly.validate(code)) code = await bytes(plainWasm);
  const { instance } = await WebAssembly.instantiate(code, { env: { now: () => performance.now() / 1000 } });
  return instance.exports as unknown as Tinyasr;
}

let asr: Tinyasr;
let session = 0;

/** Copies data in for the time of one call. */
function withData<T>(data: Uint8Array, use: (pointer: number) => T): T {
  const pointer = asr.tinyasr_alloc(data.length);
  new Uint8Array(asr.memory.buffer).set(data, pointer);
  try {
    return use(pointer);
  } finally {
    asr.tinyasr_dealloc(pointer, data.length);
  }
}

function readString(pointer: number): string {
  const memory = new Uint8Array(asr.memory.buffer);
  return new TextDecoder().decode(memory.subarray(pointer, memory.indexOf(0, pointer)));
}

/** Runs a call that returns an object, or 0 with the reason in a buffer. */
const create = (call: (error: number) => number): number =>
  withData(new Uint8Array(ERROR_SIZE), (error) => {
    const object = call(error);
    if (!object) throw new Error(readString(error) || "Speech recognition could not start.");
    return object;
  });

function report(json: number): void {
  if (!json) return;
  for (const event of JSON.parse(readString(json)) as SpeechEvent[]) {
    if (event.type === "commit") send({ type: "final", words: event.words });
    else if (event.type === "partial") send({ type: "partial", words: [...event.open, ...event.tail] });
  }
}

async function start(): Promise<void> {
  const [engine, [model, voice]] = await Promise.all([instantiate(), getModel()]);
  asr = engine;
  const models = withData(model, (m) => withData(voice, (v) => create((error) => asr.tinyasr_load(m, model.length, v, voice.length, error, ERROR_SIZE))));
  session = withData(new TextEncoder().encode(`${LANGUAGE}\0`), (language) =>
    create((error) => asr.tinyasr_session_new(models, language, asr.tinyasr_clock(), 0, 0, error, ERROR_SIZE)));
  send({ type: "ready" });
}

const fail = (error: unknown) => send({ type: "error", text: error instanceof Error ? error.message : String(error) });

onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (!session) return;
  try {
    if (data.type === "audio") {
      const { samples } = data;
      report(withData(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), (p) => asr.tinyasr_session_push(session, p, samples.length)));
    } else {
      report(asr.tinyasr_session_finish(session));
      session = 0;
      send({ type: "stopped" });
    }
  } catch (error) {
    fail(error);
  }
};

start().catch(fail);
