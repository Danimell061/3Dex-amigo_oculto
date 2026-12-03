import { randomInt } from 'node:crypto';

function shuffle<T>(values: readonly T[]): T[] {
  const result=[...values];
  for(let i=result.length-1;i>0;i--) { const j=randomInt(i+1); [result[i],result[j]]=[result[j],result[i]]; }
  return result;
}
export class ImpossibleDrawError extends Error {
  constructor() { super('Não existe sorteio possível com as restrições atuais. Revise as regras ou os participantes.'); }
}

// Randomized maximum bipartite matching: finite even for impossible restrictions.
export function drawAssignments(ids: readonly number[], exclusions: readonly (readonly [number,number])[]): Map<number,number> {
  if(ids.length<2 || new Set(ids).size!==ids.length) throw new ImpossibleDrawError();
  const blocked=new Set(exclusions.map(([a,b])=>`${a}:${b}`));
  const choices=new Map(ids.map(id=>[id,shuffle(ids.filter(other=>other!==id&&!blocked.has(`${id}:${other}`)))]));
  const receiverToGiver=new Map<number,number>();
  function assign(giver: number, seen: Set<number>): boolean {
    for(const receiver of choices.get(giver)!) {
      if(seen.has(receiver)) continue;
      seen.add(receiver);
      const current=receiverToGiver.get(receiver);
      if(current===undefined || assign(current,seen)) { receiverToGiver.set(receiver,giver); return true; }
    }
    return false;
  }
  for(const giver of shuffle(ids)) if(!assign(giver,new Set())) throw new ImpossibleDrawError();
  return new Map([...receiverToGiver].map(([receiver,giver])=>[giver,receiver]));
}
