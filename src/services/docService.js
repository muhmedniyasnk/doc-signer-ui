import { MOCK_DOCUMENTS, MOCK_ANALYTICS, MOCK_BOTTLENECKS } from '../mock/mockData';
import { draftService } from './draftService';
import { appendAuditLogPage } from '../utils/auditPdf';

const USE_MOCK = false; // Easily switch to false when backend is ready
const API_BASE_URL = '/api';

export const docService = {
    // Get all documents
    async getDocuments() {
        if (USE_MOCK) return Promise.resolve(MOCK_DOCUMENTS);
        const userId = localStorage.getItem('sim_user_id') || '4'; // Default to Admin (Dave)
        const response = await fetch(`${API_BASE_URL}/documents`, {
            cache: 'no-store',
            headers: {
                'x-user-id': userId,
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache',
            }
        });
        if (!response.ok) {
            throw new Error(`Failed to load documents (${response.status})`);
        }
        const documents = await response.json();
        const localDrafts = (await draftService.getAll())
            .filter((draft) =>
                draft.is_local_draft &&
                String(draft.author_id) === String(userId)
            );
        return [...(Array.isArray(documents) ? documents : []), ...localDrafts];
    },

    async getHomeDocuments() {
        const documents = await this.getDocuments();
        return Promise.all(documents.map(async (document) => {
            const stage = Number(document.current_stage_id);
            if (document.is_local_draft || ![2, 3, 4].includes(stage) ||
                (Array.isArray(document.signers) && document.signers.length > 0)) {
                return document;
            }
            const details = await this.getDocumentById(document.doc_id);
            return { ...document, ...details };
        }));
    },

    // Create document (Using FormData for Actual File Upload)
    async createDocument(data) {
        if (USE_MOCK) return Promise.resolve({ success: true, doc_id: "DOC-NEW" });
        const userId = localStorage.getItem('sim_user_id') || '1';

        const formData = new FormData();
        Object.keys(data).forEach(key => {
            const value = data[key];
            if (value === null || value === undefined) return;
            if (Array.isArray(value)) {
                value.forEach(item => formData.append(key, item));
            } else if (key === 'notification_payload' || key === 'signers') {
                formData.append(key, JSON.stringify(value));
            } else {
                formData.append(key, value);
            }
        });

        const response = await fetch(`${API_BASE_URL}/documents`, {
            method: 'POST',
            headers: {
                'x-user-id': userId
            },
            body: formData
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Failed to create document (${response.status})`);
        return result;
    },

    async getGoogleDocPreviewFile(googleDocUrl, documentTitle) {
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/documents/google-doc-preview`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/pdf',
                'x-user-id': userId,
            },
            body: JSON.stringify({ google_doc_url: googleDocUrl }),
        });

        if (!response.ok) {
            const responseText = await response.text();
            let message = responseText;
            try {
                const errorBody = JSON.parse(responseText);
                message = errorBody.error || errorBody.detail || errorBody.message || responseText;
            } catch {
                // Non-JSON error responses are shown as plain text.
            }
            throw new Error(message || `Failed to export Google Doc (${response.status})`);
        }

        const pdfBlob = await response.blob();
        if (pdfBlob.size === 0 || (await pdfBlob.slice(0, 5).text()) !== '%PDF-') {
            throw new Error('The Google Docs preview endpoint did not return a valid PDF.');
        }

        const safeTitle = String(documentTitle || 'Google document')
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
            .trim() || 'Google document';
        return new File([pdfBlob], `${safeTitle}.pdf`, { type: 'application/pdf' });
    },

    // Get document by ID
    async getDocumentById(id) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft) {
            const userId = localStorage.getItem('sim_user_id') || '4';
            if (String(localDraft.author_id) !== String(userId)) {
                throw new Error('You do not have access to this local draft.');
            }
            return localDraft;
        }
        if (USE_MOCK) return Promise.resolve(MOCK_DOCUMENTS.find(d => d.doc_id === id));
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/documents/${id}`, {
            cache: 'no-store',
            headers: {
                'x-user-id': userId,
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache',
            }
        });
        if (!response.ok) {
            throw new Error(`Failed to load document (${response.status})`);
        }
        return response.json();
    },

    async deleteDocument(id) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft) {
            await draftService.delete(id);
            return;
        }
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/documents/${id}`, {
            method: 'DELETE',
            headers: { 'x-user-id': userId }
        });
        if (!response.ok) {
            throw new Error(`Failed to delete document (${response.status})`);
        }
        if (localDraft?.is_local_source_cache) await draftService.delete(id);
    },

    // Persist signature placement coordinates for all workflow signers
    async saveSignerPositions(id, signers) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft) {
            const placements = Object.fromEntries(signers
                .filter((signer) => signer.x_pos > 0)
                .map((signer) => {
                    const role = String(signer.role_name || signer.role || '').toLowerCase();
                    const key = `${role.startsWith('approv') ? 'approver' : 'reviewer'}-${signer.user_id}`;
                    return [key, {
                        xPct: signer.x_pos,
                        yPct: signer.y_pos,
                        pageNumber: signer.page_number || 1,
                    }];
                }));
            await draftService.save({ ...localDraft, signers, placements });
            return { success: true };
        }
        if (USE_MOCK) return Promise.resolve({ success: true });
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/documents/${id}/signers`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId
            },
            body: JSON.stringify({ signers })
        });
        if (!response.ok) throw new Error('Failed to save signer positions');
        return response.json();
    },

    // Download document source
    async downloadDocument(id, documentDetails = null) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft && localDraft.file) {
            const url = window.URL.createObjectURL(localDraft.file);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = localDraft.file.name;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => window.URL.revokeObjectURL(url), 1000);
            return;
        }
        if (USE_MOCK) return;
        const userId = localStorage.getItem('sim_user_id') || '4';
        const hasAuthorizedLocalSource = localDraft?.is_local_source_cache &&
            localDraft.file &&
            (String(localDraft.author_id) === String(userId) ||
                (documentDetails?.author_id != null &&
                    String(localDraft.author_id) === String(documentDetails.author_id)));
        let blob;
        let fileName;
        let signaturesAlreadyEmbedded = false;

        if (hasAuthorizedLocalSource) {
            blob = localDraft.file;
            fileName = localDraft.file.name || `${id}.pdf`;
        } else {
            const response = await fetch(`${API_BASE_URL}/documents/${id}/download`, {
                headers: { 'x-user-id': userId }
            });
            if (response.ok) {
                blob = await response.blob();
                const disposition = response.headers.get('content-disposition') || '';
                const uriMatch = disposition.match(/filename="?([^";]+)"?/);
                fileName = uriMatch?.[1] || `${id}.pdf`;
            } else if (response.status === 404) {
                const previewResponse = await fetch(
                    `${API_BASE_URL}/documents/${id}/preview?userId=${encodeURIComponent(userId)}`
                );
                if (!previewResponse.ok) {
                    throw new Error(
                        `Download failed (${response.status}); sealed PDF fallback failed (${previewResponse.status})`
                    );
                }
                blob = await previewResponse.blob();
                if (!blob.size) throw new Error('Sealed PDF preview is empty');
                fileName = `document-${id}.pdf`;
                signaturesAlreadyEmbedded = true;
            } else {
                throw new Error(`Download failed (${response.status})`);
            }
        }

        const isPdf = (blob.type || '').toLowerCase().includes('pdf') ||
            fileName.toLowerCase().endsWith('.pdf');
        if (isPdf) {
            const details = await this.getDocumentById(id);
            blob = await appendAuditLogPage(
                new Blob([blob], { type: 'application/pdf' }),
                details,
                { includeSignatures: !signaturesAlreadyEmbedded }
            );
            if (!fileName.toLowerCase().endsWith('.pdf')) {
                fileName = `${fileName.replace(/\.[^.]+$/, '')}.pdf`;
            }
        }

        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    },

    async getDocumentPreview(id) {
        if (USE_MOCK) return null;
        const userId = localStorage.getItem('sim_user_id') || '4';
        // Use the preview endpoint which returns proper content-type for inline viewing
        const response = await fetch(`${API_BASE_URL}/documents/${id}/preview?userId=${userId}`);
        if (!response.ok) throw new Error('Preview failed');
        const blob = await response.blob();
        return window.URL.createObjectURL(blob);
    },

    // Fetch the original source file so .docx pages can be rendered client-side
    async getDocumentSource(id, documentAuthorId = null) {
        const localDraft = await draftService.get(id);
        const userId = localStorage.getItem('sim_user_id') || '4';
        const isCurrentUserSource = String(localDraft?.author_id) === String(userId);
        const isDocumentAuthorSource = documentAuthorId != null &&
            String(localDraft?.author_id) === String(documentAuthorId);
        if (localDraft?.file && (
            localDraft.is_local_draft ||
            (localDraft.is_local_source_cache &&
                (isCurrentUserSource || isDocumentAuthorSource))
        )) {
            return localDraft.file;
        }
        if (USE_MOCK) return null;
        const response = await fetch(`${API_BASE_URL}/documents/${id}/download`, {
            headers: { 'x-user-id': userId }
        });
        if (!response.ok) throw new Error(`Source file unavailable (${response.status})`);
        const blob = await response.blob();
        if (!blob.size) throw new Error('Source file is empty');
        const disposition = response.headers.get('content-disposition') || '';
        const uriMatch = disposition.match(/filename="?([^";]+)"?/);
        const fileName = uriMatch?.[1] || `document-${id}`;
        const lowerName = fileName.toLowerCase();
        const type = blob.type || (
            lowerName.endsWith('.pdf') ? 'application/pdf'
                : lowerName.endsWith('.doc') ? 'application/msword'
                    : lowerName.endsWith('.docx') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                        : lowerName.endsWith('.txt') ? 'text/plain'
                            : 'application/octet-stream'
        );
        return new File([blob], fileName, { type });
    },

    // Transition a document
    async transitionDocument(id, transitionData) {
        if (USE_MOCK) return Promise.resolve({ success: true });
        const userId = localStorage.getItem('sim_user_id') || transitionData.performer_id.toString();
        const response = await fetch(`${API_BASE_URL}/documents/${id}/transition`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId
            },
            body: JSON.stringify(transitionData)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Failed to transition document (${response.status})`);
        return result;
    },

    // Signature Management
    async getSignature(userId) {
        const response = await fetch(`${API_BASE_URL}/signatures/${userId}`, {
            headers: { 'x-user-id': String(userId) }
        });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Failed to load saved signature (${response.status})`);
        return response.json();
    },

    async saveSignature(sigData) {
        const response = await fetch(`${API_BASE_URL}/signatures`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': String(sigData.user_id),
            },
            body: JSON.stringify(sigData)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Failed to save signature (${response.status})`);
        return result;
    },

    // Get Analytics Summary
    async getAnalytics() {
        if (USE_MOCK) return Promise.resolve(MOCK_ANALYTICS);
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/analytics/aging`, {
            headers: { 'x-user-id': userId }
        });
        return response.json();
    },

    // Get Bottlenecks
    async getBottlenecks() {
        if (USE_MOCK) return Promise.resolve(MOCK_BOTTLENECKS);
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/analytics/bottlenecks`, {
            headers: { 'x-user-id': userId }
        });
        return response.json();
    },

    // Get reviewers/approvers for document creation (DOC_CREATE permission)
    async getSigners() {
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/users/signers`, {
            cache: 'no-store',
            headers: { 'x-user-id': userId }
        });
        if (!response.ok) return [];
        return response.json();
    },

    async publishLocalDraft(id, currentSigners = null) {
        const draft = await draftService.get(id);
        if (!draft?.is_local_draft) throw new Error('Local draft could not be found.');

        const {
            notification_payload: legacyNotification,
            cc: legacyCc,
            email_subject: legacySubject,
            email_message: legacyMessage,
            ...createPayload
        } = draft.createPayload || {};
        const notification = draft.notification || legacyNotification || {
            to: [],
            cc: legacyCc || [],
            subject: legacySubject || `Signature requested: ${draft.title}`,
            message: legacyMessage || `Please review and approve the document: ${draft.title}`,
        };
        const normalizedNotification = {
            to: (Array.isArray(notification.to) ? notification.to : [])
                .map((email) => String(email).trim())
                .filter(Boolean),
            cc: (Array.isArray(notification.cc) ? notification.cc : [])
                .map((email) => String(email).trim())
                .filter(Boolean),
            subject: String(notification.subject || `Signature requested: ${draft.title}`).trim(),
            message: String(notification.message || `Please review and approve the document: ${draft.title}`).trim(),
        };
        const shouldNotify = normalizedNotification.to.length > 0 &&
            normalizedNotification.subject.length > 0 &&
            normalizedNotification.message.length > 0;

        let result = draft.published_doc_id ? { doc_id: draft.published_doc_id } : null;
        if (!result) {
            result = await this.createDocument(createPayload);
            if (!result.doc_id) throw new Error(result.error || 'Failed to create the document.');
            await draftService.save({ ...draft, published_doc_id: result.doc_id });
        }

        const created = await this.getDocumentById(result.doc_id);
        const createdSigners = Array.isArray(created?.signers) ? created.signers : [];
        if (createdSigners.length > 0) {
            const getPlacementKey = (signer) => {
                const role = String(signer.role_name || signer.role || '').toLowerCase();
                const roleKey = role.startsWith('approv')
                    ? 'approver'
                    : role.startsWith('sign')
                        ? 'signer'
                        : 'reviewer';
                return `${roleKey}-${signer.user_id}`;
            };
            const placementsByKey = new Map((currentSigners || draft.signers).map((signer) => {
                const key = getPlacementKey(signer);
                return [key, {
                    xPct: signer.x_pos,
                    yPct: signer.y_pos,
                    pageNumber: signer.page_number || 1,
                }];
            }));
            const positioned = createdSigners.map((signer) => {
                const key = getPlacementKey(signer);
                const placement = placementsByKey.get(key) || draft.placements?.[key];
                return placement
                    ? { ...signer, x_pos: placement.xPct, y_pos: placement.yPct, page_number: placement.pageNumber || 1 }
                    : signer;
            });
            await this.saveSignerPositions(result.doc_id, positioned);
        }

        const transition = await this.transitionDocument(result.doc_id, {
            action: 'APPROVE',
            performer_id: draft.createPayload.author_id,
            notes: '',
            metadata: {},
            ...(shouldNotify ? { notification: normalizedNotification } : {}),
        });
        if (transition?.success === false) {
            throw new Error(transition.error || 'The document was created but could not be published.');
        }
        if (draft.file) {
            await draftService.delete(id);
            await draftService.save({
                ...draft,
                doc_id: result.doc_id,
                is_local_draft: false,
                is_local_source_cache: true,
                published_doc_id: result.doc_id,
            });
        } else {
            await draftService.delete(id);
        }
        return { ...result, notificationRequested: shouldNotify };
    },

    // Admin Methods
    async getUsers() {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users`, {
            headers: { 'x-user-id': userId }
        });
        if (!response.ok) {
            throw new Error(`Failed to load users (${response.status})`);
        }
        return response.json();
    },

    async createUser(userData) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify(userData),
        });
        if (!response.ok) {
            let message = `Failed to create user (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    },

    async updateUser(id, userData) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify(userData),
        });
        if (!response.ok) {
            let message = `Failed to update user (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    },

    async updateUserRoles(id, roleIds) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users/${encodeURIComponent(id)}/roles`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify({ role_ids: roleIds }),
        });
        if (!response.ok) {
            let message = `Failed to update user roles (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    },

    async deleteUser(id) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { 'x-user-id': userId },
        });
        if (!response.ok) {
            let message = `Failed to delete user (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    },

    async getDepartments() {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/departments`, {
            headers: { 'x-user-id': userId }
        });
        return response.json();
    },

    async getRoles() {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/roles`, {
            headers: { 'x-user-id': userId }
        });
        return response.json();
    },

    async createRole(roleData) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/roles`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify(roleData),
        });
        if (!response.ok) {
            let message = `Failed to create role (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    }
};
