import { initializeApp, getApps, getApp } from "firebase/app";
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

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const analytics = getAnalytics(app);