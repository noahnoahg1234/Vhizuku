/** The brains offered in Settings. HIZUKU_BRAIN can still name any other GGUF model. */
export const BRAINS = {
  fast: {
    name: 'Fast',
    about: 'Qwen3 4B. 2.5 GB download. Works on most computers.',
    model: 'hf:unsloth/Qwen3-4B-Instruct-2507-GGUF/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    think: false,
    contextSize: 8192,
    memory: 0,
  },
  smart: {
    name: 'Smart',
    about: 'Qwen3.5 9B, thinks before it answers. 5.7 GB download. Wants a graphics card with 8 GB or more: without one, answers take minutes.',
    model: 'hf:unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf',
    think: true,
    contextSize: 12288,
    memory: 12,
  },
  genius: {
    name: 'Genius',
    about: 'Qwen3.5 35B, thinks before it answers. 22 GB download. Wants 32 GB of memory and a strong graphics card.',
    model: 'hf:unsloth/Qwen3.5-35B-A3B-GGUF/Qwen3.5-35B-A3B-Q4_K_M.gguf',
    think: true,
    contextSize: 16384,
    memory: 30,
  },
};
