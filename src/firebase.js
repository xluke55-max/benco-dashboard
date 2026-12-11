import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInAnonymously, signOut, onAuthStateChanged } from 'firebase/auth';

const firebaseConfig = {
  apiKey: "AIzaSyC27bjxZ0Aw36roGjzL7nFBkfSo-BDumKU",
  authDomain: "weekly-site-report-95d6d.firebaseapp.com",
  projectId: "weekly-site-report-95d6d",
  storageBucket: "weekly-site-report-95d6d.firebasestorage.app",
  messagingSenderId: "367458175289",
  appId: "1:367458175289:web:a667d63b9b7875d72ac0e8"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
const provider = new GoogleAuthProvider();

export function signInWithGoogle() {
  return signInWithPopup(auth, provider);
}

export function signInAnon() {
  return signInAnonymously(auth);
}

export function signOutUser() {
  return signOut(auth);
}

export function onAuthChange(callback) {
  return onAuthStateChanged(auth, callback);
}
