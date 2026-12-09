import assert from 'node:assert/strict';
import { mock } from 'node:test';

import type { DeviceAnswers } from '../src/index.ts';

/** One request this fake was sent. */
export interface Asked {
  url: string;
  authorization: string | null;
  body: { context?: Record<string, unknown>; signedContext?: string };
  /** What the request said about redirects, cookies and the page address. */
  redirect: RequestRedirect | undefined;
  credentials: RequestCredentials | undefined;
  referrerPolicy: ReferrerPolicy | undefined;
}

/** What a fake Ropia answers next. */
export type Reply =
  | { answers: DeviceAnswers }
  | { status: number; code: string; retryAfterSeconds?: number }
  | { raw: unknown }
  | { unreachable: true };

/** A set of answers with one of everything, for a test to change. */
export function answersFor(environment: string, version = 1, entitlements: DeviceAnswers['entitlements'] = null): DeviceAnswers {
  return {
    configs: { theme: { value: 'dark', reason: 'ENVIRONMENT_DEFAULT' } },
    entitlements,
    environment,
    flags: { checkout: { value: true, reason: 'ELIGIBLE', ruleId: null, variantId: null } },
    generatedAt: '2026-12-01T09:00:00Z',
    killSwitches: { ks_payments: false },
    maintenance: { refuseRequests: false, message: '', httpResponse: '', retryAfterSeconds: 0 },
    refreshAfterSeconds: 30,
    version,
  };
}

/** One allowed entitlement, for the signed cases. */
export function allowed(reason = 'PLAN_ACCESS'): DeviceAnswers['entitlements'] {
  return { pro_reports: { value: true, reason, ruleId: null, variantId: null } };
}

/**
 * One request a fake was sent, with a failure that names what was missing
 * rather than reading a property of undefined.
 *
 * @param n - Which request, counting from the first.
 */
export function request(fake: { asked: Asked[] }, n: number): Asked {
  const asked = fake.asked[n];
  assert.ok(asked, `expected at least ${n + 1} requests, but ${fake.asked.length} were made`);
  return asked;
}

/**
 * Stands in for Ropia. Each reply is used once, in order, and the last one is
 * repeated. Restores the real fetch when the test is done with it.
 */
export function fakeRopia(replies: Reply[]): { asked: Asked[]; restore: () => void } {
  const asked: Asked[] = [];
  const real = globalThis.fetch;
  let next = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push({
      url: String(url),
      authorization: new Headers(init.headers).get('Authorization'),
      body: JSON.parse(String(init.body)) as Asked['body'],
      redirect: init.redirect,
      credentials: init.credentials,
      referrerPolicy: init.referrerPolicy,
    });
    const reply = replies[Math.min(next++, replies.length - 1)];
    assert.ok(reply, 'fakeRopia was given no replies to answer with');
    if ('unreachable' in reply) throw new TypeError('Failed to fetch');
    if ('answers' in reply) {
      return new Response(JSON.stringify(reply.answers), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if ('raw' in reply) {
      return new Response(JSON.stringify(reply.raw), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const headers: Record<string, string> = {};
    if (reply.retryAfterSeconds !== undefined) headers['Retry-After'] = String(reply.retryAfterSeconds);
    return new Response(JSON.stringify({ error: { code: reply.code, message: reply.code } }), { status: reply.status, headers });
  }) as typeof globalThis.fetch;
  return { asked, restore: () => { globalThis.fetch = real; } };
}

/**
 * Runs the clock so a test can watch what a page does over an hour without
 * taking one. Timers only: the fake Ropia still answers on real promises.
 */
export function clock(): { tickSeconds: (seconds: number) => Promise<void>; restore: () => void } {
  mock.timers.enable({ apis: ['setTimeout'] });
  return {
    tickSeconds: async (seconds: number) => {
      mock.timers.tick(seconds * 1000);
      // Let whatever the timer started finish before the test looks.
      for (let i = 0; i < 20; i++) await Promise.resolve();
    },
    restore: () => mock.timers.reset(),
  };
}

/**
 * A fake Ropia that answers nothing at all, so a test can watch what a page
 * does while a request hangs. `answer` lets the held one through.
 */
export function heldRopia(): { asked: number; answer: () => void; restore: () => void } {
  const real = globalThis.fetch;
  const state = { asked: 0, answer: () => {}, restore: () => { globalThis.fetch = real; } };
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    state.asked += 1;
    await new Promise<void>((resolve, reject) => {
      state.answer = resolve;
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    return new Response('{}', { status: 500 });
  }) as typeof globalThis.fetch;
  return state;
}

/** Stands in for a tab being hidden and looked at again. */
export function tab(): { show: () => void; hide: () => void; restore: () => void } {
  let state: DocumentVisibilityState = 'visible';
  const listeners = new Set<() => void>();
  const fake = {
    get visibilityState() { return state; },
    addEventListener: (_: string, handler: () => void) => { listeners.add(handler); },
    removeEventListener: (_: string, handler: () => void) => { listeners.delete(handler); },
  };
  const had = 'document' in globalThis;
  const real = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = fake;
  const change = (to: DocumentVisibilityState): void => {
    state = to;
    for (const handler of listeners) handler();
  };
  return {
    show: () => change('visible'),
    hide: () => change('hidden'),
    restore: () => {
      if (had) (globalThis as { document?: unknown }).document = real;
      else delete (globalThis as { document?: unknown }).document;
    },
  };
}
