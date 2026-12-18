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

describe("retomada local", () => {
  it("valida o snapshot, usa os puzzles canônicos e rejeita dados inválidos", async () => {
    const {parseSnapshot} = await import("@/features/training/session");
    const {startPuzzle} = await import("@/features/training/engine");
    const p = puzzles[0]; const time = Date.now();
    const snapshot = {version:1,sessionId:"abc",options:defaultOptions,active:defaultOptions,position:0,sessionStart:time,items:[{attemptId:"a",puzzle:p,fen:startPuzzle(p).fen(),index:1,status:"playing",message:"oi",hint:false,hinted:false,errors:0,started:time,ended:0,recorded:false,queued:false,visited:true}]};
    expect(parseSnapshot(JSON.stringify(snapshot),puzzles)?.items[0].puzzle).toEqual(p);
    expect(parseSnapshot(JSON.stringify({...snapshot,position:10}),puzzles)).toBeNull();
    expect(parseSnapshot(JSON.stringify({...snapshot,items:[{...snapshot.items[0],fen:"invalido"}]}),puzzles)).toBeNull();
    expect(parseSnapshot(JSON.stringify({...snapshot,items:[{...snapshot.items[0],puzzle:{id:"fake"}}]}),puzzles)).toBeNull();
    expect(parseSnapshot(JSON.stringify({...snapshot,items:[snapshot.items[0],{...snapshot.items[0]}]}),puzzles)).toBeNull();
  });
  it("revalida prova de alternativa ao retomar", async () => {
    const {parseSnapshot} = await import("@/features/training/session");
    const {attempt,startPuzzle} = await import("@/features/training/engine");
    const puzzle = {...puzzles[0],fen:"7k/p7/3Q3K/8/8/8/8/8 b - - 0 1",moves:"a7a6 d6e5 h8g8 e5g7",themes:"mate mateIn2"};
    const result = attempt(puzzle,startPuzzle(puzzle).fen(),1,{from:"d6",to:"c7"});
    expect(result.kind).toBe("alternative"); if(result.kind!=="alternative") throw Error("proof missing");
    const time=Date.now(); const base={attemptId:"alternative",puzzle,fen:result.fen,index:1,status:"playing",message:"",hint:false,hinted:false,errors:0,started:time,ended:0,recorded:false,queued:false,visited:true,alternative:true,alternativeHint:result.hint,alternativeOriginFen:startPuzzle(puzzle).fen(),alternativeMove:"d6c7",alternativeIndex:1};
    const snapshot={version:1,sessionId:"proof",options:defaultOptions,active:defaultOptions,position:0,sessionStart:time,items:[base]};
    expect(parseSnapshot(JSON.stringify(snapshot),[puzzle])?.items[0].alternative).toBe(true);
    expect(parseSnapshot(JSON.stringify({...snapshot,items:[{...base,alternativeHint:"a1a2"}]}),[puzzle])).toBeNull();
  });
});
