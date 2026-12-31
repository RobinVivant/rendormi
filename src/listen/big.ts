import { env, pipeline } from '@huggingface/transformers'
import { serve } from './serve.ts'

/** Set by `scripts/build.ts`, which makes this file twice: once for browsers that can pause a program, once for the others. */
declare const JSPI: boolean

/** Several languages, on the graphics card: a computer, or a phone whose owner asked for it. */
serve(JSPI ? ['jspi', 'nano'] : ['nano'], async (pack) => {
  // Everything comes from this device: the library must never look for a file elsewhere.
  const none = () => new Response(null, { status: 404 })
  Object.assign(env, {
    allowRemoteModels: false, allowLocalModels: true, localModelPath: '/', useBrowserCache: false, useWasmCache: false, fetch: async () => none(),
    useCustomCache: true, customCache: {
      match: async (url: string) => {
        const bytes = pack.whole(/\/nano\/([^?#]+)/.exec(url)?.[1] ?? '')
        return bytes ? new Response(bytes, { headers: { 'content-length': String(bytes.length) } }) : undefined
      },
      put: async () => { /* already here */ },
    },
  })
  const { wasm } = env.backends.onnx as unknown as { wasm: { wasmPaths?: unknown; wasmBinary?: Uint8Array; numThreads?: number } }
  wasm.wasmPaths = undefined
  wasm.numThreads = 1
  wasm.wasmBinary = pack.whole('ort.wasm')!
  const listen = await pipeline('automatic-speech-recognition', 'nano', {
    device: 'webgpu', dtype: 'q4f16', use_external_data_format: false,
    // Buffers go back as soon as they are free: a third less memory, and quicker.
    session_options: { executionProviders: [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease' }] as never, externalData: ['encoder_model', 'decoder_model_merged'].map((n) => ({ path: `${n}_q4f16.onnx_data`, data: pack.inPlace(`onnx/${n}_q4f16.onnx_data`) })) },
  })
  // `clean`: without the hesitations.
  return async (piece) => (await listen(piece, { transcript_mode: 'clean' } as object) as { text: string }).text
})
