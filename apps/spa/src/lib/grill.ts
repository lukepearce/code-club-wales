// Client for the "grill me" AI-coach proxy (POST /api/grill). The provider key
// lives only on the API; this just relays the transcript and returns the coach's
// reply text. Session-gated server-side (401 when signed out).

import { API_URL } from './api';

/** The Phase 0 material the coach grills over: the designer's name + card answers. */
export interface GrillContext {
  name: string;
  qa: Array<{ q: string; a: string }>;
}

/** One turn of the interview transcript. */
export interface GrillMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Turn mode continues the interview; summary mode writes the final game plan. */
export type GrillMode = 'grill' | 'summary';

/**
 * Thrown when /api/grill answers 401 — the session lapsed mid-lesson. The lesson
 * catches this and sends the member to /signin (the route guard normally keeps
 * them out, but a session can expire while the page is open).
 */
export class GrillUnauthorizedError extends Error {
  constructor() {
    super('Please sign in to use the coach.');
    this.name = 'GrillUnauthorizedError';
  }
}

/**
 * Call the coach. Returns the model's reply text (turn mode) or the raw game
 * plan (summary mode). Throws GrillUnauthorizedError on 401, or an Error whose
 * message is the coach's friendly error copy on any other failure.
 */
export async function callGrill(
  mode: GrillMode,
  context: GrillContext,
  messages: GrillMessage[],
): Promise<string> {
  const res = await fetch(`${API_URL}/api/grill`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode, context, messages }),
  });
  if (res.status === 401) {
    throw new GrillUnauthorizedError();
  }
  if (!res.ok) {
    let message = 'The coach had a hiccup. Give it a moment and try again.';
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // Non-JSON error body — keep the default message.
    }
    throw new Error(message);
  }
  const body = (await res.json()) as { text?: string };
  return (body.text ?? '').trim();
}
