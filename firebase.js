
import {
    initializeApp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";

import {
    getAuth,
    signInAnonymously
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

import {
    getDatabase,
    ref,
    set,
    remove,
    onValue
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";

const firebaseConfig = {
    apiKey: "AIzaSyA8DqBKXRu6t1_HFHGKZxb5BIfxEaAEiDU",
    authDomain: "final-project-ab394.firebaseapp.com",
    databaseURL: "https://final-project-ab394-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "final-project-ab394",
    storageBucket: "final-project-ab394.firebasestorage.app",
    messagingSenderId: "64934819466",
    appId: "1:64934819466:web:6fb38a901aa9c35e909f73"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

export async function connectFirebase(onReports, onError) {
    const result = await signInAnonymously(auth);

    onValue(
        ref(db, "reports"),
        snapshot => {
            const data = snapshot.val() || {};

            const reports = Object.values(data)
                .sort((a, b) =>
                    String(b.time).localeCompare(String(a.time))
                );

            onReports(reports);
        },
        onError
    );

    return result.user.uid;
}

export async function uploadReport(report) {
    if (!auth.currentUser) {
        throw new Error("尚未登入 Firebase");
    }

    const data = {
        ...report,
        uid: auth.currentUser.uid
    };

    await set(
        ref(db, `reports/${report.id}`),
        data
    );
}

export async function deleteCloudReport(id) {
    if (!auth.currentUser) {
        throw new Error("尚未登入 Firebase");
    }

    await remove(ref(db, `reports/${id}`));
}
