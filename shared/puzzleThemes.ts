export interface PuzzleTheme { id: string; label: string; words?: string }

export const THEME_GROUPS: ReadonlyArray<{ id: string; label: string; themes: readonly PuzzleTheme[] }> = [
  { id: 'part', label: 'Part of the game', themes: [
    { id: 'opening', label: 'Opening' },
    { id: 'middlegame', label: 'Middlegame' },
    { id: 'endgame', label: 'Endgame', words: 'ending' },
  ] },
  { id: 'ending', label: 'Endgames', themes: [
    { id: 'pawnEndgame', label: 'Pawn endgame' },
    { id: 'rookEndgame', label: 'Rook endgame' },
    { id: 'bishopEndgame', label: 'Bishop endgame' },
    { id: 'knightEndgame', label: 'Knight endgame' },
    { id: 'queenEndgame', label: 'Queen endgame' },
    { id: 'queenRookEndgame', label: 'Queen and rook endgame' },
  ] },
  { id: 'tactic', label: 'Tactics', themes: [
    { id: 'fork', label: 'Fork', words: 'double attack' },
    { id: 'pin', label: 'Pin' },
    { id: 'skewer', label: 'Skewer' },
    { id: 'discoveredAttack', label: 'Discovered attack', words: 'discovery' },
    { id: 'discoveredCheck', label: 'Discovered check' },
    { id: 'doubleCheck', label: 'Double check' },
    { id: 'hangingPiece', label: 'Hanging piece', words: 'loose undefended free' },
    { id: 'trappedPiece', label: 'Trapped piece' },
    { id: 'capturingDefender', label: 'Take the defender', words: 'remove defender' },
    { id: 'sacrifice', label: 'Sacrifice' },
    { id: 'advancedPawn', label: 'Advanced pawn', words: 'passed pawn' },
    { id: 'exposedKing', label: 'Exposed king' },
    { id: 'kingsideAttack', label: 'Attack on the kingside', words: 'king attack' },
    { id: 'queensideAttack', label: 'Attack on the queenside' },
    { id: 'attackingF2F7', label: 'Attack on f2 or f7' },
  ] },
  { id: 'idea', label: 'Harder ideas', themes: [
    { id: 'deflection', label: 'Deflection', words: 'overload' },
    { id: 'attraction', label: 'Attraction', words: 'decoy' },
    { id: 'intermezzo', label: 'In-between move', words: 'zwischenzug intermezzo' },
    { id: 'clearance', label: 'Clearance' },
    { id: 'interference', label: 'Interference' },
    { id: 'xRayAttack', label: 'X-ray', words: 'xray' },
    { id: 'collinearMove', label: 'Move along the line', words: 'collinear' },
    { id: 'quietMove', label: 'Quiet move' },
    { id: 'defensiveMove', label: 'Defensive move', words: 'defence defense' },
    { id: 'zugzwang', label: 'Zugzwang' },
  ] },
  { id: 'mate', label: 'Mate in', themes: [
    { id: 'mateIn1', label: 'Mate in 1', words: 'checkmate' },
    { id: 'mateIn2', label: 'Mate in 2', words: 'checkmate' },
    { id: 'mateIn3', label: 'Mate in 3', words: 'checkmate' },
    { id: 'mateIn4', label: 'Mate in 4', words: 'checkmate' },
    { id: 'mateIn5', label: 'Mate in 5 or more', words: 'checkmate' },
  ] },
  { id: 'pattern', label: 'Mate patterns', themes: [
    { id: 'backRankMate', label: 'Back rank mate', words: 'checkmate pattern' },
    { id: 'smotheredMate', label: 'Smothered mate', words: 'checkmate pattern' },
    { id: 'operaMate', label: 'Opera mate', words: 'checkmate pattern' },
    { id: 'pillsburysMate', label: 'Pillsbury\u2019s mate', words: 'checkmate pattern' },
    { id: 'epauletteMate', label: 'Epaulette mate', words: 'checkmate pattern' },
    { id: 'hookMate', label: 'Hook mate', words: 'checkmate pattern' },
    { id: 'cornerMate', label: 'Corner mate', words: 'checkmate pattern' },
    { id: 'swallowstailMate', label: 'Swallow\u2019s tail mate', words: 'checkmate pattern' },
    { id: 'anastasiaMate', label: 'Anastasia\u2019s mate', words: 'checkmate pattern' },
    { id: 'triangleMate', label: 'Triangle mate', words: 'checkmate pattern' },
    { id: 'arabianMate', label: 'Arabian mate', words: 'checkmate pattern' },
    { id: 'morphysMate', label: 'Morphy\u2019s mate', words: 'checkmate pattern' },
    { id: 'blindSwineMate', label: 'Blind swine mate', words: 'checkmate pattern' },
    { id: 'killBoxMate', label: 'Kill box mate', words: 'checkmate pattern' },
    { id: 'dovetailMate', label: 'Dovetail mate', words: 'checkmate pattern' },
    { id: 'doubleBishopMate', label: 'Two bishops mate', words: 'checkmate pattern' },
    { id: 'bodenMate', label: 'Boden\u2019s mate', words: 'checkmate pattern' },
    { id: 'vukovicMate', label: 'Vukovic mate', words: 'checkmate pattern' },
    { id: 'balestraMate', label: 'Balestra mate', words: 'checkmate pattern' },
  ] },
  { id: 'special', label: 'Special moves', themes: [
    { id: 'promotion', label: 'Promotion' },
    { id: 'underPromotion', label: 'Promote to a knight, bishop or rook', words: 'underpromotion' },
    { id: 'enPassant', label: 'En passant' },
    { id: 'castling', label: 'Castling' },
  ] },
  { id: 'goal', label: 'What you get', themes: [
    { id: 'mate', label: 'Mate', words: 'checkmate' },
    { id: 'crushing', label: 'A winning position', words: 'crushing' },
    { id: 'advantage', label: 'A clear advantage' },
    { id: 'equality', label: 'Save the draw', words: 'equality defend' },
  ] },
  { id: 'length', label: 'Length', themes: [
    { id: 'oneMove', label: 'One move' },
    { id: 'short', label: 'Two moves' },
    { id: 'long', label: 'Three moves' },
    { id: 'veryLong', label: 'Four moves or more' },
  ] },
  { id: 'from', label: 'Where from', themes: [
    { id: 'master', label: 'Master games', words: 'titled players' },
    { id: 'masterVsMaster', label: 'Between two masters' },
    { id: 'superGM', label: 'A top grandmaster', words: 'super gm' },
  ] },
];

export const PUZZLE_THEMES: readonly PuzzleTheme[] = THEME_GROUPS.flatMap((g) => g.themes);
const BY_ID = new Map(PUZZLE_THEMES.map((t) => [t.id, t.label]));

export const themeName = (id: string): string => BY_ID.get(id)
  ?? id.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()).replace(/ [A-Z](?=[a-z])/g, (m) => m.toLowerCase());
