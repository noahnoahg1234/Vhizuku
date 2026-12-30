export const MAX_AGENTS = 20;

export const LANGUAGES = {
  python: { name: 'Python', tests: 'assert add(1, 2) == 3' },
  javascript: { name: 'JavaScript', tests: 'assert(add(1, 2) === 3)' },
  lua: { name: 'Lua 5.4', tests: 'assert(add(1, 2) == 3)' },
};

const system = (lang) => `You are one of many agents building a ${LANGUAGES[lang].name} program together. You write short, correct ${LANGUAGES[lang].name} with the standard library only. No explanations: output only what is asked for.`;

/** Reads "name(a, b) - what it does" from a line of the plan, or returns null. */
export function readPiece(line) {
  const match = /^[\s\d.)*`-]*([a-z_]\w{1,40})\s*\(([^)]{0,120})\)`?\**\s*(?:->\s*[^-–:]{1,40})?\s*[-–:]+\s*(.{5,})$/i.exec(line);
  if (!match) return null;
  return { name: match[1], signature: `${match[1]}(${match[2].trim()})`, does: match[3].trim().slice(0, 200) };
}

/** The code blocks in a reply. A block cut off at the end still counts. */
export function readBlocks(text) {
  const blocks = [...text.matchAll(/```[^\n]*\n([\s\S]*?)(?:```|$)/g)].map((m) => m[1].trim()).filter(Boolean);
  return blocks.length ? blocks : [text.replace(/```/g, '').trim()].filter(Boolean);
}

const cut = (text, size) => (text.length > size ? `${text.slice(0, size)}\n...` : text);

/** HyperCode: splits a program into pieces, and writes and mends each one. Running the code happens in the browser. */
export class HyperCode {
  constructor(brain) {
    this.brain = brain;
  }

  /** Plans up to `agents` different functions, handing each to onPiece as soon as it is written down. */
  async plan({ goal, lang, agents, signal, onPiece }) {
    const names = new Set();
    const stop = new AbortController();
    let buffer = '';
    const take = (line) => {
      const piece = readPiece(line);
      if (!piece || names.has(piece.name.toLowerCase()) || /^(main|print|input)$/i.test(piece.name) || names.size >= agents) return;
      names.add(piece.name.toLowerCase());
      onPiece(piece);
      if (names.size >= agents) stop.abort();
    };
    try {
      const text = await this.brain.write({
        system: system(lang),
        prompt: `Program to build: ${cut(goal, 1500)}\n\nList the ${agents} most useful helper functions for it, each doing a different job: no two may do nearly the same thing. Every function must work alone, take plain values, and return a result that can be tested. No main function, no input, no printing.\nOne per line, exactly like this:\nadd(a, b) - returns the sum of two numbers`,
        maxTokens: 60 * agents + 60,
        signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal,
        onText: (delta) => {
          buffer += delta;
          const lines = buffer.split('\n');
          buffer = lines.pop();
          lines.forEach(take);
        },
      });
      take(text.split('\n').at(-1));
    } catch (error) {
      if (!stop.signal.aborted || signal?.aborted) throw error;
    }
    return names.size;
  }

  /** Writes one function and its tests, or mends them when `problem` says what went wrong. */
  async piece({ goal, lang, piece, code, tests, problem, signal }) {
    const ask = `Output exactly two code blocks.\nBlock 1: the function ${piece.signature}, complete and working alone.\nBlock 2: three short tests of it, like: ${LANGUAGES[lang].tests}`;
    const text = await this.brain.write({
      system: system(lang),
      prompt: problem
        ? `Your function: ${piece.signature} - ${piece.does}\n\nCode:\n${cut(code ?? '', 2500)}\n\nTests:\n${cut(tests ?? '', 1200)}\n\nRunning them failed with:\n${cut(problem, 600)}\n\nWork out whether the code or the test is wrong and correct it.\n${ask}`
        : `Program: ${cut(goal, 600)}\nYour function: ${piece.signature} - ${piece.does}\n\n${ask}`,
      maxTokens: 600,
      signal,
    });
    const [first = '', ...rest] = readBlocks(text);
    return { code: first, tests: rest.join('\n') };
  }

  /** Writes the part that uses the finished pieces. */
  async main({ goal, lang, pieces, code, problem, signal }) {
    const list = pieces.map((p) => `${p.signature} - ${p.does}${p.example ? `\n  tested with: ${p.example}` : ''}`).join('\n');
    const ask = 'Output one code block with only the main part: it calls these functions and prints a short demonstration of the finished program. Pass each one the same kinds of values as in its test. Do not define them again. No user input, no endless loops.';
    const text = await this.brain.write({
      system: system(lang),
      prompt: `Program: ${cut(goal, 1000)}\n\nThese functions already exist above your code:\n${cut(list, 3000)}\n\n${problem ? `Your main part:\n${cut(code ?? '', 2000)}\n\nIt failed with:\n${cut(problem, 600)}\n\nCorrect it. ` : ''}${ask}`,
      maxTokens: 700,
      signal,
    });
    return { code: readBlocks(text)[0] ?? '' };
  }
}
