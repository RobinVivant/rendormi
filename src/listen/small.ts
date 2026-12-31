import * as ort from 'onnxruntime-web/wasm'
import { MELS, melsOf } from './sound.ts'
import { serve } from './serve.ts'

/** For a phone: French only, on the processor. */
serve(['fr'], async (pack) => {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = pack.whole('ort.wasm')!
  const pieces = new TextDecoder().decode(pack.whole('vocab.txt')!).trimEnd().split('\n').map((l) => l.slice(0, l.lastIndexOf(' ')))
  // The weights apart from the drawing, so they come to memory one by one.
  const session = await ort.InferenceSession.create(pack.whole('model.onnx')!, {
    executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false, externalData: [{ path: 'model.onnx_data', data: pack.inPlace('model.onnx_data') }],
  })
  return async (piece) => {
    const { data, columns, real } = melsOf(piece)
    if (real < 10) return ''
    const { logprobs } = await session.run({ audio_signal: new ort.Tensor('float32', data, [1, MELS, columns]), length: new ort.Tensor('int64', BigInt64Array.from([BigInt(real)]), [1]) })
    const chance = logprobs!.data as Float32Array, [, steps, words] = logprobs!.dims as [number, number, number]
    // The likeliest piece of word at each moment. Said twice in a row it is one, and the last one means « nothing here ».
    let last = -1, out = ''
    for (let t = 0; t < Math.min(steps, Math.floor((real - 1) / 8) + 1); t++) {
      let best = 0
      for (let w = 1; w < words; w++) if (chance[t * words + w]! > chance[t * words + best]!) best = w
      if (best !== last && best !== words - 1) out += pieces[best]
      last = best
    }
    // It writes « serait - ce ».
    return out.replaceAll('▁', ' ').replaceAll(' - ', '-')
  }
})
