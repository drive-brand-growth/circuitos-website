/*
 * What the browser sends back with the next question. The route takes so many turns, so many
 * characters in each, and so many bytes in all, and the last two limits are not the same
 * thing: one character can take three bytes, and six when JSON has to escape it.
 * The function is complete in itself. The page of the parent company writes its source text
 * into the page, so nothing outside it may be used in here.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import type { ChatTurn } from './types';

/** The latest turns that fit every limit of the route, oldest first. The last turn always stays. */
export function fitHistory(turns: readonly ChatTurn[], limits: { maxTurns: number; maxTurnChars: number; maxBodyBytes: number }): ChatTurn[] {
  const size = (turn: ChatTurn) => new TextEncoder().encode(JSON.stringify(turn)).length + 1;
  const kept: ChatTurn[] = [];
  // room for what goes with the turns: the site, the page and the session id
  let room = limits.maxBodyBytes - 1024;
  for (let i = turns.length - 1; i >= 0 && kept.length < limits.maxTurns; i--) {
    const turn = turns[i].content.length > limits.maxTurnChars ? { role: turns[i].role, content: turns[i].content.slice(0, limits.maxTurnChars) } : turns[i];
    room -= size(turn);
    if (room < 0 && kept.length > 0) break;
    kept.unshift(turn);
  }
  return kept;
}
