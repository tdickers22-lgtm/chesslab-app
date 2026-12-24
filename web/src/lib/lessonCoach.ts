import { Chess } from 'chess.js';

export interface LessonCoachTarget {

  fen: string;

  line: string[];

  suggestions: string[];
}

export function exerciseCoachTarget(startFen: string, ucis: readonly string[], solved: boolean): LessonCoachTarget {
  const line: string[] = [];
  try {
    const c = new Chess(startFen);
    for (const u of ucis) {
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });
      line.push(m.san);
    }
  } catch {  }
  const first = line[0];
  const suggestions = solved && first
    ? [`Why is ${first} the strong move here?`, 'What was the idea behind it?', 'What else did I need to see?']
    : first
      ? [`Is ${first} a good start?`, 'What should I look for here?']
      : ['What should I look for here?', 'What does each side threaten?'];
  return { fen: startFen, line, suggestions };
}
