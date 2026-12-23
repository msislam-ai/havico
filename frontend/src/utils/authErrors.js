const MESSAGES = {
  'auth/invalid-credential': 'Incorrect email or password.',
  'auth/invalid-email': 'That email address does not look right.',
  'auth/user-not-found': 'Incorrect email or password.',
  'auth/wrong-password': 'Incorrect email or password.',
  'auth/email-already-in-use': 'An account with this email already exists. Try signing in instead.',
  'auth/weak-password': 'Choose a stronger password (at least 8 characters).',
  'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
  'auth/popup-blocked': 'The sign-in popup was blocked. Allow popups for this site and try again.',
  'auth/account-exists-with-different-credential': 'This email is already registered with a different sign-in method.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled yet. Try Continue with Google, or enable Email/Password in Firebase Console.',
  'auth/unauthorized-domain': 'This domain is not authorized for sign-in in Firebase Authentication settings.',
  'auth/user-disabled': 'This account has been disabled. Contact support if you think this is a mistake.',
};

/** Returns a friendly message, or null when the user simply closed the popup. */
export function authErrorMessage(err) {
  if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') return null;
  return MESSAGES[err?.code] || 'Something went wrong. Please try again.';
}
