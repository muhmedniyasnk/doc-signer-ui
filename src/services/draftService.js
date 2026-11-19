const DATABASE_NAME = 'doc-signer-local-drafts';
const STORE_NAME = 'drafts';
const DATABASE_VERSION = 1;

const openDraftDatabase = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'doc_id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local drafts.'));
});

const withDraftStore = async (mode, action) => {
    const database = await openDraftDatabase();
    return new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, mode);
        const store = transaction.objectStore(STORE_NAME);
        let result;

        try {
            result = action(store);
        } catch (error) {
            database.close();
            reject(error);
            return;
        }

        transaction.oncomplete = () => {
            database.close();
            resolve(result?.result);
        };
        transaction.onerror = () => {
            database.close();
            reject(transaction.error || new Error('Could not update local drafts.'));
        };
        transaction.onabort = () => {
            database.close();
            reject(transaction.error || new Error('Local draft update was cancelled.'));
        };
    });
};

export const draftService = {
    save(draft) {
        return withDraftStore('readwrite', (store) => store.put(draft));
    },

    async get(id) {
        const database = await openDraftDatabase();
        return new Promise((resolve, reject) => {
            const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(id);
            request.onsuccess = () => {
                database.close();
                resolve(request.result || null);
            };
            request.onerror = () => {
                database.close();
                reject(request.error || new Error('Could not load local draft.'));
            };
        });
    },

    async getAll() {
        const database = await openDraftDatabase();
        return new Promise((resolve, reject) => {
            const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
            request.onsuccess = () => {
                database.close();
                resolve(request.result);
            };
            request.onerror = () => {
                database.close();
                reject(request.error || new Error('Could not load local drafts.'));
            };
        });
    },

    delete(id) {
        return withDraftStore('readwrite', (store) => store.delete(id));
    },
};
