import { useState, useEffect, useCallback } from 'react';
import type { AuthSessionPayload, IpcResult, LocalApiKeyConfig, UserTier } from '@shared/types';

export interface AuthState {
  isAuthenticated: boolean;
  isLoading: boolean;
  tier: UserTier;
  userId: string | null;
  email: string | null;
  accessToken: string | null;
  slackWebhookUrl: string | null;
  errorMessage: string | null;
  localApiKeyConfig: LocalApiKeyConfig | null;
}

const INITIAL_AUTH_STATE: AuthState = {
  isAuthenticated: false,
  isLoading: true,
  tier: 'FREE',
  userId: null,
  email: null,
  accessToken: null,
  slackWebhookUrl: null,
  errorMessage: null,
  localApiKeyConfig: null,
};

export interface UseAuthReturn {
  auth: AuthState;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  saveLocalApiKey: (config: LocalApiKeyConfig) => Promise<{ success: boolean; errorMessage: string | null }>;
  clearError: () => void;
}

export function useAuth(): UseAuthReturn {
  const [auth, setAuth] = useState<AuthState>(INITIAL_AUTH_STATE);

  // Load the locally stored BYOK key on mount regardless of tier, so that
  // if a user saved a key before upgrading, it stays available.
  const loadLocalApiKey = useCallback(async () => {
    try {
      const result: IpcResult<LocalApiKeyConfig> = await window.pulseAPI.getLocalApiKey();
      if (result.success && result.data) {
        setAuth((prev) => ({ ...prev, localApiKeyConfig: result.data }));
      }
    } catch {
      // Non-fatal: no key stored yet, user will be prompted in SettingsPanel
    }
  }, []);

  // Subscribe to auth state broadcasts from the main process (deep-link
  // exchanges, session restores on startup, and logout confirmations).
  useEffect(() => {
    const removeListener = window.pulseAPI.onAuthStateChanged(
      (result: IpcResult<AuthSessionPayload>) => {
        if (result.success && result.data) {
          const payload = result.data;
          setAuth((prev) => ({
            ...prev,
            isAuthenticated: true,
            isLoading: false,
            tier: payload.tier,
            userId: payload.userId,
            email: payload.email,
            accessToken: payload.accessToken,
            slackWebhookUrl: payload.slackWebhookUrl,
            errorMessage: null,
          }));
        } else {
          setAuth((prev) => ({
            ...prev,
            isAuthenticated: false,
            isLoading: false,
            tier: 'FREE',
            userId: null,
            email: null,
            accessToken: null,
            slackWebhookUrl: null,
            errorMessage: result.errorMessage,
          }));
        }
      }
    );

    // The main process validates + restores the cached session automatically
    // on renderer load (see main.ts `did-finish-load`). We set isLoading=false
    // here after a generous timeout in case no auth event ever fires (i.e.
    // the user has no cached session and is genuinely a fresh FREE user).
    const loadingTimeout = window.setTimeout(() => {
      setAuth((prev) => {
        if (prev.isLoading) {
          return { ...prev, isLoading: false };
        }
        return prev;
      });
    }, 3500);

    void loadLocalApiKey();

    return () => {
      removeListener();
      window.clearTimeout(loadingTimeout);
    };
  }, [loadLocalApiKey]);

  const login = useCallback(async () => {
    setAuth((prev) => ({ ...prev, isLoading: true, errorMessage: null }));
    try {
      const result: IpcResult<null> = await window.pulseAPI.triggerLoginStream();
      if (!result.success) {
        setAuth((prev) => ({
          ...prev,
          isLoading: false,
          errorMessage: result.errorMessage ?? 'Could not open login page.',
        }));
      }
      // On success: the OS browser opens, user completes OAuth, the protocol
      // deep-link fires, main process handles it, and `onAuthStateChanged`
      // above receives the session. isLoading will be cleared there.
    } catch (error) {
      setAuth((prev) => ({
        ...prev,
        isLoading: false,
        errorMessage: error instanceof Error ? error.message : 'Unexpected login error.',
      }));
    }
  }, []);

  const logout = useCallback(async () => {
    setAuth((prev) => ({ ...prev, isLoading: true }));
    try {
      await window.pulseAPI.logout();
    } finally {
      setAuth({
        ...INITIAL_AUTH_STATE,
        isLoading: false,
        localApiKeyConfig: auth.localApiKeyConfig,
      });
    }
  }, [auth.localApiKeyConfig]);

  const saveLocalApiKey = useCallback(
    async (config: LocalApiKeyConfig) => {
      const result: IpcResult<null> = await window.pulseAPI.saveLocalApiKey(config);
      if (result.success) {
        setAuth((prev) => ({ ...prev, localApiKeyConfig: config }));
      }
      return { success: result.success, errorMessage: result.errorMessage };
    },
    []
  );

  const clearError = useCallback(() => {
    setAuth((prev) => ({ ...prev, errorMessage: null }));
  }, []);

  return { auth, login, logout, saveLocalApiKey, clearError };
}
