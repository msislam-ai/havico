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
import { api, setDataChangeUser } from '../services/api';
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
      setDataChangeUser(data?.user?.id ?? null);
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
    if (!auth) {
      let active = true;
      setFirebaseUser({
        uid: 'local-demo-user',
        email: 'demo@havico.local',
        displayName: 'Demo User',
        isDemo: true,
      });
      loadProfile()
        .catch(() => {
          /* surfaced through profileError */
        })
        .finally(() => {
          if (active) setAuthReady(true);
        });
      return () => {
        active = false;
      };
    }
    return onAuthStateChanged(auth, async (u) => {
      setFirebaseUser(u);
      if (!u) {
        setDataChangeUser(null);
        setProfile(null);
        setProfileError(null);
        setAuthReady(true);
        return;
      }
      setDataChangeUser(null);
      setProfile(null);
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
        setDataChangeUser(data?.user?.id ?? null);
        setProfile(data);
        applyTheme(data.user.theme);
        applyDisplayFormats(data.preferences);
      },
      login: (email, password) =>
        auth ? signInWithEmailAndPassword(auth, email, password) : loadProfile(),
      loginWithGoogle: () =>
        auth ? signInWithPopup(auth, googleProvider) : loadProfile(),
      register: async ({ name, email, password }) => {
        if (!auth) return loadProfile();
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(cred.user, { displayName: name });
        return cred;
      },
      resetPassword: (email) =>
        auth ? sendPasswordResetEmail(auth, email) : Promise.resolve(),
      logout: () => {
        setDataChangeUser(null);
        setProfile(null);
        return auth ? signOut(auth) : loadProfile();
      },
    }),
    [firebaseUser, profile, profileError, authReady, loadProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
