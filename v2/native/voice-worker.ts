import { createRequire } from 'node:module';
import { join } from 'node:path';
import { synthesis } from '../core/voice.ts';

type Engine = {
  numSpeakers: number;
  generate(input: { text: string; sid: number; speed: number; enableExternalBuffer: false }):
    { sampleRate: number; samples: Float32Array };
};
const [folder, modules] = process.argv.slice(-2);
if (!folder || !modules) throw new Error('unavailable');
const model = (file: string) => join(folder, 'model', file);
const requireNative = createRequire(import.meta.url);
const { OfflineTts } = requireNative(join(modules, 'sherpa-onnx-node')) as {
  OfflineTts: new (options: object) => Engine;
};
const engine = new OfflineTts({
  model: {
    vits: { model: model('model.onnx'), lexicon: model('lexicon.txt'), tokens: model('tokens.txt') },
    numThreads: 4, debug: 0, provider: 'cpu',
  },
  ruleFsts: ['date.fst', 'new_heteronym.fst', 'number.fst', 'phone.fst'].map(model).join(','),
  maxNumSentences: 1,
});
if (engine.numSpeakers !== 1) throw new Error('unavailable');

process.parentPort.on('message', ({ data }) => {
  const { id, text } = synthesis.parse(data);
  try {
    const { sampleRate: rate, samples } = engine.generate({ text, sid: 0, speed: 1, enableExternalBuffer: false });
    let audible = false;
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]!;
      if (!Number.isFinite(sample)) throw new Error('empty');
      if (!audible && Math.abs(sample) > 0.0001) audible = true;
    }
    if (!audible) throw new Error('empty');
    process.parentPort.postMessage({ id, audio: { rate, samples } });
  } catch { process.parentPort.postMessage({ id, audio: null }); }
});
