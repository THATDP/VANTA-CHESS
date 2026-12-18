import { describe, expect, it } from "vitest";
import { band, puzzles } from "@/features/training/engine";
import { defaultOptions, filterPuzzles, makeQueue, parseHistory, summarize, type Entry } from "@/features/training/session";

describe("configuração e progresso de treino", () => {
  it("combina dificuldades e exige todos os temas", () => {
    const sample = puzzles[0]; const tags = sample.themes.split(" ").slice(0,2);
    const matches = filterPuzzles(puzzles, {...defaultOptions, difficulties:[band(sample.rating)], themes:tags});
    expect(matches).toContain(sample);
    expect(matches.every(p => band(p.rating) === band(sample.rating) && tags.every(t => p.themes.split(" ").includes(t)))).toBe(true);
    expect(filterPuzzles(puzzles, {...defaultOptions, difficulties:[], themes:[]})).toEqual([]);
  });
  it("respeita quantidade, repetição e ordem", () => {
    const pool = puzzles.slice(0,3);
    expect(makeQueue(pool, {...defaultOptions, count: 5, shuffle:false, repeat:false})).toEqual(pool);
    expect(makeQueue(pool, {...defaultOptions, count: 5, shuffle:false, repeat:true})).toEqual([...pool,...pool.slice(0,2)]);
    expect(makeQueue(pool, {...defaultOptions, count: null, shuffle:false})).toEqual(pool);
    expect(makeQueue(pool, {...defaultOptions, count: 3, shuffle:true}, () => 0)).not.toEqual(pool);
    expect(makeQueue([], {...defaultOptions, repeat:true})).toEqual([]);
  });
  it("recupera dados persistidos e calcula precisão, sequência e tempo", () => {
    const entry: Entry = {id:"1",result:"resolvido",date:"2026-01-01",errors:0,elapsedMs:1000,rating:1000,themes:["fork"],hinted:false};
    const history = [entry,{...entry,id:"2",errors:1,elapsedMs:3000},{...entry,id:"3"}];
    expect(parseHistory(JSON.stringify(history))).toEqual(history);
    expect(parseHistory("{broken")).toEqual([]);
    expect(parseHistory(JSON.stringify([{...entry,elapsedMs:-1}]))).toEqual([]);
    expect(summarize(history)).toEqual({attempts:3,solved:3,clean:2,errors:1,accuracy:2/3*100,best:1,averageMs:5000/3});
  });
});
