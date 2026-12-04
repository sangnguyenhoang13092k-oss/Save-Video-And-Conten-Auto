import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, type Auth } from 'firebase/auth';
import { getFirestore, doc, getDoc, setDoc, onSnapshot, type Firestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyDsBp1uzWXQOVQjQMCBNV6dGOx9bq7A6ao",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "ungdungtaivavietconten.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "ungdungtaivavietconten",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "ungdungtaivavietconten.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "1039517029981",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:1039517029981:web:9e42d65625955c36d15fb4",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-3VPNMV02FC"
};

const app = initializeApp(firebaseConfig);
const auth: Auth = getAuth(app);
const db: Firestore = getFirestore(app);
const appId = 'ungdungtaivavietconten-default';

let authPromise: Promise<void> | null = null;

export function ensureFirebaseAuth(): Promise<void> {
  if (!authPromise) {
    authPromise = signInAnonymously(auth)
      .then(() => undefined)
      .catch((err) => {
        console.warn('Firebase anonymous auth notice:', err);
      });
  }
  return authPromise;
}

export { db, appId, doc, getDoc, setDoc, onSnapshot };
