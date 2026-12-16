'use client';

import { useEffect, useRef } from 'react';

const STORAGE_KEY = 'htmlcode-api-key';

export function ApiKeyControl() {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) inputRef.current.value = sessionStorage.getItem(STORAGE_KEY) || '';
    const original = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const sameAppApi = url.startsWith('/api/') || url.startsWith(`${window.location.origin}/api/`);
      if (!sameAppApi || method === 'GET' || method === 'HEAD' || url.includes('/api/cors')) {
        return original(input, init);
      }
      const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      const key = sessionStorage.getItem(STORAGE_KEY);
      if (key && !headers.has('authorization') && !headers.has('x-api-key')) {
        headers.set('Authorization', `Bearer ${key}`);
      }
      return original(input, { ...init, headers });
    };
    return () => {
      window.fetch = original;
    };
  }, []);

  return (
    <input
      ref={inputRef}
      type="password"
      defaultValue=""
      autoComplete="off"
      spellCheck={false}
      aria-label="API key"
      placeholder="API key"
      onChange={(event) => {
        const next = event.target.value;
        if (next) sessionStorage.setItem(STORAGE_KEY, next);
        else sessionStorage.removeItem(STORAGE_KEY);
      }}
      className="h-10 w-28 rounded-xl border border-sky-200 bg-white/80 px-3 text-sm text-slate-700 outline-none ring-sky-300 focus:ring-2 sm:w-36"
    />
  );
}
