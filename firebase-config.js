import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";

// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyAfOiIFRKVJvi49gsOltDWio9hwHhZDOpE",
  authDomain: "aralkap-c07de.firebaseapp.com",
  projectId: "aralkap-c07de",
  storageBucket: "aralkap-c07de.firebasestorage.app",
  messagingSenderId: "994194516977",
  appId: "1:994194516977:web:ef595c88196fd823a8f250",
  measurementId: "G-D4XNXKQLYD"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);