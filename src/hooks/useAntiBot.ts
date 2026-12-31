import { useCallback, useEffect, useRef, useState } from 'react';

export type ClientAntiBotAction =
  | 'login'
  | 'register'
  | 'register_otp'
  | 'forgot_password'
  | 'esheet';

export interface AntiBotPayload {
  antibotHp: string;
  antibotToken?: string;
  turnstileToken?: string;
}

export function useAntiBot(action: ClientAntiBotAction, active = true) {
  const [honeypot, setHoneypot] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const fetchingRef = useRef(false);

  const refreshChallenge = useCallback(async () => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    try {
      const res = await fetch(`/api/antibot/challenge?action=${encodeURIComponent(action)}`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as { token?: string };
      if (typeof data.token === 'string' && data.token) {
        setChallengeToken(data.token);
      }
    } catch {
      // Non-fatal: server handles optional challenge gracefully unless strictly enforced
    } finally {
      fetchingRef.current = false;
    }
  }, [action]);

  useEffect(() => {
    if (!active) return;
    void refreshChallenge();
  }, [active, refreshChallenge]);

  const resetAfterSubmit = useCallback(() => {
    setTurnstileToken('');
    setTurnstileResetNonce((n) => n + 1);
    setChallengeToken('');
    void refreshChallenge();
  }, [refreshChallenge]);

  const getPayload = useCallback((): AntiBotPayload => {
    return {
      antibotHp: honeypot,
      ...(challengeToken ? { antibotToken: challengeToken } : {}),
      ...(turnstileToken ? { turnstileToken } : {}),
    };
  }, [honeypot, challengeToken, turnstileToken]);

  return {
    honeypot,
    setHoneypot,
    turnstileToken,
    setTurnstileToken,
    turnstileResetNonce,
    refreshChallenge,
    resetAfterSubmit,
    getPayload,
  };
}
