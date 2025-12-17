
// Fix: Import named functions directly from Firebase modules to support the modular SDK (v9+)
import { initializeApp, getApp, getApps } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getAnalytics } from "firebase/analytics";

const firebaseConfig = {
  apiKey: "AIzaSyCfduD0PTrwar2zXFX7RuRLaKiClF65dLs",
  authDomain: "npccp-850e1.firebaseapp.com",
  projectId: "npccp-850e1",
  storageBucket: "npccp-850e1.firebasestorage.app",
  messagingSenderId: "525444236846",
  appId: "1:525444236846:web:b7cd7c166f8141dab641bf",
  measurementId: "G-CH17GNECB8"
};

// Fix: Use the named functions to initialize or retrieve the Firebase app instance, resolving the property access errors
export const app = getApps().length > 0
  ? getApp()
  : initializeApp(firebaseConfig);

export const db = getFirestore(app);

// Fix: Correctly initialize analytics using the named getAnalytics function when running in a browser environment
export const analytics = (typeof window !== 'undefined')
  ? getAnalytics(app)
  : null;
