import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth, firebaseConfigured, googleProvider } from '../services/firebase';
import { api } from '../services/api';
import { applyTheme, storedTheme } from '../utils/theme';
import { applyDisplayFormats } from '../utils/dateTime';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [profile, setProfile] = useState(null); // { user, preferences } from MySQL
  const [authReady, setAuthReady] = useState(!firebaseConfigured);
  const [profileError, setProfileError] = useState(null);

  const loadProfile = useCallback(async () => {
    setProfileError(null);
    try {
      const data = await api.get('/users/me');
      setProfile(data);
      applyTheme(data.user.theme);
      applyDisplayFormats(data.preferences);
      return data;
    } catch (err) {
      setProfileError(err);
      throw err;
    }
  }, []);

  useEffect(() => {
    applyTheme(storedTheme());
    if (!auth) return undefined;
    return onAuthStateChanged(auth, async (u) => {
      setFirebaseUser(u);
      if (!u) {
        setProfile(null);
        setProfileError(null);
        setAuthReady(true);
        return;
      }
      try {
        await loadProfile();
      } catch {
        /* surfaced through profileError */
      }
      setAuthReady(true);
    });
  }, [loadProfile]);

  const value = useMemo(
    () => ({
      firebaseConfigured,
      firebaseUser,
      profile,
      profileError,
      authReady,
      reloadProfile: loadProfile,
      applyProfile: (data) => {
        setProfile(data);
        applyTheme(data.user.theme);
        applyDisplayFormats(data.preferences);
      },
      login: (email, password) => signInWithEmailAndPassword(auth, email, password),
      loginWithGoogle: () => signInWithPopup(auth, googleProvider),
      register: async ({ name, email, password }) => {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(cred.user, { displayName: name });
        return cred;
      },
      resetPassword: (email) => sendPasswordResetEmail(auth, email),
      logout: () => signOut(auth),
    }),
    [firebaseUser, profile, profileError, authReady, loadProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
