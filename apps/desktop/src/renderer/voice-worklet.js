/* global AudioWorkletProcessor, registerProcessor */

class VoiceProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.chunkSize = processorOptions.chunkSize;
    this.chunk = new Float32Array(this.chunkSize);
    this.length = 0;
  }

  process(inputs) {
    const samples = inputs[0]?.[0];

    if (samples) {
      for (const sample of samples) {
        this.chunk[this.length++] = sample;

        if (this.length === this.chunkSize) {
          this.port.postMessage(this.chunk, [this.chunk.buffer]);
          this.chunk = new Float32Array(this.chunkSize);
          this.length = 0;
        }
      }
    }

    return true;
  }
}

registerProcessor('herald-voice', VoiceProcessor);
