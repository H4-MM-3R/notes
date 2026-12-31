// The microphone as 16 kHz mono samples. The resampler is the one of tinyasr's demo page (Apache 2.0).
// It runs at the device's own rate, because a 16 kHz AudioContext is silent on some devices.
const PROCESSOR = `
registerProcessor("resample", class extends AudioWorkletProcessor {
  step = sampleRate / 16000;
  at = 0; // position of the next output sample in this block
  lastIn = 0;
  lastSmooth = 0;
  out = [];
  process([[input]]) {
    if (!input) return true;
    const n = input.length;
    const smooth = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const before = i > 0 ? input[i - 1] : this.lastIn;
      const after = i + 1 < n ? input[i + 1] : input[i];
      smooth[i] = this.step >= 2 ? (before + input[i] + after) / 3 : input[i];
    }
    let t = this.at;
    for (; t < n - 1; t += this.step) {
      const k = Math.floor(t);
      const from = k < 0 ? this.lastSmooth : smooth[k];
      this.out.push(from + (smooth[k + 1] - from) * (t - k));
    }
    this.at = t - n;
    this.lastIn = input[n - 1];
    this.lastSmooth = smooth[n - 1];
    if (this.out.length >= 640) {
      const samples = Float32Array.from(this.out);
      this.out = [];
      this.port.postMessage(samples, [samples.buffer]);
    }
    return true;
  }
});`;

/** Returns what stops it. `onEnded` is called if the microphone goes away by itself. */
export async function openMicrophone(onSamples: (samples: Float32Array) => void, onEnded: () => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const context = new AudioContext();
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };
  const url = URL.createObjectURL(new Blob([PROCESSOR], { type: "text/javascript" }));
  try {
    await context.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(context, "resample");
    node.port.onmessage = (e: MessageEvent<Float32Array>) => onSamples(e.data);
    context.createMediaStreamSource(stream).connect(node);
    stream.getAudioTracks()[0].addEventListener("ended", onEnded);
    if (context.state === "suspended") await context.resume();
    return close;
  } catch (error) {
    close();
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
}
